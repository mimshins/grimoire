---
title: Fuzzing, benchmarks and concurrent tests
summary:
  Three bugs that got past good tests, one in time, one in the input, and one in
  a measurement, and the tools in Go's toolchain that find them.
type: open
status: reviewed
tags: [go, testing, fuzzing, concurrency, benchmarks]
last-verified: 2026-12-30
chapter: 22
terms:
  synctest: "#forty-five-seconds-in-no-time"
  bubble: "#forty-five-seconds-in-no-time"
  durably blocked: "#what-moves-the-clock"
  fuzzing: "#a-hundred-thousand-reports-a-second"
  corpus: "#what-a-fuzzer-cant-guess"
  benchmark: "#the-faster-function-was-slower"
  benchstat: "#ten-runs-and-a-second-opinion"
---

# Fuzzing, benchmarks and concurrent tests

## TL;DR

- Run a test that waits inside `synctest.Test` (Go 1.25). Its clock jumps to the
  next timer, so you can test real durations, to the nanosecond, in no time.
- Use `synctest.Sleep` (Go 1.27) to let time pass and the other goroutines
  settle. The clock stands still while anybody waits for a mutex or a real
  network.
- A fuzz test states what must hold for every input. A crasher becomes a file
  that runs with every `go test` from then on.
- A fuzzer that finds nothing has proved nothing. It stays close to the seeds
  you give it, so give it the odd ones.
- Benchmark with `b.Loop` (Go 1.24), ten runs, and benchstat. Let old and new
  take turns, and ask what the second iteration works on.

## It only fails on Mondays

When an order is offered to a courier, the courier has 45 seconds to say yes. In
November, when offers still lived in memory, a type called `Desk` kept them, and
a timer closed each one. This was its test:

```go
func TestOfferCloses(t *testing.T) {
	desk := NewDesk(time.Second) // 45 seconds in production
	desk.Offer(order, "Aya", "Joost")

	time.Sleep(500 * time.Millisecond)
	if !desk.IsOpen(order) {
		t.Error("closed after half a second")
	}
	time.Sleep(1500 * time.Millisecond)
	if desk.IsOpen(order) {
		t.Error("still open after two seconds")
	}
}
```

It slept for two seconds and passed, every day except some Mondays. Before nine
on a Monday the update bot from [chapter 12](./living-with-dependencies.md)
opens its pull requests in all our repositories. The build server then works on
all of them at once. Ines looked at the red build, pressed "run again", and it
was green. She did that three Mondays in a row before it began to annoy her.

You can have a Monday whenever you like. On Linux or macOS, build the test,
start it, and stop the whole process for one second while it sleeps. The
commands of this chapter run in `code/lessons`:

```text
$ go test -c -tags broken -o first.test ./fuzzing/first
$ ./first.test -test.run OfferCloses & sleep 0.2
$ kill -STOP $!; sleep 1; kill -CONT $!; wait
--- FAIL: TestOfferCloses (2.71s)
    desk_test.go:19: closed after half a second
FAIL
```

We did this ten times, and it failed nine times. The test assumes that half a
second of sleep ends well before a timer of one second does. After a pause both
are over at once, and nobody promised which of them goes first.

The usual repair is longer sleeps. With a timer of five seconds and a sleep of
ten the red builds get rare, and the test takes ten seconds. Multiply that by
every timer in Dispatch, and people stop running the tests. Kofi, who had joined
the backend team a few months earlier, asked something else. Production waits 45
seconds. Why had nobody ever tested the 45?

## Forty-five seconds in no time

Because nobody wants to sit through them. With `testing/synctest` (Go 1.25) you
don't have to:

```go
func TestOfferCloses(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		desk := NewDesk()
		desk.Offer(order, "Aya", "Joost")

		synctest.Sleep(answerTime - time.Nanosecond)
		if !desk.IsOpen(order) {
			t.Error("closed too early")
		}
		synctest.Sleep(time.Nanosecond)
		if desk.IsOpen(order) {
			t.Error("still open after 45 seconds")
		}
	})
}
```

```text
--- PASS: TestOfferCloses (0.00s)
```

`synctest.Test` runs a function in a _bubble_: a test goroutine, everything it
starts, and a clock of their own. In a bubble the `time` package uses that
clock. It begins at midnight UTC on 1 January 2000, and it doesn't tick. It
stands still while anyone has something to do, and when everyone is waiting it
jumps to the next moment that somebody is waiting for.[^synctest]

`Desk` knows nothing about this. It calls `time.AfterFunc` as it always did. If
you've used Jest's fake timers or Python's freezegun, look at what's missing.
Nothing gets patched, and no other test sees the fake clock.

`NewDesk` lost its argument along the way. The duration was only a parameter so
that the test could shorten it, and now `answerTime` is a constant of 45
seconds. The test checks the last nanosecond in which an offer is open and the
first in which it isn't. You'd never dare to write that with a real clock.

### The very same moment

The test calls `synctest.Sleep` and not `time.Sleep`. We tried it the other way
as well, with a sleep of exactly 45 seconds:

```go
desk.Offer(order, "Aya")
time.Sleep(45 * time.Second)
if desk.IsOpen(order) {
	t.Error("still open after 45 seconds")
}
```

Out of 2,000 runs (`-run SameMoment -count 2000`), 1,024 failed. The sleep and
the offer's timer end at the same instant, and the order of two such events is
random on purpose.[^testing-time]

So after a sleep you have to let the others finish. `synctest.Wait` does this.
It returns when every other goroutine in the bubble is blocked and can go no
further. `synctest.Sleep` (Go 1.27) is `time.Sleep` followed by `Wait`, and
nothing else.[^synctest] The notes of the proposal review call it incredibly
trivial, twice, once as the argument against it and once as the argument
for.[^sleep] Use it for every sleep in the test itself. The code under test
keeps calling `time.Sleep`.

`Wait` is also the way to show that something does _not_ happen. After it, an
event that hasn't come won't come until you do something or time passes.

## Lotte's ten seconds

Now that a minute cost nothing, Ines wrote down whole evenings. One of them came
from Lotte, a courier who had complained the Friday before. Her phone had shown
her an order, and it was gone before she had her glove off.

