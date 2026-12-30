---
title: sync, atomics and the memory model
summary:
  Why a counter loses updates when goroutines share it, what "happens before"
  means, and which lock, atomic, or helper to use when they have to share.
type: open
status: reviewed
tags: [go, concurrency, synchronization]
last-verified: 2026-12-30
chapter: 9
terms:
  data race: "#six-missing-positions"
  race detector: "#let-the-race-detector-look"
  happens before: "#before-without-a-clock"
  memory model: "#before-without-a-clock"
  mutex: "#a-lock-and-the-things-it-guards"
  critical section: "#hold-it-for-memory-never-for-the-network"
  race condition: "#no-data-race-and-two-couriers"
  atomic operation: "#when-its-only-a-number"
  sync.WaitGroup: "#waiting-for-everybody"
  sync.OnceValue: "#do-it-once"
  singleflight: "#one-answer-for-300-customers"
  sync.RWMutex: "#many-readers"
  false sharing: "#neighbors-on-a-cache-line"
  sync.Pool: "#syncpool"
---

# sync, atomics and the memory model

## TL;DR

- Two goroutines that use one variable at the same time have a data race, if one
  of them writes and no lock, channel, or atomic keeps them apart. Run your
  tests with `-race`, and let some of them really do things at the same time.
- A goroutine is only sure to see another's work if something connects the two:
  a channel, a lock, a `Wait`, or an atomic. The clock doesn't count.
- Start with a `sync.Mutex` next to the fields it guards. Hold it for work in
  memory, never for the network.
- Checking and acting must happen under one lock. Two locked calls in a row can
  still give one order to two couriers.
- For a single number or pointer, use the types in `sync/atomic`. You no longer
  need a library for that.

## Six missing positions

Every courier's phone puts a number on each position it sends. Shortly after
midnight a check adds up the last number from each phone, and compares the total
with what the server counted. (The server writes its count down when it stops,
so a deploy loses nothing.) One night in late November the check woke Kofi, who
was on call. The phones had sent 1,146,310 positions, and the server had
received 1,146,304.

Six out of a million is nothing, and it had been nothing for two weeks, so
everybody had a theory. Marit is in charge of the couriers, and hers was the
tunnel under the river. After that it was Wim Dekker's phone, which she had
replaced. Then she had the replacement replaced. Wim got quite good at moving
his contacts.

The count is made in the tracking code, which Kofi had written himself. The
positions themselves go into a map behind a lock. The counter sits one line
above the lock, because it's only a counter:

```go
type tracker struct{ received int }

func (t *tracker) report() { t.received++ }
```

There is a test. It calls `report` a thousand times, checks that `received` is
1000, and passes. But it makes those calls one after another. A real server
handles each connection on a goroutine of its own.[^serve] When four couriers
come out of the tunnel together, their phones send everything they saved up, and
four goroutines arrive at that line at once.

[`lost`](./code/lessons/memory/lost/main.go) stages the meeting:

```go
var t tracker
var wg sync.WaitGroup
for range 4 {
	wg.Go(func() {
		for range 100_000 {
			t.report()
		}
	})
}
wg.Wait()
fmt.Println("sent 400000, received", t.received)
```

The `WaitGroup` is the one from [chapter 8](./goroutines-channels-select.md),
and its `Go` method is from Go 1.25. We ran the program three times:

```text
sent 400000, received 142447
sent 400000, received 107503
sent 400000, received 133811
```

This program does nothing except collide, so it loses more than half. Real
couriers collide now and then, which is how you lose six a day and blame a
tunnel.

The line `t.received++` looks like one step. The processor needs three: read the
number, add one, write it back. Wim's goroutine and that of Aya, another
courier, can both read before either has written.

```mermaid
sequenceDiagram
  accTitle: How one position disappears
  accDescr: Two goroutines both read 41 from memory, both add one, and both write 42, so two reports raise the count by one.
  participant W as Wim's goroutine
  participant M as received
  participant A as Aya's goroutine
  M->>W: read 41
  M->>A: read 41
  W->>M: write 42
  A->>M: write 42
```

_Figure: Two positions came in, and the count went up by one._

In Node, `received++` would have been fine, for the reason in chapter 8. In Go,
two goroutines can be in the middle of the same line on two cores, and nothing
in that line tells you.

The name for this is a _data race_. One goroutine writes to a place in memory
while another reads or writes the same place.[^mem] There's one exception, for
atomic operations, and they come later in this chapter.

## Let the race detector look

You could stare at the code until you see it. Go also ships a tool that watches
a running program and reports data races. Add `-race`:

```sh
$ go run -race -trimpath -tags broken ./memory/lost
```

```text
==================
WARNING: DATA RACE
Read at 0x00c00012e018 by goroutine 8:
  main.(*tracker).report()
      example.com/lessons/memory/lost/main.go:13 +0x40
  main.main.func1()
      example.com/lessons/memory/lost/main.go:21 +0x3c

Previous write at 0x00c00012e018 by goroutine 7:
  main.(*tracker).report()
      example.com/lessons/memory/lost/main.go:13 +0x50
  main.main.func1()
      example.com/lessons/memory/lost/main.go:21 +0x3c
...
Found 2 data race(s)
exit status 66
```

Read it as two witness statements. The addresses are the same, so both
goroutines touched the same variable. The first line under each heading is where
it happened, and here both say `main.go:13`, the line with the `++`.

The part we cut says where each goroutine was started. After a plain `go` that
is a line of yours. After `wg.Go` it is a line in `waitgroup.go`, so look at the
second frame above instead. Here it says `main.go:21`, inside the function that
we gave to `wg.Go`.

The detector doesn't stop the program at the first race. It reports, carries on,
and exits with status 66 at the end.[^race] A test that races is marked as
failed.

It sees only what happens while it's watching, so a race on a path that never
ran goes unreported.[^race] The old test passes with `-race` too, because one
goroutine can't race with itself. The test we needed calls `Report` from
several:

```go
func TestReportAtOnce(t *testing.T) {
	var tr Tracker
	var wg sync.WaitGroup
	for courier := range 4 {
		wg.Go(func() {
			for range 1000 {
				tr.Report(courier, Position{})
			}
		})
	}
	wg.Wait()
	if got := tr.Received(); got != 4000 {
		t.Errorf("received %d, want 4000", got)
	}
}
```

Write one like this for every type that says it is safe for concurrent use. Then
run all tests with `-race` in CI, on an image that has a C compiler, because on
Linux the detector needs one.[^race] For a typical program the documentation
puts the price at 2 to 20 times the running time and 5 to 10 times the
memory.[^race] That is fine for tests and too much for every production server.
If you're hunting a race that only real traffic finds, the Go blog suggests
building one server out of the pool with `-race`.[^raceblog]

## Before, without a clock

Ask someone which of two lines ran first, and they'll add a log statement with
the time in it. For two goroutines that answers the wrong question. The one that
counts is whether the second goroutine is _certain to see_ what the first one
did. It can be uncertain long after the clock says it's over.

Within one goroutine you never notice. Your code behaves as if its lines ran
from top to bottom. Behind that appearance the compiler moves instructions
around. A processor core can hold on to its writes for a while before the others
see them, or show them in another order.[^hwmm] They only do this where the
goroutine itself can't tell the difference. Another goroutine can.

### The bell

Selma's kitchen has the same problem. She puts two pides in a bag, adds the
kunefe, and rings a bell. Wim waits outside. When he hears the bell he knows
that everything she did before ringing it is in the bag, the kunefe included.
What time it is has nothing to do with it.

Suppose there's no bell and Wim looks through the window now and then. He sees a
bag on the counter. Is the kunefe in it? He can't know. Maybe she was closing
the bag, and maybe she went to look for a spoon.

Go's _memory model_ is the document that says what counts as a bell. The
relation it defines is called _happens before_, and there are three ways to get
it:[^mem]

1. Within one goroutine, an earlier step happens before a later one.
2. Certain operations come in pairs that connect two goroutines. Closing a
   channel happens before a receive that notices it is closed.
3. It chains. If A happens before B, and B before C, then A happens before C.

If neither of two operations happens before the other, they are concurrent,
whatever your log says. Suppose they are also on the same variable, one of them
writes, and they aren't both atomic. That's the data race from before, now with
a proper definition.

Here is the bell in code. One goroutine loads the zones of the city, and another
waits for them:

```go
var zones []string
ready := make(chan struct{})
go func() {
	zones = []string{"north", "harbor"}
	close(ready)
}()
<-ready
fmt.Println(zones) // [north harbor]
```

Nothing is sent through the channel. It carries no zones. Yet the last line is
sure to print them, and you can follow the chain with a finger:

```mermaid
flowchart LR
  accTitle: A chain of happens before
  accDescr: Setting zones happens before close, close happens before the receive that sees it, and the receive happens before printing, so setting happens before printing.
  A["zones = ..."] -->|next line| B["close(ready)"]
  B -->|the bell| C["<-ready"]
  C -->|next line| D["Println(zones)"]
```

_Figure: Only the middle arrow crosses between goroutines, and it brings along
everything that came before it._

That is what people miss about channels and locks. They hand over all the writes
that came earlier, to any variable, and not only the value you can see.

### Looking through the window

The version without a bell uses a `bool`, and most of us have written it:

```go
func load() {
	time.Sleep(10 * time.Millisecond)
	zones = []string{"north", "harbor"}
	ready = true
}

func main() {
	go load()
	for !ready {
	}
	fmt.Println(zones)
}
```

We ran [it](./code/lessons/memory/flag/main.go), hoping for a disaster to print
here. It says `[north harbor]`. It works on this Mac, with this compiler, today.

The memory model promises neither half of that. The loop may never notice that
`ready` changed, and is allowed to run forever. And if it does notice, `zones`
may still look empty, because seeing one write says nothing about the write
before it.[^mem] With `-race` the same program prints the right answer and four
reports.

Those reports aren't pedantry. Go limits the damage of a race more than C does:
a read of one machine word gives you a value that somebody really wrote. A
slice, a string, or an interface is more than one word. A racing read may
combine the pointer of one with the length of another, and the document's words
for the result are "arbitrary memory corruption".[^mem]

### The pairs

These are the connections you'll use, all from the memory model and the
documentation of `sync`.[^mem][^sync]

| This                                 | happens before                      |
| ------------------------------------ | ----------------------------------- |
| `go f()`                             | `f` begins                          |
| A send on a channel                  | the receive of that value completes |
| `close(ch)`                          | a receive that finds `ch` closed    |
| A receive from an unbuffered channel | the matching send completes         |
| `mu.Unlock()`                        | any later `mu.Lock()` returns       |
| The end of a function in `wg.Go`     | the `wg.Wait()` it unblocks returns |
| The end of `f` in `once.Do(f)`       | any call of `once.Do(f)` returns    |
| An atomic write                      | an atomic read that sees its effect |

One line is missing on purpose. The end of a goroutine happens before nothing at
all. If you need to know that it is done, it has to tell you.

You don't have to memorize the table. The document opens with advice of its own:
if you must read the rest to understand your program, you are being too clever.
Then it adds "Don't be clever."[^mem] Use a channel or a lock, and the chain is
there without your drawing it.

## A lock and the things it guards

A _mutex_ is a lock that one goroutine can hold at a time. The others wait. Here
is the tracker with the counter on the right side of the lock:

```go
// Tracker knows where every courier was last seen. It is safe for concurrent
// use, and its zero value is ready.
type Tracker struct {
	mu       sync.Mutex // guards the fields below
	received int
	last     map[int]Position
}

// Report stores the position of a courier.
func (t *Tracker) Report(courier int, p Position) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.last == nil {
		t.last = make(map[int]Position)
	}
	t.received++
	t.last[courier] = p
}
```

