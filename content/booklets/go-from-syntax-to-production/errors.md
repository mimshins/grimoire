---
title: Errors
summary:
  How to write errors that name their cause, choose what kind to make, handle
  each one once, and keep panics for the mistakes that are your own.
type: open
status: draft
tags: [go, error-handling]
last-verified: 2026-12-30
chapter: 4
terms:
  error value: "#an-error-is-a-value"
  wrapping: "#write-the-message-for-ines"
  sentinel error: "#asking-an-error-what-it-is"
  errors.Is: "#asking-an-error-what-it-is"
  errors.AsType: "#asking-an-error-what-it-is"
  errors.Join: "#several-things-wrong-at-once"
  panic: "#panic-is-for-our-own-bugs"
  recover: "#panic-is-for-our-own-bugs"
---

# Errors

## TL;DR

- An error is an ordinary value that a function returns last. If nobody looks at
  it, the program carries on with whatever is in the other results.
- Wrap it with the call that failed, `fmt.Errorf("locate courier %d: %w", …)`,
  and leave out "failed to". The finished line should name the cause.
- Match errors with `errors.Is` and `errors.AsType`, never by their text. What
  callers can match is part of your API.
- Either return an error or handle it. Logging it and then returning it does
  half of each.
- Panic when your own code is wrong. Recover at the edge of one request, and
  exit in `main`.

## Five lines and no cause

```text
could not get position of courier 212
failed to find nearby couriers: error getting position
ERROR: offer failed for order 1030571
failed to handle offer: offer failed
POST /orders/1030571/offer: internal error
```

Ines writes the backend, and tonight she is also on call. It's Tuesday 24
November, Dispatch has been live for a few weeks, and this is her screen. The
times are cut off, but all five lines say 18:41:07. Selma has just phoned from
her restaurant, Quiet Table 1644. She has three lentil soups going cold on the
counter, and nobody has come for them.

It looks like five problems. It's one, reported by every function it passed on
its way up. The first line is the closest to the truth, and it stops where it
gets interesting. Courier 212 is Wim Dekker. He is around the corner from the
soup, on his bike, looking at a phone that has no orders on it.

Four functions and the router wrote this log, and the four look much alike:

```go
func (n *noisy) position(courier int) (Position, error) {
	p, err := ParsePosition(n.reports[courier])
	if err != nil {
		n.log.Printf("could not get position of courier %d", courier)
		return p, errors.New("error getting position")
	}
	return p, nil
}
```

Whoever wrote this was being careful. The error is checked, something is logged,
an error is returned. But the answer was in `err`, and `err` is the one thing
that never reaches the screen. So Ines adds a print statement, builds, deploys,
and waits for it to fail again. On a Tuesday evening that takes nine seconds.

Wim's phone had sent `52,0907;5,1214`. He got a new one on Monday and set it to
Dutch, and the Dutch write decimals with a comma.

By then it was 18:49. The code could have told her at 18:41, in one line:

```text
offer order 1030571: locate courier 212: bad latitude "52,0907"
```

## An error is a value

The language knows very little about errors. There is a built-in interface with
one method, and `nil` means that nothing went wrong:

```go
type error interface {
	Error() string
}
```

The rest is convention. A function that can fail returns an error as its last
result, and the caller looks at it before it touches the others:

```go
func ParsePosition(report string) (Position, error) {
	lat, lon, ok := strings.Cut(report, ";")
	if !ok {
		return Position{}, fmt.Errorf("no semicolon in %q", report)
	}
	var p Position
	var err error
	if p.Lat, err = strconv.ParseFloat(lat, 64); err != nil {
		return Position{}, fmt.Errorf("bad latitude %q", lat)
	}
	if p.Lon, err = strconv.ParseFloat(lon, 64); err != nil {
		return Position{}, fmt.Errorf("bad longitude %q", lon)
	}
	return p, nil
}
```

Failures leave early, and the good case runs down the left edge. When the error
isn't nil, return zero values next to it. Callers should ignore them unless your
documentation says otherwise, so don't put anything useful there.

We threw away the error of `strconv` on purpose here, twice. It would have said
`strconv.ParseFloat: parsing "52,0907": invalid syntax`. That is the same fact,
plus the name of a function that Ines didn't ask about. The parser knows that
this text was meant to be a latitude, so it can say it better. Replacing an
error is fine when the new one knows more. The function in the log replaced it
with one that knew less.

### There is no try

In his first week of Go, after years of TypeScript, Kofi counted fourteen
`if err != nil` in one file. He asked when that was going to be fixed.

People have tried. The Go team published a design with `check` and `handle` in
2018, and a built-in `try` a year later. The discussion of `try` ran to almost
900 comments. In 2024 came a `?`, borrowed from Rust. None of them found enough
support. In June 2025 Robert Griesemer wrote that the team would stop pursuing
new syntax for errors for the foreseeable future.[^syntax]

So the three lines are here to stay. Most of them can earn their place, by
saying what you were doing when it went wrong. Some can go, because an error is
a value and an object can hold on to it for you:

```go
w := bufio.NewWriter(f)
for _, line := range lines {
	fmt.Fprintln(w, line) // w remembers the first error
}
return w.Flush()
```

