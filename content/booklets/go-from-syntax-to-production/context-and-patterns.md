---
title: Context, cancellation and concurrency patterns
summary:
  How to stop work that nobody wants any more, how to do twelve things at once
  without ruining the thirteenth, and how to find the goroutines that stayed.
type: open
status: reviewed
tags: [go, concurrency, context, cancellation]
last-verified: 2026-12-30
chapter: 10
terms:
  context: "#a-way-to-hear-that-its-over"
  cancellation: "#a-way-to-hear-that-its-over"
  deadline: "#patience-in-writing"
  cancellation cause: "#who-ran-out-of-patience"
  context.WithoutCancel: "#the-elevator"
  context value: "#what-travels-along"
  errgroup: "#twelve-months-at-once"
  semaphore: "#the-limit-belongs-to-the-computer"
  worker pool: "#when-a-pipeline-is-worth-it"
  pipeline: "#when-a-pipeline-is-worth-it"
  rate limit: "#ten-texts-a-second"
  ticker: "#work-that-nobody-asked-for"
  graceful shutdown: "#leaving-politely"
  goroutine leak profile: "#asking-a-running-server"
---

# Context, cancellation and concurrency patterns

## TL;DR

- A `context.Context` tells a whole tree of calls that nobody wants the result
  any more. It interrupts nothing. The code has to look.
- Pass it as the first parameter, give every wait a deadline, and write
  `defer cancel()`. Work that must finish after the customer has left gets
  `context.WithoutCancel` and a deadline of its own.
- For tasks that can fail, use `errgroup` with a limit. Let each task write to
  its own place in a slice, and the results are in order.
- A limit belongs to the thing that is scarce. If every request brings its own,
  300 requests bring 300 of them.
- The goroutine leak profile (Go 1.27) finds leaks in a running server. Believe
  it when it reports one. A report of zero proves nothing, as you'll see.

## Forty seconds for nobody

On Wednesday 16 December the app got a page that Leyla, who decides what goes
into it, had wanted all autumn. It says how far couriers rode for you this year,
month by month. At a quarter past seven the phone rang. Marit runs courier
operations, and the trips of 2026 lie in twelve files on a computer under her
desk. It had started to hum, she said, and her feet were getting warm.

Ines looked at the server. It was adding up 61 recaps, and nine of them still
had a customer.

One of the other 52 had been for Bram Visser. He'd opened the page, watched a
wheel turn for four seconds, and closed the app, because his dinner had arrived.
This is what he had set in motion:

```go
// Recap returns the meters that couriers rode for a customer, by month.
func Recap(customer int) ([]int, error) {
	var meters []int
	for m := time.January; m <= time.December; m++ {
		n, err := readMonth(customer, m)
		if err != nil {
			return nil, fmt.Errorf("recap: %s: %w", m, err)
		}
		meters = append(meters, n)
	}
	return meters, nil
}
```

Reading one month takes 3.3 seconds, so a year takes 40. You could review this
function all afternoon and find nothing wrong with it. It does what it was asked
to do. It goes on doing it for 36 seconds after the last person who cared has
picked up a fork.

[`recap`](./code/lessons/patterns/recap/main.go) plays the scene with a real
server and a real connection, ten times as fast:

```text
$ go run ./patterns/recap
without a context
 0.0s  Bram opens his recap
 0.4s  Bram closes the app
 4.0s  server: all 12 months are ready
...
```

It gets worse with impatient people. Someone who closes a slow page often opens
it again, to see whether it's faster now. That starts another 40 seconds, next
to the first.

The annoying part is that the server knew. `net/http` notices when a customer's
connection closes. We had given `Recap` a customer number and nothing else, so
there was no way to tell it.

## A way to hear that it's over

[Chapter 8](./goroutines-channels-select.md) stopped goroutines with a done
channel: close it, and everybody who listens can go home. A _context_ is that
channel with a few things attached, in a form that the whole standard library
agrees on. It's an interface with four methods:

```go
type Context interface {
	Done() <-chan struct{}       // closed when the work should stop
	Err() error                  // nil until then, and after that the reason
	Deadline() (time.Time, bool) // when it will close at the latest, if known
	Value(key any) any           // small things that travel along
}
```

You rarely make the first one yourself. Every request that `net/http` serves has
one, and `r.Context()` returns it. When a context is _canceled_, its channel
closes. For a request that happens when the client's connection closes, when the
client cancels over HTTP/2, or when the handler returns.[^request]

So `Recap` gets a second version, which takes a context and hands it on. The
program keeps both. In `dispatchd` the new one replaced the old:

```go
// RecapContext is Recap for callers who may leave.
func RecapContext(ctx context.Context, customer int) ([]int, error) {
	var meters []int
	for m := time.January; m <= time.December; m++ {
		n, err := readMonthContext(ctx, customer, m)
		if err != nil {
			return nil, fmt.Errorf("recap: %s: %w", m, err)
		}
		meters = append(meters, n)
	}
	return meters, nil
}
```

The loop is the same. The difference is at the bottom, where the waiting
happens. In our program a timer stands in for the file, and the function waits
for whichever comes first:

```go
select {
case <-time.After(perMonth):
	return bram[m-1], nil
case <-ctx.Done():
	return 0, ctx.Err()
}
```

The other half of the output:

```text
with the context of the request
 0.0s  Bram opens his recap
 0.4s  Bram closes the app
 0.4s  server: recap: February: context canceled
```

The server stops in February, in the same tenth of a second in which Bram
leaves.

### A tree, and it only grows downward

A context can't be changed. You derive a new one from it, and get a function
that cancels the new one:

```go
server, stop := context.WithCancel(context.Background())
bram, cancelBram := context.WithCancel(server)
selma, cancelSelma := context.WithCancel(server)
defer cancelSelma()

cancelBram()
fmt.Println(bram.Err(), selma.Err(), server.Err())
stop()
fmt.Println(selma.Err())
```

```text
context canceled <nil> <nil>
context canceled
```

Look at the first line. Canceling Bram did nothing to Selma or to the server. In
the second, stopping the server took Selma with it. A cancellation travels to
everything that was derived from a context, and never up or sideways.

```mermaid
flowchart LR
  accTitle: A tree of contexts
  accDescr: The server context has two request contexts below it. Bram's request has a context with a timeout below it, from which the reads of January and February derive. Canceling Bram's request ends all of those and leaves Selma's request alone.
  S[server] --> B["Bram's request, canceled"]
  S --> E["Selma's request"]
  B --> T["his recap, canceled"]
  T --> J["January, canceled"]
  T --> F["February, canceled"]
```

_Figure: Bram's leaving ends everything that grew from his request, and Selma
doesn't notice._

This is why each layer of a program can add its own limit without asking the
layers above.

### It only asks