Four goroutines with 100,000 reports each now make 400,000, every time. The
midnight check has been quiet since. Marit still suspects the tunnel.

A mutex guards nothing by itself. It doesn't know about `received`, and the
compiler won't complain if you forget it. The connection exists in the comment
and in your discipline, so make both easy. Put the mutex directly above the
fields it guards, say so, and leave fields that never change above it.

The zero value is an unlocked mutex, so there is no constructor to call, and
hardly ever a reason for a `*sync.Mutex`.[^uber-mutex]

Reading needs the lock as well. A `Received` that just returns the number is a
data race with `Report`, and you now know what that means:

```go
func (t *Tracker) Received() int {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.received
}
```

Use `defer`. It covers every `return` that somebody adds later, and it covers a
panic. Unlock by hand only where a profile shows that the lock is held too long.

### Hold it for memory, never for the network

The code between `Lock` and `Unlock` is the _critical section_, and everybody
else is standing outside it. Dispatch writes the last positions to Postgres now
and then, and the first draft was short:

```go
func (t *Tracker) SaveSlowly(ctx context.Context, s Store) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	return s.Write(ctx, t.last)
}
```

It's correct. It also ties the tracker to the database. On an evening when
Postgres takes two seconds to answer, no courier can report a position for two
seconds. Copy what you need, unlock, and then be as slow as you like:

```go
// Snapshot returns a copy of all positions, which the caller may keep.
func (t *Tracker) Snapshot() map[int]Position {
	t.mu.Lock()
	defer t.mu.Unlock()
	return maps.Clone(t.last)
}

// Save writes the last positions to s.
func (t *Tracker) Save(ctx context.Context, s Store) error {
	if err := s.Write(ctx, t.Snapshot()); err != nil {
		return fmt.Errorf("saving positions: %w", err)
	}
	return nil
}
```

The copy matters. Returning `t.last` itself would hand out the map and keep the
lock, and the caller would read it with no protection at all.

The same goes for sending on a channel, writing to a customer's connection, and
calling a function that someone else passed in. You don't know how long they
take. You also don't know whether they come back for the same lock.

### A mutex doesn't know you

If `Report` called `t.Received()`, it would wait for a lock that it's holding
itself, forever. In some languages a thread may take its own lock a second time.
A Go mutex isn't associated with a goroutine, so it can't recognize you.[^sync]

The convention is to let exported methods lock and unexported ones assume the
lock is held. Give the latter a name that says so, like `addLocked`.

There is a `TryLock` (Go 1.18), which gives up instead of waiting. Its own
documentation says that correct uses exist but are rare.[^sync]

### Don't embed it, don't copy it

Embedding saves three characters at each call, and publishes your lock:

```go
type Board struct {
	sync.Mutex // now everybody can call board.Lock()
	courier map[int]string
}
```

`Lock` and `Unlock` become methods of `Board`. Any package can call them, and
one day one will. Uber's style guide forbids it even for unexported types, and
we agree.[^uber-mutex] Name the field `mu`.

Copying is quieter. A mutex is a small struct, and copying a struct copies the
lock with it. Then two goroutines each hold their own and feel safe. It takes
nothing more than a value receiver, or a `range`:

```go
func (z zone) Take() { // z is a copy, and so is z.mu
	z.mu.Lock()
	defer z.mu.Unlock()
	z.free--
}
```

`go vet` finds these. Add `-tags broken` to try it on
[`copied`](./code/lessons/memory/copied/copied.go):

```text
...copied.go:13:9: Take passes lock by value: ...copied.zone contains sync.Mutex
...copied.go:21:9: range var z copies lock: ...copied.zone contains sync.Mutex
```

`go test` runs only a part of vet, and this check isn't in that part.[^gotest]
So run `go vet ./...` in CI as a step of its own. A type with a mutex in it gets
pointer receivers, always, and lives in a `[]*zone` or is visited by index.

## No data race, and two couriers

One Sunday evening in November two couriers stood in front of Quiet Table 1644,
and Selma, who owns the place, had one bag. Wim's phone said the order was his.
So did Aya's.

[Chapter 8](./goroutines-channels-select.md) gave one order to two couriers with
a data race, and the detector found it. This code has none. The board that
remembers who has which order has a mutex, and every method locks it. The race
detector is happy, and so was the reviewer. This is what the handler did,
written out for the two of them:

```go
wimSees := board.Taken(1047655) // Wim taps "accept"
ayaSees := board.Taken(1047655) // so does Aya, a moment later
if !wimSees {
	board.Assign(1047655, "Wim")
	fmt.Println("Wim, the order is yours")
}
if !ayaSees {
	board.Assign(1047655, "Aya")
	fmt.Println("Aya, the order is yours")
}
```

```text
Wim, the order is yours
Aya, the order is yours
```

There isn't even a second goroutine here. We only wrote the steps down in an
unlucky order, and that's all it takes. Each call was protected. The gap between
them wasn't, and the answer from `Taken` was out of date by the time somebody
acted on it.

This is a _race condition_: the result depends on who gets there first. A data
race is about memory, and a tool can find it. A race condition is about meaning.
No tool knows that an order should go to one courier, so `-race` has nothing to
say.

The cure is to check and act under one lock, in one method:

```go
// Accept gives the order to name if nobody has it, and reports whether it did.
func (b *Board) Accept(order int, name string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.courier[order] != "" {
		return false
	}
	b.courier[order] = name
	return true
}
```

Then delete `Taken` and `Assign`, or somebody will combine them again. A type
that is safe for concurrent use should offer whole decisions. When you see a
method that answers a question and another that acts on the answer, look for the
gap.

If you run two servers, this mutex protects each from itself and neither from
the other. In December the decision moved into the database, where two servers
can share it ([chapter 18](./databases.md)).

## Two locks and a silent server