```go
func TestSecondRound(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		desk := NewDesk(45 * time.Second)
		desk.Offer(order, "Aya", "Joost")
		time.Sleep(35 * time.Second)
		desk.Decline(order, "Aya")
		desk.Decline(order, "Joost")

		desk.Offer(order, "Lotte")
		for second := range 45 {
			if !desk.IsOpen(order) {
				t.Fatalf("Lotte's offer closed after %d seconds", second)
			}
			synctest.Sleep(time.Second)
		}
	})
}
```

```text
--- FAIL: TestSecondRound (0.00s)
    desk_test.go:38: Lotte's offer closed after 10 seconds
```

Here is the code, as it had been running for two weeks:

```go
func (d *Desk) Offer(order int, couriers ...string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.open[order] = slices.Clone(couriers)
	time.AfterFunc(d.ttl, func() { d.expire(order) })
}
```

Aya and Joost said no, and the first round was over. Its timer didn't know that.
Ten seconds later it went off, looked up the order, and closed whatever it
found.

```text Two rounds of offers for one order, and the timer of the first one
seconds   0                       35        45                         80
          ├────────────────────────┤
round 1   │ Aya and Joost          │ both decline
          └─ timer 1 ────────────────────────↓ closes the order
                                   ├─────────┬──────────────────────────┤
round 2                            │ Lotte   │ nobody                   │
                                   └─────────┴──────────────────────────┘
```

_Figure: The first timer outlives its own round and ends the second one 35
seconds early._

The earlier test could never have shown this, and not because of its sleeps. It
made one offer and watched it. To see the bug you need two rounds, which take 80
seconds. Nobody writes a test that takes 80 seconds.

In the [repaired `Desk`](./code/lessons/fuzzing/desk.go) each round is a value
of its own, and a timer closes only the round it was made for:

```go
func (d *Desk) Offer(order int, couriers ...string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	r := &round{couriers: slices.Clone(couriers)}
	d.open[order] = r
	time.AfterFunc(answerTime, func() { d.expire(order, r) })
}

// expire closes a round, unless the order has moved on to another one.
func (d *Desk) expire(order int, r *round) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.open[order] == r {
		delete(d.open, order)
	}
}
```

Stopping the timer in `Decline` looks simpler, and it leaves a hole. `Stop` can
come too late, when the timer's function has already started and is waiting for
the lock. Comparing the rounds works in that case too.

The broken versions in this chapter are in
[`fuzzing/first`](./code/lessons/fuzzing/first/doc.go), and their failing tests
need a tag:

```sh
$ go test -tags broken -run SecondRound ./fuzzing/first
```

## What moves the clock

Sooner or later a test in a bubble hangs, and then you need the rule. A
goroutine is _durably blocked_ when only another goroutine of the same bubble
can wake it. Time moves when that is true for all of them:

```mermaid
flowchart LR
  accTitle: What a bubble does when its goroutines stop
  accDescr: While any goroutine can run or may be woken from outside, the clock stands still. When all are durably blocked, a pending Wait returns first. Without one the clock jumps to the next timer, if there is one and the test function is still running. Otherwise the test fails with a deadlock.
  A{All durably blocked?} -->|no| B[Clock stands still]
  A -->|yes| C{Wait called?}
  C -->|yes| D[Wait returns]
  C -->|no| E{Timer left, test still running?}
  E -->|yes| F[Clock jumps to it]
  E -->|no| G[Deadlock, test fails]
```

_Figure: The clock moves only when nobody in the bubble has anything left to do
and nobody outside can change that._

Follow `TestOfferCloses` through it. Its first sleep blocks the test until a
nanosecond before the offer ends, and nobody is in `Wait`, so the clock jumps
there. The offer is open. The second sleep ends at 45 seconds, together with the
offer's timer. Whichever runs first, the `Wait` inside `synctest.Sleep` returns
only when the timer's function has closed the order.

These count as durable: a sleep, a channel that was made in the bubble, a
`select` over such channels, `sync.Cond`, and a `WaitGroup` that belongs to the
bubble. These don't: a mutex, a system call, and reading from a file or a real
connection.[^synctest]

The mutex surprises people. Suppose one goroutine holds a lock and sleeps for
two seconds, and another one waits for that lock. The second one isn't durably
blocked, so the clock doesn't move, so the sleep never ends. The test hangs
until it times out. Exercise 5 has one of those. The Go team left mutexes out
because global ones, which people outside the bubble hold as well, are
everywhere.[^testing-time] If it happens to you, look at the code before you
blame the tool. Somebody is holding a lock while time passes, and in production
everybody else waits for that lock as well.

There are a few smaller rules. You can't call `t.Run`, `t.Parallel`, or
`t.Deadline` inside. So with a table you call `t.Run` first and open a bubble in
each subtest. Make your channels, timers, and tickers inside the bubble that
uses them. If somebody outside touches one, the program stops with an error. The
other way round is worse. Waiting for a channel that was made outside isn't
durable, so the clock stands still and the test only hangs. A `WaitGroup` in a
package variable has the same problem, because it can't belong to a
bubble.[^synctest]

> [!NOTE]
> Go 1.28: `synctest.Subtest(t, name, f)` is expected to combine the two calls,
> which saves a table one level of indentation.[^go128]

Dispatch still has a `now` function that tests can replace, `Store.now`. Its
times go into Postgres, and a conversation with Postgres is a real connection.
Code that only waits and counts can do without. Use a bubble when everything
happens in Go, and pass a clock when it doesn't.

### A server in the bubble

An HTTP test used to be outside this world, since a server listens on a port.
This handler takes a minute, and the test starts it with `httptest.NewServer`:

```go
synctest.Test(t, func(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(slow))
	defer server.Close()
	resp, err := server.Client().Get(server.URL)
```

```text
$ go test -tags broken -timeout 5s -run RealNetwork ./fuzzing/first
panic: test timed out after 5s
	running tests:
		TestRealNetwork (5s)
...
goroutine 9 [IO wait, synctest bubble 1]:
...
goroutine 19 [sleep (durable), synctest bubble 1]:
time.Sleep(0xdf8475800)
...
```

Read the brackets. Goroutine 19 is the handler, asleep and marked `(durable)`.
Goroutine 9 waits for connections on a real port, without that word, because the
next one could come from anywhere. Look for the goroutines of the bubble that
lack the word, and you know what is holding the clock.

