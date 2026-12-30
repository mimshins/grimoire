---
title: Scheduler, memory and garbage collector
summary:
  Follow a stalled request through the scheduler, then see what a Go program
  pays to allocate, retain, and scan memory.
type: open
status: reviewed
tags: [go, runtime, garbage-collection]
last-verified: 2026-12-30
chapter: 26
terms:
  scheduler: "#two-permits-forty-goroutines"
  preemption: "#two-permits-forty-goroutines"
  network poller: "#a-waiting-goroutine-neednt-cost-a-thread"
  GOMAXPROCS: "#the-container-can-stop-every-thread"
  escape analysis: "#a-pointer-isnt-an-allocation"
  size class: "#a-49-byte-request-uses-a-64-byte-slot"
  span: "#a-49-byte-request-uses-a-64-byte-slot"
  write barrier: "#the-collector-cant-miss-a-handoff"
  Green Tea: "#green-tea-marks-objects-and-queues-spans"
  GC assist: "#who-pays-for-the-mark-work"
  GOGC: "#who-pays-for-the-mark-work"
  GOMEMLIMIT: "#a-memory-limit-go-can-exceed"
  Swiss table: "#a-map-reads-eight-control-bytes-at-once"
  safe point: "#two-permits-forty-goroutines"
  dictionary: "#a-type-parameter-can-carry-a-method-address"
  weak pointer: "#the-border-can-outlive-its-last-reader"
---

# Scheduler, memory and garbage collector

## TL;DR

- A request can wait for a processor much longer than for the garbage collector.
  Read both pauses in the GC trace, and then read the run queues.
- `GOMAXPROCS` says how many goroutines can run Go code at the same moment. A
  CPU quota on Linux says how much processor time they may use in a period. When
  that is used up, all threads stop until the next one.
- A small object takes a slot of a fixed size on the heap. What it costs the
  collector depends on the pointers in it, for as long as it lives.
- `GOGC` trades memory for collector work, and `GOMEMLIMIT` adds a soft limit
  for the memory that Go manages. Neither frees an object that the program can
  still reach.
- Close what you opened, and don't leave it to the collector. A weak pointer
  lets a table share objects without keeping them alive.

## The map freezes for 200 milliseconds or more

Every few seconds the dispatch map freezes. The endpoint behind Wim Dekker's dot
usually answers in under two milliseconds. Now and then it takes 200, and
sometimes twice that. Ines, on call as usual, can reproduce it while Wim stands
still. Kofi doubles `GOGC`, which should give the garbage collector less to do.
The next freeze arrives on time. The collector has been blamed with commendable
consistency.

At the time Dispatch also works out where couriers should wait for their next
order. Every five seconds it starts a goroutine for each of 40 zones, and each
of them does nothing but compute. The little
[`pause`](./code/lessons/runtime/pause/main.go) server keeps that shape and
gives `/couriers/212` a fixed reply. The
[`ping`](./code/lessons/runtime/ping/main.go) client reports the slowest round
trip in each second from a separate process. The local measurements in this
chapter use an Apple M4 Pro, Go 1.27.5, and at most four cores.

Build both from `code/lessons`. Run the server in one terminal and the client in
another as soon as the server starts. Stop the server after the client exits.

```sh
go build -o /tmp/pause ./runtime/pause
go build -o /tmp/ping ./runtime/ping
GOMAXPROCS=2 GODEBUG=gctrace=1,schedtrace=250 /tmp/pause
```

```sh
/tmp/ping
```

```text
second 3:   0.6 ms
second 4:   0.6 ms
second 5: 206.3 ms
second 6: 120.4 ms
second 7:   0.6 ms
```

Look for the line that starts with `gc 1` in the server's output. It is one
line, and we've broken it after `clock`.[^extern]

```text
 gc 1 @5.545s 0%: 0.034+27+0.007 ms clock,
 0.068+0/0.14/0+0.015 ms cpu, 3->4->1 MB, 4 MB goal,
 0 MB stacks, 0 MB globals, 2 P
```

The first and the last of the clock numbers are the two pauses, 0.041 ms
together. The 27 ms between them is how long marking took, while the program
went on running. Count all 27 as a pause if you like, and most of the 206 are
still unexplained. Short pauses don't clear the collector altogether, because
its marking competes for the CPU. So read the scheduler's lines from the same
moment before you acquit anybody.[^extern][^cycle]

With `GOGC=off` there is no `gc` line at all, and the freeze is still there. In
seven such runs it took between 179 and 418 ms.

```text
SCHED 5173ms: gomaxprocs=2 idleprocs=0 threads=4 spinningthreads=0
  needspinning=1 idlethreads=1 runqueue=13 [ 1 25 ] schedticks=[ 273 288 ]
SCHED 5435ms: gomaxprocs=2 idleprocs=0 threads=4 spinningthreads=0
  needspinning=1 idlethreads=1 runqueue=0 [ 0 16 ] schedticks=[ 302 297 ]
```

Start with `idleprocs=0`: both of Go's permits to run code are taken. At 5173
ms, 13 goroutines wait in the shared queue and another 26 in the local ones. The
numbers in brackets are the lengths of the local queues, one for each permit.

At 5435 ms `runqueue=0` looks as if it were over, until you read `[ 0 16 ]`.
Neither number counts the goroutine that is running on a permit, or the one in
its "next" slot. And it's a snapshot, so the queues can change while the line is
printed.[^sched]

`schedticks` counts the time slices that each permit has started, and we need it
in a moment. The rest of the line can wait.[^sched][^proc]

Your freeze will have another length. In 22 more runs the slowest answer took
between 144 and 557 ms, and in nine of them 289 or more. The server also asks
the runtime itself. In the printed run its longest wait for a P was at least 268
ms. Its longest GC pause was in the bucket that starts at 33 µs.[^metrics]

## Two permits, forty goroutines

The _scheduler_ matches Go work to threads. Its source uses three letters that
are short enough to look like typos.[^proc]

- A _G_ holds a goroutine's stack, saved execution state, and status. A runnable
  G has code it could execute if a thread and permit were available.
- An _M_ is an operating system thread. The OS schedules the M on a CPU.
- A _P_ is a permit to execute ordinary Go code. It owns scheduling and
  allocation state that can move from one M to another.

The number of Ps is `GOMAXPROCS`. A running G ordinarily needs both an M and a
P. A G waiting in a queue needs neither, and an M can spend time in the kernel
without a P.[^proc][^gomax]

```text G, M and P during a CPU burst. M0 runs a G with P0 and M1 runs another with P1. Each P has a different local queue. A shared queue is available to both. An idle M has no P.
  M0 on a CPU                        M1 on a CPU
       │                                  │
  ┌────┴────────────────────┐        ┌────┴────────────────────┐
  │ P0: running G           │        │ P1: running G           │
  │ next slot │ local:  1 G │        │ next slot │ local: 25 G │
  └─────────────────────────┘        └─────────────────────────┘

             ┌────────────────────────┐        M2: idle, no P
             │ shared run queue: 13 G │
             └────────────────────────┘
```