Tomasz, the dispatcher on the evening shift, can move an order from one courier
to another. Each courier's bag has its own mutex, and `move` locks both:

```go
func move(order int, from, to *bag) {
	from.mu.Lock()
	defer from.mu.Unlock()
	time.Sleep(10 * time.Millisecond) // the other goroutine gets its first lock
	to.mu.Lock()
	defer to.mu.Unlock()
	to.orders = append(to.orders, order)
}
```

One evening he moves an order from Wim to Aya while a colleague moves another
from Aya to Wim. The `Sleep` in [`stuck`](./code/lessons/memory/stuck/main.go)
makes the bad timing certain:

```mermaid
flowchart LR
  accTitle: Two goroutines that wait for each other
  accDescr: The goroutine moving 1047659 holds Wim's lock and waits for Aya's. The goroutine moving 1047662 holds Aya's lock and waits for Wim's.
  G1[move 1047659] -->|waits for| A[Aya's lock]
  A -->|held by| G2[move 1047662]
  G2 -->|waits for| W[Wim's lock]
  W -->|held by| G1
```

_Figure: Follow the arrows and you never leave, which is exactly how the two
goroutines feel._

```text
fatal error: all goroutines are asleep - deadlock!
...
goroutine 5 [sync.Mutex.Lock]:
...
main.move(0xffc6b, 0x0?, 0x5dec28b9e0c0)
	example.com/lessons/memory/stuck/main.go:21 +0x104
...
goroutine 6 [sync.Mutex.Lock]:
...
main.move(0xffc6e, 0x0?, 0x5dec28b9e0a0)
	example.com/lessons/memory/stuck/main.go:21 +0x104
```

This is [chapter 8](./goroutines-channels-select.md)'s deadlock again, this time
as a circle. Both goroutines wait in `sync.Mutex.Lock`, and the first line
that's ours is line 21 both times, the second lock. (`0xffc6b` is 1047659 in
hexadecimal. The runtime doesn't know that it's somebody's dinner.)

A server gives you silence instead, as chapter 8 explains. We added a listener
to this program, and it sat there. Requests that touch the two bags hang, more
of them pile up, and everything else looks healthy. Send it `kill -QUIT`, and
search for `sync.Mutex.Lock`. The `goroutine` profile shows the same stacks and
lets the process live ([chapter 27](./profiling-and-performance.md)). The leak
profile from chapter 8 can miss this one, because the server can still reach
both bags.[^go127]

### Pick an order and keep it

A circle can't form if everybody takes the locks in the same order. Couriers
have numbers, so the lower number goes first:

```go
// Move takes an order out of one bag and puts it into another.
func Move(order int, from, to *Bag) bool {
	if from == to {
		return false
	}
	first, second := from, to
	if to.courier < from.courier {
		first, second = to, from
	}
	first.mu.Lock()
	defer first.mu.Unlock()
	second.mu.Lock()
	defer second.mu.Unlock()

	i := slices.Index(from.orders, order)
	if i < 0 {
		return false
	}
	from.orders = slices.Delete(from.orders, i, i+1)
	to.orders = append(to.orders, order)
	return true
}
```

Aya is courier 208 and Wim is 212, so both moves now start with Aya's lock.
Whoever comes second waits there without holding anything. The first can take
Wim's lock, finish, and release both. This lasts only as long as every function
that takes two bags keeps to the same order.

The first `if` isn't decoration. Move an order from Wim to Wim, and the function
would wait for its own lock.

Better still, don't have two. One mutex around all the bags would have made this
section unnecessary, and a city's worth of couriers won't wear it out. Split a
lock when a profile shows goroutines queuing for it (chapter 27), and expect to
pay for the split in sections like this one.

## When it's only a number

Ruben works in customer support. When customers complain that the map is frozen,
he wants to know how many people are watching it. That's one number, which goes
up when a customer connects and down when they leave. An _atomic operation_
reads or changes one value in a single step that no other goroutine can get into
the middle of:

```go
var live atomic.Int64
live.Add(1)
live.Add(-1)
n := live.Load()
```

`sync/atomic` has had these typed values since Go 1.19: `Bool`, `Int32`,
`Int64`, `Uint32`, `Uint64`, `Uintptr`, and `Pointer[T]`.[^go119] Their zero
value is ready to use. An atomic write that another goroutine reads is also a
bell, so everything before the write comes along.

### Why nobody needs go.uber.org/atomic now

Before 1.19 you counted with functions that worked on ordinary variables. The
only type in the package was `atomic.Value`, which holds an `any`:

```go
type hub struct {
	live int64 // atomic
}

func (h *hub) join()       { atomic.AddInt64(&h.live, 1) }
func (h *hub) empty() bool { return h.live == 0 } // data race
```

The word "atomic" in that comment is the whole safety system. `empty` forgot it.
The compiler accepts this, and when we tried them, `go vet` and staticcheck had
nothing to say about it either.

Uber's `go.uber.org/atomic` solved this years earlier with types that hide the
number, and Uber's style guide still tells you to use it.[^uber-atomic] The
advice was good, and it's dated. With the standard type, `h.live == 0` no longer
compiles:

```text
invalid operation: h.live == 0 (mismatched types atomic.Int64 and untyped int)
```

Uber's package still offers types that Go doesn't, such as `Duration`, `Time`,
`String`, and `Float64`. Its latest release, v1.12.0, is from September
2026.[^uber-lib] So if it's already in your project, nothing is on fire. In new
code leave it out. A duration fits in an `atomic.Int64`, and a string in an
`atomic.Pointer[string]`. For a float, use a mutex.

For the old functions there's a tool. `go fix` can rewrite them since Go
1.27:[^go127]

```sh
$ go fix -diff -tags broken ./memory/oldatomic
```