`httptest.NewTestServer` (Go 1.27) has a network in memory, so nothing comes
from outside. [Chapter 17](./http-servers-and-clients.md) used it for its
timeouts. We use it most for the stream that shows a customer where the courier
is. This is [the test](./code/dispatch-flat/internal/dispatch/sse_test.go),
shortened:

```go
func TestStream(t *testing.T) {
	t.Run("http/1.1", func(t *testing.T) { testStream(t, "http://example.com") })
	t.Run("http/2", func(t *testing.T) { testStream(t, "https://example.com") })
}

// testStream is quiet for longer than writeTimeout, which only HTTP/2 minds.
func testStream(t *testing.T, url string) {
	synctest.Test(t, func(t *testing.T) {
		server := httptest.NewTestServer(t, http.HandlerFunc(
			func(w http.ResponseWriter, r *http.Request) {
				// ... streams for 20 seconds, with a ping after 15
			}))
		server.EnableHTTP2 = true
		resp, err := server.Client().Get(url)
		// ...
		body, err := io.ReadAll(resp.Body)
		// ... compares every byte
	})
}
```

The client sends every request to our server, whatever address you
write.[^httptest] That's why both URLs say `example.com`, and only the `s`
decides whether the test speaks HTTP/2.

```text
--- PASS: TestStream (0.03s)
    --- PASS: TestStream/http/1.1 (0.00s)
    --- PASS: TestStream/http/2 (0.03s)
```

That's forty seconds of silence and small talk. The last line found the bug that
chapter 17 describes, where a quiet stream died over HTTP/2. We would not have
opened a real connection, twice, and listened to it for twenty seconds on every
build.

### Nobody stays behind

`synctest.Test` returns when every goroutine in the bubble has ended. If one
can't, the test fails. That makes it a leak detector that you get for free. This
one asks two couriers at once and returns the first yes, as `first` in
[chapter 8](./goroutines-channels-select.md) did, and forgets the slower one:

```text
$ go test -tags broken -run Ask ./fuzzing/first
--- FAIL: TestAsk (0.00s)
panic: deadlock: main bubble goroutine has exited but blocked goroutines
remain [recovered, repanicked]
...
goroutine 38 [chan send (durable), synctest bubble 1]:
example.com/lessons/fuzzing/first.ask.func1()
	.../fuzzing/first/bubble_test.go:19 +0x48
```

"Main bubble goroutine has exited" means that your test function returned. The
stack at the bottom is the one left behind, and `chan send` says what it's still
trying to do.

Time stops when the test function returns.[^synctest] So a background loop that
sleeps between rounds is stuck too, and gets reported. Give it a context, and
cancel it before the test ends. `t.Context()` does this by itself, because in a
bubble it is canceled before the bubble waits for the stragglers.

### A clock isn't a lock

Fake time removes the waiting, and data races stay where they were. This test
passes every time, because the clock can't go on to 46 before the function that
runs at 45 is done:

```go
closed := false
time.AfterFunc(45*time.Second, func() { closed = true })
time.Sleep(46 * time.Second)
if !closed {
	t.Error("still open")
}
```

With `-race` it fails (`-run NoWait`):

```text
WARNING: DATA RACE
Read at 0x00c0000125ff by goroutine 10:
...
Previous write at 0x00c0000125ff by goroutine 12:
...
--- FAIL: TestNoWait (0.00s)
    testing.go:1867: race detected during execution of test
```

A second between two events isn't synchronization, in a bubble or outside
([chapter 9](./sync-and-memory-model.md)). `synctest.Wait` is, and the race
detector knows about it.[^testing-time] Write
`synctest.Sleep(46 * time.Second)`, and the report is gone. The two tools belong
together. The bubble makes the rare order of events happen, and the detector
looks at what they do to memory.

## The courier who was near everything

On the first Thursday of December, Tomasz, who was dispatching that evening,
asked why Joost was getting every order. North, south, across the river, it was
always Joost. He was on his break at the time, in a cellar without reception.
According to the server's log he was -9223372036854775808 meters from each
restaurant, and it's hard to be nearer than that.

Ines recognized the number, the smallest that an `int64` can hold. It is what
you get on our servers, which are amd64, when a float has no place among the
integers. On her Mac, with an arm64 chip, the same conversion gives 0. That is
close enough to win as well. The specification leaves the result to the
implementation.[^spec]

The number came from `Meters`, and `Meters` got its position from the parser
that [chapter 4](./errors.md) printed. It reads reports like `"52.0907;5.1214"`,
and it had a table of tests with commas, missing halves, and empty strings. The
report itself wasn't in the log. So the question was what a phone could send
that this parser would take for a place.

### A hundred thousand reports a second

In an ordinary test you write down an input and the answer. Here nobody knew the
input. What Ines did know was a sentence that must be true for all of them:
every position we accept is on this planet.

```go
func onPlanet(p failures.Position) bool {
	return math.Abs(p.Lat) <= 90 && math.Abs(p.Lon) <= 180
}

func FuzzChapter4(f *testing.F) {
	f.Add("52.0907;5.1214")
	f.Fuzz(func(t *testing.T, report string) {
		p, err := failures.ParsePosition(report)
		if err == nil && !onPlanet(p) {
			t.Errorf("%q was read as %v", report, p)
		}
	})
}
```

This is a _fuzz test_ (Go 1.18). `f.Add` gives it a first input, a _seed_, and
`f.Fuzz` gets a function that must hold for any input. A plain `go test` runs
that function with the seeds only. With `-fuzz`, Go changes the seeds at random,
keeps what looks promising, and goes on until something fails. That is
_fuzzing_. Without `-fuzztime` it goes on forever.[^testflag]

```text
$ go test -tags broken -run '^$' -fuzz FuzzChapter4 -fuzztime 10s \
    -parallel 4 ./fuzzing/first
fuzz: elapsed: 0s, gathering baseline coverage: 0/1 completed
fuzz: elapsed: 0s, gathering baseline coverage: 1/1 completed, now fuzzing
with 4 workers
fuzz: minimizing 38-byte failing input file
fuzz: elapsed: 0s, minimizing
--- FAIL: FuzzChapter4 (0.06s)
    --- FAIL: FuzzChapter4 (0.00s)
        position_test.go:21: "100;0" was read as {100 0}

    Failing input written to testdata/fuzz/FuzzChapter4/2bc3b05fb1cfefa0
    To re-run:
    go test -run=FuzzChapter4/2bc3b05fb1cfefa0
FAIL
```

