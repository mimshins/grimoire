---
title: Goroutines, channels and select
summary:
  "How goroutines meet, wait, give up, and stop, shown on an offer to three
  couriers that leaves two of them waiting forever, and when a mutex does it
  better."
type: open
status: reviewed
tags: [go, concurrency, goroutines, channels]
last-verified: 2026-12-30
chapter: 8
terms:
  goroutine: "#starting-is-the-easy-part"
  goroutine leak: "#two-per-order"
  channel: "#a-channel-is-a-meeting"
  unbuffered channel: "#a-channel-is-a-meeting"
  buffered channel: "#how-big-should-the-buffer-be"
  close: "#saying-there-is-no-more"
  channel direction: "#one-way-channels"
  nil channel: "#the-whole-table"
  select: "#whichever-comes-first"
  done channel: "#an-owner-a-stop-and-a-wait"
  deadlock: "#all-goroutines-are-asleep"
---

# Goroutines, channels and select

## TL;DR

- `go f()` starts a function and forgets it. You get no handle, no result, and
  no way to stop it from outside. It ends when `f` returns, or never.
- A send on an unbuffered channel waits for a receiver. If the receiver has
  left, the sender waits until the process ends.
- Give a channel size zero or one. Any other number needs a reason that you can
  say out loud, such as "each of these three sends once".
- Closing means "no more values". The sending side does it. Closing also wakes
  everybody who is receiving, which makes it the way to tell many goroutines to
  stop.
- Before you type `go`, know who owns the goroutine, what makes it stop, and who
  waits for it. If they only take turns on some data, use a mutex.

## Two per order

On a Monday in November, at ten past seven in the evening, `dispatchd` ran out
of its 256 MB of memory and was killed. It was back nine seconds later. By then
Tomasz, who sends the couriers out in the evening, was standing up and asking
the room who had touched something.

Nobody had, and that was the reason. We deploy on most days, and every deploy
starts a fresh process. But Dispatch had just gone live, and since that evening
nobody had dared to touch it. This process had been running for seventeen days.
Ines was on call. She opened the graph of its _goroutines_, the small concurrent
tasks that a Go server is made of, and saw a staircase. It had one step for
every dinner, nearly 4,000 high.

The platform delivers about 2,000 orders a day. "Up to two per order," she said,
and opened the file where an order is offered.

When a restaurant has food ready, Dispatch offers it to three couriers at once,
and the first to accept gets it. This is what Kofi had written:

```go
func first(couriers []string, ask func(string) bool) string {
	accepted := make(chan string)
	for _, name := range couriers {
		go func() {
			if ask(name) {
				accepted <- name
			}
		}()
	}
	return <-accepted
}
```

It reads like the description. The word `go` starts a function without waiting
for it, so three phones ring at the same time. `accepted` is a channel, through
which goroutines hand each other values. A courier who says yes sends a name
into it, and the last line takes the first name out. Wim is quickest. The
function returns `"Wim"`, and the food is on its way.

But Aya tapped accept as well, a second after Wim. Her goroutine has arrived at
`accepted <- name` and is waiting for somebody to take the name. The function
that would have taken it returned a second ago. Joost's goroutine is waiting
next to hers, and nobody will come for that one either.

[`leak`](./code/lessons/channels/leak/main.go) plays the seventeen days in less
than half a second, with couriers who always say yes:

```text
$ go run ./channels/leak
orders:     34000
goroutines: 68001
stacks:     133 MB
in total:   194 MB
```

One of the 68,001 is `main`. The others are Ayas and Joosts, at two kilobytes
each. A goroutine that will never end is called a _goroutine leak_, and the
garbage collector doesn't help. It won't end a blocked goroutine, even when
nothing else can reach the channel it is blocked on.[^review]

Kofi hadn't been careless. He came from TypeScript, and he had translated
`Promise.any`. There, too, the slower promises go on after the first one has
won.[^any] They settle, no one listens, and that's harmless. In Go, giving an
answer that no one listens to is a way to wait forever.

## Starting is the easy part

A _goroutine_ is a function call that runs on its own, alongside the code that
started it, in the same memory. The specification adds two details that matter
in practice. The arguments are evaluated right away, before the new goroutine
starts. And if the function returns something, that is thrown away.[^spec-go]

So there is nothing to hold on to. Someone used to promises will try this:

```go
yes := go ask("Wim")
```

```text
./main.go:6:9: syntax error: unexpected keyword go, expected expression
```

`go` is a statement and has no value. There is no promise and no task object,
and so nothing to await, ask, or cancel. Whatever a goroutine finds out, it has
to send somewhere. Whatever should stop it, it has to listen for.

Nobody waits for it by default, either:

```go
func main() {
	go fmt.Println("order 1048211 is waiting")
}
```

We ran that ten times and saw nothing ten times. When `main` returns, the
program ends, and it doesn't wait for the other goroutines.[^spec-main]

