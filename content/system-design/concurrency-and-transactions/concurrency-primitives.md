---
title: Concurrency Primitives
summary:
  The tools that keep shared memory correct when several threads run in one
  process, such as locks, atomic variables, and channels. Each one has its own
  cost.
type: concept
status: reviewed
tags: [concurrency, threads, synchronization]
last-verified: 2026-12-30
aliases: [synchronization primitives, thread synchronization]
terms:
  Race condition: "#races-and-the-critical-section"
  Data race: "#races-and-the-critical-section"
  Critical section: "#races-and-the-critical-section"
  Mutex: "#mutex"
  Read-write lock: "#read-write-lock-and-semaphore"
  Semaphore: "#read-write-lock-and-semaphore"
  Condition variable: "#condition-variable"
  Atomic variable: "#atomic-variables-and-compare-and-swap"
  Channel: "#channels"
  Lock-free: "#lock-free-and-blocking"
  Priority inversion: "#failure-modes"
---

# Concurrency Primitives

## TL;DR

- Threads that share memory can interleave in the middle of an operation.
  `hits++` is a read, an add, and a write. If two threads run it, increments can
  disappear without an error.
- A _critical section_ is code that must run as one step. A **mutex** lets one
  thread in at a time. Read-write locks, semaphores, and condition variables are
  variations for many readers, for _N_ at a time, and for waiting.
- An **atomic variable** makes one operation on one value indivisible, with no
  lock. **Compare-and-swap** writes only if the value is still the one you read,
  and you retry it in a loop. A **channel** avoids sharing, because one thread
  owns the data.
- Locks bring deadlock, starvation, priority inversion, and contention. Share
  less, hold locks briefly, take them in one order, and prefer a ready-made
  concurrent structure to your own.

## Why it matters

A server handles many requests at once, and they are rarely independent. They
share a cache, a connection pool, a rate limiter, or a counter. Each of those is
memory that several threads read and write. Take a hit counter, in Go:

```go
var hits int

func record() {
	hits++ // read hits, add one, write hits back
}
```