Once a write has failed, a `bufio.Writer` accepts no more data. Every later
write returns the same error, and so does `Flush`.[^bufio] Five hundred lines
need one check. Rob Pike described the technique in 2015, in a post whose title
gave this chapter its favorite sentence: errors are values.[^values]

### The error nobody looked at

In Python or TypeScript, an exception that nobody catches makes itself known. It
climbs until something stops, usually the program. A Go error that nobody checks
does nothing at all:

```go
wim, _ := ParsePosition("52,0907;5,1214")
fmt.Println(wim, kitchen.Meters(wim)/1000, "km")
```

```text
{0 0} 5812 km
```

Latitude 0, longitude 0 is in the Atlantic, off the coast of West Africa. A
filter that keeps couriers within three kilometers would have dropped Wim
without a word. He'd have waited in the park until midnight, and the log would
have been spotless. Next to that, five useless lines are a luxury.

The `_` can at least be seen in a review. When an error is the only result, as
with `f.Close()`, you can leave it out without any mark at all. Neither the
compiler nor `go vet` said anything when we tried it. The linter `errcheck`
does. It also flags the `Fprintln` above, because it can't know that `Flush`
will tell. [Chapter 7](./packages-and-layout.md) sets up the linters.

## Write the message for Ines

Here is the loop that produces the good line. It locates each courier, and when
that fails it says so and passes the problem up:

```go
for _, id := range couriers {
	p, err := d.locate(id)
	if err != nil {
		return nil, fmt.Errorf("locate courier %d: %w", id, err)
	}
	// ...
}
```

The verb `%w` prints the error like `%v` does, and it also keeps the original
inside the new one. That is called _wrapping_. Every function on the way up can
add the step it was at. The text grows on the left, and the cause stays at the
right:

```text Three errors, each inside the next
┌──────────────────────────────────────────────────────────────────────┐
│ offer order 1030571:                                                 │
│   ┌───────────────────────────────────────────────────────────────┐  │
│   │ locate courier 212:                                           │  │
│   │   ┌────────────────────────┐                                  │  │
│   │   │ bad latitude "52,0907" │                                  │  │
│   │   └────────────────────────┘                                  │  │
│   └───────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────┘
```

_Figure: The line starts at the outermost call and ends at the one fact that
Ines needs._

Who should mention courier 212? Settle that once, or you'll read
`locate courier 212: courier 212: bad latitude` some night. Our rule is that the
caller names the call. `locate` doesn't put the number into its own errors,
because the loop around it knows the number too, and also knows what it was for.

Some of the standard library does the opposite. An error from `os.Open` already
says `open reports/212: no such file or directory`, so if you add the path
you'll have it twice. Look at what the error says before you add to it.

Now the words "failed to". This is one line, broken here to fit:

```text
failed to offer order:
failed to find couriers:
failed to get position: bad latitude "52,0907"
```

We know it failed. That's why it is in the log. Uber's style guide asks its
engineers to leave the phrase out because it piles up like this, and Google's
says much the same.[^uber-wrap][^google] Start with a small letter and leave off
the full stop, since your message will end up in the middle of somebody else's
line.[^review]

Print anything that came from outside with `%q`. An empty string shows up as
`""`, a stray space becomes visible, and a comma in the wrong place stands out.
Add the number of the order, the name of the file, the count. Leave out
passwords, tokens, and customers' home addresses, because more people read logs
than you'd like.

Sometimes there is nothing to add. `locate` is a few lines long and calls two
functions whose errors speak for themselves, so it says `return err` and nobody
misses anything.

One thing that people from Python do miss is the traceback. An error made by
`fmt.Errorf` holds its text and the errors it wraps, and no record of where in
the code it was made.[^errorf] The wrapped message is a trace that you write by
hand. It has fewer steps than a real one, and it has the values in it, which is
how we know about the comma.

In older code you'll meet `errors.Wrap` from `github.com/pkg/errors`, which did
wrapping before Go could, and records a stack as well. Its last release is from
January 2020, and its README announces maintenance mode.[^pkg-errors] In new
code, use `%w`.

## Asking an error what it is

At 18:52 two couriers tap "accept" on the same order. Wim is faster. Aya's phone
should say that somebody else has it, and "internal error" isn't how you say
that. So the code has to tell this failure from all the others.

The simplest way is a variable that everybody can compare with, which is called
a _sentinel error_:

```go
// ErrTaken means that another courier accepted the order first.
var ErrTaken = errors.New("already taken")
```

`Accept` wraps it, to say who was faster:

```go
return fmt.Errorf("%w by courier %d", ErrTaken, other)
```

By the time the error reaches the handler it has been wrapped once more. That is
why `==` won't do:

```go
err := offers.Accept(1030571, 208, 1200)
err = fmt.Errorf("accept order 1030571: %w", err)
fmt.Println(err)
fmt.Println(err == ErrTaken, errors.Is(err, ErrTaken))
```

```text
accept order 1030571: already taken by courier 212
false true
```

`==` looks at the outermost error only. `errors.Is` looks at that one, then at
what it wraps, and on down until it finds `ErrTaken` or runs out.[^errors]

Don't look for the word "taken" in the text instead. It works until somebody
improves the wording, which is a thing people should be free to do. Text doesn't
even count for `errors.Is`. Two calls of `errors.New("already taken")` give two
different errors, and neither matches the other.

### When yes or no isn't enough