### What one costs

Very little, which is half of the problem. A goroutine starts with a stack of a
few kilobytes, and the runtime grows it when a deep call needs more. The runtime
runs many goroutines on a few threads of the operating system. When one blocks,
the others go on, on a different thread if need be.[^faq-goroutines]

On our machine it takes 0.2 microseconds to start an empty goroutine and wait
for its end. All measurements in this chapter are from an Apple M4 Pro with Go
1.27.5, on at most four cores. The Go FAQ calls hundreds of thousands of
goroutines in one program practical,[^faq-goroutines] and `leak` agrees. One per
request, per courier, or per open connection is normal. You never need to pool
them to save on starting them.

The bill comes for the ones you forgot. Each keeps its stack, and everything
that the stack points to.[^pipelines]

### No await, and no safe moment

If you know the event loop, two things change.

The pleasant one is that blocking is fine. A Python coroutine that calls
`time.sleep(1)` holds up every other task on its event loop, because the loop
runs one task at a time.[^asyncio] In Go, `time.Sleep`, a database query, and a
slow phone block only the goroutine that waits. There are no `async` functions
and no `await`, so a function that waits looks like any other. Even a long
calculation doesn't take the whole program hostage, since the scheduler can
interrupt it to let others run.[^faq-procs]

The unpleasant one follows from that. JavaScript runs each piece of work to its
end before it starts another, so nothing can get in between two lines without an
`await`.[^mdn] Whole careers have been built on that. Without the channel, the
offer could look like this:

```go
var winner string
for _, name := range couriers {
	asking.Go(func() {
		if winner == "" {
			winner = name // and tell the courier
		}
	})
}
```

In Node this is correct. In Go, the three goroutines can run at the same instant
on three cores, and two of them can find `winner` empty. We let three couriers
accept at the same moment, a hundred thousand times over, with
[`trouble`](./code/lessons/channels/trouble/main.go). Its file has a build tag,
because it is broken on purpose:

```text
$ go run -tags broken ./channels/trouble winners
14 of 100000 orders went to more than one courier
```

The number changes from run to run. We've seen 2, and we've seen 27, and with
two cores in place of four it was more than 40. Real couriers don't tap within
the same few nanoseconds, so in production this would be rarer, and harder to
repeat. The race detector finds it at once, and
[chapter 9](./sync-and-memory-model.md) is about this kind of bug.

`asking.Go` belongs to a `sync.WaitGroup`, which counts goroutines so that
somebody can wait for all of them. The method is from Go 1.25. Older code spells
it out, with an `Add(1)`, a `go`, and a `defer Done()`. It often has a line that
says `name := name` as well. Since Go 1.22 every iteration has its own `name`,
and the line can go ([chapter 1](./values-types-control-flow.md)).

### One panic ends them all

A deferred `recover` catches a panic in its own goroutine only. Here `main` has
one, and a goroutine writes to a nil map. `done` is a channel that `main` waits
on:

```go
defer func() { fmt.Println("recovered:", recover()) }()
go func() {
	answers["Wim"] = true // answers is nil
	close(done)
}()
<-done // wait for the goroutine
```

```text
panic: assignment to entry in nil map

goroutine 7 [running]:
...
exit status 2
```

The word "recovered" doesn't appear. One bad goroutine takes down the server and
every order in it. [Chapter 4](./errors.md) says where a `recover` belongs. If a
goroutine runs code that you don't trust, it needs one of its own.

## A channel is a meeting

A _channel_ carries values of one type from one goroutine to another. You make
one with `make`. The arrow shows which way the value goes:

```go
accepted := make(chan string)
go func() {
	accepted <- "Wim" // send
}()
fmt.Println(<-accepted) // receive, prints Wim
```

Made like this, it is an _unbuffered channel_, and it has no place to put
anything. A send succeeds only when somebody is there to receive.[^spec-chan]
Think of handing over a bag at a door. Whoever comes first waits for the other,
and afterwards both know that the bag has changed hands.

Now watch the offer again:

```mermaid
sequenceDiagram
  accTitle: An offer to three couriers with an unbuffered channel
  accDescr: The function first starts three goroutines. Wim's goroutine hands over a name and ends. The function returns. Aya's and Joost's goroutines then try to send and wait forever.
  participant O as first
  participant W as Wim
  participant A as Aya
  participant J as Joost
  O->>W: go
  O->>A: go
  O->>J: go
  W->>O: accepted
  Note over O: returns "Wim"
  A--xO: accepted
  J--xO: accepted
  Note over A,J: wait forever
```

_Figure: The receiver takes one name and leaves, so the second and the third
sender have no one to meet._

In the runtime, a channel is a small structure with a lock. It holds a buffer,
which may have size zero, and two queues of goroutines: those waiting to send
and those waiting to receive.[^chan-go] You can draw most channel bugs with it:

```text A full buffer of two, two senders queued behind it, and no receiver
              ┌─────────┬─────────┐
 buffer       │  Wim    │  Aya    │     room for two, and full
              └─────────┴─────────┘
 senders      Joost, then Hamza         each waits with a name in hand
 receivers    nobody
```

_Figure: A send that finds no receiver and no room puts its goroutine in a
queue, and only a receiver gets it out._

One receive takes out one name and makes room for one more. So it frees one of
the two senders, and the other still waits.

The repair that Ines made that evening was one argument:

```go
accepted := make(chan string, len(couriers))
```

This is a _buffered channel_. A send waits only when the buffer is full. There
are three goroutines, and each sends at most once, so there is always room.
Aya's goroutine leaves her name in the buffer and ends. When nobody can reach
the channel any more, the garbage collector takes it, names and all.

What it gives up is the meeting. After an unbuffered send, the sender knows that
somebody has the value. After a buffered one it knows only that there was room,
and nobody ever reads Aya's name. That is fine here, because one courier is
enough.

The next day the staircase was gone, and the graph had a gentle slope instead.
We'll get to the slope.

## How big should the buffer be?

Leyla, whose job is the product, was testing the live map with her own lunch.
She had the noodles on a plate in front of her. On her phone, the courier was
still crossing the bridge.

Position reports arrive once a second and go through a channel to the code that
draws them. Under load, one drawing took 1.2 seconds. Ines had given the channel
a thousand places "to be safe", and it was perfectly safe. No send ever waited
and no error was logged. A queue of old positions grew, and the map worked
through it in order.

You can work out the damage. After a ride of twenty minutes there have been
1,200 reports, and 1,000 of them have been drawn. The map is more than three
minutes behind, and at the door Leyla sees the bridge.

A buffer absorbs a short burst. When the receiver is slower than the sender for
good, it only decides how long it takes until you notice. So start from zero or
one. Uber's style guide, which is one company's advice, makes that a rule. It
asks anyone who wants another size how it was chosen, what keeps the channel
from filling up, and what happens when it does.[^uber-size] We think the third
question is the one to answer first, because there are only a few answers:

- **The sender waits.** That is what a channel does by itself, and it's right
  when the sender can slow down.
- **Something is thrown away**, the old value or the new one.
- **The caller is told no**, and can try again or complain.
- **It can't fill up**, because you know how many sends there will be. The three
  couriers are such a case, and `len(couriers)` says so in the code.

For a position on a map, only the newest report is worth anything. That calls
for size one, and for throwing the old value away:

```go
// Replace puts p into latest and drops an unread older position. The channel
// must have size one, and only one goroutine may call Replace on it.
func Replace(latest chan Position, p Position) {
	select {
	case <-latest:
	default:
	}
	latest <- p
}
```

If there is an unread position, take it out. If there's none, go on. After that
the place is free, and the send can't block, because nobody else sends. With a
second sender it could, which is why the comment is there.

We replayed the ride in a test. With the large buffer the map was 201 seconds
behind at the end, and with this one it is two. A buffer that is a thousand
times smaller did that.

## Saying there is no more

The version with the buffer still had a hole, and Selma found it. She owns Quiet
Table 1644, and at five past eight she rang about a bag that had been on her
counter for forty minutes. It was a wet evening. All three couriers had said no
within the first minute.

Look at `return <-accepted` again. Nobody accepted, so nothing was sent, and the
function waited for a name that would never come. No one offered the order to
anybody else, since as far as Dispatch knew, the first three were still thinking
about it. `Promise.any` rejects when every promise has been rejected.[^any] That
part had got lost in translation.

The receiver has to learn that nothing more will come. That is what closing is
for:

```go
answers := make(chan string, 2)
answers <- "Aya"
answers <- "Wim"
close(answers)

for range 3 {
	name, ok := <-answers
	fmt.Printf("%q %t\n", name, ok)
}
```

```text
"Aya" true
"Wim" true
"" false
```

Closing doesn't throw anything away. What was already in the channel can still
be received, and after that every receive returns at once, with the zero value
and `false`. The second result tells a courier without a name from the end of
the channel. In a loop you don't need it, because `for name := range answers`
receives until the channel is closed and empty, and then ends.

### Who closes

The sender does. Only the sender knows that it's finished, and a send on a
closed channel panics. A receiver that closes the channel to say "enough" blows
up whoever is still sending.

With three senders, none of them knows whether it is the last. So somebody has
to wait for all three and then close:

```go
accepted := make(chan string, len(couriers))
var asking sync.WaitGroup
for _, name := range couriers {
	asking.Go(func() {
		if ask(name) {
			accepted <- name
		}
	})
}
go func() {
	asking.Wait()
	close(accepted)
}()
name, ok := <-accepted // "", false when everybody said no
```