_Figure: The scheduler can have an idle thread and a backlog because both Ps
already have threads._

Now follow the request into that drawing. A P looks for work in its own queue
first, then in the shared one, and only then does it ask the network. Both had
plenty of work, so neither asked.

A runtime thread called `sysmon` asks for them when nobody has looked for 10 ms.
It needs no P. It finds the bytes and puts the goroutine that reads them at the
end of the shared queue. There is no priority there, because the scheduler
doesn't know a customer from a zone.[^proc]

In the first snapshot 13 goroutines wait in that queue. P0 has one of its own
left, and then it takes a batch from the shared queue. P1 has 25 of its own to
finish first. A P with nothing left at all would _steal_ half of another P's
queue. Every 61st slice a P also looks at the shared queue first, so that a full
queue of its own can't keep it away forever.[^proc]

_Preemption_ interrupts a running G so its P can do something else. That is
`sysmon`'s job too. The time slice is 10 ms in the source, and longer in
practice. While the Ps are busy, `sysmon` looks about every 10 ms. When it sees
that a P has started something new, it writes down the time. It asks for the P
back on a later look, once 10 ms have passed.[^proc]

The next function call in the goroutine notices the request. A loop that calls
nothing never gets there, so the runtime can also interrupt the M, on Unix with
a signal. It suspends the goroutine only at a _safe point_, an instruction at
which it knows how to scan the stack. Then the goroutine goes to the end of the
shared queue.[^proc][^preempt]

We let 40 goroutines spin on two Ps, and each noted the gaps in its own clock.
The median slice took about 27 ms, and the longest 30. You can see it above as
well. The second P went from 288 to 297, which is nine slices in 262 ms.

The first P started 29 in the same time. A zone needs about 35 ms of CPU time,
so after one long slice it has only a short rest left. Those rests come back
through the shared queue, and the first P picks them up.

If everybody else in line goes first and takes a long slice, that's 38 slices on
two Ps, or about half a second. To see the request stand there, we repeated the
run with `scheddetail=1`, which prints a line for every G. In 21 of 24 snapshots
during a burst, one runnable or running goroutine had last waited for
I/O:[^sched]

```text
G11: status=1(IO wait) m=nil lockedm=nil
```

Status 1 means runnable, and `m=nil` means that no thread is running it. That is
the request for Wim's position, behind the zones.[^gp]

Now restart with `GOMAXPROCS=2 /tmp/pause -one-by-one`, then run `/tmp/ping`
again. The background work took 1,370 ms instead of 713 ms in the two runs. But
during seconds five through seven the slowest request was 1.9 ms. One CPU-bound
goroutine can occupy only one P at a time, so it leaves scheduling room for the
request. Nobody needed the suggested waiting spots in 713 ms. Two weeks later
Leyla, who decides what goes into the product, dropped the feature, which made
it faster still.

Leave room for live traffic, either by bounding the batch job or by moving it
out of the server. [Chapter 27](./profiling-and-performance.md) covers the
execution trace, which shows the events between two snapshots.

## A waiting goroutine needn't cost a thread

Every customer who watches the map holds a connection open, and nearly all of
those connections are silent. If each one cost a thread, a busy Friday would be
expensive.

A network `Read` asks the connection for bytes in a way that returns at once,
and often the answer is that there are none yet. Then the Go _network poller_
puts the G aside, and its M and P go on to somebody else. The poller has the
operating system tell it when a connection has something, with epoll on Linux
and kqueue on macOS. When that happens, the G can become runnable and `Read`
asks again. Ready only means that there is something. The rest of the message
may still be on its way.[^poll]

A blocking system call is different, because there the M itself waits in the
kernel. A short call is often back before anybody takes its P. If it blocks and
other goroutines need a P, the scheduler can give the P to another M. When the
first M returns, it tries to get a P again. If there is none, its G goes into a
queue as runnable, and the M doesn't have to hold on to it until a P is
free.[^proc]

[`threads`](./code/lessons/runtime/threads/main.go) contrasts idle TCP
connections with a blocking read on a pipe that the program opens directly
through `syscall`, bypassing the poller. Run it on Unix with at least 2,100
available file descriptors.

```sh
go run ./runtime/threads
```

```text
at the start                       1 goroutines,   5 threads
1000 wait for the network       1001 goroutines,   5 threads
100 more wait in a system call  1101 goroutines, 103 threads
```

Compare the second and third thread counts. A thousand network reads added none
in this run. The blocked system calls needed about one M each. So bound the
number of concurrent calls into a library that blocks, even if the handlers that
call it are cheap. Files can be the same: whether the poller knows a descriptor
depends on its kind and on the OS.[^poll][^proc]

## The container can stop every thread

In the two weeks before Leyla's decision there was a second freeze. Ines had
made the job faster again, with one worker fewer than there are Ps, so that a
request always finds a P free. That works, until the server moves into a
container with a limit of two CPUs and takes its old settings along. One of them
is `GOMAXPROCS=8`. Now seven workers are busy, one P is free, and every run
queue is empty. The map freezes again.

Until Go 1.25, the default was usually the number of CPUs on the host, however
small the container's quota. Now Go takes the smallest of three numbers: the
logical CPUs, the CPUs that the process is allowed to run on, and on Linux the
limit of its cgroup. A quota of 250 ms of CPU time in every 100 ms is a limit of
2.5 CPUs, and Go rounds that up to three Ps.

The cgroup limit doesn't take the default below two Ps, as long as the other two
numbers allow two. And a CPU request in Kubernetes doesn't set that quota by
itself.[^gomax][^cgroup]

A _CPU quota_ limits how much CPU time a cgroup can spend in a period. Spend 200
ms of CPU in parallel on eight cores and the group can finish its allowance in
about 25 ms. If the period is 100 ms, it may then wait roughly 75 ms before it
can run again. All of its runnable threads can stall at once. The scheduler
can't free a P to fix that, because the kernel won't run the M that would use
it.[^cgroup]

The [`limits`](./code/lessons/runtime/limits/main.go) command keeps the Ps busy
for three seconds. Its main goroutine counts gaps longer than 20 ms between
clock reads and prints the cgroup counters where available. Build from
`code/lessons` for your container's architecture. This run used an arm64 Linux
VM with 12 logical CPUs visible to the container.

```sh
GOOS=linux GOARCH=arm64 go build -o /tmp/gobook-limits ./runtime/limits
docker run --rm --name gobook-ch26 --cpus=2 \
  -v /tmp/gobook-limits:/limits:ro postgres:18 /limits
docker run --rm --name gobook-ch26 --cpus=2 -e GOMAXPROCS=8 \
  -v /tmp/gobook-limits:/limits:ro postgres:18 /limits
docker run --rm --name gobook-ch26 --cpus=0.5 \
  -v /tmp/gobook-limits:/limits:ro postgres:18 /limits
```

| CPU limit | Ps  | Gaps over 20 ms | Longest such gap | Throttled periods |
| --------- | --- | --------------- | ---------------- | ----------------- |
| 2         | 2   | 0               | None             | 8 of 31           |
| 2         | 8   | 31              | 85 ms            | 31 of 31          |
| 0.5       | 2   | 31              | 84 ms            | 31 of 31          |

