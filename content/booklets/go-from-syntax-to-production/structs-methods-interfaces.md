---
title: Structs, methods and interfaces
summary:
  An error that is nil and isn't, shifts that never end, and how to design types
  in a language without classes, enums, or sum types.
type: open
status: reviewed
tags: [go, structs, interfaces, embedding]
last-verified: 2026-12-30
chapter: 3
terms:
  nil interface: "#an-interface-is-a-pair"
  dynamic type: "#an-interface-is-a-pair"
  struct literal: "#write-the-names"
  struct tag: "#tags"
  receiver: "#joost-never-goes-home"
  method set: "#what-an-interface-can-hold"
  embedding: "#kofi-finds-extends"
  promoted field: "#kofi-finds-extends"
  interface: "#ninety-text-messages"
  type assertion: "#looking-inside"
  type switch: "#one-of-these-and-nothing-else"
  enum: "#everybody-said-yes"
  addressable: "#what-an-interface-can-hold"
  sum type: "#one-of-these-and-nothing-else"
  sealed interface: "#one-of-these-and-nothing-else"
---

# Structs, methods and interfaces

## TL;DR

- An interface value holds a type and a value. A nil pointer inside one still
  has a type, so the interface isn't nil. Functions return `error`, never
  `*MyError`.
- Methods work on a copy unless the receiver is a pointer. Use pointers for
  things that change or hold a lock, and values for small facts.
- Embedding is a field with shortcuts, and it has no overriding. In an exported
  type, everything it brings along becomes your API.
- The package that calls the methods declares the interface, with only the
  methods it calls. Return concrete types.
- Go has no enums and no sum types. Let zero mean unknown, seal an interface
  when the cases differ, and have a linter count the cases.

## Who is Nil?

When something on Tomasz's screen refuses to work, he calls Ines and reads it to
her. He dispatches couriers in the evening, so he usually calls during dinner.
On Friday, at ten past five, he read her this:

```text
cannot start shift: <nil>
```

"Who's Nil?" he asked. "Is he on tonight?"

Wim was standing beside him with his helmet on, and so were six others. None of
them could start. Hamza couldn't either, but his message made sense. He had
worked 41 hours that week, and the new rule stops people at 40. Everybody who
broke the rule got a good explanation, and everybody who didn't was refused by
Nil.

Kofi had written the rule that afternoon:

```go
// RuleError says which rule keeps a courier off a shift.
type RuleError struct{ Courier, Rule string }

func (e *RuleError) Error() string { return e.Courier + ": " + e.Rule }

func check(c Courier) *RuleError {
	if c.Hours >= 40 {
		return &RuleError{Courier: c.Name, Rule: "40 hours this week"}
	}
	return nil
}

func startShift(c Courier) error {
	return check(c)
}
```

He had tests for `check`, and they pass, because `check` is correct. It returns
nil for Wim. One line further on, the same nil has become an error. Ines added a
`%T`, which prints the type of a value:

```go
err := startShift(Courier{Name: "Wim", Hours: 31})
fmt.Printf("%T %v %t\n", err, err, err == nil)
```

```text
*firsttry.RuleError <nil> false
```

It prints as nil, and it isn't nil. The first word on the line explains it.

### An interface is a pair

`error` is an _interface_, a type that lists methods. This one lists a single
method, `Error() string`, and a variable of type `error` can hold anything that
has it. So the variable has to remember two things: the type of what it holds,
and the value. The type it currently holds is called its _dynamic type_. An
interface is nil only when both parts are missing.[^nil-error]

Kofi's `check` returned a nil pointer of type `*RuleError`. To hand it on as an
`error`, `startShift` had to fill in the pair. It wrote down the type, and next
to it the nil:

```text Three error values, each with a type and a value
                          type            value
                      ┌───────────────┬────────────────┐
 return nil           │ (none)        │ (none)         │  err == nil
                      ├───────────────┼────────────────┤
 return check(wim)    │ *RuleError    │ nil            │  err != nil
                      ├───────────────┼────────────────┤
 return check(hamza)  │ *RuleError    │ Hamza: 40 h... │  err != nil
                      └───────────────┴────────────────┘
```

_Figure: The middle row has a type and no value, which is enough to make it an
error._

The message had sent Ines the wrong way for a while, because it says nil about
something that isn't. When `fmt` printed the error, it called `Error` on the nil
pointer. The method reached for `e.Courier` and panicked. `fmt` catches such a
panic, and if the receiver was nil it prints `<nil>`.[^fmt-nil] Without `fmt`,
calling `err.Error()` on Wim's error stops the program. So if you ever find
`<nil>` in a log line that is only written when `err != nil`, you know what
happened.

### Return error, and return nil

The repair is one word in the signature of `check`:

```go
func check(c Courier) error {
	if c.Hours >= 40 {
		return &RuleError{Courier: c.Name, Rule: "40 hours this week"}
	}
	return nil
}
```

Now `return nil` is written where the result type is `error`, and both halves of
the pair stay empty. Kofi had picked the narrower type on purpose. In TypeScript
a precise return type is a favor to your callers. In Go it sets a trap for the
first one who passes the result on. The Go FAQ gives the same advice, and points
out that `os.Open` declares a plain `error`, although a failure there is always
a `*PathError`.[^nil-error] A caller that needs the rule can still get at it
with `errors.AsType` (Go 1.26), which is in [chapter 4](./errors.md).