The waiting needs a goroutine of its own, since the function itself is busy with
the receive. You'll meet these four lines in most Go codebases that have more
than one sender on a channel.

Nothing is lost if you never close a channel, because the garbage collector
takes it either way. Close it when somebody would otherwise keep waiting.[^tour]

### One-way channels

"Only the sender closes" can be written into the types. `<-chan string` is a
channel you can only receive from, and `chan<- string` one you can only send to.
An ordinary channel converts to either by itself when you pass it on:

```go
func listen(accepted <-chan string) {
	fmt.Println(<-accepted)
	accepted <- "Hamza"
	close(accepted)
}
```

```text
.../main.go:10:2: invalid operation: cannot send to receive-only channel ...
.../main.go:11:8: invalid operation: cannot close receive-only channel ...
```

Put the direction in every signature that takes or returns a channel, unless the
function needs both ends, as `Replace` does. It costs two characters, and the
reader no longer has to search the function to find out which end of the channel
it holds.

### The whole table

A channel variable that was never made is nil. It is less broken than it sounds,
as you'll see in a moment. These are all the cases there
are:[^spec-chan][^spec-close]

| Operation            | nil channel    | Open channel                   | Closed channel                      |
| -------------------- | -------------- | ------------------------------ | ----------------------------------- |
| `ch <- v`            | Blocks forever | Waits for a receiver or room   | **Panics**                          |
| `v := <-ch`          | Blocks forever | Waits for a value              | What is left, then the zero value   |
| `v, ok := <-ch`      | Blocks forever | Waits, and then `ok` is true   | `ok` is false once nothing is left  |
| `for v := range ch`  | Blocks forever | Waits for each value           | What is left, then the loop ends    |
| `close(ch)`          | **Panics**     | Closes it                      | **Panics**                          |
| A case in a `select` | Never chosen   | Chosen when it needn't wait    | Always ready, and a send **panics** |
| `len(ch)`, `cap(ch)` | 0 and 0        | Values in the buffer, its size | The same                            |

If you remember one column, take the last. Receiving from a closed channel is
always safe and never waits. Sending to it panics, and so does closing it twice.

Don't build on `len`. Its answer is right for the instant in which it was given,
and another goroutine may have changed it before your `if` runs. It is fine for
a metric and wrong for a decision.

## Whichever comes first

Selma's order should go back to Tomasz when no one takes it within thirty
seconds. So the function has to wait for two things at once, a name and the
clock. `select` waits for several channel operations and does the first that can
go ahead:

```go
select {
case name, ok := <-accepted:
	return name, ok
case <-time.After(30 * time.Second):
	return "", false
}
```

`time.After` returns a channel on which the time arrives once, thirty seconds
from now. A timeout in Go is nothing more than that, one more channel in a
`select`.

You may have learned to avoid `time.After`, because its timer stayed in memory
until it fired. That was true before Go 1.23. Now the garbage collector takes a
timer that nobody refers to. The documentation says there's no reason left to
prefer `NewTimer` when `After` will do.[^after]

If several cases are ready, `select` picks one of them at random.[^spec-select]
The order in which you write them means nothing. Suppose Wim's yes and the end
of the thirty seconds arrive together. Either can win, so the code has to be
right in both cases. If "stop" must beat "more work", check for it first, in a
`select` of its own.

### A clock that starts over

This function collects the answers of all three couriers, and it should give up
after thirty seconds:

```go
for range couriers {
	select {
	case <-answers:
	case <-time.After(30 * time.Second):
		return
	}
}
```

It can take almost ninety. Each round of the loop calls `time.After` again, so
the clock starts over with every answer. In our test the couriers say no 25
seconds apart, and the function is busy for 75. Start the clock once, outside
the loop, and it returns after 30:

```go
timeout := time.After(30 * time.Second)
for range couriers {
	select {
	case <-answers:
	case <-timeout:
		return
	}
}
```

Both versions are useful. The first means "give up after thirty seconds of
silence", and the second means "give up after thirty seconds". Only one of them
is what Selma was promised.

### Not waiting at all

With a `default`, a `select` never blocks. If no other case is ready, `default`
runs. You saw it in `Replace`, and it's also how you tell a caller "not now":

```go
select {
case jobs <- job:
	return nil
default:
	return errBusy
}
```

Be suspicious of a `default` inside a `for` loop. If it does nothing, the loop
goes round as fast as the processor allows, and one core is spent on asking
"anything yet?". Leave the `default` out, and the goroutine sleeps until there's
something to do.

And mind `break`. Inside a `select` it leaves the `select` and stays in the
loop. Exercise 3 has a victim.

### A case you can switch off

Tomasz wanted one list of who had accepted, for both halves of the city. The
names arrive on two channels, and each is closed when its half stops for the
night. The north stopped at eleven, and one core went to 100 percent. A closed
channel is always ready, so the loop kept receiving empty names from the north
as fast as it could. Set the variable to nil, and its case can't be chosen
again:

```go
for north != nil || south != nil {
	select {
	case name, ok := <-north:
		if !ok {
			north = nil // this case can't be chosen again
			continue
		}
		names = append(names, name)
	case name, ok := <-south:
		if !ok {
			south = nil
			continue
		}
		names = append(names, name)
	}
}
```

When the south closes too, the loop ends.

## An owner, a stop, and a wait

That leaves the slope in Ines's graph. The buffer had saved the couriers who
answer too late. It did nothing for those who don't answer. Joost had left his
phone in his jacket, his goroutine was still inside `ask`, and `ask` was waiting
for Joost.

You can't end a goroutine from outside. It has to return by itself, so it has to
be told.[^pipelines] The usual way is a _done channel_, on which nothing is ever
sent. You close it. Since a receive from a closed channel never waits, one
`close` wakes every goroutine that listens, whether that's two or two thousand.
The element type is `struct{}`, which holds nothing, because there is nothing to
say beyond "now".

So `ask` gets a second thing to wait for:

```go
// Ask shows the order to one courier and reports whether they accept.
// It must return soon after done is closed.
type Ask func(courier string, done <-chan struct{}) bool

// FromReplies returns an Ask that waits for an answer from the courier's app.
// Each channel needs size one, so that the app never waits for us.
func FromReplies(replies map[string]chan bool) Ask {
	return func(courier string, done <-chan struct{}) bool {
		select {
		case yes := <-replies[courier]:
			return yes
		case <-done:
			return false
		}
	}
}
```

A courier who isn't in the map gets a nil channel out of it. That case never
fires, and `done` ends the wait.

Here is the function that replaced `first`. It did its work until offers moved
into Postgres, where they also survive a restart ([chapter 18](./databases.md)):

```go
// Offer asks all couriers at once and returns the first who accepts.
// It returns false if nobody does within wait. When it returns, every
// goroutine it started has finished with ask.
func Offer(couriers []string, wait time.Duration, ask Ask) (string, bool) {
	done := make(chan struct{})
	accepted := make(chan string)

	var asking sync.WaitGroup
	for _, name := range couriers {
		asking.Go(func() {
			if ask(name, done) {
				accepted <- name
			}
		})
	}
	go func() {
		asking.Wait()
		close(accepted)
	}()
	defer func() {
		close(done)
		for range accepted { // too late
		}
	}()

	select {
	case name, ok := <-accepted:
		return name, ok
	case <-time.After(wait):
		return "", false
	}
}
```

The deferred function is the part to read twice. It runs on every way out.
Closing `done` sends the undecided home. Then the empty loop receives whatever
the late ones still send. Nobody gets stuck on `accepted <- name`, so the
channel no longer needs a buffer. When the last of them has ended, `accepted` is
closed, the loop ends, and only then does `Offer` return.

If the time ran out, the late ones may include a yes that nobody was faster
than. Exercise 8 is about that one.

```mermaid
sequenceDiagram
  accTitle: How the goroutines of Offer end
  accDescr: Offer closes done, which reaches the three goroutines that ask. They end, and the waiting goroutine sees it. It closes accepted, which reaches Offer, and Offer returns.
  participant O as Offer
  participant A as three asks
  participant W as waiter
  O->>A: close(done)
  A->>W: all ended
  W->>O: close(accepted)
  Note over O: returns
```

_Figure: The stop goes out through one channel, and the news that everybody has
stopped comes back through the other._

Put the three couriers in the middle lane. Wim accepts, so `Offer` has its
result and closes `done`. Joost's phone is still in his jacket, but his `ask`
hears `done`, returns false, and his goroutine ends. Aya tapped just before
`done` closed, and her goroutine is stuck at `accepted <- "Aya"`. The empty loop
takes her name and throws it away, so she can end too. Now `asking.Wait`
returns, and the waiter closes `accepted`.

There is a price. If some `ask` ignores `done`, `Offer` hangs. We prefer that,
because a test with one courier who never answers will find it, and in
production the stack says which `ask` didn't listen. A leak says nothing until
the memory is gone.

### Three questions before every go

Uber's guide has a rule for this as well. A goroutine needs a predictable end,
or a way to be told to stop. In both cases somebody must be able to wait for
it.[^uber-goroutines] We ask it as three questions in review, and "it's fine,
it's only a small one" isn't an answer to any of them.

1. **Who owns it?** One function or one value, which you can point at.
2. **What stops it?** It runs out of work, its input is closed, or `done` is.
3. **Who waits for it?** A `WaitGroup` if there are many. A channel that it
   closes at its end if there's one.

The best owner is a function that starts goroutines and ends them before it
returns. From outside, `Offer` is an ordinary call. The only channel in its
signature is the one that `Ask` needs. A caller who wants it in the background
can start it with `go`. Go's review guidelines recommend this shape, and point
out that a caller can easily add concurrency, while taking it away is hard and
sometimes impossible.[^review]