If you've used `asyncio`, this is where the habit bites. There, `task.cancel()`
raises a `CancelledError` inside the coroutine, at the `await` where it is
waiting.[^asyncio] The coroutine doesn't have to do anything for it.

In Go nothing is raised. A channel closes somewhere, and a function that never
looks at it runs to its end, like the first `Recap`. You have to know for each
slow call whether it looks. `QueryContext` in `database/sql` does.[^sqlcancel] A
request made with `http.NewRequestWithContext` does, and so does a command
started with `exec.CommandContext`, which is killed.[^exec] `time.Sleep` takes
no context, and neither does reading an ordinary file.

For a loop of your own, ask between the rounds:

```go
for _, trip := range trips {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	meters += trip.Meters
}
```

People worry about what that costs, and then check every thousandth round. We
measured 1.8 nanoseconds for `ctx.Err()`, and 19 when three values had been
stacked on top of the context. All measurements here are from an Apple M4 Pro
with Go 1.27.5, on at most four cores. So check every time, unless a round
itself takes only a few nanoseconds.

And `cancel()` doesn't wait. It returns at once, while the others may still be
tidying up.[^context] If you have to know that they've ended, you need a
`WaitGroup`, as before.

### The server may not have heard either

There is a hole in "the server knew". To find out that a client has gone, the
server has to read from the connection. Over HTTP/1, the rest of the request
body comes over that same connection. Until your handler has read all of it, the
server doesn't read ahead.[^background] We sent a handler five bytes that it
never read, and hung up. Half a second later its context was still in the best
of health. A handler that read the five bytes first heard about it at once. Over
HTTP/2 both did.

A handler rarely knows which of the two it gets. So read and decode the body
first, and start the slow work after that.

### First parameter, every time

By convention the context comes first and is called `ctx`. Don't store it in a
struct. A struct usually lives longer than one call, and then nobody can say
whose deadline it is that just expired.[^structs]

`context.Background()` is the root of the tree. It belongs in `main` and at the
start of work that nobody asked for, such as a nightly job. A test has
`t.Context()` (Go 1.24). A `Background()` in the middle of a call tree means
that someone has cut the wire. Everything below it will work for the departed.
Search for it in review. If you can't pass a context yet because the callers
don't have one, write `context.TODO()`. It behaves the same, and you can search
for it later.

## The offer in nineteen lines

In November, Dispatch still kept its offers in memory, and
[chapter 8](./goroutines-channels-select.md) left us with an `Offer` that asks
three couriers at once. It had a done channel, a goroutine only for closing the
other channel, and a loop that received answers nobody wanted. It was 29 lines
long and every one of them was needed. Here it is with a context:

```go
// Ask shows the order to one courier and reports whether they accept.
// It must return soon after ctx is done.
type Ask func(ctx context.Context, courier string) bool

func Offer(ctx context.Context, couriers []string, ask Ask) (string, bool) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	accepted := make(chan string, len(couriers))
	var asking sync.WaitGroup
	for _, name := range couriers {
		asking.Go(func() {
			if ask(ctx, name) {
				accepted <- name
				cancel() // the others can stop
			}
		})
	}
	asking.Wait()
	close(accepted)
	name, ok := <-accepted
	return name, ok
}
```

There's no `select` left. The first courier who says yes cancels the context,
and that sends the other two home. So `Offer` can wait for all three, and it
takes no longer than the fastest yes. The buffer has room for everybody, in case
two of them accept in the same instant. The first name in it wins. If nobody
accepts, the closed channel gives `"", false`.

The thirty seconds are now one line at the top, and they cover the whole
function. If Tomasz, the dispatcher on duty, withdraws an order himself, he
cancels the outer context and all three phones stop ringing. The old version had
no way to do that. It passes [the tests](./code/lessons/patterns/offer_test.go)
of chapter 8, and there is one more for Tomasz.

## Patience, in writing

Every wait in a server ends some day. If you didn't choose when, somebody else
did: the customer, a proxy, or the person who restarts the process. A _deadline_
is that choice, made in advance:

```go
ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
defer cancel()
```

`WithTimeout` takes a duration, and `WithDeadline` a point in time. They are the
same thing, because a timeout is turned into a deadline right away. That matters
when calls are nested. The recap has ten seconds in total and each month has
four. If the first months have used up eight, the next one gets two. A context
with a timeout never lives longer than its parent, whatever you ask
for.[^context]

`defer cancel()` looks pointless next to a timeout that will fire anyway. But
until the time is up or the parent ends, the parent holds on to the child, and
the timer keeps running. A handler gets away with it, because its request's
context ends when it returns. A worker runs for days. If it reads a month in 20
milliseconds and never calls `cancel`, each read leaves almost four seconds of
that behind. `go vet` finds the missing call:

```text
patterns/broken/lostcancel/main.go:13:7: the cancel function returned by
context.WithTimeout should be called, not discarded, to avoid a context leak
```

### Who ran out of patience?

A week later, the log had this line in it forty times:

```text
recap for 7741: context deadline exceeded
```

Which deadline? There were three on the way: one for the request, one for the
recap, and one for each month. Since Go 1.21 a timeout can carry a _cause_, an
error of your choice:

```go
tooSlow := fmt.Errorf("archive took over 40ms: %w", context.DeadlineExceeded)
ctx, cancel := context.WithTimeoutCause(
	context.Background(), 40*time.Millisecond, tooSlow)
defer cancel()

<-ctx.Done()
fmt.Println(ctx.Err())
fmt.Println(context.Cause(ctx))
```

```text
context deadline exceeded
archive took over 40ms: context deadline exceeded
```

`Err` still gives one of its two standard answers, `Canceled` or
`DeadlineExceeded`. `Cause` tells you more, and it finds the cause of a parent
too. For a cancellation without a clock there is `context.WithCancelCause` (Go
1.20), whose `cancel` takes the error as its argument.

The `%w` in the first line is there for a reason that took us an hour. Over
HTTP/1, the client returns the _cause_ of a context that ran out. Over HTTP/2 it
returns the plain `DeadlineExceeded`.[^cause] We first used a plain
`errors.New("too slow")`. After that, `errors.Is(err, context.DeadlineExceeded)`
was false for a request that had obviously timed out, and so was the error's own
`Timeout()` method. Our retry logic took it for something new and interesting,
but only with the servers that spoke HTTP/1.

Let a cause for a timeout wrap `DeadlineExceeded`. Then `errors.Is` works with
both. `Timeout()` stays false over HTTP/1, so don't rely on that one.

### Three kinds of failure

When Bram leaves, `Recap` returns an error, and the handler has to do something
with it. If it logs an error and answers 500, your alarm goes off every evening
at the hour when people close their apps. If it ignores everything that says
"canceled", it hides real bugs. So ask the error, and then the request:

```go
// Status returns the status for the answer to r after err.
func Status(r *http.Request, err error) int {
	switch {
	case err == nil:
		return http.StatusOK
	case errors.Is(err, context.Canceled) &&
		errors.Is(r.Context().Err(), context.Canceled):
		return 499 // the customer left: only our log will see this
	case errors.Is(err, context.DeadlineExceeded):
		return http.StatusGatewayTimeout
	}
	return http.StatusInternalServerError
}
```

499 isn't an official status. nginx made it up for its own log, for a client who
closed the connection before the answer.[^nginx499] We count them, because a
page that half of its visitors leave is telling you something.

If March's file is damaged and Bram has left as well, it's still a 500, since
his leaving didn't damage the file. A `Canceled` while the customer is still
there is a 500 too. Then some code of ours has canceled a context too early, and
you'll meet a popular way to do that in a moment.

## The elevator

By January every function in Dispatch took a context, and we passed
`r.Context()` to all of them. On Thursday the 7th, Wim Dekker carried a noodle
soup to the eighth floor. He handed it over, tapped "delivered" on his phone,
swiped the app away, and stepped into the elevator. The phone closed the
connection on its way out.

The server did what we had taught it. It noticed that the client was gone,
canceled the context, and with it the database transaction that was about to
record the delivery. For Dispatch the soup was still on its way, and Wim was
still busy. He sat on a bench for eleven minutes without an offer before he
called.

A recap that nobody reads can be thrown away. A delivery has happened, whether
or not the phone is still listening. `context.WithoutCancel` (Go 1.21) returns a
context that keeps the values of its parent and drops the rest:

```go
ctx, cancel := context.WithTimeout(
	context.WithoutCancel(r.Context()), 5*time.Second)
defer cancel()

order := r.PathValue("id")
if err := store(ctx, order); err != nil {
```

It drops the deadline as well as the cancellation,[^context] so put a new one on
right away.

Notice that we didn't start a goroutine. The handler itself stays until the
delivery is stored, even if there's nobody left to answer. It is its own owner,
and a server that is shutting down will wait for it. People often reach for
`go store(...)` here, and then the goroutine needs an owner, a stop, and a wait,
as in [chapter 8](./goroutines-channels-select.md).

We now decide it by asking who'd miss the result. Reading dies with the
customer. Writing down something that has happened gets `WithoutCancel` and five
seconds. That protects the delivery from an elevator. It doesn't help when the
database stays silent for all five, or when the server crashes. So the phone
should also try again when it gets no answer, and then the server must cope with
hearing the same news twice. That's in
[chapter 23](./patterns-and-antipatterns.md).

### Things that have never heard of contexts

Selma, who owns Quiet Table 1644, has a scanner on the counter that reads the
label on each bag. It speaks plain TCP, and a `Read` on that connection waits
until somebody scans something. There is no parameter for a context.

`context.AfterFunc` (Go 1.21) runs a function of yours once a context is done,
in a goroutine of its own. Closing the connection makes the `Read` return:

```go
func ReadLabel(
	ctx context.Context, scanner net.Conn, labels *bufio.Reader,
) (string, error) {
	stop := context.AfterFunc(ctx, func() { scanner.Close() })
	defer stop()
	label, err := labels.ReadString('\n')
	if err != nil && ctx.Err() != nil {
		return "", ctx.Err()
	}
	return label, err
}
```

`stop` takes the arrangement back when the label came in time. Without the check
of `ctx.Err()`, the caller would get an error about a closed connection and
start to suspect the cable.

`labels` reads from the same connection. It's a parameter because a
`bufio.Reader` reads ahead. Our first version made a new one in each call, and
when Selma scanned two bags quickly, the second label was thrown away with the
reader.

`dispatchd` uses `AfterFunc` too, to end the live map of a customer when the
server wants to stop.

## What travels along

The fourth method is the one that gets abused. A context can carry values, and
they reach every function below without appearing in a single signature:

```go
type requestIDKey struct{}

// WithRequestID returns a context that carries id.
func WithRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, requestIDKey{}, id)
}

// RequestID returns the ID that ctx carries, or "".
func RequestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}
```

The key is a type of our own that isn't exported. No other package can make an
equal key, so nobody overwrites our value by accident. These two functions are
the only way in and out. String keys like `"id"` work until two packages have
the same idea.

A request ID is a good passenger. It lets you find all log lines of one request,
and code that doesn't have it still works.

The zone of the city was a bad one. A helper that looks for free couriers took
it from the context, which was convenient, because a middleware had put it
there. Then a nightly job called the same helper. It had no request, so no
middleware and no zone. The helper searched a zone named `""` and found nobody.
At two in the morning Marit got a message that the city had run out of couriers.

The compiler could have told us, if the zone had been a parameter. So we ask
what happens when the value is missing. If the log gets a little poorer, it may
travel in the context. If the answer would be wrong, it's a parameter. The same
goes for a database pool, a logger you can't do without, and anything called
`dryRun`.

## Twelve months at once

Bram no longer costs us 40 seconds when he leaves. He still has to wait for 40
if he stays. The months don't depend on each other, so read them at the same
time.

`wg.Go` from [chapter 9](./sync-and-memory-model.md) has no way to return an
error, and reading files fails now and then. `errgroup` is a `WaitGroup` for
functions that return one. It lives in `golang.org/x/sync`, which already gave
us `singleflight` in chapter 9. The Go team maintains that module, outside the
standard library. You could write the group yourself in 40 lines, and you'd get
the last five wrong.

```go
// Recap returns the meters that couriers rode for a customer, by month.
func Recap(
	ctx context.Context, customer int, read ReadMonth,
) ([]int, error) {
	meters := make([]int, 12)
	g, ctx := errgroup.WithContext(ctx)
	g.SetLimit(4)
	for i := range meters {
		m := time.Month(i + 1)
		g.Go(func() error {
			n, err := read(ctx, customer, m)
			if err != nil {
				return fmt.Errorf("%s: %w", m, err)
			}
			meters[i] = n
			return nil
		})
	}
	if err := g.Wait(); err != nil {
		return nil, fmt.Errorf("recap: %w", err)
	}
	return meters, nil
}
```

`g.Go` starts a goroutine, or waits until one of the four places is free.
`g.Wait` waits for all of them and returns the first error.[^errgroup] The recap
now takes 9.9 seconds:

```text Twelve months in four slots, in three rounds of 3.3 seconds
           0 s           3.3 s         6.6 s         9.9 s
           ┌─────────────┬─────────────┬─────────────┐
 slot 1    │ January     │ May         │ September   │
 slot 2    │ February    │ June        │ October     │
 slot 3    │ March       │ July        │ November    │
 slot 4    │ April       │ August      │ December    │
           └─────────────┴─────────────┴─────────────┘
```

_Figure: Four at a time makes three rounds, and the recap takes as long as three
months instead of twelve._