Your input, and the name of its file, will probably be others. Ours took six
hundredths of a second. `-run '^$'` skips the ordinary tests, and `-parallel`
sets the number of processes. Look at the input, `"100;0"`. No random process
comes up with something so tidy. The line above it says what happened. Go had
found a longer input that failed, and then cut it down for as long as it kept
failing. You get the smallest version, which is the one you can think about.

A latitude of 100 degrees is ten degrees beyond the North Pole. So the parser
got the check that it should always have had, in the place where the two numbers
are known:

```go
if p.Lat < -90 || p.Lat > 90 || p.Lon < -180 || p.Lon > 180 {
	return failures.Position{}, fmt.Errorf("%q is not on this planet", report)
}
```

It didn't explain the number in the log. A hundred degrees gives you a distance
of thousands of kilometers, and Ines wrote that down before she went on. Same
property, new parser, and a longer run:

```text
$ go test -tags broken -run '^$' -fuzz FuzzParsePosition -fuzztime 25s \
    -parallel 4 ./fuzzing/first
...
fuzz: elapsed: 24s, execs: 2694505 (110006/sec), new interesting: 135 ...
fuzz: elapsed: 25s, execs: 2811577 (107113/sec), new interesting: 136 ...
PASS
```

Yours may fail. Then your fuzzer was luckier than ours, and you already know
what happens on Sunday.

She ran it three times, 8.3 million reports in all, and not one got through. The
repair was released on Friday. On Sunday Joost was the nearest courier to
everything.

### What a fuzzer can't guess

This time the report was in the log. It said `NaN;NaN`. If you did exercise 3 of
chapter 4, you saw it coming.

The courier app is a web page. In JavaScript, arithmetic with `undefined` gives
`NaN`, "not a number", and a template string prints it without a second thought.
Go's `strconv.ParseFloat` knows the word too, and returns the real
thing.[^parsefloat] And `NaN` has a property that defeats the check above: every
comparison with it is false, except `!=`. It isn't below -90, and it isn't above
90 either.

The test had the right sentence. `math.Abs(p.Lat) <= 90` is false for `NaN`, so
the property would have caught it at once. The input never came up in 8.3
million tries, and to see why, you have to know how a fuzzer looks for things.

```mermaid
flowchart LR
  accTitle: How Go's fuzzer finds its inputs
  accDescr: The fuzzer takes an input from the corpus, changes it a little, and runs the test. A failure is made smaller and written to testdata. An input that reaches new code is added to the corpus. Everything else is thrown away.
  C[(Corpus)] --> M[Change a little]
  M --> R[Run the test]
  R -->|fails| T[Shrink, write to testdata]
  R -->|reaches new code| C
  R -->|nothing new| X[Throw away]
```

_Figure: Only an input that reaches new code is kept, so the fuzzer climbs from
one branch to the next and has to guess whatever has no counter._

Its collection of inputs is called the _corpus_. The compiler adds counters to
the code under test, so Go can tell when an input goes somewhere no other input
has been. Such an input is "interesting", joins the corpus, and gets changed
further.[^fuzz] That is how a few lucky bytes grow into a well-formed report.

A word gives it nothing to climb. The code that reads numbers is also used by
Go's runtime, and the compiler puts no counters in there.[^nocount] To the
fuzzer, an `n` that fails looks the same as an `na` that fails, or a `q`. It has
to hit all three letters at once, among all the bytes it could change. When we
gave it `na;5` to start from, it found the word in five to eleven seconds, three
times out of three. From `n;5` it was still looking after forty.

You can read faster than it can guess. `go doc strconv.ParseFloat` lists the
unusual things that the function accepts: `Inf`, hexadecimal numbers, and `NaN`,
in any mix of upper and lower case. Every one of them is a seed:

```go
f.Add("52.0907;5.1214")
f.Add("NaN;NaN")
f.Add("-Inf;+infinity")
f.Add("0x1p5;1e2")
```

```text
$ go test -tags broken -run FuzzVocabulary ./fuzzing/first
--- FAIL: FuzzVocabulary (0.00s)
    --- FAIL: FuzzVocabulary/seed#1 (0.00s)
        position_test.go:45: "NaN;NaN" was read as {NaN NaN}
```

That didn't even need `-fuzz`, since seeds run with every `go test`. So write
the obvious input yourself, and also the vocabulary of whatever you're testing:
its keywords, its separators, its limits. Then let the machine combine them. The
[repaired parser](./code/lessons/fuzzing/position.go) says what must hold, like
the test does, and `NaN` fails it:

```go
if !(p.Lat >= -90 && p.Lat <= 90 && p.Lon >= -180 && p.Lon <= 180) {
```

Sooner or later a helpful colleague will want to simplify that condition, so a
comment above it says why it looks the way it does.

### Commit the crasher

The file that the fuzzer wrote is short. We moved ours to the repaired package:

```text
$ cat fuzzing/testdata/fuzz/FuzzParsePosition/2bc3b05fb1cfefa0
go test fuzz v1
string("100;0")
```

Commit yours, together with the repair. Files in `testdata/fuzz` are seeds too,
so from now on every `go test` tries it.[^fuzz] The rest of the corpus lives in
Go's build cache, where it makes the next session start from where this one
ended. It has no limit, and the release notes warned that it may take up several
gigabytes.[^go118] `go clean -fuzzcache` empties it.

## A cent for nobody

Money was next. [Chapter 13](./publishing-a-library.md) says that the parts of
an `Allocate` always add up, and Nadia, who does our books, had asked how we
know. Before there was a money module, Dispatch had a function of its own for
this. When Wim hands an order to Aya halfway, it splits the tip by the meters
that each of them rode:

```go
func Split(cents int64, meters ...int64) []int64 {
	var total int64
	for _, m := range meters {
		total += m
	}
	parts := make([]int64, len(meters))
	left := cents
	for i, m := range meters {
		parts[i] = cents * m / total
		left -= parts[i]
	}
	for i := range left { // the cents that didn't divide
		parts[i]++
	}
	return parts
}
```