A package that starts a goroutine because it was imported fails all three
questions at once. So there's no `go` in an `init` function
([chapter 7](./packages-and-layout.md)).

### When it has to outlive the call

Marit wanted a line in a file for every answer. She looks after the couriers,
and she had a theory about who says no when it rains. Offers happen all the
time, so here the goroutine belongs to a value:

```go
// Journal writes one line per answer, from a goroutine of its own.
type Journal struct {
	lines   chan string
	written chan struct{}
	err     error // set by the goroutine, read after written is closed
}

// NewJournal starts the goroutine. The caller must call Close.
func NewJournal(w io.Writer) *Journal {
	j := &Journal{lines: make(chan string), written: make(chan struct{})}
	go j.write(w)
	return j
}

func (j *Journal) write(w io.Writer) {
	defer close(j.written)
	for line := range j.lines {
		if j.err != nil {
			continue // keep receiving, or Add would block forever
		}
		_, j.err = fmt.Fprintln(w, line)
	}
}

// Add hands over a line. It must not be called after Close.
func (j *Journal) Add(line string) { j.lines <- line }

// Close waits until the last line is written and returns the first error.
func (j *Journal) Close() error {
	close(j.lines)
	<-j.written
	return j.err
}
```

It has no `done`. The stop is the end of its input, so it finishes the lines it
has been given before it ends. Without `<-j.written`, `Close` could return while
the last line was still on its way to the disk, and the program might exit on
top of it.

The `continue` is there because of a bug we've all written. On a full disk, the
natural thing is to return from the loop with the error. Then nobody receives,
and the next courier who answers an offer hangs in `Add`.

With `context.Context`, which carries a done channel through a whole program,
much of this gets shorter. That's [chapter 10](./context-and-patterns.md), along
with worker pools and pipelines.

## All goroutines are asleep

Our first test of all this didn't fail. It crashed:

```go
accepted := make(chan string)
accepted <- "Wim"
fmt.Println(<-accepted)
```

```text
fatal error: all goroutines are asleep - deadlock!

goroutine 1 [chan send]:
main.send()
	.../channels/trouble/main.go:38 +0x38
```

The send waits for a receiver. The receiver is on the next line, which can't run
until the send is done. A _deadlock_ is that: everybody waits for something that
only another waiting goroutine could do.

The words in brackets are the useful part, because they say what the goroutine
is waiting for. The line number then says where. `trouble` can produce all of
these:

| In the brackets           | What usually happened                                   |
| ------------------------- | ------------------------------------------------------- |
| `chan send`               | Nobody receives, or the receiver has returned           |
| `chan receive`            | Nobody sends. In a `range`, nobody closed the channel   |
| `chan receive (nil chan)` | A `make` is missing                                     |
| `select`                  | No case will ever be ready, and there's no way to stop  |
| `sync.WaitGroup.Wait`     | Somebody never finished. Look at the _other_ goroutines |

The second row is the most common one we see. The sender sends its three names
and ends, the `range` takes all three, and then it waits for a fourth.

Don't rely on that message, though. The runtime prints it only when no goroutine
at all can go on. Our `leak` had 68,000 stuck goroutines and no complaint,
because `main` was in good health. A server is always listening for its next
request, so in production you will have the deadlock without the message.

There you have to ask. `kill -QUIT` makes a Go program print the stacks of its
goroutines and exit.[^signal] Ines ran `first` on her own machine with one order
and did that. Most of the dump is about the runtime's own goroutines, so search
it for the name of your package:

```text
goroutine 19 gp=0x655e99204780 m=nil [chan send]:
...
main.first.func1()
	.../channels/trouble/main.go:93 +0x48 ...
...
created by main.first in goroutine 1
```

There were two of these. The first line has the reason, and the last one says
which function forgot about it.

In tests, `testing/synctest` (Go 1.25) panics when a test leaves blocked
goroutines behind, and [chapter 22](./fuzzing-benchmarks-synctest.md) uses it a
lot. Since Go 1.27 the runtime can also list many of the leaked goroutines of a
running program. It misses some, for example those whose channel something else
can still reach.[^leakprofile] Joost's is one, because the server keeps his
reply channel for the day he finds his phone.
[Chapter 10](./context-and-patterns.md) tries it on `first`, and shows why a
report of zero proves nothing.

## Or a mutex

Ines reviewed the `Journal`, found nothing wrong with it, and asked what it was
for. Several goroutines want to write to one file, one at a time. There is a
tool for that:

```go
// Ledger does the work of Journal with a mutex.
type Ledger struct {
	mu sync.Mutex
	w  io.Writer
}

// Add writes a line.
func (l *Ledger) Add(line string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	_, err := fmt.Fprintln(l.w, line)
	return err
}
```