```diff
 type hub struct {
-	live int64 // atomic
+	live atomic.Int64 // atomic
 }

-func (h *hub) join()        { atomic.AddInt64(&h.live, 1) }
-func (h *hub) leave()       { atomic.AddInt64(&h.live, -1) }
-func (h *hub) count() int64 { return atomic.LoadInt64(&h.live) }
+func (h *hub) join()        { h.live.Add(1) }
+func (h *hub) leave()       { h.live.Add(-1) }
+func (h *hub) count() int64 { return h.live.Load() }
```

It kept the comment. When a plain access like the one in `empty` is mixed in, it
offered us no change, so search for those yourself.

### A table that changes at rush hour

For each zone we store how far to look for a courier, in meters. Every offer
reads that table, and Tomasz changes it perhaps twice an evening. An
`atomic.Pointer` lets readers look without a lock, as long as nobody ever
changes a table that has been published:

```go
// Radius says how far to look for a courier, in meters, for each zone.
type Radius struct {
	current atomic.Pointer[map[string]int]
}

// In returns the radius for a zone.
func (r *Radius) In(zone string) int { return (*r.current.Load())[zone] }

// Replace installs a new table, which must not change afterwards.
func (r *Radius) Replace(table map[string]int) { r.current.Store(&table) }
```

To change one zone, clone the table, change the clone, and store it. A reader
sees the old table or the new one, and never half of each. Writers get no such
promise. If two dispatchers clone the same table and each change a zone, the
second `Replace` throws away the change of the first. Unlike `Tracker`, a
`Radius` needs a constructor, because before the first `Replace` there is no
table to read. This works well for configuration and badly for the positions. In
the evening they change more than a thousand times a minute, and each change
would clone them all.

### Two atomics are two steps

Every single operation is atomic, and your logic isn't. Suppose we let at most
5,000 customers follow couriers at once. `if live.Load() < 5000 { live.Add(1) }`
is Selma's bag again, with a gap between the question and the act. With 4,999
customers watching, two more can both load 4,999 and both add one. Then there
are 5,001.

`CompareAndSwap` closes it. It stores the new value only if the old one is still
what you thought:

```go
// Reserve takes a slot, and reports false when there is none.
func (s *Slots) Reserve() bool {
	for {
		n := s.used.Load()
		if n >= s.limit {
			return false
		}
		if s.used.CompareAndSwap(n, n+1) {
			return true
		}
	}
}
```

Both customers may still load 4,999, but only one swap finds that number in
place. The other swap fails, the loop looks again, reads 5,000, and returns
false. That's about as much as we'd want to do with atomics by hand. The package
itself warns that it takes great care, and points to channels and `sync` for
ordinary work.[^atomic] As soon as two values have to agree with each other, use
a mutex.

## Waiting for everybody

On Monday morning the payout job starts one goroutine for each of 100 couriers
and prints how many it paid. It was written the old way, with an `Add` and a
`Done`:

```go
for range 100 {
	go func() {
		wg.Add(1)
		defer wg.Done()
		paid.Add(1)
	}()
}
wg.Wait()
fmt.Println("couriers paid:", paid.Load())
```

```text
couriers paid: 95
couriers paid: 93
couriers paid: 76
```

The `Add` is inside the goroutine. When `Wait` looks, some goroutines haven't
started, so nobody has counted them. It waits for those it knows about, and the
rest of the couriers can explain it to their landlords. `paid` is atomic, so the
number itself has no data race, and it's still wrong. The detector does report
the `Add`, which races with the `Wait`.

Since Go 1.25, `go vet` has a check for this:[^go125]

```text
memory/late/main.go:17:10: WaitGroup.Add called from inside new goroutine
```

Use `wg.Go`, and there's nothing to misplace. For the usual old form, `go fix`
has a rewrite called `waitgroupgo`.[^go127]

Results need no lock if every goroutine writes to a place of its own. Here each
one fills one element, and the main goroutine reads them only after `Wait`:

```go
orders := []int{1048211, 1048212, 1048213}
labels := make([]string, len(orders))
var wg sync.WaitGroup
for i, order := range orders {
	wg.Go(func() { labels[i] = fmt.Sprintf("bag for %d", order) })
}
wg.Wait()
```

The elements are different variables, and `Wait` is the bell. Appending to one
slice from all of them would be a race, because every append changes the same
length.

`wg.Go` has no way to return an error, and the function you give it must not
panic.[^sync] When the tasks can fail, which is most of the time, use `errgroup`
from [chapter 10](./context-and-patterns.md).

## Do it once

The zones of the city come from a table in the database, and reading them takes
a second. Not every request needs them, so we'd rather load them on first use,
and only once, even if forty requests arrive together. `sync.OnceValue` (Go
1.21) wraps a function in one that does exactly this:

```go
zones := sync.OnceValue(func() []string {
	fmt.Println("reading the zones")
	return []string{"north", "harbor"}
})
fmt.Println(len(zones()), len(zones()))
```

```text
reading the zones
2 2
```

The first caller does the work. Others who come in the meantime wait for it, and
later ones get the stored value. There's an `OnceFunc` for functions without a
result, and an `OnceValues` for two. All three are built on the older
`sync.Once`, whose `Do` method you'll meet in existing code.

They differ when the function panics. `once.Do` considers the work done, and the
next call returns as if all were well. We called each of them twice with a
function that panics:

```text
recovered: no zones
recovered: <nil>
recovered: no zones
recovered: no zones
```

The second line is `once.Do`. It returned without a panic, and without zones.
The last two lines are `OnceFunc`, which panics again with the same value every
time. Prefer the functions.

`OnceValues` invites you to return a value and an error. Be careful: it
remembers the error, too. If the database is still starting when the first
request comes in, this program will repeat "database is starting" until somebody
restarts it. For work that can fail and is worth another try, keep the value
behind a mutex and store it only on success. Exercise 6 asks for that.

### One answer for 300 customers

It's 18:40, and 300 people open the app to find out whether dinner can wait.
Each app asks how long a delivery in the harbor takes right now. Working that
out means 200 ms of looking at routes. Doing it 300 times is a minute of work
for one answer. A cache would help, if only it weren't empty at that moment.