In the first row the quota ran out in 8 of 31 periods of this run, but never for
as long as 20 ms. With eight Ps every period ended in a gap, and `nr_throttled`,
the kernel's own count, confirms that the gaps are throttling. The last row
shows the limit of the default: two Ps can use up half a CPU in 25
ms.[^cgroup][^cpustat]

The variable that came along had also switched off something useful. Go checks
from time to time whether the default must change, for instance because somebody
raised the limit. Setting `GOMAXPROCS`, as a variable or with
`runtime.GOMAXPROCS(n)`, disables that. `runtime.SetDefaultGOMAXPROCS` (Go 1.25)
restores it.

If your `go.mod` still names Go 1.24 or older, the new default is off, and the
`GODEBUG` settings `containermaxprocs=1` and `updatemaxprocs=1` turn it on. Ines
deleted the variable.[^gomax][^cgroup]

## Goroutine stacks move

Selma's restaurant groups its menu into sections inside sections, and a function
that walks them calls itself for each level. A thread would have reserved a
large stack for that in advance. A goroutine doesn't.

A goroutine keeps its active calls on a stack of its own, and Go starts that
stack small. On the platform we use, an ordinary goroutine gets at least 2 KiB.
Since Go 1.19 the runtime may start new ones larger, if the stacks it scanned in
the last collection were larger on average. Most functions check on entry
whether there's room left. If there isn't, the runtime usually allocates a stack
of twice the size, copies the active frames over, and corrects the pointers that
pointed into the old one. During a collection it can also shrink a stack of
which less than a quarter is in use.[^stack][^stackstart]

```text Stack growth. The top frame and the pointer to its local both move into a larger stack allocation. The pointer still reaches the local at its new address.
  Before                       After
  ┌─────────────────────┐      ┌─────────────────────┐
  │ first frame: top    │      │ first frame: top    │
  │               ↑     │      │               ↑     │
  │ deeper: pointer     │      │ deeper: pointer     │
  │ ▓ guard space       │      │ room for more calls │
  └─────────────────────┘      │ ▓ guard space       │
                               └─────────────────────┘
```

_Figure: Copying a stack preserves Go pointers to its locals because the runtime
updates them before resuming the goroutine._

[`stack`](./code/lessons/runtime/stack/main.go) passes the address of a local as
it recurses. It also passes the previous numeric address for comparison. The
program never converts that number back into a pointer.
[Chapter 28](./reflection-codegen-unsafe-cgo.md) covers why that distinction
matters.[^stack]

```sh
go run ./runtime/stack
```

```text
depth    6,   1080 bytes in use: top moved from 0x2d3aa1fb97a8 to 0x2d3aa1fd6fa8
depth   19,   3160 bytes in use: top moved from 0x2d3aa1fd6fa8 to 0x2d3aa20bffa8
depth   45,   7320 bytes in use: top moved from 0x2d3aa20bffa8 to 0x2d3aa1fa3fa8
depth   96,  15480 bytes in use: top moved from 0x2d3aa1fa3fa8 to 0x2d3aa20c9fa8
```

These are the first four of eight lines, and your addresses will differ. `top`
is one variable that nobody reassigned, and it has had five homes by depth 96.

The stack doubles with each move, and the bytes in use come closer to doubling
each time. The runtime moves a little before the stack is full, because it keeps
some guard space at the end. Growing has an end, too. On 64-bit platforms the
limit is 1,000,000,000 bytes unless you change that. A stack of 512 MiB is the
last doubling that fits. The next one ends the program with a stack overflow. So
a function that walks through a caller's input by calling itself still needs a
limit of its own.[^stack][^stackstart]

## A pointer isn't an allocation

In a review Kofi asks whether returning a pointer from `New` puts every position
on the heap. Ines says yes, the compiler says yes, and the test says no. All
three have a point.

_Escape analysis_ is how the compiler decides. It follows each pointer through
assignments and calls, and asks whether it could outlive the function's stack
frame or end up stored on the heap. Only when it can rule that out does the
object stay on the stack. So a result of type `*Position` tells you almost
nothing until you know the caller. If the compiler inlines the constructor
there, the caller may use the object and never let the pointer go anywhere
else.[^escape]

Build [`escape`](./code/lessons/runtime/escape/escape.go) and ask the compiler
what it inferred. Read the expression and the reported location together.

```sh
go build -gcflags=-m ./runtime/escape
```

```text
...
runtime/escape/escape.go:13:12: p does not escape
runtime/escape/escape.go:17:7: &Position{...} does not escape
runtime/escape/escape.go:23:2: moved to heap: p
runtime/escape/escape.go:28:37: p escapes to heap
runtime/escape/escape.go:32:11: make([]int, n) does not escape
```

We left out the lines about inlining, and one about the argument list of
`Println`. The first line here refers to the parameter of `North`, which only
compares a field. The second refers to the local `&Position` in `Check`. The
third is for `New`, which returns a pointer to its local in the standalone body.

The fourth is for `Show`. Its `fmt.Println(p)` passes a _copy_ of a value in an
interface. Passing by value didn't save that copy from the heap. To see flows
that led to a decision, give the compiler `-gcflags=-m=2`.[^escape]

The last line needs a second look. It says that the slice doesn't outlive the
function, which is no promise of the stack for every `n`. Since Go 1.25 a `make`
whose length isn't known until the program runs can get a small buffer on the
stack, and it goes to the heap when it asks for more than fits. Go 1.26 does
something similar for slices that grow by `append`. And a variable can be too
large for the stack even when the compiler knows its size and how long it
lives.[^escsize]

`go test -run TestAllocations ./runtime/escape` counts. With this compiler the
buffer has 32 bytes, so `Sum` allocates nothing for four integers and once for
five. `New(212).Courier` allocates nothing either, because `New` was inlined
into the test.[^escape][^escsize]

## A 49-byte request uses a 64-byte slot

Kofi adds one `bool` to the 48-byte position, and the heap grows by a third. The
compiler pads the struct to 56 bytes, which explains half of it.

The heap allocator hands out slots of fixed sizes, and it rounds a small request
up to the next one. Such a size is called a _size class_. There is one for 48
bytes and one for 64, and nothing in between. So each position now takes 16
bytes more, which is 16 MB for a million of them.[^classes]

The slots come from a _span_, a run of 8 KiB pages that is divided into slots of
one class. Objects without pointers get spans of their own, so that the
collector needn't look inside them.[^malloc]

```text A 64-byte size class span. Slots are 64 bytes each. A 49-byte object uses one slot and leaves fifteen bytes unused in that slot.
  ┌───────────┬───────────┬───────────┬───────────┬─────────┐
  │49 B + 15 B│ free      │ occupied  │ free      │  ...    │
  └───────────┴───────────┴───────────┴───────────┴─────────┘
```

_Figure: The unused 15 bytes in an occupied slot can't satisfy another ordinary
allocation._