The bug also fits inside one function. Somebody declares
`var problem *RuleError` at the top, sets it in one of the branches, and ends
with `return problem`. The signature says `error`, and the result is never nil.
Return the word `nil` on the path where nothing went wrong.

We ran `go vet` and staticcheck 2026.2.2 on the first version, and neither
complained. This one you have to know.

## A courier at sea

```go
type Position struct{ Lat, Lng float64 }

wim := Position{5.1214, 52.0907}
```

This put Wim in the Indian Ocean on the first afternoon of live tracking, while
he was crossing a bridge with somebody's lunch. His phone sends the longitude
first. Both numbers are floats, both fit, and the compiler has no opinion on
geography.

### Write the names

A struct literal may name its fields, and yours always should:

```go
wim := Position{Lat: 52.0907, Lng: 5.1214}
```

Now the order doesn't matter, and a swap looks wrong to whoever reads it. Names
also survive a new field. Without them a literal has to list every field, so
adding one breaks each place that builds the struct. `go vet` reports literals
without names, but only for structs that come from another package:[^composites]

```text
swapped.go:17:14: example.com/lessons/types.Position struct literal uses
unkeyed fields
```

The line about Wim was in the same package as `Position`, so vet kept quiet.

A field you leave out gets its zero value. Leave out the ones that don't matter
and the literal shows what does. Just remember that zero may mean something. The
zero `Position` is a real place too, in the Atlantic, south of Ghana, and every
courier whose phone has no signal goes there.

There are no constructors. If the zero value of a type can't work, write a
function called `NewThing` that returns a good one. Mention it in the type's
comment, because nothing forces people to call it.

A capital letter makes a field visible to other packages, and a small letter
keeps it inside this one. So "private" means private to the package, and
[chapter 7](./packages-and-layout.md) makes use of that.

### Equal means every field

`==` compares two structs field by field, as long as each field can be compared.
That makes a `Position` usable as a map key, and it makes tests short. Add a
slice, a map, or a function to the struct, and `==` stops compiling. That's the
honest kind of failure. There are two quieter ones.

The first is time. Here are two reports sent at the same moment, one of them
stored in UTC and the other in local time:

```go
utc := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
local := utc.In(time.FixedZone("CET", 3600))
a := Report{Courier: 212, At: utc}
b := Report{Courier: 212, At: local}
fmt.Println(a == b, a.At.Equal(b.At)) // false true
```

`==` on a `time.Time` also compares the location and the reading of the
monotonic clock.[^time-equal] A struct that contains a time inherits the
problem. It usually surfaces in a test that writes a row to the database, reads
it back, and finds that it changed. Give such a type an `Equal` method, or
compare with go-cmp in the test ([chapter 21](./testing.md)).

Neither helps if the instant itself has changed. Postgres keeps microseconds and
Go keeps nanoseconds, so cut the time with `Truncate(time.Microsecond)` before
you store it.[^pg-time]

The second is a field of an interface type, for example `any` (Go 1.18), the
interface without methods that holds everything. The comparison compiles,
because an interface might hold something comparable. If both sides hold a
`[]int`, and all the fields before it are equal, it panics:[^spec-compare]

```text
runtime error: comparing uncomparable type []int
```

### Tags

A field can carry a string that the program can read about itself. The usual
reader is a package that turns structs into something else:

```go
type Position struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}
```

To the language this is just text. Here are two that don't work, and vet's view
of them:

```go
type reading struct {
	Battery int `json:battery`
	Speed   int `jsno:"speed"`
}
```

```text
swapped.go:12:2: struct field tag `json:battery` not compatible with
reflect.StructTag.Get: bad syntax for struct tag value
```

It found the missing quotes and had nothing to say about `jsno`. That is a
perfectly good key, for a package nobody has written yet.
[Chapter 16](./json-and-encodings.md) covers what goes into a JSON tag, and
[chapter 28](./reflection-codegen-unsafe-cgo.md) reads tags with code of our
own.

## Joost never goes home

Nadia Rahman does the finances, and on Monday morning she had a question about
Joost. According to Dispatch he had started a shift on Thursday at five and was
still riding. Should she pay him for 88 hours, or call an ambulance?

Joost had tapped "end shift" at ten on Thursday evening. The app had said thank
you. This is what ran:

```go
// End closes the shift.
func (s Shift) End(at time.Time) { s.Ended = at }
```

The `s` in front of the name is the _receiver_, and a function with a receiver
is a method. Take away the syntax, and the receiver is one more parameter.
Parameters are copied, so `End` received a copy of the shift, ended that, and
threw it away. In Python or JavaScript, `self` and `this` lead back to the
object, which is why this looks right for so long.

Methods aren't only for structs, by the way. Nearly any type you define in a
package can have them.[^spec-methods] Further on there's a number with a method.

Staticcheck does see this one:

```text
firsttry/shift.go:12:36: ineffective assignment to field Shift.Ended (SA4005)
```

It needs a star:

```go
func (s *Shift) End(at time.Time) { s.Ended = at }
```

Now the method gets the address of Joost's shift. The call remains
`shift.End(now)`, since Go takes the address of a variable for you.

### Pointer or value

Ask whether a copy is as good as the original. A copy of 5.00 euros is 5.00
euros. A copy of Joost's shift is a second shift that nobody is ever going to
end.

So use a pointer receiver for things that have an identity, change, or contain a
lock: `Shift`, `Client`, `Board`. Use a value receiver for small facts, such as
`Position`, `time.Time`, and `money.Amount`. Choose once for the whole type,
because a mixture makes every caller stop and check. If you can't decide, take
the pointer. The Go team's review comments end with the same tie-breaker, and
also advise against mixing.[^crc-receiver]