`singleflight`, from the Go team's `golang.org/x/sync` module, joins equal
questions while the answer is being worked out. The first caller with a key
starts the work. Anybody who comes with the same key before it's finished gets
the same result:[^singleflight]

```go
// For returns the estimate for a zone. Callers who ask for the same zone at the
// same time share one answer.
func (e *Estimates) For(
	ctx context.Context, zone string,
) (time.Duration, error) {
	answer := e.asking.DoChan(zone, func() (any, error) {
		ctx, cancel := context.WithTimeout(
			context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		return e.route(ctx, zone)
	})
	select {
	case <-ctx.Done():
		return 0, fmt.Errorf("estimate for %s: %w", zone, ctx.Err())
	case a := <-answer:
		if a.Err != nil {
			return 0, fmt.Errorf("estimate for %s: %w", zone, a.Err)
		}
		return a.Val.(time.Duration), nil
	}
}
```

`e.asking` is a `singleflight.Group`, whose zero value works. The
[test](./code/libs/flight/flight_test.go) lets 300 callers ask at once and
counts one route.

The first draft used the shorter method, `Do`, and passed `ctx` straight on to
the work. That was the context of whoever asked first. If that customer closed
the app, the work was canceled, and 299 people got an error because of a
stranger. This version detaches the work with `context.WithoutCancel` and gives
it a deadline of its own. The `select` lets each caller leave alone, which `Do`
can't, because it blocks until the work is done.
[Chapter 10](./context-and-patterns.md) explains the pieces.

It has a price. `DoChan` runs the work in a goroutine of its own, and a panic
there ends the whole process. No `recover` in the handler can stop
it.[^singleflight] If `route` might panic, recover inside the function you hand
to `DoChan`.

Everybody also gets the _same_ value. A duration is fine to share. If the result
were a map, you'd be handing one map to 300 goroutines, and you know how that
ends. And it isn't a cache. Once the answer is delivered, the next question
starts new work.

## What four cores do to a lock

A mutex that nobody else wants is almost free. We measured a counter on an Apple
M4 Pro with Go 1.27.5, first with one goroutine, then with four on four cores.
All timings in this chapter come from that machine.

```chart
type: bar
title: Time to add one to a counter
subtitle: All goroutines together, median of 7 runs, on four cores at most
unit: " ns"
labels: ["Mutex", "One atomic", "Four atomics, side by side", "Four atomics, padded"]
series:
  - name: One goroutine
    values: [1.9, 1.6, 1.6, 1.7]
  - name: Four goroutines
    values: [69.7, 10.8, 11.2, 0.4]
source: "`BenchmarkCount` in `code/lessons/memory/bench_test.go`, Go 1.27.5, Apple M4 Pro."
```

_Figure: Four goroutines on one counter are slower than one, unless each has a
counter to itself with room around it._

The times count all goroutines together. If four cores shared the work
perfectly, the second bar would be a quarter of the first. It is 37 times as
long for the mutex, and nearly 7 times for the atomic.

Before you replace every mutex, look at the unit. The bad case costs 70
nanoseconds, in a loop that does nothing but fight over a lock. A handler that
asks Postgres something takes thousands of times longer. Four cores are also
few. On a large server the fight can be worse, and you'd have to measure it
there.

### Many readers

A `sync.RWMutex` lets any number of readers in together, or one writer alone.
It's popular as an obvious improvement for anything that is mostly read. We
compared it on a map of 1,000 couriers, with no writes at all, which is the best
case it will ever get. "Look up" reads one courier. "Nearest" walks through all
of them while it holds the lock:

| Lock       | Look up, 1 goroutine | Look up, 4 | Nearest, 1 | Nearest, 4 |
| ---------- | -------------------- | ---------- | ---------- | ---------- |
| `Mutex`    | 4.7 ns               | 73 ns      | 6.5 µs     | 8.0 µs     |
| `RWMutex`  | 4.6 ns               | 34 ns      | 6.2 µs     | 1.6 µs     |
| `sync.Map` | 10 ns                | 3 ns       |            |            |

For the long read the `RWMutex` does what it promises, and four readers get four
times as much done. The short one is another story. Alone, it's no faster than
the mutex. With four goroutines it takes half as long as the mutex, and still
more than seven times as long as one goroutine needs. The readers don't wait for
each other. But each has to count itself in and out, and that count is one
number on which all cores write. An issue about this has been open since
2016.[^rwmutex]

So use a `Mutex`. Change to an `RWMutex` when a profile shows readers waiting
for each other, and the reads take microseconds. It has a trap of its own: never
call `RLock` while you already hold it, and never call `Lock` to upgrade. A
waiting writer keeps new readers out, so a second `RLock` can wait for the
writer, who waits for you.[^sync]

### Neighbors on a cache line

Look at the third pair of bars again. There, each goroutine has a counter of its
own and never touches the others. It takes as long as sharing one.

Processor cores don't fetch single numbers from memory. They fetch a _cache
line_, 128 bytes on this Mac and 64 on a common Intel or AMD server.[^cpu]
Before a core can write to a line, it has to take that line away from every
other core. Four counters of 8 bytes in an array fit on one line, so the cores
take it from each other all day:

```text Counters side by side on one cache line, and padded to a line each
              one cache line, 128 bytes
             ┌───────┬───────┬───────┬───────┬──────────────────┐
 side by     │ north │harbor │ old   │ south │ (something else) │
 side        │       │       │ town  │       │                  │
             └───────┴───────┴───────┴───────┴──────────────────┘
               core 1  core 2  core 3  core 4   all want this line

             ┌───────┬──────────────────────────────────────────┐
 padded      │ north │ 120 bytes of nothing                     │  core 1
             ├───────┼──────────────────────────────────────────┤
             │harbor │ 120 bytes of nothing                     │  core 2
             └───────┴──────────────────────────────────────────┘
```