An order may also be too far away. With a limit of 3,000 meters, a courier who
taps "accept" at 4,100 has to be refused. The phone should say by how much, so
the error has to carry both numbers. Any type with an `Error` method is an
error:

```go
// TooFarError says how far away a courier was, and how far is allowed.
type TooFarError struct{ Meters, Limit int }

func (e *TooFarError) Error() string {
	return fmt.Sprintf("%d m away, the limit is %d m", e.Meters, e.Limit)
}
```

`errors.AsType` (Go 1.26) walks through the wrapped errors like `Is` does. It
stops at the first one of the type you ask for, and hands it to you:

```go
if far, ok := errors.AsType[*TooFarError](err); ok {
	fmt.Println(far.Meters-far.Limit, "m too far") // 1100 m too far
}
```

The type in the brackets is the one that was returned, star included.

A type assertion, `err.(*TooFarError)`, sees only the outermost error, as `==`
does. It is right for as long as nobody wraps, so it passes the test you wrote
next to the function.

Code from before 2026 uses `errors.As`, which wants a variable to fill:

```go
var far *TooFarError
if errors.As(err, &far) {
	fmt.Println(far.Meters-far.Limit, "m too far")
}
```

It still works, and the documentation now prefers `AsType` for most
uses.[^errors] `As` takes `any`, so the compiler accepts a call that forgets the
`&`. The call panics as soon as `err` isn't nil. `go vet` catches most of those.
With `AsType` the compiler does. To convert old code, run
`go fix -errorsastype ./...`. It rewrites the block above into the one before
it. A call in a `switch` stays as it is.[^modernize]

You can ask for an ability as well as for a type. When a call over the network
fails because it was slow, it may be worth asking again. The `context` and `net`
packages each have timeout errors of their own, so don't ask for a type. Ask for
the method, and then call `slow.Timeout()`:

```go
slow, ok := errors.AsType[interface {
	error
	Timeout() bool
}](err)
```

### Errors that say yes

You've probably relied on this already:

```go
_, err := os.Open("reports/212")
fmt.Println(errors.Is(err, os.ErrNotExist)) // true

inner := errors.Unwrap(err)
fmt.Printf("%T %v\n", inner, inner == os.ErrNotExist) // syscall.Errno false
```

The error from `Open` wraps a number from the operating system, and that number
isn't `os.ErrNotExist`. Nothing in there is. It matches because `syscall.Errno`
has a method `Is(target error) bool` that answers for it, and `errors.Is` asks
that method at every layer.[^errors] Windows has more than one number for a file
that isn't there,[^errno] and your code still checks for a single error.

Write such a method when your error should count as one that callers already
know. Compare the two values in it and return. Unwrapping is the job of
`errors.Is`.

## %w is a promise

In those first weeks the couriers' last reports were in files, one per courier.
A courier who had just come on duty had none. Kofi's first version passed the
error along:

```go
return "", fmt.Errorf("read report: %w", err)
```

Then, in the code that draws the map, he wrote `errors.Is(err, os.ErrNotExist)`
and showed "no position yet". It reads well, and he tested it. But suppose the
reports move to a database, where a missing row is not a missing file. Every
line still compiles. The check on the map is never true again, and each courier
who starts a shift is an internal error.

With `%w`, the file system had become part of what `report` promises. The Go
blog says so plainly: an error that you wrap is part of your API.[^go113] If you
don't want to keep the promise, don't make it:

```go
// report returns the last thing a courier's phone sent.
//
// The error matches ErrNoPosition if the phone has not sent anything.
func (d *Desk) report(courier int) (string, error) {
	data, err := os.ReadFile(filepath.Join(d.Dir, strconv.Itoa(courier)))
	if errors.Is(err, os.ErrNotExist) {
		return "", ErrNoPosition
	}
	if err != nil {
		return "", fmt.Errorf("read report: %v", err)
	}
	return strings.TrimSpace(string(data)), nil
}
```

The one failure that callers care about has a name that says nothing about
files. For the rest there is `%v`, which gives Ines the same text and gives code
nothing to match.

Does that mean `%v` everywhere? Uber's guide calls `%w` a good default and warns
that callers may come to rely on it. Google's likes `%v` where a system meets
another one, such as storage.[^uber-wrap][^google]

We go by who has to change when the promise breaks. Inside Dispatch we write
`%w` without thinking much, because the caller and the callee are fixed in the
same commit. Where one part hides a decision from another, we translate, as
`report` does. In a library for strangers, such as `money`, we wrap only what
the documentation names.

There is a trap in hiding too much. Some errors were the caller's to begin with.
If they gave you a context and canceled it, they will ask whether the error is
`context.Canceled`, and after `%v` the answer is no. The same goes for an
`io.Reader` they passed in, which is the example the Go blog uses.[^go113]
Whatever comes out of something the caller handed you goes back with `%w`.

### Put it in writing

The signature of `Accept` says that it can fail, and it can't say how. So the
comment has to:

```go
// Accept gives an order to a courier who is meters away from the kitchen.
//
// The error matches [ErrTaken] if somebody else was faster, and it holds a
// [*TooFarError] if the courier is outside the limit.
//
// Accept is not safe for concurrent use.
func (o *Offers) Accept(order, courier, meters int) error
```