Each P keeps spans at hand in its `mcache`, so most allocations need no lock.
Only when a span is full does the P have to ask for another one, from a supply
that all Ps share. Objects larger than 32 KiB get pages of their own. At the
other end, the _tiny allocator_ packs several objects of less than 16 bytes into
one slot, if they hold no pointers.[^malloc][^classes]

Try `go test -run Example_sizeClasses -v ./runtime`. The example appends bytes
to a nil slice and inspects its capacity. It passes if the pairs match its
`// Output:` comment, and here are five of them:

```text
1 takes 8
33 takes 48
49 takes 64
1025 takes 1152
32769 takes 40960
```

In this particular append the needed new length drives the growth, and the
allocator rounding gives the extra space. The 32,769-byte case needs a fifth 8
KiB page.[^slice][^classes]

## The collector can't miss a handoff

While the collector is at work, couriers keep handing orders to each other. An
order that changes hands at the wrong moment could be missed, and its memory
given away while Wim still carries it.

Aya hands order 1047655 to Wim. In the program that is two pointer stores, and
the collector may be looking at both couriers at the time:

```text The collector is halfway. A root points at Wim, who is black. Another root points at Aya, who is gray and still refers to the white order 1047655. After the handoff Wim refers to the white order and Aya to nothing.
  before    roots > [Wim: black]
            roots > [Aya: gray] > [1047655: white]

  after     roots > [Wim: black] > [1047655: white]
            roots > [Aya: gray]
```

_Figure: The collector is done with Wim and finds nothing at Aya, so without
help it would miss the order._

The colors stand for what the collector knows. It has not reached a white object
yet. A gray one is reachable, but its pointers still have to be followed. A
black one is done. It starts at the _roots_, which are globals and the pointers
on goroutine stacks, and works until nothing is gray. Whatever is white then is
garbage.[^cycle][^barrier]

A _write barrier_ is a bit of extra work at each pointer store while the
collector is marking. It shades the old pointer before the new one goes in. When
Aya's field is overwritten, the order turns gray, and it survives whoever holds
it. Stores into the current stack frame normally don't need a barrier.[^barrier]

Build [`barrier`](./code/lessons/runtime/barrier/barrier.go) with
`go build -gcflags=-S ./runtime/barrier` and look for `(*Courier).Take`. Here
are the pertinent instructions from the arm64 output, without addresses. You
don't need to read assembly to follow where the store occurs.

```text
MOVWU  runtime.writeBarrier(SB), R2
CBZW   R2, 52
MOVD   (R0), R2
CALL   runtime.gcWriteBarrier2(SB)
STP    (R1, R2), (R25)
MOVD   R1, (R0)
```

The first instruction reads a flag that is set while the collector marks. If
it's zero, the code jumps straight to the last line, which is the store itself.
Otherwise it reads the old pointer and calls the barrier, which makes room for
two pointers in a buffer. `STP` writes the old and the new one there, and then
the field is replaced. All of this is for the collector. It does nothing to make
the assignment safe for other goroutines, in the sense of
[chapter 9](./sync-and-memory-model.md).[^barrier]

A collection has two short pauses, with the real work between them. In the first
one the runtime finishes what the last sweep left over, prepares the roots, and
switches the write barrier on. Then it marks while your program runs, and
whatever the program allocates in that time starts out black. The second pause
ends the marking and switches the barrier off.

After that comes sweeping, which makes the dead slots available again. It runs
in the background, or when an allocation needs another span. And if nothing has
started a collection for two minutes, `sysmon` starts one, unless `GOGC` is
off.[^cycle][^malloc]

The collector doesn't move heap objects, and it doesn't treat young ones
differently from old ones.[^cycle][^keynote]

## Green Tea marks objects and queues spans

The same million positions can cost the collector 16 ms or next to nothing.
[`marking`](./code/lessons/runtime/marking/main.go) stores them in three ways
and prints the CPU time that marking took, averaged over 20 collections:

```sh
go run ./runtime/marking
```

```text
[]*position  15.65 ms
[]position    7.63 ms
[]packed      0.05 ms
```

Read the change between the first two lines before celebrating the third. The
first is a million objects, each somewhere in memory, and a slice that points at
them. The second is one block. Each position in it still has a pointer to a
courier, and another one inside its `time.Time`.[^timelayout]

The third has numbers in place of those pointers, so the collector marks one
object and is done.[^malloc] Consider that for a large collection that stays in
memory. You pay for it with an index where a pointer was, and with a time that
has lost its zone.

Much of marking is waiting. The next object is often not in the processor's
cache, and following pointers one at a time means going to main memory again and
again. In the older collector, usually at least 35 percent of the marking time
went there.[^tea] _Green Tea_, the default since Go 1.26, puts whole spans in
its queue. While a span waits its turn, other pointers into it turn up, and then
a worker scans all those neighbors in one pass.[^tea][^teacode]

```text A span of small objects waits in the queue once. By the time a worker takes it, slots 1, 3 and 4 are marked and only slot 1 has been scanned before.
  slot       │ 0 │ 1 │ 2 │ 3 │ 4 │ 5 │ ...
  marked     │   │ x │   │ x │ x │   │
  scanned    │   │ x │   │   │   │   │
  next scan  │   │   │   │ x │ x │   │
```

_Figure: One visit to the span scans every object that was marked while it
waited._

This works for objects of 16 to 512 bytes. In its benchmarks, the Go team
measured 10 to 40 percent less CPU time for the collector. Around 10 is the most
common result, and some programs gain nothing.[^tea][^teacode]

## Who pays for the mark work

On the first page `GOGC` was doubled, and it didn't help the map. It did buy
something. [`gogc`](./code/lessons/runtime/gogc/main.go) retains the last
million positions and replaces them one by one while it measures 40 million
inserts. Build it once so the run doesn't include the compiler. Compare all four
settings with `GOMEMLIMIT` unset.

```sh
go build -o /tmp/gobook-gogc ./runtime/gogc
for g in 50 100 200 400; do GOGC=$g /tmp/gobook-gogc; done
```

| `GOGC` | Wall time | Collections | GC CPU seconds | Sampled peak heap |
| ------ | --------- | ----------- | -------------- | ----------------- |
| 50     | 0.70 s    | 66          | 1.00           | 88 MiB            |
| 100    | 0.49 s    | 36          | 0.54           | 112 MiB           |
| 200    | 0.43 s    | 18          | 0.27           | 166 MiB           |
| 400    | 0.38 s    | 9           | 0.14           | 285 MiB           |

Compare 100 with 200. The program runs 18 collections instead of 36, saves half
the CPU time for them, and pays with 54 MiB of heap. The peak counts objects,
and the process needs more than that. The CPU seconds add up all workers, so
they can exceed the wall time.[^metrics]

A _pacer_ turns `GOGC` into a goal for the heap:

```text
heap goal ≈ live heap + (live heap + stack roots + global roots) × GOGC/100
```

With 61 MiB live and hardly any roots, 100 gives a goal of about 122 MiB and 200
one of about 183. The collection must start before that, because the program
keeps allocating while it marks.[^pacer][^guide]