A pointer comes with nil, of course. Calling a pointer method on a nil pointer
is legal, and the method starts running. It fails when it touches a field, which
is how Nil got his name in the first place.

### What an interface can hold

Sooner or later you'll put shifts in a map, or give one to a function that wants
something with an `End` method:

```go
shifts := map[string]shift{"Joost": {}}
shifts["Joost"].End(time.Now())

var e ender = shift{}
```

```text
mapcall.go:15:18: cannot call pointer method End on shift
mapcall.go:17:16: cannot use shift{} ... (method End has pointer receiver)
```

That is [`mapcall.go`](./code/lessons/types/broken/mapcall.go). The code in this
chapter that must not compile is in the same directory, and
`go build types/broken/mapcall.go` tries one file at a time.

A pointer method needs an address, and only some values have one. Variables do,
and so do fields of variables and the elements of a slice. A map element
doesn't, as [chapter 2](./slices-maps-strings.md) showed, and neither does the
result of a function call. Such things aren't _addressable_.

The value inside an interface isn't either. If Go lent out its address, a method
could change what the interface holds, and the language doesn't allow
that.[^method-sets] So the type `Shift` offers an interface only its value
methods, while `*Shift` offers all of them. The methods that a type offers are
its _method set_.[^spec-method-sets]

The first two columns here are calls, where Go may add the `&` for you. The last
two are method sets, where it won't:

| Method declared on | On a variable | On a map element | In an interface, `Shift` | In an interface, `*Shift` |
| ------------------ | ------------- | ---------------- | ------------------------ | ------------------------- |
| `Shift`            | yes           | yes              | yes                      | yes                       |
| `*Shift`           | yes           | no               | **no**                   | yes                       |

When you read "method End has pointer receiver", you forgot an `&`. Write
`var e ender = &shift{}`.

### The lock that came along

The number at the top of Tomasz's screen says how many couriers are on duty. Now
and then it stayed empty, because the request for it never came back. The type
behind it uses a mutex, a lock that lets one goroutine, Go's kind of thread, in
at a time ([chapter 9](./sync-and-memory-model.md)). At first sight it does so
correctly:

```go
type board struct {
	mu     sync.Mutex
	onDuty map[int]string
}

func (b board) Count() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.onDuty)
}
```

`Count` has a value receiver, so every call copies the board, and the mutex is
part of the board. On a quiet evening each call locks a fresh lock of its own,
which protects nothing. If somebody happens to hold the lock while `Count` is
called, the copy is born locked. It has no other owner who could open it, so it
stays that way. [`copylock.go`](./code/lessons/types/broken/copylock.go)
arranges that on purpose:

```text
fatal error: all goroutines are asleep - deadlock!

goroutine 1 [sync.Mutex.Lock]:
```

You only get that message if the whole program is stuck. In a server, the one
request hangs and the rest carry on.

The documentation of `sync.Mutex` says that it must not be copied after first
use.[^mutex] The same goes for `sync.WaitGroup`, and for any struct with one of
them inside. Vet knows:

```text
copylock.go:15:9: Count passes lock by value: ...board contains sync.Mutex
```

`go test` runs some of vet's checks by itself, and this isn't one of
them.[^go-test-vet] Run `go vet ./...` in CI as a step of its own. For `Count`
the cure is a pointer receiver. For the type it's a `NewBoard` that returns a
`*Board`, so that there's never a plain one around to copy.

## Kofi finds extends

"So it _does_ have inheritance," said Kofi. He had just found this in a pull
request:

```go
// Report is one message from a courier's phone.
type Report struct {
	Position
	Courier int
	At      time.Time
}
```

"It's a field," said Ines. "You left out its name, so it's called `Position`."

`Position` is an _embedded_ field. Its own fields can be reached without the
detour, so `r.Lat` means `r.Position.Lat`, and they are said to be _promoted_.
In memory nothing special happens:

```text A Report in memory, with the embedded Position as its first part
           ┌ Position ───────────┐
           ┌──────────┬──────────┬──────────┬──────────┐
 Report    │ Lat      │ Lng      │ Courier  │ At       │
           └──────────┴──────────┴──────────┴──────────┘
              ↑
              r.Lat and r.Position.Lat are the same eight bytes
```

_Figure: Embedding stores the inner struct inside the outer one and shortens the
way to its fields._

For years the shortcut worked for reading and assigning, and not when you built
the struct. You had to write `Report{Position: Position{Lat: …}}`. Since Go
1.27, a key in a struct literal can be a promoted field:[^go127]

```go
r := Report{Lat: 52.0907, Lng: 5.1214, Courier: 212}
fmt.Println(r.Lat, r.Position.Lat, r.Courier) // 52.0907 52.0907 212
```

Somebody had asked for that in February 2015.[^issue-9859] It depends on the
`go` line in your `go.mod`, and with an older one the compiler names the version
it wants. It also has limits. These don't compile:

```go
_ = report{position: position{Lat: 52.0907}, Lng: 5.1214}
_ = ping{Lat: 52.0907, Courier: 212} // ping embeds *position
_ = leg{From.Lat: 52.0907}           // From is an ordinary field
```

```text
overlap.go:20:47: cannot specify promoted field Lng and enclosing embedded
field position
overlap.go:21:11: invalid implicit pointer indirection to reach Lat
overlap.go:22:10: invalid field name From.Lat in struct literal
```