Its table had four rows, all of them green. The properties are easy to say. The
parts add up to the whole, and whoever rode nothing gets nothing:

```go
for i, part := range parts {
	if meters[i] == 0 && part != 0 {
		t.Errorf("Split(%d, %v) = %v, a tip for 0 meters", cents, meters, parts)
	}
	sum += part
}
if sum != cents {
	t.Errorf("Split(%d, %v) = %v, which adds up to %d", cents, meters, parts, sum)
}
```

We ran it twice. The first run starts from a normal delivery, 5.00 euros over
1,900, 600, and 1 meters. The second one starts from 5 cents over 1, 2, and 3
meters.

```text
$ go test -tags broken -run '^$' -fuzz 'FuzzSplit$' -fuzztime 20s \
    -parallel 4 ./fuzzing/first
...
fuzz: elapsed: 20s, execs: 1830586 (88907/sec), new interesting: 4 ...
PASS
$ go test -tags broken -run '^$' -fuzz FuzzSplitNearZero -fuzztime 20s \
    -parallel 4 ./fuzzing/first
...
--- FAIL: FuzzSplitNearZero (0.02s)
    --- FAIL: FuzzSplitNearZero (0.00s)
        split_test.go:40: Split(-44, [1 2 3]) = [-7 -14 -22], which adds up
        to -43
...
```

From the first seed, 1.8 million inputs found nothing. From the second, two were
enough.

The code and the property are the same in both. What differs is how far the
fuzzer walks. It changes an integer by adding or subtracting at most 100, and
after five changes it goes back to an input from its corpus.[^mutator] From 500
it can reach zero and no further. From 5 it is below zero in one step. The
numbers are a detail of Go 1.27, and the advice will last. Use small seeds, near
the places where numbers change their character, and add the far ends by hand.

The negative amount is a refund. When a customer gets the money back, the tip is
split once more, with a minus in front of it. For -44 the divisions give -7,
-14, and -22, so `left` is -1. A `range` over a negative number goes round zero
times, and the spare cent stays where it is. Somebody keeps it, and Nadia looks
for it at the end of the month. We let the test skip refunds for a moment, to
see what else there was:

```text
$ go test -tags broken -run '^$' -fuzz FuzzSplitTips -fuzztime 10s \
    -parallel 4 ./fuzzing/first
...
--- FAIL: FuzzSplitTips (0.06s)
    --- FAIL: FuzzSplitTips (0.00s)
        split_test.go:35: Split(114, [0 2 3]) = [1 45 68], a tip for 0 meters
...
```

Of the 114 cents, the exact shares are 0, 45.6, and 68.4. They are cut to 0, 45,
and 68, which leaves one cent. The spare cents go to the first names in the
list, whether they rode or not, so this one goes to the courier with 0. And if
nobody rode at all, the function divides by zero. No tool told us that one. By
then we were reading the code properly.

`money.Allocate` is what `Split` became. With its
[fuzz test](./code/money/fuzz_test.go) you can now read the seeds as well as the
code:

```go
f.Add(int64(500), int64(1), int64(1), int64(1))
f.Add(int64(-1), int64(0), int64(7), int64(3))
f.Add(int64(-1<<63), int64(1<<61), int64(1<<61), int64(1))
```

One ordinary bill, one that is a cent below zero with a zero among the ratios,
and one at the very end of an `int64`. From `code/money`:

```text
$ go test -run '^$' -fuzz FuzzAllocate -fuzztime 20s -parallel 4 .
...
fuzz: elapsed: 20s, execs: 4063054 (190246/sec), new interesting: 1 ...
PASS
```

Four million tries, and every bill that `Allocate` accepted added up. It refuses
negative ratios, and the test skips those. Ines told Nadia exactly that, and
added that it isn't a proof. For that you have to read the code, which hands out
the spare cents in a loop that ends when none are left. The fuzzer is there for
the day that somebody improves the loop.

### What to put in a fuzz test

A fuzz test is worth its few lines wherever you can name a sentence that is
always true. These come up again and again:

- What you wrote can be read back, and it's the same value.
- The parser may refuse an input, but it never panics. You get this one without
  writing a check.
- A rule of the business holds: the parts add up, and nobody is paid for
  nothing.
- The new, clever function gives the same answer as the old, slow one.

Skip it for anything slow, random, or dependent on what ran before. The target
can be called more than a hundred thousand times a second, by several processes,
in no particular order. Its arguments can only be strings, byte slices,
booleans, and numbers.[^fuzz] If your input is a struct, build it from those.

If `execs` stands still at `0/sec` for a while, nothing is broken. The fuzzer is
making an interesting input smaller, and by default it may spend a minute on
one.[^testflag] For a test like the last one in the list, ten seconds of fuzzing
gave us 83,389 rounds. With `-fuzzminimizetime 10x` it was 794,582.

## The faster function was slower

`nearest` takes the couriers on duty and keeps the three who are closest. It
sorts them all, and in December Kofi pointed out that this is a lot of work for
three names. He wrote one that goes through the list once and remembers the best
three so far. A fuzz test of the last kind compared it with the old one and
found no difference. That left the question of what it gains.

A _benchmark_ is a function in a test file that runs a piece of code many times
and reports the average. This is the one that Ines had lying around:

```go
offers := around(60) // sixty couriers at random distances
for b.Loop() {
	NearestSort(offers, 3)
}
```

`b.Loop` (Go 1.24) returns true until a second or so has passed. What stands
before the loop isn't timed, and runs once.[^bloop]

```text
$ go test -run '^$' -bench FirstTry ./fuzzing
BenchmarkFirstTry/impl=sort-4    4131656       290.3 ns/op
BenchmarkFirstTry/impl=scan-4    1836938       652.9 ns/op
```

The times are from an Apple M4 Pro with Go 1.27.5, on four cores, which is the
`-4` in the names. The first number is how often the loop ran, and the second is
the time of one round. Kofi's version takes more than twice as long. He was
about to delete it when Ines asked what, exactly, the second round was sorting.

`NearestSort` sorts in place. The first round got sixty couriers in random
order. The other four million got a list that was already sorted, and there is
hardly a faster thing to sort than that. We had measured an evening on which
nobody moves. So each round needs a fresh copy, and for fairness both functions
get one:

```go
work := make([]Offer, couriers)
// ...
for b.Loop() {
	copy(work, offers)
	NearestSort(work, 3)
}
```

```text
BenchmarkNearest/couriers=60/impl=sort-4    579508    2092 ns/op ...
BenchmarkNearest/couriers=60/impl=scan-4   1717267   691.0 ns/op ...
```

It was three times as fast all along.

### Ten runs and a second opinion

One run of a benchmark is an anecdote. In one series of ten, the first run of
the sort took 2,271 ns and the fourth 2,064. That's an improvement of nine
percent, and we hadn't touched the code. So take ten runs and let a program
judge them. _benchstat_ comes from the Go team, in a module of its own. We build
the test once, so that nothing else is compiled in between, and run it ten
times:

```sh
$ go install golang.org/x/perf/cmd/benchstat@latest
$ go test -c -o fuzzing.test ./fuzzing
$ for i in $(seq 10); do
>   ./fuzzing.test -test.run '^$' -test.bench Nearest \
>     -test.benchtime 0.2s >> nearest.txt
> done
$ benchstat -col /impl -filter .unit:ns/op nearest.txt
```

```text
...
                       │     sort     │                scan                 │
                       │    sec/op    │   sec/op     vs base                │
Nearest/couriers=60-4    2098.0n ± 0%   684.0n ± 1%  -67.40% (p=0.000 n=10)
Nearest/couriers=600-4   30.393µ ± 0%   5.667µ ± 1%  -81.35% (p=0.000 n=10)
geomean                   7.985µ        1.969µ       -75.34%
```

It shows the median of the ten runs and the change. The `±` is a 95 percent
confidence interval, the range in which the true median probably lies.
`-col /impl` makes columns from the `impl=` in our names, which is why they look
like that.[^benchstat]

Read `p` first. It says how likely it is to see such a difference when there is
none. Above 0.05 benchstat prints a `~` in place of the percentage. That means
it found no difference, and there may still be one.

### Faster than itself

Below 0.05 it prints a percentage, and people believe it. We wanted to know how
far to trust that, so we compared a program with itself. We ran the same binary
in six blocks of ten, one block after the other:

```sh
$ for block in 1 2 3 4 5 6; do
>   ./fuzzing.test -test.run '^$' -test.bench Nearest \
>     -test.benchtime 0.2s -test.count 10 > $block.txt
> done
$ benchstat -filter .unit:ns/op 5.txt 6.txt
```

```text
...
                                │    5.txt    │              6.txt
                                │   sec/op    │   sec/op   vs base
Nearest/couriers=60/impl=sort-4  2.102µ ± 0%  2.102µ ± 1%      ~ (p=0.444 n=10)
Nearest/couriers=60/impl=scan-4  684.3n ± 0%  689.5n ± 3% +0.77% (p=0.000 n=10)
Nearest/couriers=600/impl=sort-4 30.34µ ± 1%  30.41µ ± 1% +0.22% (p=0.035 n=10)
Nearest/couriers=600/impl=scan-4 5.659µ ± 0%  5.774µ ± 2% +2.02% (p=0.002 n=10)
geomean                          3.964µ       3.994µ      +0.75%
```

Nothing changed, and three rows of four are significant. Six blocks make five
pairs of neighbors with four rows each, and over all of them it was 8 out of 20.
Chance explains one in 20, because that is what 0.05 means. The rest is probably
drift. The machine gets warmer, or something wakes up in the background, and the
whole next block has to live with it. On a day when the Mac was busier, the same
binary came out 14 percent faster than itself, with a `p` of 0.000.

More runs in a block don't help against that. Taking turns does, because then
both sides get the same weather. When you compare two versions, build both and
let them alternate:

```sh
$ go test -c -o old.test ./fuzzing
$ # change the code
$ go test -c -o new.test ./fuzzing
$ for i in $(seq 10); do
>   ./old.test -test.run '^$' -test.bench Nearest >> old.txt
>   ./new.test -test.run '^$' -test.bench Nearest >> new.txt
> done
$ benchstat old.txt new.txt
```

We gave our one binary six files and filled them in turns. This time 1
comparison out of 20 was significant, by 0.56 percent. One in 20 is what you
signed up for, so decide on the number of runs beforehand. If you repeat the
whole thing until you like the result, sooner or later you will.[^benchstat] All
other benchstat tables in this chapter come from ten rounds taken in turns.

The columns for memory are calmer. `b.ReportAllocs()` in the benchmark, or
`-benchmem` on the command line, adds bytes and allocations. Ours never varied:
none for the sort, one of 224 bytes for the scan. Allocations are the part of a
benchmark that you can compare between your laptop and the build server.

### The processor has seen this evening before

Something about the fair benchmark still bothered Ines. Every round got the same
sixty couriers. A processor guesses which way each `if` will go, and it learns
from the past. So she ran it with a hundred different evenings and with a
thousand. As a control she took a thousand copies of one evening, which need as
much memory. `loop.txt` comes from the same loop as before, with
`-test.bench 'FirstTry|Evenings|Fee|LongShifts'`:

```text
$ benchstat -row /evenings -col /impl \
    -filter '.name:Evenings .unit:ns/op' loop.txt
...
         │     sort     │                scan                 │
         │    sec/op    │   sec/op     vs base                │
one        2102.0n ± 0%   689.4n ± 4%  -67.20% (p=0.000 n=10)
copies     2137.5n ± 3%   723.0n ± 2%  -66.18% (p=0.000 n=10)
hundred    2372.0n ± 3%   738.1n ± 1%  -68.88% (p=0.000 n=10)
thousand   3687.0n ± 4%   764.9n ± 3%  -79.25% (p=0.000 n=10)
geomean     2.504µ        728.3n       -70.91%
```

```chart
type: bar
title: Four measurements of the same sort
subtitle: 60 couriers, nanoseconds per call, medians of ten runs
unit: " ns"
labels: ["Already sorted", "One evening, repeated", "A hundred evenings", "A thousand evenings"]
series:
  - name: NearestSort
    values: [292, 2102, 2372, 3687]
source: "`BenchmarkFirstTry` and `BenchmarkEvenings` in `code/lessons/fuzzing`, Apple M4 Pro, Go 1.27.5."
```