The last line is a confession. To fit on a page, this version keeps the orders
in a plain map. Two couriers who tap at the same moment would both write to it.
It needs a lock, and [chapter 9](./sync-and-memory-model.md) is about those.

Everything else named there gets a test, and is as hard to take back as a
parameter. You break callers when you remove a sentinel, when you stop wrapping
it, or when you return another type than `*TooFarError`. You may reword the text
whenever you like. A library puts its own name in front of its sentinels,
`money: currency mismatch`, because nobody knows where that error will surface.

The result type stays `error`, even though `Accept` could name something more
precise. [Chapter 3](./structs-methods-interfaces.md) has the unpleasant reason:
a nil pointer in an `error` isn't nil.

## Which kind to make

Uber's guide starts with two questions. Will the caller match the error, and is
its text always the same?[^uber-types] They are good questions. We'd rather
start at the other end, with what the caller is going to do, since sometimes the
answer is that there was no error.

| What the caller does next            | Give them                 | They write                       | For example              |
| ------------------------------------ | ------------------------- | -------------------------------- | ------------------------ |
| Goes on, it's an ordinary answer     | A `bool` or an empty list | `if !ok`                         | Nobody is near           |
| Gives up, or tells a person          | `fmt.Errorf`, on the spot | `if err != nil`                  | A latitude with a comma  |
| Takes another path for this one      | A sentinel                | `errors.Is(err, ErrTaken)`       | Somebody was faster      |
| Needs a value from it                | A type with fields        | `errors.AsType[*TooFarError]`    | How many meters too many |
| Treats it like one they already know | An `Is` method, or `%w`   | `errors.Is(err, os.ErrNotExist)` | A missing file           |
| Nothing, because our code is wrong   | `panic`                   | Nothing                          | A state that can't exist |

Stay in the second row until somebody needs more. Most errors never leave it,
and a variable or a type that nobody matches is one more name to keep forever.
Going from the second row to the third later breaks no one. Going back breaks
everyone you forgot about.

The first row is the one people skip. An evening with no courier within three
kilometers is a fact about the evening. `Nearby` returns an empty slice for it,
and the caller has to deal with an empty slice anyway.

By convention a sentinel is called `ErrSomething` and a type `SomethingError`.
With a small first letter they are private, and then you may still change your
mind.

### One star too many

The next error type is Ines's, written between two phone calls, and its method
is on the value. She creates it with an `&`, out of habit. The program is in
[`star`](./code/lessons/failures/star/main.go):

```go
type lateError struct{ minutes int }

func (e lateError) Error() string {
	return fmt.Sprintf("%d minutes late", e.minutes)
}

func deliver() error {
	return fmt.Errorf("deliver: %w", &lateError{minutes: 12})
}
```

```go
err := deliver()
late, ok := errors.AsType[lateError](err)
fmt.Println(err)
fmt.Println(late.minutes, ok)
```

```text
deliver: 12 minutes late
0 false
```

It prints the right message and then denies being that error. When a method is
on the value, Go gives it to the pointer as well. So `lateError` and
`*lateError` are both errors, and they are two different types. One was
returned, and the other was asked for. Since Go 1.27 `go vet` notices, in
modules whose `go` line is at least 1.27.[^vet][^vet-src] The message is one
line, broken here:

```sh
$ go vet -tags broken ./failures/star
failures/star/main.go:18:30: %w wants operand of error type lateError,
  not pointer type *lateError (defeats errors.Is)
```

`go test` runs this check too, so the test fails before it starts. But vet only
looks at `%w`. Return `&lateError{}` directly, and it has nothing to say.

Put the method on the pointer, as `TooFarError` does, and the compiler takes
over the watch. Now only one of the two types is an error, and asking for the
other doesn't build:

```text
failures/value/main.go:15:27: failures.TooFarError does not satisfy error
  (method Error has pointer receiver)
```

We do that for every error type with fields.

## Several things wrong at once

Tomasz, who runs the evening shift, enters next week's shifts by hand. He saves
one, and is told that the zone is empty. He fills it in, saves, and is told that
the shift ends before it starts. He repairs that, saves, and is told that nobody
is working. He has a word for software like this, in Polish.

`errors.Join` (Go 1.20) makes one error out of several:

```go
func (s Shift) Validate() error {
	var errs []error
	if s.Zone == "" {
		errs = append(errs, errors.New("zone is empty"))
	}
	if !s.End.After(s.Start) {
		errs = append(errs, fmt.Errorf("ends at %s, not after its start at %s",
			s.End.Format("Mon 15:04"), s.Start.Format("Mon 15:04")))
	}
	if len(s.Couriers) == 0 {
		errs = append(errs, errors.New("nobody is working"))
	}
	return errors.Join(errs...)
}
```

```text
zone is empty
ends at Tue 09:00, not after its start at Tue 17:00
nobody is working
```

The list may be empty. `Join` skips nil errors and returns nil when nothing is
left, so there's no `if` at the end. Each part gets a line of its own, which
suits a form. In a plain text log it breaks one entry into several, and
`log/slog` avoids that by escaping the line breaks
([chapter 20](./logs-metrics-traces.md)).

A joined error wraps all of its parts, and from there on you have a tree where
you had a chain. `errors.Is` searches the whole tree. `errors.AsType` does too,
but returns the first match only, so it won't find you all the `TooFarError`s.
`errors.Unwrap` returns nil for a joined error, which is a good reason not to
walk by hand. Since Go 1.20 you may also write `%w` more than once in one
`fmt.Errorf`, which makes a tree too.[^go120]