_Figure: The counters are separate variables, and the hardware moves them as one
piece._

This is _false sharing_. The program shares nothing, and pays as if it did. The
fourth pair of bars adds a field `_ [120]byte` after each counter. Now every
counter has a line to itself, and four goroutines get four times as much done as
one.

You need this about once in a career, when a profile points at an innocent
counter in the hottest loop you have. `golang.org/x/sys/cpu` has a
`CacheLinePad` type with a safe size for each architecture. Everywhere else,
padding wastes memory and puzzles your colleagues.

> [!NOTE]
> Go 1.28: `sync.Counter` is expected to keep a separate part of the count for
> each processor, and add them up when you ask for the value.[^go128] On the
> release candidate, four goroutines needed about 2 ns per `Add`, against 10 for
> one shared atomic. A single goroutine was slower, with 2.6 ns against 1.7.
> `Value` gives only an approximate sum while others are adding. The
> documentation also says that `Add` isn't a bell: it doesn't bring your other
> writes along.

## The ones you'll rarely need

`sync` has three more types. They show up in other people's code and in
interviews more often than in a service like ours.

### sync.Map

`sync.Map` is a map that's safe for concurrent use. Its documentation tells most
people not to use it, which is a rare quality in documentation. It names two
cases: keys that are written once and read many times, and goroutines that each
work on keys of their own.[^sync] In our table it was by far the fastest with
four goroutines, and the slowest with one. A new implementation in Go 1.24 made
changes to it cheaper as well.[^go124]

You pay in types and in meaning. Keys and values are `any`, there's no `len`,
and `Range` doesn't show the map as it was at one moment. Above all, you can't
keep the map and a second field in step, as `Tracker` does with its count. We'd
use it to remember which reports we've seen, and for little else:

```go
var seen sync.Map
_, before := seen.LoadOrStore("report-9f3", true) // false
_, again := seen.LoadOrStore("report-9f3", true)  // true
```

`LoadOrStore` checks and acts in one step. If you pick `sync.Map`, use the
methods that do, because `Load` followed by `Store` has the usual gap.

### sync.Pool

A `Pool` keeps objects that you're done with, so that the next user doesn't have
to allocate one. The candidates are temporary and large, and made very often. A
buffer for each position we send to a customer looks like one:

```go
// Write sends one position to w.
func (e *Events) Write(w io.Writer, courier int, p Position) error {
	b := e.buffers.Get().(*bytes.Buffer)
	defer e.buffers.Put(b)
	b.Reset() // it still holds somebody else's event
	return write(w, b, courier, p)
}
```

| Buffer      | Time   | Memory | Allocations |
| ----------- | ------ | ------ | ----------- |
| A new one   | 129 ns | 128 B  | 4           |
| From a pool | 118 ns | 16 B   | 2           |

That is about a tenth, on a line that then goes to a phone over a mobile
network. In return there are two new ways to be wrong. Forget the `Reset`, and a
customer gets a stranger's position in front of his own. Keep a slice of the
buffer after `Put`, and it changes under your hands. We took the pool out again.
Put one in when a profile shows that the garbage collector is busy with exactly
those objects.

Don't use a pool for anything you must get back, such as connections. It may
drop what's in it at any time, without telling you.[^sync]

### sync.Cond

A `Cond` lets goroutines sleep until something they care about has changed, such
as a courier coming back to the [desk](./code/lessons/memory/desk.go). `Wait`
unlocks a mutex, sleeps, and locks it again. It stands in a `for` that checks
for a free courier, because someone else can take him before `Wait` has the lock
back.

Whoever waits there can't give up. `Wait` knows nothing of contexts, so a
customer who cancels leaves a goroutine sleeping. A channel with room for more
couriers than we have on duty does the same job, and fits into a `select` with a
timeout:

```go
free := make(chan string, 200)
go func() { free <- "Wim" }()
fmt.Println(<-free) // Wim
```

The documentation of `Cond` itself recommends channels for many simple
cases.[^sync]

## Cheat sheet

| Situation                                 | Use                                      |
| ----------------------------------------- | ---------------------------------------- |
| Fields that change together               | One `sync.Mutex` above them, named `mu`  |
| Check something, then act on it           | One method, one lock                     |
| One counter or flag                       | `atomic.Int64`, `atomic.Bool`            |
| A table that's read a lot, changed rarely | `atomic.Pointer[T]`, replace it whole    |
| Long reads that wait for each other       | `sync.RWMutex`, after a profile          |
| Slow work with guarded data               | Copy under the lock, unlock, then work   |
| Two locks                                 | A fixed order, or one lock               |
| Tell others that something is ready       | `close(ch)`                              |
| Wait for goroutines                       | `wg.Go`, then `wg.Wait()`                |
| Load on first use                         | `sync.OnceValue`                         |
| The same question many times at once      | `singleflight`                           |
| Find data races                           | `go test -race ./...`, with real overlap |
| Find copied locks, misplaced `Add`        | `go vet ./...`                           |
| A server that hangs                       | `kill -QUIT`, look for `sync.Mutex.Lock` |

## Self-check

1. The first test passed with `-race`. Why was that correct behavior of the
   detector, and what does it say about a green build?
2. A log shows that goroutine A wrote `total` at 18:40:01 and goroutine B read
   it at 18:40:05. No lock, no channel. Why may B still see the old value?
3. In the `ready` example nothing is sent through the channel. How does the main
   goroutine come to see `zones`?
4. All methods of a type lock its mutex, and the detector reports nothing. How
   can two couriers still get the same order?
5. When would replacing a `Mutex` by an `RWMutex` gain you nothing, even if 99
   percent of the calls are reads?
6. What would go wrong if each of the 300 customers got a `map` from
   `singleflight`, and one handler added a field to it?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Build `lost` with `-tags broken`, and run it with `GOMAXPROCS=1`.
   Compare the numbers with ours. Is the program correct now?