You give the whole inner struct or some of its fields. You can't reach through
an embedded pointer, since there is nothing behind it yet. And it works for
embedded fields only, so there is no path like `From.Lat`.[^spec-literals]

### Methods come along too

`Position` has a `String` method, and `fmt` uses such a method whenever it
prints a value. So let's log a report:

```go
r := Report{Lat: 52.0907, Lng: 5.1214, Courier: 212}
fmt.Println(r)
fmt.Printf("%+v\n", r)
```

```text
52.0907,5.1214
52.0907,5.1214
```

The courier is gone, and so is the time. `String` was promoted along with the
fields, so now `Report` has a `String` method, and it describes a position. Even
`%+v`, which people reach for to see everything, calls it. Write a `String` for
`Report` as well, or give the position a name.

It gets worse with JSON. A `time.Time` knows how to write itself as JSON, and a
struct that embeds one appears to know it too:

```go
type scan struct {
	time.Time
	Courier int
}
b, err := json.Marshal(scan{Time: at, Courier: 212})
```

```text
"2027-01-12T18:40:00Z"
```

That is the entire output. `err` is nil. Give the time a name, `At time.Time`,
and you get your object back.

### Lotte's van

The same pull request embedded a second type. All couriers ride bikes except
Lotte, who has a van for the catering orders:

```go
func (c Courier) Vehicle() string { return "bike" }

func (c Courier) Notice() string {
	return c.Name + " is coming by " + c.Vehicle()
}

type VanCourier struct{ Courier }

func (VanCourier) Vehicle() string { return "van" }
```

```go
lotte := VanCourier{Courier{Name: "Lotte"}}
fmt.Println(lotte.Vehicle()) // van
fmt.Println(lotte.Notice())  // Lotte is coming by bike
```

An office that had ordered lunch for sixty was told to look out for a bike.

`Notice` belongs to `Courier`, and its receiver is the `Courier` inside. That
one has never heard of vans. In a class hierarchy, the call inside `Notice`
would find the method of the subclass. Here it can't, because nothing leads from
the inner struct to the outer one.

If your design needs that, it is a class hierarchy, and you'll fight Go all the
way. Ask what really varies. For Lotte it was a word, so `Vehicle` became a
field of `Courier`, and `VanCourier` was deleted.

### You are publishing all of it

Here is a tempting use of embedding, in a type that other packages see:

```go
// Board knows who is on duty.
type Board struct {
	sync.Mutex
	names map[int]string
}
```

It saves writing `b.mu`. It also gives every user of the package `board.Lock()`.
The day somebody calls it to "make sure", and forgets to unlock, your type hangs
and your code is innocent. Look for a warning in the documentation:

```sh
$ go doc ./types/firsttry.Board
package firsttry // import "example.com/lessons/types/firsttry"

type Board struct {
	sync.Mutex
	// Has unexported fields.
}
    Board knows who is on duty.

func (b *Board) Count() int
```

`Lock` and `Unlock` aren't listed as methods. The only hint is that field.

Interfaces see the promoted methods too, by the rule from before. A `Board` that
embeds a `sync.Mutex` has no `Lock` to offer one, and a `*Board` does. Embed a
`*sync.Mutex`, and both do.[^spec-struct]

Uber's style guide advises against embedding in public structs. It gives as
reasons that this leaks how the type is built, keeps it from changing, and makes
its documentation harder to read.[^uber-embed] The middle reason is the
expensive one. Once a caller has written `board.Lock()` or `report.Lat`, you
can't replace what is embedded. And a method that its author adds next year
becomes part of your type on the day you upgrade.

For a mutex the guide allows no exception, not even in an unexported
struct.[^uber-mutex] We follow that rule always. We break the first one for flat
records like `Report`, and we know what it costs. Embedding also suits private
structs, and wrappers that change one method of something large.

Before you embed something in an exported type, read the list of its methods.
Would you have written every one of them on your type, by hand, on purpose? If
not, use a named field, and forward the two methods you wanted.

## Ninety text messages

Ines ran the tests of the offer package a few times on Monday afternoon. Wim,
who had kindly let her use his number, received ninety text messages, each
offering him the same order. He answered YES to the first.

The offer service had a field of type `*sms.Client`, so there was no way to run
it without one. What it needs is much less than that. It needs somebody who can
send a text:

```go
// Package offer sends orders to couriers who might take them.
package offer

// Texter sends a text message to a phone.
type Texter interface {
	Text(ctx context.Context, phone, message string) error
}

// Service offers orders to couriers.
type Service struct{ texts Texter }

// NewService returns a Service that sends its offers through texts.
func NewService(texts Texter) *Service { return &Service{texts: texts} }
```

`*sms.Client` has a `Text` method with this signature, so it is a `Texter`. It
doesn't say so anywhere. The `sms` package doesn't import `offer`, and it was
written before `offer` existed. If you know TypeScript, this is the structural
typing you're used to, with methods only. And the test brings a texter of its
own:

```go
type fakeTexter struct{ sent []string }

func (f *fakeTexter) Text(_ context.Context, phone, message string) error {
	f.sent = append(f.sent, phone+": "+message)
	return nil
}
```

Five lines, no library, and Wim can sleep. The whole of it is in
[`offer`](./code/lessons/types/offer/offer.go).