Join failures that don't depend on each other and that somebody can fix in one
go. A form is like that, and so is a configuration file. If the second only
happened because of the first, return the first. The library
`go.uber.org/multierr` did this job before 1.20, and new code doesn't need
it.[^multierr]

## Handle it once

Back to the four functions with the five lines. Each of them wrote to the log
and then returned an error. Pick one. If you return the error, the caller will
deal with it, and your log line is noise. If you deal with it, say so in the log
and don't return it. Uber's guide has the same rule, for the same
reason.[^uber-once]

To deal with an error is to decide something: try again, go on without, tell the
customer. Most functions are in no position to. `ParsePosition` has no idea
whether a bad latitude matters, and the code that offers an order does:

```mermaid
flowchart LR
  accTitle: One failure on its way up
  accDescr: ParsePosition returns an error to locate, which returns it to the offer code. The offer code decides, writes one log line, and goes on with the other couriers.
  P[ParsePosition] -->|error| L[locate]
  L -->|error| N[Nearby]
  N --> G[One log line]
  N --> O[The other couriers get the offer]
```

_Figure: The functions below return the error, and only the one that can decide
writes to the log._

One courier's comma shouldn't cost a restaurant its evening, so Ines's lasting
repair is to leave Wim out and go on:

```go
p, err := d.locate(id)
if err != nil {
	d.Log.Printf("leaving out courier %d: %v", id, err)
	continue
}
```

```text
leaving out courier 212: bad latitude "52,0907"
[207 208]
```

The log line says what the program decided as well as what went wrong. The error
stops here. The function doesn't return it, because its caller now has a list of
couriers and no problem. (Kofi taught the app to send dots, and Wim got the
order after all. He was the closest.)

The other place where errors end is the edge of the program, where they become
an answer for somebody outside:

```go
// answer decides what a courier's phone is told about err.
func answer(err error) (status int, text string) {
	if err == nil {
		return http.StatusOK, "It's yours."
	}
	if errors.Is(err, ErrTaken) {
		return http.StatusConflict, "Somebody was faster."
	}
	if far, ok := errors.AsType[*TooFarError](err); ok {
		over := far.Meters - far.Limit
		return http.StatusForbidden, fmt.Sprintf("You're %d m too far away.", over)
	}
	return http.StatusInternalServerError, "That didn't work. Try again."
}
```

What may the phone read? Send the text of errors that you wrote for the caller.
For everything else, send a fixed sentence and log the error. `answer` decides
by matching. We made `ErrTaken` and `TooFarError` for couriers, so each has a
branch with its own words. What reaches the last line is something we didn't
plan for. Its text was written for Ines, and it can hold file names, bits of
SQL, and other people's numbers.

Dispatch has over a dozen errors that a client may see, so its server doesn't
write a sentence for each. A function called `statusOf` knows them all and turns
each into a status. A request that ran out of time becomes a 504, and any error
it doesn't know becomes a 500. The status then decides about the text too:

```go
status, message := statusOf(err), err.Error()
// A 504 is our fault too, and only the log will say what was slow.
if status >= http.StatusInternalServerError {
	a.Logger.ErrorContext(r.Context(), "request failed",
		"request_id", requestIDFrom(r.Context()), "error", err)
}
switch status {
case http.StatusInternalServerError:
	message = "internal error"
case http.StatusGatewayTimeout:
	message = "this took too long"
}
```

From 500 up, the client gets a fixed sentence and the log gets the error. Below
that the client reads the error itself. So whoever maps an error to a 409 also
publishes its text, together with everything that was wrapped around it. The
error from 18:52 would reach Aya's phone as
`accept order 1030571: already taken by courier 212`, and then she knows who
beat her. Read the whole line once before you do.

A 409 isn't logged as an error. Losing a race for an order is a normal Tuesday,
and nobody should be woken for it. [Chapter 17](./http-servers-and-clients.md)
decides the status in one place for every handler, and the handbook's entry on
[error handling](../../software-engineering/code-design/error-handling.md)
covers the same choice outside of Go.

## When closing fails

Nadia Rahman runs finance. On Monday morning she had a payout file for 300
couriers that ended at number 288, and a program that had reported success. This
is how it wrote the file:

```go
func writeAndHope(f io.WriteCloser, lines []string) error {
	defer f.Close()

	w := bufio.NewWriter(f)
	for _, line := range lines {
		fmt.Fprintln(w, line)
	}
	return w.Flush()
}
```

It looks fine, and `Flush` is even checked. But a deferred call's results are
thrown away,[^spec-defer] and `Close` has something to say. The Linux manual
warns that a failed write may be reported only when the file is closed. It adds
that ignoring this can lose data silently, above all on network file systems and
with disk quotas.[^close]

A deferred function runs after `return` has set the results, and it can still
change them if they have names:[^spec-defer]

```go
func writeAndClose(f io.WriteCloser, lines []string) (err error) {
	defer func() { err = errors.Join(err, f.Close()) }()

	w := bufio.NewWriter(f)
	for _, line := range lines {
		fmt.Fprintln(w, line) // w remembers the first error
	}
	return w.Flush()
}
```

We gave both of them a disk that is full and mentions it at the end:

```text
hope:  <nil>
close: no space left on device
```

`Join` fits here because either of the two may be nil, or neither. We name a
result `err` only for this, when a deferred function has to set it.

For a file that you only read, a plain `defer f.Close()` is all you need.
`errcheck` will object, and `defer func() { _ = f.Close() }()` tells it that you
know. And when a payout file must never be half there, checking `Close` is the
start of the answer. [Chapter 15](./files-and-streams.md) has the rest.

## Panic is for our own bugs

Phones send commas and disks fill up, and a correct program copes. A _panic_ is
for the other case, where the program itself is wrong. You index past the end of
a slice, or write to a nil map, and Go panics for you. You may do it yourself
when you reach a place that can't be reached:

```go
panic(fmt.Sprintf("offer in state %d", state))
```

No caller could do anything sensible about that, except call a programmer.
`regexp.MustCompile` works the same way. It panics if the pattern is
broken,[^must] and since the pattern is written in our source, a broken one is
our typo. If the pattern came from a user, you'd call `Compile` and handle the
error. Input, files, networks, and other people's services get errors, always.

A panic stops the function, runs its deferred calls, then does the same to the
caller, and so on up. When it reaches the top of the goroutine, the whole
program ends.[^spec-panic] (A goroutine is a function running alongside the
others. `main` runs in the first one, and
[chapter 8](./goroutines-channels-select.md) is about the rest.) For a server
that means every request in progress, because one of them hit a bug.

`recover` stops a panic on its way up. It works only when a deferred function
calls it directly.[^spec-panic] Put it at the edge of one independent piece of
work. `net/http` does that for each request. It recovers, logs a stack trace,
and closes the connection, or in HTTP/2 resets the stream.[^handler] Dispatch
puts its own `recover` in front of that, so that the client gets a 500 and the
log gets the number of the request. For any other piece of work it looks like
this:

```go
// Run does one job. It returns a panic in the job as an error, with the stack.
func Run(name string, job func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("job %s: panic: %v\n%s", name, r, debug.Stack())
		}
	}()
	return job()
}
```

If an export hits a bug, the error starts like this, and the stack follows, so
this time there is a traceback:

```text
job export: panic: runtime error: index out of range [0] with length 0
```

Don't recover any deeper than that. The code between the panic and the `recover`
was dropped in the middle of whatever it was doing. A lock may still be held,
and half of a change may be made. At the edge of a request you can throw away
everything the request touched. Three functions down, you'd carry on with it.

Having the tool doesn't mean you need it. `dispatch-worker`, which sends out
offers and pays couriers, has no `recover` at all, on purpose. When a round of
work returns an error, it logs that and tries again on the next round. A panic
is our bug, so the process ends, and the supervisor that started it starts it
again, with clean memory. The server is different because other people's
requests are in there with the broken one. In the worker there's nobody else to
protect, and a week's payouts are saved in one transaction, so none are left
half made.

### It only covers one goroutine

[`crash`](./code/lessons/failures/crash/main.go) calls `Run`, so it ought to be
safe:

```go
err := failures.Run("export", func() error {
	var hours []int
	go func() { fmt.Println(hours[0]) }()
	time.Sleep(time.Second)
	return nil
})
fmt.Println("never printed:", err)
```

```text
panic: runtime error: index out of range [0] with length 0

goroutine 20 [running]:
main.main.func1.1()
...
exit status 2
```

The panic climbs its own goroutine, and there's no `recover` in that one:

```text Two goroutines, and a recover in only one of them
 goroutine 1                       goroutine 20
┌──────────────────────────┐      ┌──────────────────────────┐
│ main                     │      │ the top: program ends    │
├──────────────────────────┤      ├────────────↑─────────────┤
│ Run        has a recover │      │ func1.1    panics        │
├──────────────────────────┤      └──────────────────────────┘
│ the job    go func() ... │
└──────────────────────────┘
```

_Figure: The panic goes up through the goroutine it happened in, and never
passes `Run`._

This is how a web server that "recovers from panics" still goes down. A handler
starts a goroutine to send an email, and the email code has a bug. Whoever
writes `go` has to think about its panics as well as its end, and chapter 8
comes back to that. Some failures can't be recovered at all. When the runtime
catches two goroutines writing to one map, as in
[chapter 2](./slices-maps-strings.md), it ends the program whatever you've
deferred.

## Leave through main

This program pays by the hour, buffers its output, and defers the flush. The
third courier's hours are the word `five`:

```go
func main() {
	log.SetFlags(0)
	out := bufio.NewWriter(os.Stdout)
	defer out.Flush()

	for _, hours := range []string{"6", "4", "five"} {
		n, err := strconv.Atoi(hours)
		if err != nil {
			log.Fatalf("bad hours %q", hours)
		}
		fmt.Fprintln(out, "paid", n, "hours")
	}
}
```

```sh
$ go run ./failures/fatal
bad hours "five"
exit status 1
```

Two couriers were paid, and there's no trace of it. `log.Fatalf` prints and then
calls `os.Exit(1)`, and `os.Exit` ends the program without running deferred
functions.[^exit] The flush never happened. Had there been a lock file or an
open transaction, nobody would have cleaned that up either.

So only `main` may exit, and it does so in one place. Everything else is in a
function that returns an error:

```go
func main() {
	if err := run([]string{"6", "4", "five"}, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "payout:", err)
		os.Exit(1)
	}
}
```

```sh
$ go run ./failures/run
paid 6 hours
paid 4 hours
payout: bad hours "five"
exit status 1
```

By the time `main` sees the error, `run` has returned and its deferred functions
are done. Uber's guide has this rule as well.[^uber-exit] We'd want it for
another reason too. `run` takes its arguments and its output as parameters, so a
test can call it. A function that calls `log.Fatal` takes the test down with it.
`dispatchd` and `dispatch-worker` start this way. In `dispatchctl`, `run`
returns the exit code itself, and [chapter 19](./command-line-and-config.md) has
the flags and the codes.

## If you still think in exceptions

The Go FAQ explains the choice against exceptions. Its authors find that `try`,
`catch`, and `finally` make code convoluted. They also say that exceptions tempt
people to treat ordinary failures, such as a file that won't open, as
extraordinary.[^faq] You don't have to agree. You do have to stop translating
word for word, because each of these compiles:

| Your habit                       | In Go                  | The bug, if you translate literally            |
| -------------------------------- | ---------------------- | ---------------------------------------------- |
| `raise`, `throw`                 | `return err`           | You answer the request and forget the `return` |
| `except TooFar`, `instanceof`    | `errors.AsType`        | A type assertion, which misses wrapped errors  |
| `raise … from e`, `{ cause: e }` | `%w`                   | `%v`, which keeps the text and nothing else    |
| `finally`, `with`                | `defer`                | The error of the deferred call disappears      |
| `except Exception` at the top    | `recover`, at one edge | `recover` everywhere, over half-changed data   |
| Nobody catches it, it's loud     | Nobody checks it       | Silence, and Wim in the Atlantic               |

You lose the traceback, and you type more. What you get is a function in which
you can see every place where it gives up.

In TypeScript nothing in a signature says that a function throws. What you catch
may be anything, so the compiler has an option to give it the type
`unknown`.[^ts] A Go signature with `error` in it warns you every time. It still
doesn't say which errors, and for that you need the comment above it.

## Cheat sheet

| Situation                     | Do this                                                |
| ----------------------------- | ------------------------------------------------------ |
| Pass an error up              | `return fmt.Errorf("locate %d: %w", id, err)`          |
| Nothing to add                | `return err`                                           |
| Hide what's underneath        | `%v`, with your own sentinel if they need one          |
| Ask for one particular error  | `errors.Is(err, ErrTaken)`                             |
| Ask for a type, and get it    | `errors.AsType[*TooFarError]` (Go 1.26)                |
| Define a sentinel             | `var ErrTaken = errors.New("already taken")`           |
| Define a type                 | `func (e *TooFarError) Error() string`                 |
| Report several failures       | `errors.Join(errs...)` (Go 1.20)                       |
| Rewrite old `errors.As` calls | `go fix -errorsastype ./...`                           |
| Keep the error of `Close`     | `defer func() { err = errors.Join(err, f.Close()) }()` |
| Survive a bug in one request  | `recover` in a deferred function, at its edge          |
| End the program               | Return to `main`, and `os.Exit(1)` there               |

## Self-check

1. Four functions each log an error and return a new one. Which log lines do you
   delete, and what must the functions do so that nothing is lost?
2. `err.(*TooFarError)` passes its unit test and never matches in production.
   What is different there?
3. You replace a `%w` with `%v` in a function that takes a context. Which caller
   might you have broken, and why won't the compiler tell you?
4. A handler starts a goroutine that panics. `net/http` recovers from panics in
   handlers. Why does the server go down?
5. A helper function calls `log.Fatal` when a file is missing. Name two people
   who will be annoyed, and what each of them lost.

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Rewrite this message as our rules would have it:
   `Failed to load shift: Error: could not open file shifts/12.csv: open shifts/12.csv: permission denied.`
   What does it still not tell Ines?
2. **Easy.** Predict what these three print, then run them:
   `errors.Is(ErrTaken, errors.New("already taken"))`,
   `errors.Join(nil, nil) == nil`, and `errors.Unwrap(errors.Join(ErrTaken))`.
3. **Easy.** `ParsePosition` accepts `"95;5.1"`, and it accepts `"NaN;5.1"`.
   Repair both. Which row of the decision table are the new errors in?
4. **Medium.** Here `errors.Is(err, ErrNobodyNear)` is false. Find out why, and
   repair it by adding one method.

   ```go
   type zoneError struct {
   	zone string
   	err  error
   }

   func (e *zoneError) Error() string {
   	return "zone " + e.zone + ": " + e.err.Error()
   }

   err := &zoneError{"north", ErrNobodyNear}
   ```

5. **Medium.** This program was written to survive, and it crashes. Repair it
   with the smallest change you can. Then say what is still wrong with it.

   ```go
   func protect() {
   	if r := recover(); r != nil {
   		log.Print("recovered: ", r)
   	}
   }

   func work() {
   	defer func() { protect() }()
   	panic("oops")
   }
   ```

6. **Medium.** Find three faults in this function, one of which tells a courier
   that he has an order he doesn't have. Then rewrite it.

   ```go
   func (s *Server) accept(order, courier, meters int) error {
   	err := s.offers.Accept(order, courier, meters)
   	if err != nil && strings.Contains(err.Error(), "taken") {
   		s.log.Printf("failed to accept: %v", err)
   		return errors.New("taken")
   	}
   	return nil
   }
   ```