Within a round the months finish in any order. That does no harm, because each
goroutine writes to its own element of `meters`, and `Wait` makes sure that we
read them afterwards. This is the best answer to "how do I keep the order" for
anything that fits into memory. If you receive results from a channel instead,
send the index along and sort at the end.

### What happens when March is damaged

The context that `WithContext` returns is canceled as soon as one of the
functions returns an error. If March fails after a second, the other three get
word and stop, and the recap returns `recap: March: file is damaged` after that
one second. The months that hadn't begun still get started, with a context
that's already done, and give up at once. With 100,000 tasks, you may want to
leave the loop yourself when `ctx.Err()` isn't nil. Then return an error if
`Wait` has none, because the tasks you never started can't report it.

Compare that with `Promise.all`, which looks so similar. It also rejects at the
first failure, but the remaining operations aren't canceled.[^all] They go on
with nobody waiting for them. `Wait` returns only when every function has. That
has a price you know from [chapter 8](./goroutines-channels-select.md): a
function that ignores its context holds up everybody.

Three more things about `errgroup` that we learned the slow way:

- **After `Wait` its context is dead**, even if everything went well. `Wait`
  cancels it on the way out. `g, ctx :=` has hidden the outer `ctx`, so a
  `save(ctx, meters)` further down fails with `context canceled`, every time.
  Exercise 3 is this one.
- **You get the first error and no others.** If each failure matters, return nil
  and store the error in a slice, next to the result.
- **It doesn't catch panics.** A panic in one task ends the program, as in any
  goroutine.

### The limit belongs to the computer

The new recap had gone out on Friday 18 December. At seven, Marit called again.
The hum had become more of a whine.

We had put a limit of four into `Recap`, so each customer read four files at a
time. At seven o'clock there were 70 customers, so up to 4 × 70 = 280 reads
competed for one disk. The limit was per call, and the thing that suffers is a
single computer that couldn't care less how many calls there are. The number we
needed was one for all of them together, and it belongs next to the computer:

```go
// Archive reads trips from the old files. It is safe for concurrent use and
// reads at most eight months at a time, whoever asks.
type Archive struct {
	slots chan struct{}
	read  func(ctx context.Context, customer int, m time.Month) (int, error)
}

func (a *Archive) Month(
	ctx context.Context, customer int, m time.Month,
) (int, error) {
	select {
	case a.slots <- struct{}{}:
		defer func() { <-a.slots }()
	case <-ctx.Done():
		return 0, ctx.Err()
	}
	return a.read(ctx, customer, m)
}
```

`slots` is a buffered channel of size eight, used as a _semaphore_: something
that lets a fixed number of goroutines in at a time. Sending takes a slot, and
receiving gives it back. The same 70 customers now cause at most eight reads at
a time. When all eight are taken, the ninth caller waits, and it can stop
waiting when its customer leaves. Forget the second case, and the queue fills up
with people who have gone home.

This is also one of the few buffered channels whose size needs no defense. The
number is the whole point of it. We found the eight by trying: with more, the
disk under the desk got slower for everybody.

`g.SetLimit(4)` stayed, so that one customer can't take all eight. If your jobs
differ in size, `golang.org/x/sync/semaphore` lets each one take several
slots.[^semaphore]

## Two hundred photos

When nobody opens the door, couriers leave the bag there and take a photo.
That's about 200 a day. Ruben, who takes the customers' calls, wants to see them
next to the order, and small, since his screen shows forty at once. The first
time he opens the list of a day, the server does three things with each photo.
Fetching it takes 200 ms, mostly spent waiting for the network. Shrinking it is
50 ms of hard work for one core, and saving it takes 20 ms in the database. One
photo after the other, that makes 54 seconds, and Ruben spends them on the phone
with somebody who is hungry.

So do the three steps for a photo in one function, and hand it to an `errgroup`.
We have four cores, so the limit is four, and the job takes 13.5 seconds.

But look at what those four goroutines do. They spend most of their time waiting
for the network, and the cores are bored. A limit of 16 would keep the network
busy, and then up to 16 goroutines would want to shrink at the same time. The
two steps need two limits, so give the hard one its own semaphore:

```go
g, ctx := errgroup.WithContext(ctx)
g.SetLimit(16)
cores := make(chan struct{}, 4)
for _, order := range orders {
	g.Go(func() error {
		photo, err := s.Load(ctx, order)
		if err != nil {
			return fmt.Errorf("loading %d: %w", order, err)
		}
		cores <- struct{}{}
		small, err := s.Shrink(ctx, photo)
		<-cores
		if err != nil {
			return fmt.Errorf("shrinking %d: %w", order, err)
		}
		return s.Save(ctx, small)
	})
}
return g.Wait()
```

That takes 3.6 seconds, and each photo's story can still be read from top to
bottom in one place.

### When a pipeline is worth it

Many articles would have started with a _pipeline_: stages connected by
channels, each with its own goroutines.[^pipelines] We'd do that when something
has to happen _between_ the photos. Here it's the database. Saving 20 photos in
one go takes about as long as saving one. But a goroutine that looks after a
single photo can't collect 20 of them.

```mermaid
flowchart LR
  accTitle: A pipeline for photos
  accDescr: One goroutine sends order numbers. Sixteen goroutines load photos, four shrink them, and one collects them in batches of twenty and saves them.
  O[1: order numbers] -->|todo| L[16: load]
  L -->|loaded| S[4: shrink]
  S -->|small| B[1: collect 20 and save]
```

_Figure: Each stage has as many goroutines as its own work can use, and the last
one sees all the photos and can save them in batches._

The numbers say how many goroutines each stage has. Several goroutines that
receive from one channel are a _worker pool_. Spreading the work over them is
called fan-out, and bringing the results back into one channel is fan-in. One
function does both:

```go
// stage starts n workers that turn every value from in into one for the channel
// it returns. That channel is closed when all of them have ended.
func stage[In, Out any](
	ctx context.Context, g *errgroup.Group, n int,
	in <-chan In, work func(context.Context, In) (Out, error),
) <-chan Out {
	out := make(chan Out)
	var workers sync.WaitGroup
	workers.Add(n)
	for range n {
		g.Go(func() error {
			defer workers.Done()
			for v := range in {
				result, err := work(ctx, v)
				if err != nil {
					return err
				}
				select {
				case out <- result:
				case <-ctx.Done():
					return ctx.Err()
				}
			}
			return nil
		})
	}
	g.Go(func() error {
		workers.Wait()
		close(out)
		return nil
	})
	return out
}
```

Follow an error through it. A worker returns, and the group cancels `ctx`.
Whoever is stuck in a send sees that and returns. When all workers of a stage
are gone, its channel closes, which ends the `range` of the next stage. Now
write `out <- result` without the `select`. The first full disk leaves you with
a handful of goroutines that wait for a receiver who has left, as in
[chapter 8](./goroutines-channels-select.md).

With `stage`, the pipeline itself is short:

```go
loaded := stage(ctx, g, 16, todo, s.Load)
small := stage(ctx, g, 4, loaded, s.Shrink)
```

In front of it a goroutine sends the order numbers. Behind it one collects 20
photos at a time, saves them, and doesn't forget the last few when `small`
closes ([`photos.go`](./code/libs/photos/photos.go)). Here are all four
versions, in a test with a simulated clock and exactly the times from above:

| Version                            | Time   | Trips to the database |
| ---------------------------------- | ------ | --------------------- |
| One after the other                | 54 s   | 200                   |
| One limit of 4                     | 13.5 s | 200                   |
| A limit of 16, and 4 for the cores | 3.6 s  | 200                   |
| Pipeline with batches of 20        | 2.7 s  | 10                    |

The step from the first row to the third is worth having. The last row saves
another second, for twice the code. No arrangement will save much more, because
shrinking 200 photos at 50 ms each keeps four cores busy for 2.5 seconds. We
took the last row because of the right-hand column, since the database had other
things to do. Without the batches we would have stopped at the third row.

So start with a loop, an `errgroup`, and a limit. Goroutines are cheap enough to
start one per photo. A pool of workers that lives on makes sense when the work
never ends, or when each worker owns something expensive, like a connection.

## Ten texts a second

When Wim turns into your street, you get a text. The company that delivers those
takes five at once from us and ten a second after that, and refuses the rest. On
a rainy Friday we have more than that.

A semaphore doesn't help. It limits how many are under way at once, and says
nothing about how many there are per second. If a text takes 20 milliseconds to
hand over, one goroutine alone manages 50. This needs a _rate limit_.

You can build one from a ticker: `for range time.Tick(100 * time.Millisecond)`,
and one text per round. For a job at night that's fine. During the evening it's
too strict. The ticks of a quiet minute are lost, and five texts that arrive
together take half a second for no reason. `golang.org/x/time/rate` keeps a
bucket of tokens. It fills at a steady rate up to a maximum, and every text
takes one out:[^rate]

```go
// NewSender returns a Sender for ten messages a second, five of them at once.
func NewSender(
	send func(ctx context.Context, phone, text string) error,
) *Sender {
	return &Sender{limit: rate.NewLimiter(10, 5), send: send}
}

// Send waits for its turn and sends a message.
func (s *Sender) Send(ctx context.Context, phone, text string) error {
	if err := s.limit.Wait(ctx); err != nil {
		return fmt.Errorf("waiting to send a text: %w", err)
	}
	return s.send(ctx, phone, text)
}
```

We sent nine at once, and these are the moments at which they left:

```text
[0s 0s 0s 0s 0s 100ms 200ms 300ms 400ms]
```

The first five empty the bucket. After that there's a new token every tenth of a
second. So as many as 14 texts can leave before the first second is over, and
our company allows that. If yours counts strictly by the second, burst and rate
together must stay within its limit.

`Wait` is clever about deadlines. If the token would come too late, it doesn't
wait for the deadline to pass. It fails right away, with
`rate: Wait(n=1) would exceed context deadline`. That error doesn't wrap
`context.DeadlineExceeded`, so `errors.Is` won't recognize it.

Its sister `Allow` never waits, and returns false when there's no token. Use it
at your own front door, where a caller who comes too often gets a 429.

The limiter knows about one process. Run two servers, and together they send
twenty a second. Give each half, or let one program do all the sending.

## Work that nobody asked for

Some work has no request behind it. All evening, again and again,
`dispatch-worker` looks for offers that nobody answered and closes them. For
that it needs a clock, and a way to stop:

```go
// Every calls f now and then every d, until ctx is done. It never runs f twice
// at once, and it returns after the last call of f has.
func Every(ctx context.Context, d time.Duration, f func(context.Context)) {
	tick := time.Tick(d)
	for {
		f(ctx)
		select {
		case <-tick:
		case <-ctx.Done():
			return
		}
	}
}
```

It calls `f` before it waits for the first tick. Otherwise nothing happens for a
whole period after each start, and you'd wonder whether it works.

What if `f` takes longer than `d`? We ran it with a period of 30 seconds and
made the second call last 70. These are the times at which `f` started:

```text
[0s 30s 1m40s 2m0s 2m30s]
```

The second call ends at 1:40. Two ticks fell due while it ran. One was kept and
the other dropped, so the third call starts immediately. The next one follows
only 20 seconds later, when the clock is back in step. A ticker drops ticks for
slow receivers and never piles them up.[^ticker] If you want a pause of 30
seconds between two calls, whatever they take, use `time.After(d)` in the
`select`.

Older code says `time.NewTicker`, with a `defer ticker.Stop()` below it, and
warnings about `time.Tick`. Until Go 1.23 a ticker that wasn't stopped stayed in
memory forever. Now the garbage collector takes it, and the documentation sees
no reason to avoid `Tick`.[^ticker] The same release repaired `Timer.Reset`. You
used to have to stop a timer and empty its channel first, in a little dance that
most people got wrong. Since then no old value can turn up after a
`Reset`.[^timers]

### Once a day is harder than once a second

Old photos should go after 30 days. So call `Every` with 24 hours? It would even
appear to work, because `f` runs at each start, and we deploy on most days. In a
quiet week it runs once a day. In a busy one it runs on every deploy, in the
middle of dinner.

Leave out the first call, and it might never run at all. The clock of a ticker
starts with the process, and few of our processes get to be 24 hours old.

Ask often, and do it rarely. The worker looks all the time whether there's
something to do: photos older than 30 days, or a week that has ended and isn't
paid yet. The database remembers what has been done, so a restart changes
nothing. It is also the place where two workers can agree on who does it. You'll
have a second one some day, and a ticker in each would pay everybody twice.

## Leaving politely

We deploy on most days, so a server is stopped on most days. The platform sends
it a signal, SIGTERM as a rule. By default a Go program then ends at once, with
whatever it had in its hands.[^signal]

[`stopping`](./code/lessons/patterns/stopping/main.go) is a small server that
finishes first. It runs a job every minute, like the worker, and serves
requests, like `dispatchd`. It starts here:

```go
func main() {
	ctx, stop := signal.NotifyContext(
		context.Background(), os.Interrupt, syscall.SIGTERM)
	context.AfterFunc(ctx, stop) // a second Ctrl-C ends the program at once
	if err := run(ctx, os.Stdout, "localhost:8111"); err != nil {
		log.Fatal(err)
	}
}
```

`signal.NotifyContext` turns a signal into a canceled context. The second line
restores the usual behavior after the first signal, so that an impatient person
at the keyboard can still get out. In `run`, after the listener is open:

```go
ctx, cancel := context.WithCancel(ctx)
var jobs sync.WaitGroup
defer jobs.Wait() // runs after cancel
defer cancel()
jobs.Go(func() {
	patterns.Every(ctx, time.Minute, func(context.Context) {
		logger.Print("closing old offers")
	})
})
```