```mermaid
flowchart LR
  accTitle: The consumer owns the interface
  accDescr: Package offer declares the Texter interface and uses it. The SMS client and the fake in the test both satisfy it, and main connects the client to the offer service.
  S[offer.Service] -->|calls| T([offer.Texter])
  C[sms.Client] -.->|satisfies| T
  F[fakeTexter] -.->|satisfies| T
  M[main] -->|passes the client| S
```

_Figure: The interface sits next to the code that calls it, so neither package
has to import the other._

The test stands where `main` is, and passes `fakeTexter` in place of the client.
`offer.Service` is the same code in both, so the test runs the real service. It
says nothing about whether a text reaches a phone.

### Where the interface goes

The interface belongs to the package that uses it. This is the opposite of what
many of us learned, where `ISmsClient` lives beside `SmsClient` and repeats all
its methods. In Go that second list does harm. Each new method of the client
breaks every fake that implements the interface. And a reader who follows a call
lands in a list of signatures instead of the code.

Declared by the consumer, an interface stays small, because it asks for what
that consumer calls. `*sms.Client` has a `Balance` method too, and the offer
service will never know. `io.Reader` has one method, and much of the standard
library is built around it ([chapter 15](./files-and-streams.md)). When you need
two abilities, put two small interfaces into a third, the way `io.ReadWriter` is
made of a `Reader` and a `Writer`.

The usual summary is "accept interfaces, return structs", and it holds up well:

- **Accept an interface** when you have two things to pass in, and a fake for a
  test counts as the second. Until then, take the concrete type. The Go team's
  review comments say not to define an interface before there is a realistic use
  for it.[^crc-interfaces]
- **Return the concrete type**, `*sms.Client` and not some `Messenger`. Then you
  can add a method later, and nobody's code breaks. Callers who want less will
  declare less.

`error` is the great exception, and you've seen why. Another is a function that
picks one of several implementations while the program runs. It has to return
what they have in common.

### Ask the compiler when nobody else would

What if somebody changes `Text` in the `sms` package and drops the context? The
program stops compiling at the line in `main` that passes the client to
`NewService`. Nothing more is needed.

Some interfaces have no such line. `fmt` looks at run time whether a value has a
`String() string` method. If yours has a slightly different signature, or a
pointer receiver where you print a value, `fmt` shrugs and prints the fields.
For these, ask for the check in the code:

```go
var _ fmt.Stringer = position{}
```

This declares a variable without a name, so nothing is stored, and the compiler
still has to approve the assignment. For a `position` whose `String` has a
pointer receiver, it doesn't:

```text
drift.go:24:22: cannot use position{} ... (method String has pointer receiver)
```

To check a pointer type, assign `(*client)(nil)`. Uber's guide wants such a line
wherever an exported type has to implement an interface as part of its
contract.[^uber-verify] We add one when the interface is checked at run time, or
when it is what our library promises. If the program already contains an
ordinary assignment, the line is noise.

### A pointer to an interface

This is a mistake that nearly everybody makes once. A struct is passed by
pointer, so surely an interface should be too:

```go
func remind(ctx context.Context, t *texter) error {
	return t.Text(ctx, "0612", "Your shift starts at five.")
}
```

```text
ptriface.go:12:11: t.Text undefined (type *texter is pointer to interface,
not interface)
```

Remove the star. An interface value is only a pair, and what it holds is
normally a pointer already. The FAQ's answer to when you need a pointer to an
interface is "almost never".[^ptr-interface]

## Looking inside

Now and then you have an interface and need what is in it. A _type assertion_
names the type you expect:

```go
var id any = 212

n, ok := id.(int)       // 212 true
name, ok := id.(string) // "" false
fmt.Println(id.(string))
```

The last line has nowhere to put the bad news, so it panics:

```text
interface conversion: interface {} is int, not string
```

Uber's guide says to use the form with `ok` every time.[^uber-assert] We
disagree a little. If the value comes from outside, or from a caller, then yes,
always.

But when only our own code could have put the value there, another type means
that we have a bug. An `if !ok` for that case is a branch that no test will ever
reach, and it often hides the bug behind a vague error. The panic names both
types and the line. What you should never write is `name, _ := id.(string)`. It
turns a wrong type into an empty string without a word.

You can also assert to another interface, which asks what else a value can do.
`net/http` handlers do this. A `ResponseWriter` that can send its data right
away also has a `Flush` method, and live tracking depends on it. Here is a
wrapper that remembers the status code for the log:

```go
type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}
```

Embedding replaces one method here and passes the others through. A handler that
only writes a body never calls `WriteHeader` on the wrapper, so `status` has to
start at 200. Now ask a writer for its `Flush` method, before and after wrapping
it:

```go
_, before := w.(http.Flusher)
w = &statusWriter{ResponseWriter: w, status: http.StatusOK}
_, after := w.(http.Flusher)
fmt.Println(before, after) // true false
```

The writer inside can still flush, but the wrapper only has the methods that
`http.ResponseWriter` lists. With this logger installed, the courier on the
customer's map stops moving, and the logs look excellent. The documentation of
`Flusher` warns that wrappers may not support it.[^flusher]
[Chapter 17](./http-servers-and-clients.md) uses `http.ResponseController` (Go
1.20), which finds the inner writer if the wrapper has an `Unwrap`
method.[^controller]

## Everybody said yes

Three things can become of an offer. Go has no enums, so you define a type and a
list of constants, and `iota` counts for you:

```go
type State int

const (
	Accepted State = iota
	Declined
	Expired
)
```