Marking gets about a quarter of the Ps, and any P that is idle. If a goroutine
allocates faster than that can keep up with, it has to do some marking itself
before it goes on. That is a _GC assist_, and it's how a request can pay for the
collector even when both pauses are short.[^pacer][^cycle]

Run `GODEBUG=gctrace=1 /tmp/gobook-gogc` and look below the initial cycles.
Here's one line from a run at `GOGC=100`, wrapped as before.[^extern]

```text
 gc 37 @0.479s 9%: 0.008+5.1+0.014 ms clock,
 0.035+0.29/4.9/9.8+0.057 ms cpu, 104->113->62 MB, 123 MB goal,
 0 MB stacks, 0 MB globals, 4 P
```

`37` is the number of the collection, `0.479s` the time since the program
started, and `9%` the share of the CPU that the collector has taken so far, by
this trace's own count. The three clock numbers are the two pauses with the
marking between them, as before. The CPU numbers split the middle one into
three: marking done by assists, by the background workers, and by workers on Ps
that had nothing else to do. Assists took 0.29 ms in this collection. The 9.8 ms
at the end cost no request anything, since those Ps were idle.[^extern][^cycle]

`104->113->62 MB` is the heap when marking began, the heap when it ended, and
what was still alive then. The goal was 123 MB, and marking was done before the
heap got there.

The stacks and globals are rounded down to 0, and `4 P` is the number of
Ps.[^extern][^cycle]

## A memory limit Go can exceed

The container that serves the positions gets 512 MiB, and one evening the kernel
kills it for wanting more. Go had plenty of garbage to collect at that moment.
Nobody had told it that there was a reason to hurry.

`GOMEMLIMIT` (Go 1.19) gives the runtime a soft limit for the memory it manages.
That is the heap, the stacks, and the runtime's own bookkeeping, or
`Sys - HeapReleased` in the words of `runtime.MemStats`. Memory that C code
allocated isn't in it, and neither is anything the program mapped for itself. So
it's a different number from the resident set size of the process, and from the
limit of the container. Nor does Go look up the container's limit and adopt it.
You set the variable yourself, where you know what the process may have, and you
leave room for what Go can't see.[^limit][^guide]

With a limit, the pacer tries to be done with marking earlier whenever the goal
from `GOGC` would be too high for it, and the runtime hands unused memory back
to the system sooner. The limit also works with `GOGC=off`, which switches off
the percentage and the collection after two quiet minutes. A running program can
change either one, with `debug.SetMemoryLimit` and
`debug.SetGCPercent`.[^pacer][^limit][^cycle]

```sh
for limit in 300MiB 150MiB 100MiB 80MiB 70MiB; do
  GOGC=off GOMEMLIMIT=$limit /tmp/gobook-gogc
done
```

| Limit   | Wall time | Collections | GC CPU seconds | Sampled peak heap |
| ------- | --------- | ----------- | -------------- | ----------------- |
| 300 MiB | 0.38 s    | 9           | 0.14           | 263 MiB           |
| 150 MiB | 0.50 s    | 31          | 0.47           | 131 MiB           |
| 100 MiB | 0.68 s    | 73          | 1.11           | 85 MiB            |
| 80 MiB  | 1.10 s    | 159         | 2.42           | 71 MiB            |
| 70 MiB  | 2.39 s    | 419         | 6.37           | 64 MiB            |

Compare the last two rows. Seven MiB less sampled heap cost 260 more collections
in these runs. Each round sees mostly the same live set. The GC can't free
positions that the program still uses. Squeeze the budget far enough, and it
spends its time finding out again that they are in use.

[Chapter 15](./files-and-streams.md) gave its export a limit of 100 MiB, and it
took more than 600. This is why: the rows were in use, and the limit is soft. Go
goes over it rather than stop.

The runtime's _GC CPU limiter_ makes sure of that. Over a longer period it tries
to keep the GC to about half of the available CPU time. The heap grows instead.
If `/gc/limiter/last-enabled:gc-cycle` keeps rising, the limit is too low. The
container's own limit is not soft, and the kernel can still kill the
process.[^limiter][^metrics][^guide]

For a container in which Go uses most of the memory and you know the rest, the
GC guide suggests leaving 5 to 10 percent free to begin with. Of our 512 MiB
that's about 26 to 51, so `GOMEMLIMIT` would start between 461 and 486 MiB. A
large C heap can need far more. Measure the live heap under the kind of traffic
you really get, and leave room above it for what is allocated between two
collections. If the live heap alone fills the budget, find out what keeps it
alive. Lowering the limit is like asking someone to sweep a room in which all
the furniture is staying.

## Small headers can retain big arrays

[Chapter 2](./slices-maps-strings.md) had twenty short lines that kept 200 MB
alive. This is what they were made of. A slice value has a pointer to its array,
a length, and a capacity. A string value has a pointer to its bytes and a
length. A copy of either copies only that.[^slice][^string]

```text On arm64, a slice occupies three eight-byte words and a string occupies two. The payloads are elsewhere. A small string can reference part of a larger allocation.
  []byte  ┌─────────┬─────────┬─────────┐
          │ pointer │ length  │ cap     │
          └────│────┴─────────┴─────────┘
               ↓
           [ bytes in a backing array              ]

  string  ┌─────────┬─────────┐
          │ pointer │ length  │
          └────│────┴─────────┘
               ↓
           [ bytes in a string allocation          ]
```

_Figure: Copying either value costs a few words, and either can keep a large
allocation alive._

An interface value is two words. In an empty interface such as `any`, the first
one points to a description of the concrete type. In an interface with methods
it points to an _interface table_, or `itab`, which belongs to one pair of
interface type and concrete type. The second word is the data. If the value is a
pointer, the word can hold it as it is. For many other values it points to a
copy, and making that copy is called _boxing_.[^iface]

```text An empty interface holds a concrete type and a data word. An interface with methods holds an itab and a data word. The itab holds concrete and interface type information and method addresses.
    any                           interface{ Length() int }
  ┌──────────────┬──────┐        ┌──────────────┬──────┐
  │ concrete type│ data │        │ itab         │ data │
  └──────────────┴──────┘        └───│──────────┴──────┘
                                     ↓
                         [ interface type │ concrete type │ hash │ methods ]
```

_Figure: An interface method call finds its target in the table for the concrete
type and the particular interface._

`go test -run 'Example_words|Example_padding|TestBoxing' -v ./runtime` checks
the sizes and counts the allocations. On this 64-bit machine a string has 16
bytes, a slice 24, an interface 16, and a map value 8.

`TestBoxing` puts integers into an interface that escapes. For `0` and `255`
that allocates nothing, and for `256` and `1048211` it allocates once each time,
because the runtime keeps a table of boxes for small integers. A pointer goes
straight into the data word, so converting it allocates
nothing.[^iface][^mapcode]

The order of the fields in a struct costs bytes as well. A `bool`, an `int64`,
and a `bool`, in that order, take 24 bytes on arm64. With both `bool` fields
after the integer it's 16. The integer has to start at a multiple of eight, and
the whole struct is padded so that every element of an array starts at one too.
For a million values in one slice, those eight bytes are worth the reordering.
For objects that are allocated one by one, look at their slot sizes as
well.[^align][^classes]