It has no goroutine, so there's nothing to own, stop, or wait for. The error
reaches the caller whose line was lost, where `Journal` can only report it at
the end. `Close` is gone, and with it the rule about not calling `Add`
afterwards. With one goroutine calling, `Ledger` takes 25 nanoseconds per line
and `Journal` 126. That difference won't matter to a courier, but it does show
that the channel buys no speed.

Kofi asked what had become of the proverb. Effective Go says to share memory by
communicating, and not to communicate by sharing memory. The same page adds that
this can be taken too far, and gives a counter behind a mutex as its
example.[^effective] The Go wiki calls the overuse of channels and goroutines a
common mistake of newcomers.[^wiki]

There are numbers, too. In 2019 researchers studied 171 concurrency bugs in six
large Go projects, Docker and Kubernetes among them. Of the bugs in which
something got stuck, about 58 percent came from passing messages, and the rest
from shared memory. All six projects used mutexes more often than channels, so
channels didn't get that share by being everywhere.[^study] The study is old and
the sample is small. It is still a good reason not to think of channels as the
safe choice.

So we decide like this:

- **Goroutines take turns on the same data**, such as a map, a counter, or a
  file: use a mutex ([chapter 9](./sync-and-memory-model.md)).
- **A value changes hands**, and the sender is finished with it: use a channel.
- **Somebody has to wait for one of several things**, such as an answer or a
  stop: use a channel. You can't put a mutex in a `select`.

The second one has small print. A channel copies the value that you send. If
that value is a pointer, a slice, or a map, the copy leads to the same data, and
both sides can now change it. After the send, the data belongs to the receiver.
The compiler won't hold you to it.

`Offer` needs channels, since it waits for three people and a clock. The journal
became a `Ledger` on the same afternoon. Marit's theory about the rain, in case
you were wondering, didn't survive the first wet week.

## Cheat sheet

| Situation                           | Do this                                         |
| ----------------------------------- | ----------------------------------------------- |
| Start goroutines and wait for all   | `wg.Go(f)` for each, then `wg.Wait()` (Go 1.25) |
| Hand one value to one receiver      | `make(chan T)`                                  |
| Each of n goroutines sends once     | `make(chan T, n)`                               |
| Keep only the newest value          | Size one, and replace the unread value          |
| Say that no more values will come   | The sender calls `close(ch)`                    |
| Close with several senders          | `go func() { wg.Wait(); close(ch) }()`          |
| Read until the end                  | `for v := range ch`                             |
| Tell a zero value from the end      | `v, ok := <-ch`                                 |
| Tell many goroutines to stop        | `close(done)`, and `case <-done:` in each       |
| Give up after a while               | `case <-time.After(d):`                         |
| Give up after a while, in a loop    | `timeout := time.After(d)` before the loop      |
| Try without waiting                 | `select` with `default`                         |
| Switch off a case                   | Set its channel variable to nil                 |
| Leave a loop from inside a `select` | `return`, or `break` with a label               |
| Show which end a function holds     | `<-chan T` receives, `chan<- T` sends           |
| Protect shared data                 | A mutex (chapter 9)                             |

## Self-check

1. With `make(chan string, len(couriers))`, nobody closes the channel, and two
   names are never received. Why isn't that a leak?
2. A reviewer suggests size one for `accepted` in the first version, "because we
   only need one name". What happens when all three couriers accept?
3. Why does `Offer` close `done` before its empty loop, and what would happen
   the other way around?
4. A server has had a deadlock for an hour, and the log is empty. Why did the
   runtime say nothing?
5. Why is a done channel closed, when one could also send a value on it?
6. When would you keep the `Journal`, with its goroutine, and not replace it
   with the `Ledger`?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Make a channel of `int` with size two, send 1 and 2, and close it.
   Predict what three receives with `v, ok` give you, and what `len` and `cap`
   say after the first. Then run it.
2. **Easy.** Write `willing(couriers []string, ask func(string) bool) []string`.
   It asks everyone at the same time and returns all who said yes, sorted. Leave
   nothing behind.
3. **Medium.** This goroutine should end when `done` is closed. It doesn't, and
   it also makes the fan of your laptop spin. Explain both, and repair it.

   ```go
   go func() {
   	for {
   		select {
   		case name := <-names:
   			fmt.Println(name)
   		case <-done:
   			break
   		}
   	}
   }()
   ```

4. **Medium.** Somebody read that every channel has to be closed, and added a
   line to the version with the buffer. Now the server sometimes crashes a
   moment after an order was accepted. Say what the message is, and repair it.

   ```go
   accepted := make(chan string, len(couriers))
   defer close(accepted)
   ```