Then it serves until something ends it:

```go
failed := make(chan error, 1)
go func() { failed <- server.Serve(listener) }()
logger.Print("ready")

select {
case err := <-failed:
	return fmt.Errorf("serving: %w", err)
case <-ctx.Done():
}
logger.Print("stopping: ", context.Cause(ctx))

last, cancelLast := context.WithTimeout(
	context.WithoutCancel(ctx), 10*time.Second)
defer cancelLast()
if err := server.Shutdown(last); err != nil {
	return fmt.Errorf("stopping the server: %w", err)
}
logger.Print("all requests are answered")
return nil
```

We told it that an order was delivered, which takes two seconds here, and
pressed Ctrl-C after one:

```text
08:15:37 closing old offers
08:15:37 ready
08:15:37 1047312 arrived
08:15:38 stopping: interrupt signal received
08:15:39 1047312 stored
08:15:39 all requests are answered
```

`Shutdown` closes the listener, so nobody new comes in, and then waits for the
requests that are being served.[^shutdown] The order is stored a second after
the signal, and the courier gets his answer.

It needs a context, and the obvious one is wrong. `ctx` is already done, since
that is how we got here. Pass it to `Shutdown`, and it gives up immediately.
Hence `WithoutCancel` with ten seconds of its own. Those must be fewer than your
platform allows between SIGTERM and pulling the plug
([chapter 29](./building-shipping-running.md)).

The two `defer` lines are in the right order because deferred calls run
backwards. First `cancel` tells the jobs to stop, and then `Wait` waits for
them. Both run on every way out, also when the server fails without any signal.
Swap them, and in that case the program waits forever for a job that nobody has
told.

The line `interrupt signal received` comes from `context.Cause`. Go 1.26 added
it.[^go126] Before, the cause was only `context canceled`.

## Who is still in there?

Rules prevent most leaks. For the rest you need to be able to look. In tests,
the simplest tool is `testing/synctest` (Go 1.25), which fails a test that
leaves blocked goroutines behind
([chapter 22](./fuzzing-benchmarks-synctest.md)). Most of the timings in seconds
that you've read here come from such tests.

For tests that can't use it, there is `go.uber.org/goleak`. Uber's style guide
recommends it for every package that starts goroutines.[^uber-goroutines] You
add one line, `defer goleak.VerifyNone(t)`. We gave it `first` from
[chapter 8](./goroutines-channels-select.md), which offers an order and forgets
the losers:

```text
--- FAIL: TestFirst (0.45s)
    leftover_test.go:15: found unexpected goroutines:
        [Goroutine 22 in state chan send, with ...first.func1 on top of the ...
        example.com/libs/leftover.first.func1()
        	example.com/libs/leftover/leftover.go:12 +0x48
        created by example.com/libs/leftover.first in goroutine 21
        ...
```

Its rule is simple: whatever is still running at the end of a test, after a
short grace period, is suspicious.[^goleak] So it can also complain about a
goroutine that is only slow. On a server it's no use, because something is
always running there. Its last release, 1.3.0, is from October 2023, which for a
tool that does one thing isn't a bad sign. In new code we use `synctest` and
don't add it.

### Asking a running server

What would have helped in November is a tool for production. When chapter 8's
leak filled 256 MB, all Ines had was a graph that climbed for seventeen days. Go
1.27 has a new profile for this, `goroutineleak`. It asks the garbage collector.
A goroutine that waits on a channel can only go on if somebody else can get at
that channel. If the collector finds no way to reach it from any goroutine that
can still run, nobody ever will, and the goroutine is leaked.[^leak]

If your server already has the endpoints of `net/http/pprof`, the profile is
there, at `/debug/pprof/goroutineleak`. Don't show those endpoints to the public
([chapter 20](./logs-metrics-traces.md)). Ines wrote a little server around the
function from November, to see whether the profile would have caught it:

```go
mux.HandleFunc("GET /debug/pprof/", pprof.Index)
```

```go
// first is the function from chapter 8.
func first(couriers []string, ask func(string) answer) string {
	accepted := make(chan string)
	for _, name := range couriers {
		go func() {
			if ask(name).yes {
				accepted <- name
			}
		}()
	}
	return <-accepted
}
```

She offered 50 orders, and all three couriers accepted every one. That leaves
100 goroutines in `accepted <- name`. The server is
[`leaky`](./code/lessons/patterns/leaky/main.go):

```text
$ go run ./patterns/leaky &
$ for i in $(seq 50); do curl -X POST localhost:8110/v1/offer; done
...
```

She asked for the ordinary goroutine profile and then for the new one:

```text
$ curl 'localhost:8110/debug/pprof/goroutine?debug=1'
goroutine profile: total 103
100 @ 0x1029e8728 0x1029798a4 0x1029794b8 0x102b97458 0x1029ef764
#	0x102b97457	main.first.func1+0x47	.../patterns/leaky/main.go:26
...
$ curl 'localhost:8110/debug/pprof/goroutineleak?debug=1'
goroutineleak profile: total 0
```

One hundred goroutines are stuck at line 26, and the leak profile has found
none.

We didn't believe it either, and it cost us an evening with the source of the
runtime.

For a goroutine that waits to send, the runtime keeps two pointers. One leads to
the channel, and one to the value. When it looks for leaks, it ignores the
first, or every channel would be reachable. It doesn't ignore the second.[^mgc]
And `name` lives in the closure, right next to `accepted`:

```text The path by which the collector reaches a channel that nobody can use
 waiting to send          closure of the goroutine
 ┌─────────────────┐      ┌──────────┐
 │ channel         │      │ ask      │
 │   (ignored)     │      ├──────────┤
 │ value ──────────┼────> │ name     │
 └─────────────────┘      ├──────────┤      ┌───────────────┐
                          │ accepted ├────> │ the channel   │
                          └──────────┘      └───────────────┘
```

_Figure: The value to be sent leads to the closure, and the closure leads to the
channel, so the channel looks as if somebody could still use it._

So a goroutine that is stuck in a plain `accepted <- name`, with a `name` it
captured, hides its own leak. It also hides everybody else who is stuck on that
channel. `j.out <- j.result` does the same when both are fields of one struct.
Three things don't hide it: a send in a `select`, a variable that is assigned
again once the goroutine exists, and a value of more than 128 bytes.

We measured this with Go 1.27.5, and found nothing about it in the
documentation. The design says that both pointers are hidden,[^leakdesign] but
for channels the code hides only the first. Don't look for it with `-race`: that
build copies the value before it sends, and the profile finds everything. A zero
isn't proof, then, even for a leak as simple as this one.

In your code it helps to send something that was made inside the goroutine:

```go
if a := ask(name); a.yes {
	accepted <- a
}
```