_Figure: The function is the same in all four bars, and only what it was given
to sort has changed._

The copies cost next to nothing, so it isn't the memory. Our explanation is the
one she suspected. With a single evening the processor learns the comparisons of
the sort by heart. A real evening is always new, and then the sort takes 1.75
times as long. With a hundred evenings it still remembered most of them, so a
handful of different inputs would have shown her nothing. The scan hardly
notices, because most couriers aren't among the best three, and that's an easy
thing to guess.

So Kofi's function isn't half as fast. It is almost five times as fast, and it
took us three benchmarks to find out. Each of them had printed its number with
four digits and full confidence.

### The loop is part of the measurement

For years benchmarks were written as a loop up to `b.N`, and a compiler that
sees a result nobody uses may throw the work away. Here is what a courier earns
for a trip, `250 + (meters*18+50)/100`, measured with both loops:

```text
Fee/loop=N/arg=variable-4                0.2271n ± 3%
Fee/loop=Loop/arg=variable-4              1.732n ± 1%
Fee/loop=empty-4                          1.605n ± 2%
```

The old loop went round with nothing in it, at 0.23 nanoseconds a time. `b.Loop`
keeps the results alive so that this can't happen.[^bloop] But look at the last
line, an empty `b.Loop`. It takes almost as long as the one with our function in
it. The loop costs a nanosecond and a half here, and anything smaller disappears
behind it. To measure such a thing, call it a thousand times in a function of
its own.

It is a good habit anyway to put the work into a function and have nothing but
the call in the loop. Our first version of the table in
[chapter 6](./iterators.md) said that a `range` over `slices.Values` is nearly
three times as slow as a plain loop. A reviewer didn't believe it, and looked at
the machine code:

```text
LongShifts/where=body-4                   13.80µ ± 1%
LongShifts/where=body/loop=N-4            4.969µ ± 1%
LongShifts/where=function-4               5.021µ ± 1%
```

The first row has the inner loop right inside `for b.Loop()`. Go 1.24 didn't
inline anything there. Since Go 1.26 it does again,[^go126] and the variables
you assign in the body are still kept alive. In our case that was enough: with
Go 1.27.5 the iterator calls the body of its loop ten thousand times, through a
pointer. In the last row the compiler treats the same lines like any other code.

### Is it worth it?

Kofi's function saves almost three microseconds per order. Dispatch offers about
2,000 orders a day, so over a whole day that comes to six milliseconds. The
query that finds the couriers runs once per order as well, and goes over a
network. Dispatch still
[sorts](./code/dispatch-flat/internal/dispatch/store.go), because four lines
that everybody can read are worth more to us than those six milliseconds.

A benchmark says how fast something is. It can't say whether anyone is waiting
for it. That's the job of a profile, and
[chapter 27](./profiling-and-performance.md) starts there.

## What runs when

Some of this belongs in CI and some doesn't. For Dispatch it looks like this:

| When                   | Command                            | What it catches         |
| ---------------------- | ---------------------------------- | ----------------------- |
| Every push             | `go test -race`, as in chapter 21  | Races, and old crashers |
| Every night            | `go test -fuzz`, five minutes each | New crashers            |
| Before we say "faster" | Old and new in turns, by hand      | Wishful thinking        |

The race detector runs on every push. It can cost five to ten times the memory
and two to twenty times the time,[^race] and it only sees code that runs. That's
the reason to have it on in all tests and not in a special few. Tests in bubbles
make this bearable. They spend their time on work, and there's no sleep to
multiply. Leave `-race` off for benchmarks.

Fuzzing runs at night, because a random search has no business failing the pull
request of somebody who changed a comment. On every push the seeds and the old
crashers run as ordinary tests. `-fuzz` accepts one target in one package at a
time,[^testflag] so the nightly job is a loop:

```sh
for name in $(go test -list '^Fuzz' ./fuzzing | grep '^Fuzz'); do
  go test -run '^$' -fuzz "^$name\$" -fuzztime 5m ./fuzzing || failed=1
done
exit ${failed:-0}
```

A crasher in one target doesn't cost the others their night. Keep the build
cache between nights, or it starts from the seeds each time. When the job fails,
the file under `testdata/fuzz` is the bug report. Save it before the container
is gone.

Benchmarks don't run in CI. We tried it. The build server is a different machine
every day, and shares its processor with strangers. After two weeks of red
builds about nothing, nobody looked any more. If a limit matters, check
allocations in a normal test with `testing.AllocsPerRun`. It doesn't care how
busy the machine is. It does count what other goroutines allocate, and since Go
1.25 it panics while parallel tests run.[^go125]

The Monday builds, by the way, are still slow. They're green.

## Cheat sheet

| Situation                           | Do this                                                        |
| ----------------------------------- | -------------------------------------------------------------- |
| Test code with timers or goroutines | `synctest.Test(t, func(t *testing.T) { … })`                   |
| Let time pass in such a test        | `synctest.Sleep(d)` (Go 1.27)                                  |
| Show that something doesn't happen  | `synctest.Wait()`, then look                                   |
| Test a server or client with time   | `httptest.NewTestServer(t, handler)` (Go 1.27)                 |
| A bubble hangs                      | `-timeout 5s`, find the goroutine without `durable`            |
| Fuzz one target                     | `go test -run '^$' -fuzz FuzzX -fuzztime 30s ./pkg`            |
| Run one saved crasher               | `go test -run FuzzX/2bc3b05fb1cfefa0`                          |
| Empty the fuzzer's cache            | `go clean -fuzzcache`                                          |
| Measure                             | `for b.Loop() { work(input) }`, fresh input                    |
| Count allocations                   | `b.ReportAllocs()`, or `-benchmem`                             |
| Compare two versions                | Two binaries in turns, ten rounds, `benchstat old.txt new.txt` |
| Compare two sub-benchmarks          | Name them `impl=a`, `impl=b`, `benchstat -col /impl`           |

## Self-check

1. A test in a bubble calls `time.Sleep(time.Hour)` and returns at once. A
   colleague adds a goroutine that reads from a real socket, and now the test
   hangs. Why does a goroutine that does nothing stop the clock?
2. `TestOfferCloses` passed for weeks with a sleep. Why would it not have found
   Lotte's bug even with a perfect clock?