## A map reads eight control bytes at once

After the Friday rush Tomasz, who dispatched through it, has ten open orders
left. The map that held the day's orders is still as large as at its peak.

Since Go 1.24 a map is a _Swiss table_. Its smallest part is a _group_ of eight
slots, each for a key and its value, with a word of eight control bytes beside
them. A control byte says that its slot is empty, or that something was deleted
there, or it holds seven bits of the hash of the key in the slot. Those are the
low seven bits of a 64-bit hash, called `H2`.

The rest of the hash, `H1`, decides where a lookup starts. There it compares all
eight control bytes with the `H2` it is looking for, in one step, and looks at
the keys only in the slots that match. Seven equal bits can be a coincidence, so
the keys still have to be equal.[^swiss][^mapcode]

```text A map group has eight control bytes above eight slots. A lookup for H2 2f checks slot 1 and slot 4 for full key equality. Slot 7 is empty.
    control │ 31 │ 2f │ 6c │ 47 │ 2f │ 5a │ 01 │ 80 │
            ├────┼────┼────┼────┼────┼────┼────┼────┤
       slot │  0 │  1 │  2 │  3 │  4 │  5 │  6 │  7 │
                    ↑              ↑
                  possible keys with H2 = 2f
```

_Figure: One check on the control word can rule out six slots before any full
key comparison._

Say Tomasz opens order 1048211, and the `H2` of that key is `2f`. The lookup
compares the key in slot 1, and then the one in slot 4 if the first is a
different order. If neither is 1048211, the empty slot 7 ends the search, and
the order isn't in the map.

In the drawing `80` means empty. A deleted slot has `FE`, and a search treats
the two differently. An empty slot ends a search that has found nothing. A
deleted one can't, because while it was occupied, a key that collided with it
may have been put further along. Go writes the deleted mark only when the group
has no empty slot. If it has one, the slot can simply become empty again. A map
of up to eight entries that never grew beyond one group can do without the
structure around it.[^swiss][^mapcode]

A large map is a directory of tables. The top bits of the hash pick a table, and
the table searches its own groups. A table grows until it has 1,024 slots, which
is the limit today, and then it splits. The directory can grow as well. What
doesn't happen is that one insert makes a map of a million entries hash all of
them again. None of this gives a map an order, and none of it makes writing from
two goroutines safe.[^swiss][^mapcode]

Run [`mapmem`](./code/lessons/runtime/mapmem/main.go) with
`go run ./runtime/mapmem`. It runs a full collection before each measurement.

```text
a million entries: 36 MB
ten entries:       36 MB
maps.Clone:        36 MB
a new map:         0 MB
```

The third line is the trap. `maps.Clone` (Go 1.21) copies the map together with
the size of its tables, at least in this implementation. Deleting an entry lets
go of its key and its value, and keeps the room they had.
`maps.Collect(maps.All(seen))` (Go 1.23) puts the ten survivors into a new map.
Rounded down to whole MiB, the heap in that last line is zero.

Rebuild a map after a rare peak, if its tables matter to your memory use. If the
peak comes back every minute, you'd build the same tables again and
again.[^mapcode][^clone]

## A type parameter can carry a method address

In [chapter 5](./generics.md) we added up a thousand lengths, each from a method
call. Through an interface that took 1,168 ns, and through a type parameter 744.
Both versions have to find the method while the program runs. They look in
different tables:

```text Two calls pass the same leg pointer. The interface case also passes an itab with a method address at offset 24. The generic case passes a dictionary with a method address at offset zero.
    Through                        Shared for a pointer shape
    itab │ *leg                    dictionary │ *leg
      ↓                                 ↓
    +24: (*leg).Length               +0: (*leg).Length
                                     +8: type:*leg
```

_Figure: The two paths load the same method address from different tables._

`Through` and `Shared` are the two functions of
[`dict`](./code/lessons/runtime/dict/dict.go). Types of the same shape share the
code of `Shared`, so the caller passes a _dictionary_ along, which holds what
depends on the real type. It is static data, and a call allocates nothing for
it. In the output of `go build -gcflags=-S ./runtime/dict` it is the symbol
`..dict.Shared[…]`, 16 bytes long. The two tables cost one load each. In chapter
5's benchmark the compiler copied the generic loop into its caller, where it
knew the dictionary and could skip the load.[^iface][^dict]

## The border can outlive its last reader

The courier map and the operations map display the same zone border. Generating
the border is work, and each outline contains thousands of points. Keeping every
outline forever would give the heap a second map of the city, commissioned by
nobody. [`Outlines`](./code/lessons/runtime/outlines.go) uses a _weak pointer_
(`weak.Pointer`, Go 1.24) so its lookup table doesn't keep an outline alive. If
somebody still holds the outline strongly, another caller can share it.
Otherwise a call to `Value` may return `nil`, so the caller must be prepared to
draw a fresh one.[^weak]

```go
if shared := o.use[zone].Value(); shared != nil {
	return shared
}
fresh := o.draw(zone)
ref := weak.Make(fresh)
o.use[zone] = ref
runtime.AddCleanup(fresh, func(zone string) { o.forget(zone, ref) }, zone)
return fresh
```

`Get` holds the lock while it draws, so one slow border holds up every other
zone, and the cleanups too. If drawing takes long,
[chapter 9](./sync-and-memory-model.md) has the version that waits per key.

`runtime.AddCleanup` (Go 1.24) schedules a function for the time after `fresh`
has become unreachable. By then `Get` may have drawn a new outline for the same
zone.

Both maps let go of the zone `north`, and a collection finds its outline
unreachable. Before the cleanup runs, the courier map asks for `north` again,
and `Get` stores a new outline under that name. Then the old cleanup arrives. If
it went by the name alone, it would delete the new entry. The operations map
would find nothing and draw a second `north`, while the courier map still holds
the first.

So `forget` compares the weak pointers before it deletes the key. They keep
their identity after `Value` returns `nil`, and an old one never equals a new
one.[^cleanup][^weak]

The function and its argument must not refer to the outline, or it stays
reachable and the cleanup never runs. The closure above has only the table and
the weak pointer. Go panics if the closure refers to the object directly, but it
can't see a detour through another object.[^cleanup]

The older way is a _finalizer_, set with `runtime.SetFinalizer`. It receives the
object itself, so the object has to survive until a later collection. If an
object with a finalizer is part of a cycle, the whole cycle may stay
forever.[^final]

You meet finalizers without setting any. Our first version of `threads` threw
the dialed ends of its connections away. A network connection has a finalizer
that closes it, so one collection closed all thousand, and every reader went
home. The program now keeps them in a slice until the end.[^netfd]

Don't rely on the collector for closing something, as it may come too early for
you or not at all. Neither a cleanup nor a finalizer is guaranteed to run before
the program exits. The owner calls `Close` and looks at the
error.[^final][^cleanup]

## Cheat sheet