Now take an offer that went out a second ago, before the courier has looked at
his phone. Nobody has set its state, so the field holds 0. `iota` starts at 0 as
well, and that is `Accepted`. Each new offer was accepted from birth, and stayed
accepted until somebody declined.

Leyla in product put the result on a slide: acceptance rate, 97 percent. It took
Marit to ask for the data. She has run courier operations for years, and has met
couriers.

Let zero say that nobody has decided yet:

```go
// The states of an offer. The zero value means that nobody set one.
const (
	Unknown State = iota
	Open
	Accepted
	Declined
	Expired
)
```

Uber's guide solves the same problem by starting at one, with `iota + 1`, unless
zero is a sensible default.[^uber-enum] That works, but then the zero has no
name, and it will turn up in your logs anyway. We prefer to call it something.

### Give it a String method

Without one, a log says `state=3`, and somebody counts lines in the source.

```go
func (s State) String() string {
	switch s {
	case Unknown:
		return "unknown"
	case Open:
		return "open"
	case Accepted:
		return "accepted"
	case Declined:
		return "declined"
	case Expired:
		return "expired"
	}
	return fmt.Sprintf("State(%d)", int(s))
}
```

```go
var s State
fmt.Println(s, Accepted, State(42)) // unknown accepted State(42)
```

The last value needs a comment. `State(42)` compiles, and so does
`var s State = 42`, because a `State` is an integer with a nicer name. The
constants are suggestions. That's why the function ends with a line for numbers
it doesn't know. It prints the number, since that is what you will want to see.
With many constants, the `stringer` tool writes this method for you
([chapter 28](./reflection-codegen-unsafe-cgo.md)).

### Numbers move, words stay

Next month somebody adds `Withdrawn`, and puts it after `Open`, where it
belongs. Every state below it moves up by one. `Accepted` was 2 and becomes 3,
and 2 now means `Withdrawn`. Inside the program that's harmless. In a database
that stores the numbers, the old rows still say 2, so all the offers that were
accepted have now been withdrawn.

So numbers don't leave the program. For anything that is stored or sent, use a
string type:

```go
// Zone is a part of the city.
type Zone string

const (
	North   Zone = "north"
	Harbor  Zone = "harbor"
	OldTown Zone = "old town"
)

// ParseZone returns the zone with that name.
func ParseZone(name string) (Zone, error) {
	switch z := Zone(name); z {
	case North, Harbor, OldTown:
		return z, nil
	}
	return "", fmt.Errorf("no zone is called %q", name)
}
```

It prints itself, and its zero value is the empty string, which doesn't pass for
a zone. Any string can be converted to a `Zone`, so convert in one place, where
the data comes in. `ParseZone("harbour")` answers `no zone is called "harbour"`.
After that, the rest of the code can trust the type. JSON doesn't call
`ParseZone` for you, and [chapter 16](./json-and-encodings.md) shows how to make
it.

### Let a linter count

TypeScript can tell you that a `switch` misses a case. Go's compiler won't, and
vet doesn't either. The tool for that is `exhaustive`, version 0.18.0 at the
time of writing, from November 2026. We added `Withdrawn` to the list and left
`String` alone:

```sh
$ go install github.com/nishanths/exhaustive/cmd/exhaustive@v0.18.0
$ GOFLAGS=-tags=broken exhaustive -check=switch,typeswitch ./types
...
.../state.go:18:2: missing cases in expression switch: Withdrawn
```

The new state is in a file with the build tag `broken`, which keeps it out of
the normal build, hence the flag in front. Even a `default` case doesn't satisfy
the tool, unless you ask for that.[^exhaustive] We leave that setting alone. A
`default` is for values that shouldn't exist, and it shouldn't hide the ones you
forgot. You needn't run the tool by hand, because golangci-lint includes it
([chapter 7](./packages-and-layout.md)).

## One of these, and nothing else

A delivery ends in one of two ways. The customer has the food, and we know when.
Or the restaurant has it back, and we know why. In TypeScript you would write a
union, and get on with your day:

```ts
type Outcome =
  | { kind: "delivered"; at: Date }
  | { kind: "returned"; reason: string };
```

A type that is exactly one of a few others is called a _sum type_, and Go has
none. The FAQ explains that they were considered, and left out because they
overlap with interfaces in confusing ways.[^variant] A proposal to build them
from interfaces has been open since January 2023, and describes itself as
speculative.[^issue-57644] Don't wait for it.

What Go has is an interface that nobody else can implement:

```go
// Outcome is how a delivery ended: *Delivered or *Returned. It is nil while
// the food is under way.
type Outcome interface{ outcome() }

// Delivered means that the customer has the food.
type Delivered struct{ At time.Time }

// Returned means that the restaurant has it back.
type Returned struct{ Reason string }

func (*Delivered) outcome() {}
func (*Returned) outcome()  {}
```

The method `outcome` does nothing. Its name starts with a small letter, so other
packages can't declare it, and the list of implementations is closed. This is a
_sealed interface_. Each case carries its own data, and a returned order can't
have a delivery time by accident.

To take one apart, use a _type switch_:

```go
// Describe says how a delivery ended, for a person.
func Describe(o Outcome) string {
	switch o := o.(type) {
	case nil:
		return "under way"
	case *Delivered:
		return "delivered at " + o.At.Format("15:04")
	case *Returned:
		return "returned, " + o.Reason
	}
	panic(fmt.Sprintf("types: no description for %T", o))
}
```