5. **Medium.** This adds up the orders of several zones, and it ends in a
   deadlock. The report has `sync.WaitGroup.Wait` in one pair of brackets and
   `chan send` in the others. Explain the bug from those words alone. Then
   repair it in two ways.

   ```go
   func total(zones []string, count func(string) int) int {
   	counts := make(chan int)
   	var counting sync.WaitGroup
   	for _, zone := range zones {
   		counting.Go(func() { counts <- count(zone) })
   	}
   	counting.Wait()
   	close(counts)
   	sum := 0
   	for n := range counts {
   		sum += n
   	}
   	return sum
   }
   ```

6. **Medium.** Write `every(d time.Duration, f func()) (stop func())`, which
   calls `f` every `d` until `stop` is called. After `stop` has returned, `f`
   must not be running. What happens if someone calls `stop` twice?
7. **Hard.** The disk under Marit's journal is sometimes slow, and couriers must
   not wait for it. Add `TryAdd(line string) bool`, which returns false when the
   line can't be taken at once. What size should the channel have now, and how
   do you defend it?
8. **Hard.** When it is decided, every courier who was asked should hear whether
   the order is theirs. Give `Offer` one more parameter,
   `tell func(courier string, won bool)`. Then look at the moment when the time
   is up: a yes may arrive just then, and nobody else has the order. Do
   something sensible with it.

## Sources

[^review]:
    The Go Authors,
    [_Go Code Review Comments_](https://go.dev/wiki/CodeReviewComments#goroutine-lifetimes),
    sections "Goroutine Lifetimes" and "Synchronous Functions", Go Wiki.

[^any]:
    MDN contributors,
    [_Promise.any()_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/any),
    MDN Web Docs, read on 30 December 2026.

[^spec-go]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Go_statements),
    section "Go statements", Go 1.27.

[^spec-main]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Program_execution),
    section "Program execution", Go 1.27.

[^faq-goroutines]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#goroutines), section
    "Why goroutines instead of threads?", go.dev.

[^faq-procs]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#number_cpus), section
    "How can I control the number of CPUs?", go.dev.

[^asyncio]:
    Python Software Foundation,
    [_Coroutines and tasks_](https://docs.python.org/3/library/asyncio-task.html)
    and
    [_Developing with asyncio_](https://docs.python.org/3/library/asyncio-dev.html#running-blocking-code),
    Python 3 documentation, read on 30 December 2026.

[^mdn]:
    MDN contributors,
    [_JavaScript execution model_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Execution_model#run-to-completion),
    section "Run-to-completion", MDN Web Docs, read on 30 December 2026.

[^spec-chan]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Channel_types),
    sections "Channel types", "Receive operator", "Send statements", and "For
    statements with range clause", Go 1.27.

[^chan-go]:
    The Go Authors,
    [`runtime/chan.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/chan.go),
    type `hchan`, Go 1.27.5.

[^uber-size]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#channel-size-is-one-or-none),
    section "Channel Size is One or None".

[^tour]:
    The Go Authors,
    [_A Tour of Go: Range and Close_](https://go.dev/tour/concurrency/4),
    go.dev.

[^spec-close]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Close),
    sections "Close" and "Length and capacity", Go 1.27.

[^after]:
    The Go Authors, [_time.After_](https://pkg.go.dev/time#After), Go 1.27
    documentation, 2026.

[^spec-select]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Select_statements),
    section "Select statements", Go 1.27.

[^pipelines]:
    Sameer Ajmani,
    [_Go Concurrency Patterns: Pipelines and cancellation_](https://go.dev/blog/pipelines),
    The Go Blog, 2014.

[^uber-goroutines]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#dont-fire-and-forget-goroutines),
    section "Don't fire-and-forget goroutines".

[^signal]:
    The Go Authors, [_Package signal_](https://pkg.go.dev/os/signal), section
    "Default behavior of signals in Go programs", Go 1.27 documentation, 2026.

[^leakprofile]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    section "Goroutine leak profile", 2026.

[^effective]:
    The Go Authors, [_Effective Go_](https://go.dev/doc/effective_go#sharing),
    section "Share by communicating", go.dev.

[^wiki]:
    The Go Authors,
    [_Use a sync.Mutex or a channel?_](https://go.dev/wiki/MutexOrChannel), Go
    Wiki.

[^study]:
    Tengfei Tu, Xiaoyu Liu, Linhai Song, and Yiying Zhang,
    [_Understanding Real-World Concurrency Bugs in Go_](https://songlh.github.io/paper/go-study.pdf),
    ASPLOS, 2019.

## Further reading

- Sameer Ajmani's article on pipelines, cited above. It takes one leaking
  program and repairs it step by step, and it is where many of us learned to
  close a done channel.
- The study of 171 bugs, also cited above. Read its first figure, a leak from
  Kubernetes, and compare it with `first`.
- Andrew Gerrand,
  [_Go Concurrency Patterns: Timing out, moving on_](https://go.dev/blog/concurrency-timeouts),
  The Go Blog, 2010. A page and a half, with another race for the first answer.