| When                                | Look at                                              | And read                                                |
| ----------------------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| A request stalls                    | `GODEBUG=gctrace=1,schedtrace=250`                   | The two pauses, then `idleprocs` and every queue        |
| Many goroutines wait                | `/sched/threads/total:threads`                       | A thread for each means blocking system calls or C code |
| Gaps come back in a container       | The `GOMAXPROCS` in effect, `cpu.stat` of the cgroup | `nr_throttled` against `nr_periods`                     |
| An allocation surprises you         | `go build -gcflags=-m=2`                             | The call site, and count the allocations there          |
| The collector takes a lot of CPU    | Live heap, time in assists, collections per second   | Many pointers to follow, or much new garbage?           |
| It is always busy under a low limit | `/gc/limiter/last-enabled:gc-cycle`                  | The limit against the live heap and Go's other memory   |
| A map stays large after deleting    | The heap after a collection                          | Put the survivors into a new map, if it stays small     |
| A resource has to be closed in time | The error from the owner's `Close`                   | A cleanup has no deadline                               |

## Self-check

1. Why can `runqueue=0` coexist with a delay of hundreds of milliseconds?
2. What stops when a Linux cgroup uses up its CPU allowance? Why can't a larger
   thread pool fix it?
3. Why can a pointer returned by `New` cost zero heap allocations at one call
   site, even when `-m` reports `moved to heap: p`?
4. Why does turning the overwritten pointer gray prevent the collector from
   losing the order in the diagram?
5. Why can the GC run more often after you lower `GOMEMLIMIT` even with
   `GOGC=off`? What does it do if it still can't reach the target?
6. Why does a cleanup for an old outline need more than the zone name to decide
   whether it should delete a map entry?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Predict `unsafe.Sizeof` for this struct on arm64. Reorder it to use
   the fewest bytes. Would each version need a different heap slot size? Compare
   the result for a slice that stores the structs inline.

   ```go
   type stop struct {
   	open     bool
   	lat, lng float64
   	waiting  int32
   	name     string
   }
   ```

2. **Easy.** Use the `gc 37` line above. Calculate the total pause duration,
   then identify elapsed marking time, CPU time spent on assists, and the size
   of the live heap. Explain why adding the three mark CPU numbers doesn't give
   the mark clock time.
3. **Medium.** Repair this allocator-heavy search (Go 1.22 or later). It should
   return a pointer to the nearest slice element, or `nil` for an empty slice.
   Use `testing.AllocsPerRun` to compare with the original. Assume `distance`
   returns the distance from `(lat, lng)` to a `Courier`.

   ```go
   func nearest(lat, lng float64, couriers []Courier) *Courier {
   	var best *Courier
   	for _, c := range couriers {
   		if best == nil || distance(lat, lng, c) < distance(lat, lng, *best) {
   			best = &c
   		}
   	}
   	return best
   }
   ```

4. **Medium.** Repair this broken cleanup. Assume `File` has a `Close` method,
   nobody else closes it in this example, and `File` holds no reference to
   `Feed`. Explain what a real caller that owns a feed should do instead of
   relying on the cleanup.

   ```go
   type Feed struct{ f *File }

   func openFeed(f *File) *Feed {
   	feed := &Feed{f}
   	runtime.AddCleanup(feed, func(int) { feed.f.Close() }, 0)
   	return feed
   }
   ```

5. **Medium.** A map of order IDs to last-seen times once holds a million
   entries. Remove expired entries and rebuild only when its previous peak
   exceeded 1,000 entries and fewer than a quarter remain. Check that the ten
   survivors are still accessible and that the old tables can die.
6. **Hard.** Calculate the 99th percentile lower bucket edge for waits that
   occurred between two readings of `/sched/latencies:seconds`. Read both
   histograms from the same process, with identical buckets. Test zero new
   samples and a busy interval after an old, very slow wait. Use the nearest
   rank definition, where the 99th percentile of 100 samples is sample 99 in
   ascending order.
7. **Hard.** Construct a test that calls an old outline's cleanup after a new
   outline is installed for the same zone. Avoid using `time.Sleep` to arrange
   the interleaving. Show which assertion a version of `forget` with an
   unconditional delete would fail.

## Sources

[^proc]:
    The Go Authors,
    [`runtime/proc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/proc.go),
    scheduler overview, `newproc`, `runqput`, `findRunnable`, `stealWork`,
    `retake`, `goschedImpl`, and syscall transitions, Go 1.27.5.

[^gp]:
    The Go Authors,
    [`runtime/runtime2.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/runtime2.go),
    types `g`, `m`, and `p`, Go 1.27.5.

[^sched]:
    The Go Authors,
    [`runtime/proc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/proc.go),
    `schedtrace`, `execute`, and `findRunnable`, Go 1.27.5.

[^extern]:
    The Go Authors,
    [`runtime/extern.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/extern.go),
    documentation of `gctrace`, `schedtrace`, and `scheddetail`, Go 1.27.5.