7. **Medium.** Write `Chain(err error) []string`, which returns the text of
   every error in the tree, outermost first. It has to work for joined errors.
8. **Hard.** Write `PayAll`, which pays a list of couriers with a function
   `pay(ctx, courier) error`. A bad account number must not stop the others, but
   `ErrBankClosed` must. The caller wants to know who was paid and everything
   that went wrong. Decide what happens when the context is canceled halfway.

## Sources

[^syntax]:
    Robert Griesemer,
    [_[ On | No ] syntactic support for error handling_](https://go.dev/blog/error-syntax),
    The Go Blog, 2025.

[^bufio]:
    The Go Authors, [_Package bufio_](https://pkg.go.dev/bufio#Writer), type
    `Writer`, Go 1.27 documentation.

[^values]:
    Rob Pike, [_Errors are values_](https://go.dev/blog/errors-are-values), The
    Go Blog, 2015.

[^uber-wrap]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#error-wrapping),
    section "Error Wrapping". One company's rules, and well argued.

[^google]:
    Google,
    [_Go Style Best Practices_](https://google.github.io/styleguide/go/best-practices#error-extra-info),
    sections on adding information to errors and on `%v` and `%w`.

[^review]:
    The Go Authors,
    [_Go Code Review Comments_](https://go.dev/wiki/CodeReviewComments#error-strings),
    section "Error Strings".

[^errorf]:
    The Go Authors,
    [_fmt/errors.go_](https://github.com/golang/go/blob/go1.27.5/src/fmt/errors.go),
    source code of Go 1.27.5.

[^pkg-errors]:
    Dave Cheney and others,
    [_github.com/pkg/errors_](https://github.com/pkg/errors), README and release
    0.9.1, read on 30 December 2026.

[^errors]:
    The Go Authors, [_Package errors_](https://pkg.go.dev/errors), Go 1.27
    documentation.

[^modernize]:
    The Go Authors,
    [_Package modernize_](https://pkg.go.dev/golang.org/x/tools/go/analysis/passes/modernize#hdr-Analyzer_errorsastype),
    analyzer `errorsastype`.

[^errno]:
    The Go Authors,
    [_syscall_windows.go_](https://github.com/golang/go/blob/go1.27.5/src/syscall/syscall_windows.go),
    method `Errno.Is`, source code of Go 1.27.5.

[^go113]:
    Damien Neil and Jonathan Amsterdam,
    [_Working with Errors in Go 1.13_](https://go.dev/blog/go1.13-errors), The
    Go Blog, 2019.

[^uber-types]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#error-types),
    section "Error Types".

[^vet]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    section "Vet", 2026.

[^vet-src]:
    The Go Authors,
    [_printf.go_](https://github.com/golang/go/blob/go1.27.5/src/cmd/vendor/golang.org/x/tools/go/analysis/passes/printf/printf.go),
    source code of the check in Go 1.27.5.

[^go120]:
    The Go Authors, [_Go 1.20 Release Notes_](https://go.dev/doc/go1.20),
    section "Wrapping multiple errors", 2023.

[^multierr]:
    Uber, [_Package multierr_](https://pkg.go.dev/go.uber.org/multierr), version
    1.11.0, March 2023, the latest on 30 December 2026.

[^uber-once]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#handle-errors-once),
    section "Handle Errors Once".

[^spec-defer]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Defer_statements),
    section "Defer statements", Go 1.27.

[^close]:
    Linux man-pages project,
    [_close(2)_](https://man7.org/linux/man-pages/man2/close.2.html), section
    "Dealing with error returns from close()".

[^must]:
    The Go Authors, [_Package regexp_](https://pkg.go.dev/regexp#MustCompile),
    Go 1.27 documentation.

[^spec-panic]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Handling_panics),
    section "Handling panics", Go 1.27.

[^handler]:
    The Go Authors, [_Package net/http_](https://pkg.go.dev/net/http#Handler),
    type `Handler`, Go 1.27 documentation.

[^exit]:
    The Go Authors, [_Package os_](https://pkg.go.dev/os#Exit), function `Exit`,
    and [_Package log_](https://pkg.go.dev/log#Fatal), Go 1.27 documentation.

[^uber-exit]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#exit-in-main),
    section "Exit in Main".

[^faq]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#exceptions), "Why does
    Go not have exceptions?", go.dev.

[^ts]:
    Microsoft,
    [_TSConfig: useUnknownInCatchVariables_](https://www.typescriptlang.org/tsconfig/useUnknownInCatchVariables.html),
    TypeScript documentation.

## Further reading

- Rob Pike's _Errors are values_, cited above. Four pages, and the best cure for
  counting `if err != nil`.
- Robert Griesemer's post on syntax, cited above, for the full story of the
  attempts, and an unusually frank account of a team deciding to stop.
- Damien Neil and Jonathan Amsterdam's post on Go 1.13. It is older than `Join`
  and `AsType`, and still the clearest text on when to wrap.
- Andrew Gerrand,
  [_Defer, Panic, and Recover_](https://go.dev/blog/defer-panic-and-recover),
  The Go Blog, 2010. The mechanics, with a program that you can follow by hand.