2. **Easy.** For each of these, say whether the read is sure to see the write: a
   write before `go f()`, read in `f`. A write in `f`, read after a
   `time.Sleep(time.Second)`. A write before `mu.Unlock()`, read after a later
   `mu.Lock()`. A write before `live.Add(1)`, read after a `live.Load()` that
   returned the new number.
3. **Easy.** This method holds the lock and is still broken. Explain why, and
   repair it.

   ```go
   func (t *Tracker) All() map[int]Position {
   	t.mu.Lock()
   	defer t.mu.Unlock()
   	return t.last
   }
   ```

4. **Medium.** `label(1047655)` and then `label(1047656)`, from one goroutine,
   give two labels for order 1047656. Find out how, and repair it.

   ```go
   func label(order int) []byte {
   	b := labels.Get().(*bytes.Buffer) // labels is a sync.Pool
   	defer labels.Put(b)
   	b.Reset()
   	fmt.Fprintf(b, "order %d", order)
   	return b.Bytes()
   }
   ```

5. **Medium.** Ruben also wants the highest number of customers who ever watched
   at the same time. Write a type `Peak` with a method `Saw(n int64)`, without a
   mutex. Test it with a thousand goroutines.
6. **Medium.** Write `Lazy[T]`, which loads a value on first use, keeps it when
   loading worked, and tries again on the next call when it didn't.
7. **Medium.** This stops for good at the first unknown courier. Say which rule
   it breaks. Then repair it, and take care that two callers can't both add the
   same name.

   ```go
   func (n *names) name(id int) string {
   	n.mu.RLock()
   	defer n.mu.RUnlock()
   	if name, ok := n.byID[id]; ok {
   		return name
   	}
   	n.mu.Lock()
   	defer n.mu.Unlock()
   	n.byID[id] = fmt.Sprint("courier ", id)
   	return n.byID[id]
   }
   ```

8. **Hard.** Write your own `singleflight` as a generic type,
   `Flight[K comparable, V any]`, with a method `Do`. What do the waiting
   callers get when the work panics?
9. **Hard.** Split the tracker's map into 16 maps with a mutex each, chosen by
   the courier's number. Measure `Report` from four goroutines, each with a
   courier of its own, before and after. Then read "Neighbors on a cache line"
   again, and see if you can do better. What does `Snapshot` promise now that it
   didn't have to think about before?

## Sources

[^serve]:
    The Go Authors, [_net/http_](https://pkg.go.dev/net/http#Server.Serve),
    documentation of `Server.Serve`, Go 1.27.

[^mem]:
    The Go Authors, [_The Go Memory Model_](https://go.dev/ref/mem), version of
    June 6, 2022.

[^race]:
    The Go Authors,
    [_Data Race Detector_](https://go.dev/doc/articles/race_detector), go.dev.

[^raceblog]:
    Dmitry Vyukov and Andrew Gerrand,
    [_Introducing the Go Race Detector_](https://go.dev/blog/race-detector), The
    Go Blog, 2013.

[^hwmm]:
    Russ Cox, [_Hardware Memory Models_](https://research.swtch.com/hwmm),
    research!rsc, 2021.

[^sync]:
    The Go Authors, [_sync_](https://pkg.go.dev/sync), package documentation, Go
    1.27.

[^uber-mutex]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#zero-value-mutexes-are-valid),
    section "Zero-value Mutexes are Valid".

[^gotest]:
    The Go Authors, [_go command_](https://pkg.go.dev/cmd/go#hdr-Test_packages),
    section "Test packages", Go 1.27. Also printed by `go help test`.

[^go119]:
    The Go Authors, [_Go 1.19 Release Notes_](https://go.dev/doc/go1.19),
    section "New atomic types", 2022.

[^uber-atomic]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#use-gouberorgatomic),
    section "Use go.uber.org/atomic".

[^uber-lib]:
    Uber,
    [_atomic, changelog_](https://github.com/uber-go/atomic/blob/master/CHANGELOG.md),
    read on 30 December 2026.

[^go127]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    sections "go fix" and "Goroutine leak profile", 2026.

[^atomic]:
    The Go Authors, [_sync/atomic_](https://pkg.go.dev/sync/atomic), package
    documentation, Go 1.27.

[^rwmutex]:
    Bryan C. Mills,
    [_sync: RWMutex scales poorly with CPU count_](https://github.com/golang/go/issues/17973),
    Go issue 17973, 2016, open on 30 December 2026.

[^cpu]:
    The Go Authors,
    [_x/sys/cpu_](https://github.com/golang/sys/tree/v0.51.0/cpu), files
    `cpu_arm64.go` and `cpu_x86.go`, v0.51.0.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026, and the documentation of `sync.Counter` in go1.28rc1.

[^go125]:
    The Go Authors, [_Go 1.25 Release Notes_](https://go.dev/doc/go1.25),
    sections "Vet" and "sync", 2025.

[^singleflight]:
    The Go Authors,
    [_x/sync/singleflight_](https://github.com/golang/sync/blob/v0.25.0/singleflight/singleflight.go),
    v0.25.0, 2026.

[^go124]:
    The Go Authors, [_Go 1.24 Release Notes_](https://go.dev/doc/go1.24),
    section "sync", 2025.

## Further reading

- The Go memory model, cited above. After this chapter the first page is easy,
  and the examples of incorrect synchronization near the end are the best part.
- Russ Cox, [_Updating the Go Memory Model_](https://research.swtch.com/gomm),
  research!rsc, 2021. Why Go's atomics are stricter than those of C++, and why
  racy programs still have some rules.
- The source of
  [`singleflight`](https://github.com/golang/sync/blob/v0.25.0/singleflight/singleflight.go).
  It's a mutex, a map, and a `WaitGroup`, and most of the rest deals with
  panics.
- Our entry on
  [concurrency primitives](../../system-design/concurrency-and-transactions/concurrency-primitives.md),
  for the same tools without Go.