[^preempt]:
    The Go Authors,
    [`runtime/preempt.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/preempt.go)
    and
    [`runtime/signal_unix.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/signal_unix.go),
    `isAsyncSafePoint` and `doSigPreempt`, Go 1.27.5. Austin Clements,
    [Non-cooperative goroutine preemption](https://go.googlesource.com/proposal/+/master/design/24543-non-cooperative-preemption.md), 2019.

[^poll]:
    The Go Authors,
    [`internal/poll/fd_unix.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/poll/fd_unix.go),
    `Read`;
    [`runtime/netpoll.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/netpoll.go),
    `netpollblock` and `netpollready`;
    [`runtime/netpoll_epoll.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/netpoll_epoll.go),
    [`runtime/netpoll_kqueue.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/netpoll_kqueue.go),
    and
    [`os/file_unix.go`](https://github.com/golang/go/blob/go1.27.5/src/os/file_unix.go),
    `newFile`, Go 1.27.5.

[^gomax]:
    The Go Authors,
    [`runtime/debug.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/debug.go),
    documentation of `GOMAXPROCS` and `SetDefaultGOMAXPROCS`;
    [`runtime/cgroup_linux.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/cgroup_linux.go),
    Go 1.27.5.

[^cgroup]:
    Michael Pratt and Carlos Amedee,
    [Container-aware GOMAXPROCS](https://go.dev/blog/container-aware-gomaxprocs),
    August 2025.

[^cpustat]:
    The Linux kernel documentation,
    [Control Group v2](https://docs.kernel.org/admin-guide/cgroup-v2.html),
    `cpu.stat`.

[^netfd]:
    The Go Authors,
    [`net/fd_posix.go`](https://github.com/golang/go/blob/go1.27.5/src/net/fd_posix.go),
    `setAddr`, Go 1.27.5.

[^stack]:
    The Go Authors,
    [`runtime/stack.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/stack.go),
    stack guard, `copystack`, `newstack`, `shrinkstack`, and
    `gcComputeStartingStackSize`, Go 1.27.5.

[^stackstart]:
    The Go Authors,
    [`runtime/proc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/proc.go),
    `main` and `newproc1`, Go 1.27.5, and
    [Go 1.19 release notes](https://go.dev/doc/go1.19#runtime), stack sizing.

[^escape]:
    The Go Authors,
    [`cmd/compile/internal/escape/escape.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/escape/escape.go),
    escape analysis invariants and pointer flow, and
    [`cmd/compile/internal/escape/expr.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/escape/expr.go),
    interface conversions, Go 1.27.5.

[^escsize]:
    The Go Authors,
    [`cmd/compile/internal/ir/cfg.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/ir/cfg.go),
    stack allocation size limits, Go 1.27.5. Keith Randall,
    [Allocating on the Stack](https://go.dev/blog/allocation-optimizations),
    February 2026.

[^malloc]:
    The Go Authors,
    [`runtime/malloc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/malloc.go),
    allocator overview, `mallocgc`, and tiny allocator;
    [`runtime/mcache.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mcache.go),
    `mcache`;
    [`runtime/mcentral.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mcentral.go),
    `cacheSpan`, Go 1.27.5.

[^classes]:
    The Go Authors,
    [`internal/runtime/gc/sizeclasses.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/runtime/gc/sizeclasses.go)
    and
    [`runtime/msize.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/msize.go),
    class sizes and `roundupsize`, Go 1.27.5.

[^cycle]:
    The Go Authors,
    [`runtime/mgc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mgc.go),
    collection phases and trace output;
    [`runtime/mgcmark.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mgcmark.go),
    `markroot`, `gcAssistAlloc`, and `gcmarknewobject`, Go 1.27.5.

[^keynote]:
    Rick Hudson,
    [Getting to Go: The Journey of Go's Garbage Collector](https://go.dev/blog/ismmkeynote),
    July 2018, non-moving and non-generational collection.

[^barrier]:
    The Go Authors,
    [`runtime/mbarrier.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mbarrier.go),
    design and barrier elision, and
    [`runtime/mwbbuf.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mwbbuf.go),
    buffered barriers, Go 1.27.5.

[^tea]:
    Michael Knyszek and Austin Clements,
    [The Green Tea Garbage Collector](https://go.dev/blog/greenteagc), October
    2025, and the Go Authors,
    [Go 1.26 release notes](https://go.dev/doc/go1.26#runtime), default
    collector.

[^teacode]:
    The Go Authors,
    [`runtime/mgcmark_greenteagc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mgcmark_greenteagc.go),
    small-object queues and scan paths, Go 1.27.5.

[^timelayout]:
    The Go Authors,
    [`time/time.go`](https://github.com/golang/go/blob/go1.27.5/src/time/time.go),
    `Time`, Go 1.27.5.

[^metrics]:
    The Go Authors,
    [`runtime/metrics/description.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/metrics/description.go),
    metric definitions,
    [`runtime/metrics/histogram.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/metrics/histogram.go),
    bucket bounds, and
    [`runtime/proc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/proc.go),
    tracking scheduler state, Go 1.27.5.

[^pacer]:
    The Go Authors,
    [`runtime/mgcpacer.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mgcpacer.go),
    `commit`, `trigger`, `memoryLimitHeapGoal`, and `gcBackgroundUtilization`,
    Go 1.27.5.

[^guide]:
    The Go Authors,
    [A Guide to the Go Garbage Collector](https://go.dev/doc/gc-guide), GOGC,
    memory limit, and latency sections. The guide explains the GC as of Go 1.19.

[^limit]:
    The Go Authors,
    [`runtime/debug/garbage.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/debug/garbage.go),
    documentation of `SetMemoryLimit` and `SetGCPercent`, Go 1.27.5.

[^limiter]:
    The Go Authors,
    [`runtime/mgclimit.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mgclimit.go),
    CPU limiter and capacity, Go 1.27.5.

[^slice]:
    The Go Authors,
    [`runtime/slice.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/slice.go),
    `slice`, `growslice`, and `nextslicecap`, Go 1.27.5.

[^string]:
    The Go Authors,
    [`internal/unsafeheader/unsafeheader.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/unsafeheader/unsafeheader.go),
    `String`, and
    [`cmd/compile/internal/ssa/_gen/generic.rules`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/ssa/_gen/generic.rules),
    string slicing rules, Go 1.27.5.

[^iface]:
    The Go Authors,
    [`runtime/runtime2.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/runtime2.go),
    `iface` and `eface`;
    [`internal/abi/iface.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/abi/iface.go),
    `ITab`;
    [`runtime/iface.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/iface.go),
    `getitab`, `convT64`, and `staticuint64s`, Go 1.27.5.

[^align]:
    The Go Authors,
    [`cmd/compile/internal/types/size.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/types/size.go),
    `calcStructOffset` and `CalcStructSize`, Go 1.27.5.

[^swiss]:
    Michael Pratt,
    [Faster Go maps with Swiss Tables](https://go.dev/blog/swisstable),
    February 2025.

[^mapcode]:
    The Go Authors,
    [`internal/runtime/maps/map.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/runtime/maps/map.go),
    map design and `Delete`;
    [`internal/runtime/maps/group.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/runtime/maps/group.go),
    control bytes;
    [`internal/runtime/maps/table.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/runtime/maps/table.go),
    probing, `Delete`, and `maxTableCapacity`, Go 1.27.5.

[^clone]:
    The Go Authors,
    [`internal/runtime/maps/map.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/runtime/maps/map.go),
    `Clone`;
    [`maps/iter.go`](https://github.com/golang/go/blob/go1.27.5/src/maps/iter.go),
    `Collect` and `All`, Go 1.27.5.

[^dict]:
    The Go Authors,
    [`cmd/compile/internal/noder/reader.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/noder/reader.go),
    `Shapify`, `readerDict`, and dictionary emission, Go 1.27.5.

[^weak]:
    The Go Authors,
    [`weak/pointer.go`](https://github.com/golang/go/blob/go1.27.5/src/weak/pointer.go),
    `Pointer`, `Make`, and `Value`, Go 1.27.5. Michael Knyszek,
    [From unique to cleanups and weak: new low-level tools for efficiency](https://go.dev/blog/cleanups-and-weak),
    March 2025, whose cache compares the weak pointer before deleting, as ours
    does.

[^cleanup]:
    The Go Authors,
    [`runtime/mcleanup.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mcleanup.go),
    documentation and implementation of `AddCleanup`, Go 1.27.5, and
    [Go 1.25 release notes](https://go.dev/doc/go1.25#runtime), concurrent
    cleanups.

[^final]:
    The Go Authors,
    [`runtime/mfinal.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mfinal.go),
    documentation of `SetFinalizer` and `KeepAlive`, Go 1.27.5.

## Further reading

- [A Guide to the Go Garbage Collector](https://go.dev/doc/gc-guide), for the
  trade between CPU, heap growth, and memory limits.
- [Container-aware GOMAXPROCS](https://go.dev/blog/container-aware-gomaxprocs),
  for the distinction between a quota and a bound on parallelism.
- [The Green Tea Garbage Collector](https://go.dev/blog/greenteagc), for the
  cost of cache misses during marking.
- [Cleanups and weak pointers](https://go.dev/blog/cleanups-and-weak), for
  ownership patterns when the collector needs to participate.