Inside each case, `o` has the type that the case names, so `o.At` compiles in
one and `o.Reason` in the other. An interface can always be empty, so our two
cases are three. Decide what nil means and write it down, as the comment on
`Outcome` does. A nil `*Delivered` is Nil again. It lands in the second case,
and `o.At` panics.

The star in `func (*Delivered) outcome()` matters too. With a value receiver,
`Delivered{}` and `&Delivered{}` would both be outcomes. The type switch would
need a case for each, or somebody's stray `&` ends in the panic. With a pointer
receiver, only `&Delivered{}` compiles. We found out from `exhaustive`, which
wanted all four cases when our first version had value receivers.

The same tool guards the switch when the list grows. Leyla wants to let couriers
leave food with a neighbor:

```text
.../outcome.go:23:2: missing cases in type switch: *LeftWithNeighbor
```

The seal has one gap. A struct in another package can embed an `Outcome`, and
the hidden method is promoted with everything else. We tried it, and `Describe`
panicked with `no description for main.weird`. It doesn't happen by accident,
and the panic is there for our own mistakes, so we live with it.

### When it isn't worth it

A sealed interface costs you an allocation here and there, a linter, and a
paragraph of explanation to each newcomer. Two plainer designs often do.

| Your cases                             | Use                                         |
| -------------------------------------- | ------------------------------------------- |
| Carry the same data, or none           | One struct with a `State` field             |
| Differ in behavior, in one or two ways | An ordinary interface with those methods    |
| Differ in data, and many places switch | A sealed interface and an exhaustive linter |

The second row is the one people from TypeScript overlook. If the only thing you
ever do with an outcome is describe it, make `Describe` a method of the
interface. Each type then answers for itself. A new type without the method
doesn't compile, and no linter is involved.

The third row pays off when functions keep being added: describe it, bill it,
count it, tell the restaurant. You don't want a method on `Delivered` for every
department.

## Cheat sheet

| Situation                                | Do this                                         |
| ---------------------------------------- | ----------------------------------------------- |
| A function can fail                      | Return `error`, and the word `nil` on success   |
| `err != nil` but it prints `<nil>`       | Print `%T`. A nil pointer is inside             |
| Build a struct                           | `T{Name: value}`, always with names             |
| Build one with an embedded struct        | `Report{Lat: 52.1, Courier: 212}` (Go 1.27)     |
| Compare structs that contain a time      | An `Equal` method, or go-cmp in tests           |
| The method changes the receiver          | `func (s *Shift) End(…)`                        |
| The type is a small, fixed fact          | `func (p Position) String() string`             |
| "Method has pointer receiver"            | Pass `&x`                                       |
| A struct holds a mutex                   | `mu sync.Mutex`, pointer receivers, no copies   |
| Reuse a type inside an exported one      | A named field. Embed only if you want it all    |
| A dependency gets in the way of a test   | A small interface, in the package that calls it |
| An interface is only checked at run time | `var _ fmt.Stringer = T{}`                      |
| Take a value out of an interface         | `v, ok := x.(T)`, never `v, _ :=`               |
| A fixed list, inside the program         | `iota`, zero is `Unknown`, a `String` method    |
| A fixed list, stored or sent             | A string type and one `Parse` function          |
| One of several shapes                    | A sealed interface with pointer receivers       |

## Self-check

1. `startShift` ends with `return check(c)`. Why does it matter whether `check`
   returns `error` or `*RuleError`, when both return nil for Wim?
2. Why can you call a pointer method on an element of a slice, and not on an
   element of a map?
3. `VanCourier` has its own `Vehicle` method. Why does `Notice` still say
   "bike", and what would `Courier` need to know for it to say "van"?
4. Where would you declare an interface for a payment provider that three
   packages use, each calling a different method? How many interfaces do you end
   up with?
5. An offer's state is stored as a number. What goes wrong when you sort the
   list of constants alphabetically, and when would you notice?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** With `End` declared on `*Shift` and `String` on `Position`, which
   of these compile? `Shift{}.End(t)`, `(&Shift{}).End(t)`,
   `Position{}.String()`, `var s fmt.Stringer = &Position{}`. Decide first, then
   ask the compiler.
2. **Easy.** Write a type `ShiftState` for planned, running, and ended shifts,
   with a useful zero value and a `String` method. Show that a number nobody
   defined still prints something you can work with.
3. **Easy.** What does this print, and why isn't it `0.0000,0.0000`?

   ```go
   p := Position{Lat: 52.0907, Lng: 5.1214}
   where := p.String
   p = Position{}
   fmt.Println(where())
   ```

4. **Medium.** On a laptop without a modem, this should skip the texts. It
   crashes instead. Explain why the `if` doesn't help, and repair it.

   ```go
   func (s *Service) Send(ctx context.Context, order int, phone string) error {
   	if s.texts == nil {
   		return nil
   	}
   	return s.texts.Text(ctx, phone, fmt.Sprintf("Order %d is ready.", order))
   }

   func main() {
   	var client *sms.Client // set only in production
   	offers := NewService(client)
   	// ...
   }
   ```

5. **Medium.** Somebody embeds a second type in `Report`, and all the logs
   change, although no logging code did. Explain the output before and after.
   Then change `Report` so that what it contains can't decide how it prints.

   ```go
   type Phone string

   func (p Phone) String() string { return "phone " + string(p) }

   type Report struct {
   	Position
   	Phone
   	Courier int
   }
   ```

6. **Medium.** The modem fails when its credit runs out. Write a fake `Texter`
   that sends two texts and refuses the third. Then show in a test that the
   error from `Send` names the order.