The server has this version at `/v2/offer`. It leaks just as much, and now the
profile sees it:

```text
goroutineleak profile: total 100
100 @ 0x104b60728 0x104af18a4 0x104af14b8 0x104d0f4b4 0x104b67764
#	0x104d0f4b3	main.firstAnswer.func1+0x43	.../patterns/leaky/main.go:39
```

There it is, with the file and the line, on the first evening instead of the
seventeenth. `go tool pprof -list firstAnswer` with the same address, but
without `?debug=1`, prints the source, with the count next to the line. It also
leaves a copy of the profile in `~/pprof`.

> [!NOTE]
> Go 1.28: the first release candidate, 1.28rc1, gave the same results in all
> these cases. Try the first version of the server again before you rely on a
> zero.

### One quiet courier

Then Ines put Joost's phone back into his jacket. In chapter 8 he never
answered, and his goroutine sat in `ask`, waiting for his reply channel. The
server keeps that channel in a map, for the day he finds the phone. Again 50
orders, to `/v2/offer`:

```text
$ go run ./patterns/leaky Joost
```

```text
goroutineleak profile: total 0
```

Joost himself isn't in it, and that's by design. The server can reach his
channel through the map, so he might still answer. But the 50 late couriers have
vanished from the report as well. Joost's goroutine holds `accepted`, because it
would send into it if he said yes. As long as he might, somebody might still get
to `accepted`, and nobody can prove that Aya is stuck.

```mermaid
flowchart TD
  accTitle: How one waiting goroutine hides another
  accDescr: The server reaches Joost's reply channel through its map. The goroutine that waits on it counts as alive. It holds the accepted channel, so the goroutine that is stuck sending on accepted counts as alive too.
  S["server's map"] --> R["Joost's reply channel"]
  R -->|may wake| J[goroutine asking Joost]
  J -->|holds| A[accepted]
  A -->|may wake| Y["Aya's goroutine"]
```

_Figure: Everything the server can still reach counts as alive, and one patient
goroutine is enough to vouch for the rest._

The documentation is open about it: a channel that can be reached through a
global variable or a running goroutine is never reported. In return there are
hardly any false alarms.[^leak] It covers channels, `select`, and the locks and
groups of `sync`. It doesn't cover the iterators that
[chapter 6](./iterators.md) forgot.

We gave it the two bags of [chapter 9](./sync-and-memory-model.md), which wait
for each other's mutex, and it found both goroutines. With the bags in a map
that the server uses, as they would be in real life, it said nothing about them.

So we use both profiles. We ask for the leak profile once a day, since each
request costs a garbage collection. Any number above zero is a bug with a line
number. The ordinary one, `goroutine?debug=1`, is sorted by count. If the graph
climbs and the leak profile is silent, take the ordinary one twice, an hour
apart. Look for the line whose count has grown. That finds Joost, the couriers,
and the bags.

| Tool                       | Where          | Finds                               |
| -------------------------- | -------------- | ----------------------------------- |
| `synctest` (Go 1.25)       | Tests          | Goroutines still blocked at the end |
| `goleak`                   | Tests          | Every goroutine still there         |
| `goroutineleak` (Go 1.27)  | Running server | Those that can provably never go on |
| `goroutine?debug=1`, twice | Running server | Whatever grows, and you judge       |

Marit's computer is quiet again. She has asked whether it could hum just a
little, from December to February.

## Cheat sheet

| Situation                             | Do this                                                        |
| ------------------------------------- | -------------------------------------------------------------- |
| Hear that a customer has left         | `r.Context()`, after reading the body                          |
| Stop waiting when asked               | `case <-ctx.Done(): return ctx.Err()`                          |
| Stop calculating when asked           | `if err := ctx.Err(); err != nil { return err }` in the loop   |
| Limit a wait                          | `context.WithTimeout`, then `defer cancel()`                   |
| Say which limit it was                | `WithTimeoutCause`, with a cause that wraps `DeadlineExceeded` |
| Finish although the caller has gone   | `context.WithoutCancel`, and a new timeout                     |
| Stop something that takes no context  | `context.AfterFunc(ctx, func() { conn.Close() })`              |
| Several tasks that can fail           | `errgroup.WithContext`, `SetLimit`, `Wait`                     |
| Keep results in order                 | One element of a slice for each task                           |
| Protect something scarce              | `slots <- struct{}{}` in a `select`, next to the thing itself  |
| So many per second                    | `rate.NewLimiter(10, 5)`, then `Wait(ctx)`                     |
| Work that comes round again and again | `time.Tick` and `ctx.Done()` in one `select`                   |
| Once a day                            | Look often, and remember in the database                       |
| Stop on SIGTERM                       | `signal.NotifyContext`, then `Shutdown` with a fresh context   |
| Find leaks in production              | `/debug/pprof/goroutineleak?debug=1`, then `goroutine?debug=1` |

## Self-check

1. A function gets a `ctx`, never uses it, and passes it to nobody. What does
   the caller believe, and what happens when they cancel?
2. Why does `Offer` call `cancel()` after the send, and what would the buffer be
   for if only one courier could ever accept?
3. In `run`, the ten seconds for `Shutdown` come from a context made with
   `WithoutCancel(ctx)`. Why not `context.Background()`? Both would work.
4. Each customer may read four months at a time, and the archive allows eight in
   total. What would go wrong with only the first limit, and what with only the
   second?
5. The leak profile says `total 0`, and your graph of goroutines has climbed all
   week. Name two ways in which both can be true.
6. Why does the recap end when Bram leaves, while the delivery doesn't end when
   Wim does?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** The recap has a timeout of 2 seconds with the cause "recap over
   2s". From that context you derive one for a month, with 10 seconds and the
   cause "month over 10s". What do `Err` and `Cause` of the inner one say, and
   when? Predict it, and then try.
2. **Easy.** Write `sleep(ctx context.Context, d time.Duration) error`. It waits
   for `d`, or until `ctx` is done, and says which it was.
3. **Medium.** This fails with `context canceled`, also on the best of days.
   Find out why, and repair it.

   ```go
   func recapAndSave(ctx context.Context, customer int) error {
   	meters := make([]int, 12)
   	g, ctx := errgroup.WithContext(ctx)
   	for i := range meters {
   		g.Go(func() (err error) {
   			meters[i], err = readMonth(ctx, customer, time.Month(i+1))
   			return err
   		})
   	}
   	if err := g.Wait(); err != nil {
   		return err
   	}
   	return save(ctx, customer, meters)
   }
   ```

4. **Medium.** This pool has sent a hundred thousand texts, with an error now
   and then, and no trouble. One evening the provider was down, and the function
   never returned. How many failures does it survive? Repair it.

   ```go
   func sendAll(orders []int, send func(int) error) error {
   	jobs := make(chan int)
   	var g errgroup.Group
   	for range 4 {
   		g.Go(func() error {
   			for order := range jobs {
   				if err := send(order); err != nil {
   					return err
   				}
   			}
   			return nil
   		})
   	}
   	for _, order := range orders {
   		jobs <- order
   	}
   	close(jobs)
   	return g.Wait()
   }
   ```