`hits++` reads as one step but runs as three. If two goroutines both read 41
before either writes, both write 42, and one hit is gone. Nothing crashes, and
the count is just wrong. It is the in-memory twin of a database's
[lost update](../core-concepts/transactions.md#anomalies).

Whether it goes wrong depends on the order the scheduler picks. Take two threads
that each increment twice, as a read and a write. They can interleave in 70
orders. A walk through all of them
(`scripts/experiments/concurrency-primitives.ts`) finds 6 that end at 4, 32 at
3, and 32 at 2. A real scheduler does not choose among them evenly, so the wrong
ones can stay hidden through testing.

## How it works

### Concurrency and parallelism

_Concurrency_ is a property of structure: a program that consists of tasks that
execute independently. _Parallelism_ is a property of execution: several
computations that run at the same instant[^gerrand]. One core gives concurrency
without parallelism because it switches between tasks. A switch between the read
and the write is all the lost increment needs. More cores make a program faster
only when its work divides into pieces that can run independently[^go-faq].

### Units of execution

| Unit                                                                                                            | What it is                                                                                                        | What it costs                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Process                                                                                                         | An address space with one or more threads running in it[^posix-defs]                                              | Processes share nothing by accident, so they share nothing for free: data crosses between them only where the program arranges it                                 |
| OS thread                                                                                                       | A flow of control inside a process. Whatever one thread can address, every thread in the process can[^posix-defs] | Sharing is free and so are races. Each thread takes system resources, and a process runs out of those at a far smaller count than it would of goroutines[^go-faq] |
| User-level thread                                                                                               | A function the language runtime multiplexes onto a set of OS threads: a coroutine, a goroutine[^go-faq]           | A few kilobytes of stack to start, so hundreds of thousands fit in one address space[^go-faq]. They still share memory, and still race                            |
| [Event loop](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md#the-event-loop) | One thread that runs callbacks one after another, with a small worker pool for expensive tasks[^node]             | A callback runs without interruption, so it needs no lock for the loop's own data. A slow callback stalls every other client[^node]                               |

### Races and the critical section

A _data race_ has a precise definition[^rust-races]:

- two threads access the same memory location concurrently
- at least one access is a write
- at least one access is unsynchronized

Go's memory model defines it in the same terms and allows an implementation to
halt a program that has one[^go-mem].

A _race condition_ is broader: any outcome that depends on the order in which
threads happen to run. The two are separate: safe Rust guarantees the absence of
data races and, as its documentation says, does not prevent race
conditions[^rust-races]. `if seats > 0 { seats-- }` shows why. Even if each
access is safe on its own, two threads can still both pass the check before
either decrements.

You cure both the same way. Find the _critical section_, which is the stretch of
code that must appear to every other thread as a single step. Then keep a second
thread out of it. The primitives differ in how they do that.

```figure
name: lost-increment
alt:
  Two threads, A and B, each add one to a shared counter twice, taking turns one
  operation at a time. With no protection the counter ends at 2 instead of 4.
  With a mutex or a compare-and-swap loop it ends at 4.
guide:
  - "**Each row is a thread** and each column is one step of the schedule. The
    letter is the operation: R read, W write, L lock, U unlock, C
    compare-and-swap. Dim letters have not run yet."
  - "**The middle row, n,** is the counter after each step, in bold on the
    steps that changed it."
  - "**A filled cell** is a write that overwrote the other thread's increment:
    its value was computed from a read that had gone stale."
  - "**A dashed cell** was refused: a lock request that found the lock taken, or
    a compare-and-swap that found the counter changed."
  - "Step through with no protection as far as the first filled cell. Then
    switch protection and watch where each guard stops the same interleaving.
    The mutex stops it before B reads, compare-and-swap just as B tries to
    write."
```

_Figure: The same turn-taking schedule loses two increments unprotected and none
under either guard. A mutex makes the second thread wait before it reads, while
compare-and-swap lets it read and refuses its stale write._

With no protection, A and B both read 0. A writes 1, and at step 4 B writes 1 as
well. The second round repeats this from 1, so four increments leave the counter
at 2. With compare-and-swap, B is refused at that same step 4 and has to read
again. The run takes 12 steps instead of 8, and the counter ends at 4.

### Mutex

A _mutex_ (mutual exclusion lock) has one owner at a time. A thread locks it
before the critical section and unlocks it after. In Go, that is
`mu.Lock(); hits++; mu.Unlock()` on a `sync.Mutex`. A thread that finds the
mutex locked blocks until it is free[^go-sync].

The mutex guards nothing by itself. It works because every access to `hits`
takes `mu` first. That includes reads, because an unlocked read concurrent with
a write is still a data race[^go-mem].

### Read-write lock and semaphore

A _read-write lock_ admits any number of readers or one writer[^go-sync]. Use it
for data that you read far more often than you change.

A _semaphore_ counts permits. A thread that acquires takes one permit, or waits
when none is left, and a release returns one. Where a mutex admits one thread, a
semaphore admits _N_, which makes it the tool for
[capping concurrent use](../reliability/bulkhead.md#semaphore-or-thread-pool) of
a resource. In Go a buffered channel serves as one, with its capacity as the
limit[^go-mem]. Permits do not protect the data behind them. Ten permits let ten
threads into a connection pool at once, so the pool's list of free connections
still needs a mutex.

### Condition variable

A _condition variable_ lets a thread sleep inside a critical section until
something about the shared state becomes true[^posix-defs]. For example, a queue
is no longer empty, or a pool has a free connection. A wait releases the mutex
and suspends the thread as one atomic step, and it takes the mutex again before
it returns.

Other threads ran in between, so the condition may be false again. Worker 1
finds the queue empty and waits. A producer adds one job and wakes it, but
worker 2 gets the mutex first and takes that job. If worker 1 does not look
again, it takes from an empty queue. That is why the wait sits in a loop,
`for len(queue) == 0 { ready.Wait() }`, never under an `if`[^go-sync].

### Atomic variables and compare-and-swap

An _atomic variable_ makes one operation on one value indivisible: load, store,
add, or swap[^go-atomic]. If you declare the counter as `atomic.Int64`,
`hits.Add(1)` fixes it with no lock.

_Compare-and-swap_ (CAS) is the conditional one. It sets the value to `new` only
if the value still equals `old`, and it reports whether that
happened[^go-atomic]. The pattern is to read, compute, swap, and start over if
someone else got there first[^herlihy]:

```go
var seats atomic.Int64

func reserve() bool {
	for {
		n := seats.Load()
		if n == 0 {
			return false
		}
		if seats.CompareAndSwap(n, n-1) {
			return true
		}
	}
}
```

With one seat left, two threads both load 1. The first swaps 1 for 0 and returns
`true`. The second still expects 1, finds 0, and writes nothing. It goes around
the loop, loads 0, and returns `false`. The plain `if seats > 0 { seats-- }`
could have let both of them in.

An atomic covers one variable. Two variables that must change together are two
steps again, so they need a lock. Go's documentation says these functions
"require great care" and belong to low-level code[^go-atomic].
[Atomic and Commutative Operations](./atomic-operations.md#compare-and-set)
applies the same idea to a database row or a remote key.

### Channels

A _channel_ carries values from one thread to another. Instead of guarding a
variable, give it to one goroutine and have the others send to it: "share memory
by communicating"[^go-faq]. Go's memory model orders a send before the
completion of its receive, so the handoff itself is the
synchronization[^go-mem]. Between processes, the same shape is a
[message queue](../core-concepts/message-queues.md).

```go
func count(add <-chan int, total chan<- int) {
	n := 0 // only this goroutine ever touches n
	for delta := range add {
		n += delta
	}
	total <- n
}
```

### Lock-free and blocking

A lock is _blocking_: if something delays its holder, everyone who waits for it
is delayed too. An algorithm is _lock-free_ if some thread always makes progress
however the others are delayed. It is _wait-free_ if every thread
does[^herlihy]. The `reserve` loop is lock-free, because a swap fails only when
another thread's swap succeeded.

The difference shows when the scheduler pauses a thread for a second. If that
thread holds a mutex, every other buyer waits out the second. If it stops
between the load and the swap in `reserve`, the others keep selling, and only
its own swap may fail later. Lock-free is a progress guarantee, not a speed
claim, and it still allows one unlucky thread to starve in principle[^herlihy].

## Trade-offs

Every primitive buys correctness with waiting or with care.

| Primitive          | Fits                                               | Costs                                                                                              |
| ------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Mutex              | Any invariant, over one variable or several        | Waiters queue behind the holder, plus every hazard under [Failure modes](#failure-modes)           |
| Read-write lock    | Read-mostly data whose reads take a while          | More bookkeeping than a mutex: no gain when writes are frequent or reads are short[^java-rwlock]   |
| Semaphore          | At most _N_ users of a pool or a downstream call   | It limits a count, and the data still needs its own guard                                          |
| Condition variable | Waiting for state to change                        | Needs its mutex and its loop. Go's documentation suggests a channel for the simple cases[^go-sync] |
| Atomic, CAS        | One value: a counter, a flag, a pointer            | Does not compose across variables, and retries under contention                                    |
| Channel            | Handing work or ownership from one task to another | A handoff between threads on every operation, which can cost more than the work it guards[^go-faq] |

Four rules keep the cost down:

1. **Share less.** Data that one thread owns, or that never changes once built,
   needs no primitive at all.
2. **Hold locks briefly.** A lock held across a network call makes every waiter
   pay for it, and the [worked example](#worked-example) puts a number on that.
3. **One lock order.** A deadlock needs a circular chain of waiters. If every
   thread takes locks in the same global order, no circle can form[^coffman].
4. **Prefer higher-level constructs**, such as a concurrent queue, a worker
   pool, or a channel. Go's `sync` package calls most of its own types tools for
   low-level library routines[^go-sync].

## Failure modes

- **Deadlock.** Two threads each hold a lock and wait for the other's, so
  neither can ever proceed[^coffman]. Lock ordering prevents it. Databases
  instead detect it and abort one side (see
  [Locks and Deadlocks](./locks-and-deadlocks.md#detection-and-prevention)).
- **Starvation.** A thread never gets its turn because others keep getting in
  first. A steady stream of readers could shut a writer out. For that reason,
  Go's read-write lock blocks new readers once a writer is waiting[^go-sync].
- **Priority inversion.** A high-priority thread that did not choose to wait is
  not running, while a lower-priority one is. The cause is often contention for
  a shared resource, such as a lock[^posix-defs].
- **Contention.** Many threads that want one lock pass through it one at a time,
  so added cores add waiting instead of throughput. A program that spends more
  time synchronizing than computing can get slower with more CPUs[^go-faq].

## In practice

- **Go**'s toolchain includes a race detector (`go build -race`) that reports
  the data races it sees while the program runs. By default the program goes on
  after a report. With `GORACE="halt_on_error=1"` it exits at the first
  one[^go-race].
- **Java** ships the read-write lock as a library interface. Its documentation
  says only
  [profiling](../../software-engineering/runtime-and-performance/profiling.md#time-spent-waiting)
  shows whether it helps[^java-rwlock].

## Worked example

**The situation.** A ticket service runs as one process with 8 worker threads
and keeps each event's free seats in memory. A sale checks for a free seat,
takes it, and charges the card through a payment provider. The provider takes
200 ms per charge. These are givens of the exercise, not measurements of a real
system. The goal is to never sell a seat twice and never let one sale hold up
the others.

**Step 1 — Find the race.** The first version reads the count and, if it is
above zero, writes back one less. With one seat left and two threads there are 6
orders for their two reads and two writes. In 4 of them both threads read 1 and
both sell. With three threads, two or all three sell in 72 orders out of 90
(`scripts/experiments/concurrency-primitives.ts`). The count ends at 0 every
time, so the stored state looks right.

**Step 2 — Rule out the easy fix.** Suppose you make the count atomic, with an
atomic load and then an atomic add of −1. That removes the data race and nothing
else. The check and the decrement are still two steps. So the same 4 orders of 6
sell the seat twice and now leave the count at −1.

**Step 3 — Choose the primitive.** The `reserve` loop above fixes the count, and
the script finds no order that sells the seat twice. But a sale must also record
who holds the seat, and the count and that record have to agree. Two pieces of
state that change together call for a mutex, one per event, that guards both.
Under it only two orders remain: one thread first, or the other.

**Step 4 — Hold it briefly.** If the lock covers the charge, each sale holds it
for the full 200 ms of the call. An event then sells at most 1 s ÷ 0.2 s = 5
seats a second however many threads wait. So the sale splits in three:

- reserve under the lock
- charge with no lock held
- lock again to confirm or to release the seat

The 8 threads now charge in parallel, and the ceiling becomes 8 ÷ 0.2 s = 40
sales a second. The number of threads sets that ceiling, not the lock.

```mermaid
sequenceDiagram
    accTitle: A sale that never holds the lock during the charge
    accDescr: The worker locks the event only to reserve a seat and again to confirm or release it. The 200 ms card charge happens between the two, with no lock held.
    participant W as Worker
    participant E as Event
    participant P as Payments
    W->>E: lock, reserve, unlock
    W->>P: charge card
    Note over E: no lock held
    P-->>W: paid or declined
    W->>E: lock, confirm or release, unlock
```

_Figure: The worker holds the lock for two short in-memory updates and never
across the slow call between them._

**Step 5 — Check a hazard.** An exchange moves a buyer between two events and
needs both locks. One thread moving A to B and another moving B to A can each
take their first lock and wait forever for the second. So the rule is to always
lock the event with the smaller ID first.

**The result.** There is one mutex per event, held only for in-memory work and
taken in ID order. No order of execution sells a seat twice, and the lock no
longer caps sales at 5 a second.

It did not solve the second server. The mutex lives in one process's memory, so
the count has to move to a shared store and change there. There are three ways:

- an [atomic conditional write](./atomic-operations.md#atomic-operations)
- a [transaction](../core-concepts/transactions.md)
- a
  [lease](../distributed-coordination/leases-and-fencing.md#from-lock-to-lease),
  which is a lock that spans machines

## In an interview

**Bring it up when** a design keeps mutable state in a server's memory, such as
a counter, a cache, a pool, or a rate limiter. Bring it up also when the
interviewer asks what happens if two requests arrive at the same moment.

**Say it in one breath:** "That check-then-update is a critical section, so I'll
guard it with a mutex per key, hold it only for the in-memory change, and never
across the network call."

**Then name the cost you are accepting:** the lock serializes work on that key,
and it exists in one process only. With more than one instance, the guard has to
move into the database or a lease.

**Expect these follow-ups:**

- Could a compare-and-swap replace the lock? When does that stop working?
- One operation needs two locks. How do you avoid a deadlock?
- The service now runs on three machines. What replaces the mutex?

## Self-check

<details>
<summary>Two threads each increment a plain shared counter three times. Can it end at 2?</summary>

Yes. A reads 0. B completes two increments. A writes 1, wiping them out. B reads
1 for its third increment. A completes its other two increments. B writes 2. The
experiment script finds 8 such orders among 924: a thread's read and its write
can bracket almost everything the other thread does.

</details>

<details>
<summary>Every access to a shared variable is an atomic load or an atomic add. Can the program still have a race?</summary>

It has no data race and can still have a race condition. Atomics make each
operation indivisible, but not a sequence of operations, so another thread can
run between a check and the update that follows it. The pair needs one guard, a
compare-and-swap loop or a mutex.

</details>

<details>
<summary>Why does a wait on a condition variable sit in a loop?</summary>

Waiting releases the mutex, so other threads run before the waiter gets it back.
One of them may have consumed the item the waiter was woken for. Only a recheck
under the mutex shows whether the condition holds now.

</details>

<details>
<summary>What does "lock-free" promise, and what does it leave out?</summary>

It promises that some thread always makes progress, however the others are
delayed. It does not promise that every thread does, which is wait-free. It does
not promise speed either, because under heavy contention a compare-and-swap loop
spends its time retrying.

</details>

## Related

- [Transactions](../core-concepts/transactions.md) — the same races inside a
  database, and the isolation levels that decide which ones it stops.
- [Atomic and Commutative Operations](./atomic-operations.md) — increments and
  compare-and-set done by a database or across a network.
- [Locks and Deadlocks](./locks-and-deadlocks.md) — the locks a database takes,
  their modes, and how it detects a deadlock.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — what
  replaces a mutex when the threads are on different machines.

## Sources

[^gerrand]:
    Gerrand. "Concurrency is not parallelism." The Go Blog, 2013.
    <https://go.dev/blog/waza-talk>

[^go-faq]: Go. "Frequently Asked Questions (FAQ)." <https://go.dev/doc/faq>

[^go-mem]:
    Go. "The Go Memory Model." Version of June 6, 2022. <https://go.dev/ref/mem>

[^go-race]:
    Go. "Data Race Detector." Go documentation.
    <https://go.dev/doc/articles/race_detector>

[^go-sync]:
    Go. "Package sync." Standard library documentation.
    <https://pkg.go.dev/sync>

[^go-atomic]:
    Go. "Package sync/atomic." Standard library documentation.
    <https://pkg.go.dev/sync/atomic>

[^rust-races]:
    Rust. "Data Races and Race Conditions." The Rustonomicon.
    <https://doc.rust-lang.org/nomicon/races.html>

[^posix-defs]:
    IEEE and The Open Group. "Definitions." POSIX.1-2024 Base Specifications.
    <https://pubs.opengroup.org/onlinepubs/9799919799/basedefs/V1_chap03.html>

[^java-rwlock]:
    Oracle. "Interface ReadWriteLock." Java SE 21 API Specification.
    <https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/locks/ReadWriteLock.html>

[^node]:
    Node.js. "Don't Block the Event Loop (or the Worker Pool)." Guide.
    <https://nodejs.org/learn/asynchronous-work/dont-block-the-event-loop>

[^herlihy]:
    Herlihy, Luchangco, Moir. "Obstruction-Free Synchronization: Double-Ended
    Queues as an Example." ICDCS 2003.
    <https://cs.brown.edu/people/mph/HerlihyLM03/main.pdf>

[^coffman]:
    Coffman, Elphick, Shoshani. "System Deadlocks." ACM Computing Surveys, 1971.
    <https://doi.org/10.1145/356586.356588>