3. The first range check rejected `Inf` and let `NaN` through. The property in
   the test rejected both. What is the difference between the two conditions?
4. Your fuzz test ran all night and found nothing. What do you know, and what
   would you look at before you believe it?
5. A benchmark says that `sort.Ints(numbers)` takes the same time per element
   for ten elements as for ten million. What do you suspect?
6. benchstat prints `+0.80% (p=0.001 n=10)`. Give two reasons not to roll back
   the change.

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Predict what this logs, then run it. What happens if the last sleep
   is a minute and not an hour?

   ```go
   synctest.Test(t, func(t *testing.T) {
   	clock := func() string { return time.Now().UTC().Format(time.TimeOnly) }
   	go func() {
   		time.Sleep(90 * time.Second)
   		t.Log("goroutine", clock())
   	}()
   	t.Log("test", clock())
   	time.Sleep(time.Hour)
   	t.Log("test", clock())
   })
   ```

2. **Easy.** Fuzz `Shorten` from [chapter 2](./slices-maps-strings.md). Find at
   least three sentences that are true for every string and every number. Which
   of them need a string that is valid UTF-8?
3. **Easy.** This benchmark reports thousands of bytes per round and no
   allocations. Explain both numbers, and repair it.

   ```go
   func BenchmarkJoin(b *testing.B) {
   	b.ReportAllocs()
   	var line strings.Builder
   	for b.Loop() {
   		for _, name := range names {
   			line.WriteString(name)
   		}
   	}
   }
   ```

4. **Medium.** Write `Nag(ctx, pause, answered, page)`, which pages Tomasz at
   once and then again after every pause, until he answers or the context ends.
   Test an evening of it in a bubble, down to the exact moments of the pages.
5. **Medium.** [This test](./code/lessons/fuzzing/first/roster_test.go) hangs.
   Run it with `-tags broken -timeout 5s`, and find the goroutine that holds the
   clock. Then repair [`Roster`](./code/lessons/fuzzing/first/roster.go). It may
   get a constructor, but three callers must still share one slow load.
6. **Medium.** [`Week`](./code/lessons/cli/week.go) from
   [chapter 19](./command-line-and-config.md) reads and writes the Monday of a
   week, such as `2027-01-04`. Fuzz the property that whatever it reads, it
   writes back unchanged. There is one Monday for which that is false. Say why,
   and decide what to do about it.
7. **Medium.** Kofi's scan is faster for three couriers out of 600. Find out at
   roughly which number the sort wins, with sub-benchmarks and `benchstat -col`.
8. **Hard.** Leyla, speaking for product, says that whoever rode farther must
   never get less. Show with a fuzz test that `money.Allocate` breaks this rule.
   Then write a version that keeps it, and that still adds up.

## Sources

[^synctest]:
    The Go Authors,
    [_Package synctest_](https://pkg.go.dev/testing/synctest@go1.27.5), Go 1.27
    documentation, 2026.

[^testing-time]:
    Damien Neil,
    [_Testing Time (and other asynchronicities)_](https://go.dev/blog/testing-time),
    The Go Blog, 2025.

[^sleep]:
    Austin Clements, notes from the proposal committee, in
    [golang/go issue 77169](https://github.com/golang/go/issues/77169),
    January 2026.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.

[^httptest]:
    The Go Authors,
    [_Package httptest_](https://pkg.go.dev/net/http/httptest@go1.27.5#Server),
    type `Server`, Go 1.27 documentation, 2026.

[^spec]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Conversions),
    section "Conversions between numeric types", Go 1.27.

[^parsefloat]:
    The Go Authors,
    [_strconv.ParseFloat_](https://pkg.go.dev/strconv@go1.27.5#ParseFloat), Go
    1.27 documentation, 2026.

[^fuzz]:
    The Go Authors, [_Go Fuzzing_](https://go.dev/doc/security/fuzz/), go.dev.

[^go118]:
    The Go Authors,
    [_Go 1.18 Release Notes_](https://go.dev/doc/go1.18#fuzzing), section
    "Fuzzing", 2022.

[^nocount]:
    The Go Authors, list `runtimePkgs` in
    [`pkgspecial.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/internal/objabi/pkgspecial.go)
    and the comment "Fuzzing the runtime isn't interesting either" in
    [`flag.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/base/flag.go),
    Go 1.27.5 source, 2026.

[^mutator]:
    The Go Authors, functions `mutateInt` in
    [`mutator.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/fuzz/mutator.go)
    and `fuzz` in
    [`worker.go`](https://github.com/golang/go/blob/go1.27.5/src/internal/fuzz/worker.go),
    Go 1.27.5 source, 2026.

[^bloop]:
    The Go Authors,
    [_testing.B.Loop_](https://pkg.go.dev/testing@go1.27.5#B.Loop), Go 1.27
    documentation, 2026.

[^benchstat]:
    The Go Authors,
    [_Command benchstat_](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat),
    version of 9 December 2026.

[^go126]:
    The Go Authors,
    [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26#testing), section
    "testing", 2026.

[^go125]:
    The Go Authors,
    [_Go 1.25 Release Notes_](https://go.dev/doc/go1.25#testing), section
    "testing", 2025.

[^race]:
    The Go Authors,
    [_Data Race Detector_](https://go.dev/doc/articles/race_detector), sections
    "How To Use" and "Runtime Overhead", go.dev.

[^testflag]:
    The Go Authors,
    [_go command, Testing flags_](https://pkg.go.dev/cmd/go@go1.27.5#hdr-Testing_flags),
    Go 1.27 documentation, 2026.

## Further reading

- Damien Neil's article, cited above. It tells how a fake clock for `net/http`,
  built on reading stack traces as text, turned into a package.
- The Go Authors,
  [_Tutorial: Getting started with fuzzing_](https://go.dev/doc/tutorial/fuzz).
  A function that reverses a string, and the two bugs that a fuzzer finds in it.
- Junyang Shao,
  [_More predictable benchmarking with testing.B.Loop_](https://go.dev/blog/testing-b-loop),
  The Go Blog, 2025. The mistakes of `b.N`, one by one. What it says about
  inlining was true for Go 1.24.
- The documentation of
  [benchstat](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat). The part on
  tips is a short course in measuring.