7. **Medium.** Couriers without a signal show up in the Atlantic. Change
   `Report` so that "no position" and "at 0, 0" are different things. Compare
   two designs, and say what each does to a literal such as `Report{Lat: 52.1}`.
8. **Hard.** Add `LeftWithNeighbor` to the outcomes. Then rewrite the package so
   that `Describe` is a method of an ordinary interface. Now make two changes to
   each version: add another outcome, and add a function that says whether the
   courier is paid. Which version makes which change easy, and what tells you
   about the places you forgot?

## Sources

[^nil-error]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#nil_error), "Why is my
    nil error value not equal to nil?", go.dev.

[^fmt-nil]:
    The Go Authors, [_Package fmt_](https://pkg.go.dev/fmt@go1.27.5), section
    "Format errors", Go 1.27.5.

[^composites]:
    The Go Authors,
    [_Package composite_](https://pkg.go.dev/golang.org/x/tools/go/analysis/passes/composite),
    the analyzer behind vet's `composites` check.

[^time-equal]:
    The Go Authors, [_Package time_](https://pkg.go.dev/time@go1.27.5#Time),
    documentation of `Time`, Go 1.27.5.

[^spec-compare]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Comparison_operators),
    section "Comparison operators", Go 1.27.

[^crc-receiver]:
    The Go Authors,
    [_Go Wiki: Go Code Review Comments_](https://go.dev/wiki/CodeReviewComments#receiver-type),
    section "Receiver Type".

[^method-sets]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#different_method_sets),
    "Why do T and \*T have different method sets?", go.dev.

[^mutex]:
    The Go Authors, [_Package sync_](https://pkg.go.dev/sync@go1.27.5#Mutex),
    documentation of `Mutex` and `WaitGroup`, Go 1.27.5.

[^go-test-vet]:
    The Go Authors, [_Command go_](https://pkg.go.dev/cmd/go#hdr-Test_packages),
    section "Test packages", Go 1.27.

[^go127]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    section "Changes to the language", 2026.

[^issue-9859]:
    The Go project,
    [_spec: direct reference to embedded fields in struct literals_](https://github.com/golang/go/issues/9859),
    issue 9859, opened in 2015 and closed in 2026.

[^spec-methods]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Method_declarations),
    section "Method declarations", Go 1.27.

[^spec-method-sets]:
    The Go Authors, _The Go Programming Language Specification_, sections
    ["Method sets"](https://go.dev/ref/spec#Method_sets) and
    ["Calls"](https://go.dev/ref/spec#Calls), Go 1.27.

[^spec-literals]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Composite_literals),
    section "Composite literals", under "Struct literals", Go 1.27.

[^spec-struct]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Struct_types),
    section "Struct types", Go 1.27.

[^pg-time]:
    The PostgreSQL Global Development Group,
    [_Date/Time Types_](https://www.postgresql.org/docs/18/datatype-datetime.html),
    PostgreSQL 18 documentation.

[^controller]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#NewResponseController),
    documentation of `NewResponseController`, Go 1.27.5.

[^uber-embed]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#avoid-embedding-types-in-public-structs),
    section "Avoid Embedding Types in Public Structs".

[^uber-mutex]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#zero-value-mutexes-are-valid),
    section "Zero-value Mutexes are Valid".

[^crc-interfaces]:
    The Go Authors,
    [_Go Wiki: Go Code Review Comments_](https://go.dev/wiki/CodeReviewComments#interfaces),
    section "Interfaces".

[^uber-verify]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#verify-interface-compliance),
    section "Verify Interface Compliance".

[^ptr-interface]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#pointer_to_interface),
    "When should I use a pointer to an interface?", go.dev.

[^uber-assert]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#handle-type-assertion-failures),
    section "Handle Type Assertion Failures".

[^flusher]:
    The Go Authors,
    [_Package http_](https://pkg.go.dev/net/http@go1.27.5#Flusher),
    documentation of `Flusher`, Go 1.27.5.

[^uber-enum]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#start-enums-at-one),
    section "Start Enums at One".

[^exhaustive]:
    Nishanth Shanmugham,
    [_Package exhaustive_](https://pkg.go.dev/github.com/nishanths/exhaustive/passes/exhaustive),
    version 0.18.0, November 2026.

[^variant]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#variant_types), "Why
    does Go not have variant types?", go.dev.

[^issue-57644]:
    Ian Lance Taylor,
    [_proposal: spec: sum types based on general interfaces_](https://github.com/golang/go/issues/57644),
    issue 57644, 2023. Still open on 30 December 2026.

## Further reading

- Russ Cox,
  [_Go Data Structures: Interfaces_](https://research.swtch.com/interfaces), 2009.
  How the pair is laid out in memory and how a method call finds its way. The
  details have changed since, and the idea hasn't.
- Rob Pike, [_The Laws of Reflection_](https://go.dev/blog/laws-of-reflection),
  The Go Blog, 2011. Its first half is the clearest explanation of the pair of
  type and value, and you can stop there until
  [chapter 28](./reflection-codegen-unsafe-cgo.md).
- The [long discussion of sum types](https://github.com/golang/go/issues/19412),
  if you miss them. It has been open since 2017 and has more than 400 comments.
  The proposal cited above covers one design only.
- The [interfaces section](https://go.dev/wiki/CodeReviewComments#interfaces) of
  the Go team's review comments. It takes two minutes and prevents most
  `ISmsClient`s.