5. **Medium.** We deploy on most days, and in March the disk with the photos is
   full. Explain it from this code, and say what you'd do.

   ```go
   go func() {
   	for range time.Tick(24 * time.Hour) {
   		deleteOldPhotos()
   	}
   }()
   ```

6. **Medium.** Decide for each of these whether it may travel in a context, and
   why: the ID of a trace, the courier who is logged in, the language of the
   customer, the database pool, a flag `dryRun`.
7. **Medium.** Bram would rather see eight months now than twelve months never.
   Write a recap that stops after 5 seconds and returns the months it has,
   together with a list of those that are missing. One damaged month must not
   cost him the others. When is it safe to read the results?
8. **Hard.** Marit has copied her files to a second computer. Write
   `fromEither(ctx, first, second)`, which asks the first one. If it hasn't
   answered within 500 ms, or has failed, it asks the second one too. The first
   good answer wins, and the loser is told to stop. Leave no goroutine behind
   that waits forever.
9. **Hard.** The export of a year has two million lines, and each needs an
   address that takes 200 ms to look up. The lines must come out in their order,
   and you can't hold them all in memory. Write a function that runs at most `n`
   lookups at a time and yields the results in the order of the input. A channel
   of channels may help.

## Sources

[^request]:
    The Go Authors,
    [_http.Request.Context_](https://pkg.go.dev/net/http#Request.Context), Go
    1.27 documentation, 2026.

[^asyncio]:
    Python Software Foundation,
    [_Coroutines and tasks_](https://docs.python.org/3/library/asyncio-task.html#task-cancellation),
    section "Task cancellation", Python 3.15 documentation, read on 30
    December 2026.

[^sqlcancel]:
    The Go Authors,
    [_Canceling in-progress operations_](https://go.dev/doc/database/cancel-operations),
    go.dev.

[^context]:
    The Go Authors, [_Package context_](https://pkg.go.dev/context), Go 1.27
    documentation, 2026.

[^exec]:
    The Go Authors,
    [_exec.CommandContext_](https://pkg.go.dev/os/exec#CommandContext), Go 1.27
    documentation, 2026.

[^background]:
    The Go Authors,
    [`net/http/server.go`](https://github.com/golang/go/blob/go1.27.5/src/net/http/server.go),
    method `(*conn).serve`, Go 1.27.5.

[^cause]:
    The Go Authors,
    [`net/http/transport.go`](https://github.com/golang/go/blob/go1.27.5/src/net/http/transport.go)
    and
    [`net/http/internal/http2/transport.go`](https://github.com/golang/go/blob/go1.27.5/src/net/http/internal/http2/transport.go),
    Go 1.27.5.

[^nginx499]:
    nginx,
    [`ngx_http_request.h`](https://github.com/nginx/nginx/blob/release-1.29.4/src/http/ngx_http_request.h),
    comment at `NGX_HTTP_CLIENT_CLOSED_REQUEST`, release 1.29.4.

[^structs]:
    Jean Barkhuysen and Matt T. Proud,
    [_Contexts and structs_](https://go.dev/blog/context-and-structs), The Go
    Blog, 2021.

[^errgroup]:
    The Go Authors,
    [_Package errgroup_](https://pkg.go.dev/golang.org/x/sync@v0.25.0/errgroup),
    golang.org/x/sync v0.25.0, 2026.

[^semaphore]:
    The Go Authors,
    [_Package semaphore_](https://pkg.go.dev/golang.org/x/sync@v0.25.0/semaphore),
    golang.org/x/sync v0.25.0, 2026.

[^all]:
    MDN contributors,
    [_Promise.all()_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/all),
    MDN Web Docs, read on 30 December 2026.

[^pipelines]:
    Sameer Ajmani,
    [_Go Concurrency Patterns: Pipelines and cancellation_](https://go.dev/blog/pipelines),
    The Go Blog, 2014.

[^rate]:
    The Go Authors,
    [_Package rate_](https://pkg.go.dev/golang.org/x/time@v0.16.0/rate),
    golang.org/x/time v0.16.0, 2026.

[^ticker]:
    The Go Authors, [_time.NewTicker_](https://pkg.go.dev/time#NewTicker) and
    [_time.Tick_](https://pkg.go.dev/time#Tick), Go 1.27 documentation, 2026.

[^timers]:
    The Go Authors, [_Go 1.23 Release Notes_](https://go.dev/doc/go1.23),
    section "Timer changes", 2024.

[^signal]:
    The Go Authors, [_Package signal_](https://pkg.go.dev/os/signal), section
    "Default behavior of signals in Go programs", Go 1.27 documentation, 2026.

[^shutdown]:
    The Go Authors,
    [_http.Server.Shutdown_](https://pkg.go.dev/net/http#Server.Shutdown), Go
    1.27 documentation, 2026.

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26),
    section "os/signal", 2026.

[^uber-goroutines]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#dont-fire-and-forget-goroutines),
    section "Don't fire-and-forget goroutines".

[^goleak]:
    Uber, [_goleak_](https://github.com/uber-go/goleak/tree/v1.3.0),
    v1.3.0, 2023.

[^leak]:
    Vlad Saioc,
    [_Goroutine Leak Profiles_](https://go.dev/blog/goroutine-leak-profiles),
    The Go Blog, 2026.

[^mgc]:
    The Go Authors,
    [`runtime/mgc.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/mgc.go),
    function `setSyncObjectsUntraceable`, Go 1.27.5.

[^leakdesign]:
    Georgian-Vlad Saioc and Milind Chabbi,
    [_Proposal: Goroutine leak detection via garbage collection_](https://go.googlesource.com/proposal/+/master/design/74609-goroutine-leak-detection-gc.md),
    Go design document 74609, 2025.

## Further reading

- Vlad Saioc's article on leak profiles, cited above. The second half is a
  collection of leaks from real code, in rising order of cunning.
- Sameer Ajmani's article on pipelines, also cited above. It invents the done
  channel step by step, before there was a `context` package to hold it.
- Georgian-Vlad Saioc, I-Ting Angelina Lee, Anders Møller, and Milind Chabbi,
  [_Dynamic Partial Deadlock Detection and Recovery via Garbage Collection_](https://dl.acm.org/doi/10.1145/3676641.3715990),
  ASPLOS, 2025. The research behind the leak profile, which went one step
  further and also got rid of the leaked goroutines.
- The source of
  [`errgroup`](https://github.com/golang/sync/blob/v0.25.0/errgroup/errgroup.go).
  It fits on a few screens, and a comment in it argues why panics aren't caught.
