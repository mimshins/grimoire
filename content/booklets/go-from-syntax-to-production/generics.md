---
title: Generics
summary:
  How to write a function or a type once for many types, what Go 1.27 adds for
  methods, and how to tell when plain code would have been the better choice.
type: open
status: reviewed
tags: [go, generics, type-system]
last-verified: 2026-12-30
chapter: 5
terms:
  type parameter: "#what-the-brackets-say"
  constraint: "#what-the-brackets-say"
  instantiation: "#what-the-brackets-say"
  type set: "#a-constraint-is-a-set-of-types"
  underlying type: "#the-tilde-lets-your-own-types-in"
  comparable: "#comparable-with-an-asterisk"
  cmp.Ordered: "#a-constraint-is-a-set-of-types"
  type inference: "#what-you-can-leave-out"
  generic type: "#a-type-with-a-blank-in-it"
  zero value of T: "#a-type-with-a-blank-in-it"
  generic alias: "#a-second-name-for-a-long-type"
  generic method: "#brackets-on-a-method"
  shape: "#what-the-compiler-makes-of-it"
---

# Generics

## TL;DR

- A type parameter lets one function work for many types. Its constraint says
  which types, and thereby what the body may do: `any` allows almost nothing,
  `comparable` gives you `==`, and `cmp.Ordered` gives you `<`.
- Look in `slices`, `maps`, and `cmp` first. Write your own when the same code
  turns up a third time and only the types differ.
- If the function only calls methods, take an interface. Take one as well if
  each type needs different code.
- Since Go 1.27 a method can have type parameters of its own. An interface can't
  ask for such a method, and such a method never satisfies an interface.
- The compiler makes one copy of the code for all types with the same underlying
  type, and usually one for all pointers. Operators cost what they cost in
  handwritten code. Method calls take a detour through a table.

## Wim is paused, and his phone doesn't care

On Monday 9 November, at five to six, Wim Dekker's bicycle chain snaps on the
bridge. He calls Marit, who runs courier operations, and she puts him on the
list of paused couriers. At 18:02 his phone offers him an order. He declines it.
It offers him another one.

Marit can see courier 212 on the paused list. So can Ines, who wrote the check
that reads it, and who has been writing Go for years. Her package has three
functions that look for something in a list:

```go
func containsString(list []string, want string) bool {
	for _, have := range list {
		if have == want {
			return true
		}
	}
	return false
}

func containsZone(zones []Zone, want Zone) bool {
	for _, zone := range zones {
		if zone == want {
			return true
		}
	}
	return false
}

func containsInt(list []int, want int) bool {
	for have := range list {
		if have == want {
			return true
		}
	}
	return false
}
```

You have probably read the first one, glanced at the second, and nodded at the
third. So did two reviewers. The third says `for have := range list`. With one
variable, `range` over a slice gives you the positions and not the elements.
Ines had spent that morning in Marit's Python scripts, where `for have in list`
means the other thing.

So the paused list was `[305, 212]`, its positions are 0 and 1, and 212 is
neither. There was a test. It looked for 2 in `[]int{1, 2, 3}` and found it,
because that list has a position 2 as well.

Kofi learns a toolchain by running every command it has. `go fix` got a new life
in Go 1.26 as the home of the _modernizers_, which rewrite old code to use newer
parts of Go.[^go126] This is what it proposes for
[our three functions](./code/lessons/generic/copies/copies.go), without the
lines it removes:

```text
$ go fix -diff ./generic/copies
...
 func containsString(list []string, want string) bool {
...
+	return slices.Contains(list, want)
 }
...
 func containsZone(zones []Zone, want Zone) bool {
...
+	return slices.Contains(zones, want)
 }

 func containsInt(list []int, want int) bool {
```

It recognized two of them and passed over the third without a word. `go vet` and
staticcheck were silent too. All three functions promised the same thing, and it
took a tool that wanted to replace them to show that one was lying.

The repair is to delete all three. `slices.Contains` (Go 1.21) works for
strings, zones, numbers, and most of what you'll invent next year. You'll read
functions like it every day. You should write them less often than you'd like
to, and both halves of that need some explaining.

## What the brackets say

Here is our own version, to have something to take apart:

```go
// Contains reports whether want is in list.
func Contains[T comparable](list []T, want T) bool {
	for _, have := range list {
		if have == want {
			return true
		}
	}
	return false
}
```

The part in square brackets is new (Go 1.18). `T` is a _type parameter_, a name
for a type that the caller picks. `comparable` is its _constraint_, which says
what types the caller may pick from. Everything after that is an ordinary
function that happens to say `T` where it used to say `string`.

When you call `Contains([]int{305, 212}, 212)`, the compiler puts `int` in place
of `T`, checks that `int` is allowed, and has a function without parameters in
brackets. The specification calls that step _instantiation_.[^spec-inst] You can
also write the type down, as in `Contains[int](paused, 212)`.

Now make Ines's mistake again, in this version:

```text
contains.go:9:14: invalid operation: have == want (mismatched types int and T)
```

The position is still an `int`. The element is a `T`, and the function can't
assume that they're the same thing. The old copy compiled only because courier
numbers and list positions were both spelled `int`.

This error comes from a
[file that is broken on purpose](./code/lessons/generic/broken/contains.go),
like most errors in this chapter. Its functions have lowercase names, and we
leave off the directory and break long lines. To see them all, run
`go build -gcflags=-e -tags broken ./generic/broken` in `code/lessons`.

Now suppose you don't know which constraint to ask for, so you write `any`. That
lets in every type, and for the same reason it lets you do next to nothing:

```text
contains.go:18:6: invalid operation: have == want
	(incomparable types in type set)
```

Go checks the body of a generic function once, against the constraint, before
anybody calls it. Some types can't be compared with `==`, slices for example. If
`T` may be any type, `==` is out. A constraint is a promise in both directions.
It tells callers what they may pass, and it tells the body what it may do.

## A constraint is a set of types

A constraint is an interface. In [chapter 3](./structs-methods-interfaces.md) an
interface was a list of methods, and for the type of a variable it still is. A
constraint can also be a list of types:

```go
// Integer is any type that is made of a whole number.
type Integer interface {
	~int | ~int8 | ~int16 | ~int32 | ~int64 |
		~uint | ~uint8 | ~uint16 | ~uint32 | ~uint64 | ~uintptr
}

// Sum adds up numbers and keeps their type.
func Sum[T Integer](numbers []T) T {
	var total T
	for _, n := range numbers {
		total += n
	}
	return total
}
```

The bar means "or". The types that fit an interface are its _type
set_,[^spec-general] and one rule covers both sides of the deal. An operation is
allowed in the body if every type in the set has it. All integers have `+`, so
`total += n` compiles.

For things that can be put in order, the list already exists. `cmp.Ordered` (Go
1.21) holds the integers, the floats, and the strings, which are the types that
work with `<`. There is no ready-made `Integer` in the standard library, and
`math/rand/v2` (Go 1.22) keeps a private one of its own.[^rand-v2]

```text Constraints as sets inside sets, from any down to int64
┌─ any ──────────────────────────────────────────────────────────┐
│  []byte, map[string]int, func()                                │
│ ┌─ comparable ───────────────────────────────────────────────┐ │
│ │  time.Time, bool, *Courier, struct{ X, Y int }             │ │
│ │ ┌─ cmp.Ordered ──────────────────────────────────────────┐ │ │
│ │ │  string, float64, int                                  │ │ │
│ │ │ ┌─ ~int64 ───────────────────────────────────────────┐ │ │ │
│ │ │ │  time.Duration, CourierID                          │ │ │ │
│ │ │ │ ┌─ int64 ────────────────────────────────────────┐ │ │ │ │
│ │ │ │ │  int64                                         │ │ │ │ │
│ │ │ │ └────────────────────────────────────────────────┘ │ │ │ │
│ │ │ └────────────────────────────────────────────────────┘ │ │ │
│ │ └────────────────────────────────────────────────────────┘ │ │
│ └────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────┘
```

_Figure: Each step inward shuts out some types. The function keeps every
operation it had, and usually gains a few._

Look at where `time.Time` is. It supports `==`, though `Equal` is usually what
you want for times.[^time] It has no `<`, so it doesn't fit `cmp.Ordered`. The
compiler takes the opportunity to recite the entire list:

```text
constraints.go:37:9: time.Time does not satisfy cmp.Ordered (time.Time missing
	in ~int | ~int8 | ~int16 | ~int32 | ~int64 | ~uint | ~uint8 | ~uint16 | ...
```

Read as far as "missing in" and stop. The cure is to take a comparison function
as an argument, the way `slices.SortFunc` does. We'll do that with our own index
at the end of the chapter.

If you come from TypeScript, `int | string` looks like an old friend, and it
isn't. An interface with types in it can only be a constraint. It can't be the
type of a variable or a field:

```text
constraints.go:24:9: cannot use type idOrName outside a type constraint:
	interface contains type constraints
```

### The tilde lets your own types in

Courier distances have a type of their own, `type Meters int`. Suppose `Sum` had
the constraint `int | int64`. Then `Sum([]Meters{1900, 300})` fails, and the
compiler even guesses why:

```text
constraints.go:36:5: meters does not satisfy int | int64
	(possibly missing ~ for int in int | int64)
```

`Meters` isn't `int`. It is a different type that is built on `int`, which the
specification calls its _underlying type_. Writing `~int` asks for every type
whose underlying type is `int`, and `Meters` is one of them. With the tilde it
works, and the result is still a distance:

```go
legs := []Meters{1900, 300}
fmt.Printf("%v %T\n", Sum(legs), Sum(legs)) // 2200 generic.Meters
```

Write the tilde in every constraint that lists types. Leave it out only if the
function would be wrong for somebody's own integer type, and then ask yourself
how it could know.

### Why slices.Contains has two parameters

Our `Contains` has one type parameter. The standard library version has two:

```text
func Contains[S ~[]E, E comparable](s S, v E) bool
```

`E` is the element type. `S` is the type of the whole slice, including any name
it has. For a function that returns a `bool` the difference hardly shows. It
shows when you give a slice back.[^blog-slices]

A courier's route is a list of legs. Two pickups in the same building make a leg
of 0 meters, and nobody wants to see that on a report. The route has a method
for the total:

```go
type Route []Meters

func (r Route) Length() Meters { return Sum(r) }
```

Here are two functions that drop the empty legs. The second one calls the first,
and hands back the type it was given:

```go
func withoutZero[E Integer](legs []E) []E {
	var kept []E
	for _, leg := range legs {
		if leg != 0 {
			kept = append(kept, leg)
		}
	}
	return kept
}

func withoutZeroKeepingType[S ~[]E, E Integer](legs S) S {
	return S(withoutZero(legs))
}
```

```go
route := Route{1900, 0, 300}
plain := withoutZero(route)
clean := withoutZeroKeepingType(route)
fmt.Printf("%T %v\n", plain, plain)
fmt.Printf("%T %v\n", clean, clean)
fmt.Println(clean.Length())
```

```text
[]generic.Meters [1900 300]
generic.Route [1900 300]
2200
```

Both slices hold the same legs, but `plain` is no longer a `Route`, so its
`Length` is gone. Use the longer form if you return the slice you were given,
and the short one everywhere else.

### Comparable, with an asterisk

`comparable` is built into the language, because no list could name every struct
that `==` works on. It covers numbers, strings, pointers, and the structs and
arrays made of them. For those, `==` can't fail.

Then there are interfaces. Two values of type `any` can be compared, and the
comparison panics if both turn out to hold a slice of the same type. Such types
were refused as `comparable` at first. Go 1.20 let them in, because people
reasonably wanted to use `any` as the key type of a generic
map.[^blog-comparable] The price is that this compiles:

```go
seen := []any{"north", 212, []string{"Wim"}}
fmt.Println(Contains(seen, any(212)))
fmt.Println(Contains(seen, any([]string{"Wim"})))
```

```text
true
runtime error: comparing uncomparable type []string
```

The second line is the text of a panic. It takes an interface to get there. With
`[]Zone` or `[]int` it can't happen.

### What no constraint can say

Both a courier and a kitchen have a `Name`. You might hope to write a function
for the two of them:

```go
func label[T courier | kitchen](v T) string {
	return v.Name
}
```

```text
constraints.go:32:11: v.Name undefined (type T has no field or method Name)
```

By the rule above it ought to work, since every type in the set has the field.
The release notes of Go 1.18 listed this as a limitation that might be
lifted,[^go118] and in 1.27 it is still there. Ask for a method instead, and
then you'll notice that an interface with one method does the whole job without
any brackets.

## What you can leave out

You rarely write the types in brackets, because the compiler works them out from
the arguments. This is _type inference_, and it looks at each call on its own.
It doesn't read ahead to see what you do with the result. The Go FAQ says it's
kept limited on purpose, so that nobody has to wonder which type was
picked.[^faq-infer]

It gives up in three situations that you'll meet in your first week. In the
first, the type appears only in the result. Dispatch has such a function
[in its HTTP code](./code/dispatch-flat/internal/dispatch/api.go):

```go
// decode reads a JSON request body and refuses fields it does not know.
func decode[T any](w http.ResponseWriter, r *http.Request) (T, error)
```

Nothing in the arguments says what the body should become. So you say it:

```go
req, err := decode[courierRequest](w, r)
```

If a function has several type parameters, you may give the first few and leave
the rest to the compiler. Put the ones that callers have to write in front.

In the second, two arguments disagree. Take a
`Largest[T cmp.Ordered](a, b T) T`, and pass it an `int64` and an `int`:

```text
inference.go:8:13: in call to largest, type int of seats does not match
	inferred type int64 for T
```

There is no hidden conversion here, just as there is none in `a + b`. Convert
one of them. Constants are more relaxed, since they don't have a type yet.
`Largest(1, 2.5)` is 2.5, and has been since Go 1.21.[^go121]

In the third, there's nothing to look at. `find := Contains` has no arguments at
all, and the error is "cannot use generic function contains without
instantiation". Write `find := Contains[string]`.

### Handing over a generic function

You can pass a generic function without its brackets where the other side
already says what it wants. `SortFunc` needs a function that compares two
strings, so this is enough:

```go
zones := []string{"north", "harbor"}
slices.SortFunc(zones, cmp.Compare)
```

Arguments, results, and assignments have worked like this since Go 1.21.[^go121]
Go 1.27 extended it to every place where a function meets a function type, such
as an element of a slice literal, a conversion, or a value sent on a
channel.[^go127] With a function from your own package, that works:

```go
picks := []func(a, b int) int{Largest}
```

With a function from another package, such as `cmp.Compare`, the same line can
crash the compiler of 1.27.5.[^issue] If you see "internal compiler error", it's
the compiler's bug and not yours. Write the type down, `cmp.Compare[string]`,
and it compiles.

## A type with a blank in it

A courier's position is worth showing for half a minute. After that it's a
guess, and customers have opinions about guesses. The estimated time of arrival
goes stale as well, and so does the forecast for rain. The value differs each
time, and the rule doesn't:

```go
// Fresh is a value that is worth nothing after a certain time. The zero Fresh
// is stale.
type Fresh[T any] struct {
	value T
	until time.Time
}

// NewFresh returns value, good until the given time.
func NewFresh[T any](value T, until time.Time) Fresh[T] {
	return Fresh[T]{value: value, until: until}
}

// At returns the value, and false if it is stale by now.
func (f Fresh[T]) At(now time.Time) (T, bool) {
	if !now.Before(f.until) {
		var zero T
		return zero, false
	}
	return f.value, true
}
```

`Fresh` alone isn't a type. `Fresh[string]` is one, and `Fresh[position]` is
another, and they have nothing to do with each other. The compiler never infers
the brackets of a type.[^spec-inst] That's what the little constructor is for,
because `NewFresh("on the bridge", until)` is a function call, and there it can.

Look at the two lines in the middle of `At`. The position is stale, so there's
nothing to return, and Go insists on a `T` anyway. `nil` won't do, since `T`
could be a number:

```text
inference.go:16:9: cannot use nil as T value in return statement
```

`var zero T` is how you write "the zero value, whatever that is". There's no
shorter form that everybody likes. Always return a `bool` or an error next to
it. Otherwise the caller can't tell a real empty string from one that means "no
idea".

To ask whether a value is zero, compare it with such a variable. That takes
`==`, so `T` has to be `comparable`. `cmp.Or` from
[chapter 2](./slices-maps-strings.md) works like that.

A method repeats the name of the type parameter after the type, as in
`(f Fresh[T])`. Those brackets declare a name. They don't choose a type, and one
popular mistake is to believe that they do:

```go
type names[T any] []T

func (n names[string]) join() string {
	var all string
	for _, name := range n {
		all += name
	}
	return all
}
```

```text
methods.go:24:3: invalid operation: operator + not defined on all (variable of
	type string /* with string declared at methods.go:21:15 */ constrained by any)
```

This isn't a method for lists of strings. It's a method for every list, in which
the type parameter goes by the name `string`. Go has no way to add a method for
one type argument only.[^faq-receiver] Write a function that takes a
`names[string]`.

### A second name for a long type

Code about couriers fills up with maps: tips per courier, distance per courier,
last known position per courier. A _generic alias_ (Go 1.24) names the part they
share:

```go
// PerCourier is a map with one entry for each courier.
type PerCourier[V any] = map[CourierID]V
```

The `=` makes it an alias, which is another name for the same type and not a new
type. A `PerCourier[int]` is a `map[CourierID]int`, so it goes into any function
that takes such a map. It can't have methods of its own, and the compiler says
so if you try. Drop the `=` if you want a separate type.

The feature exists mostly for people who move a generic type to another package.
They leave an alias behind, and nobody's code breaks.[^blog-alias]

> [!NOTE]
> Go 1.28: a module whose `go` line says 1.23 can declare a generic alias today,
> which was an oversight. The compiler is expected to refuse it, and ask for
> `go 1.24` or later.[^go128]

## Brackets on a method

For more than four years a method could use the type parameters of its type and
couldn't add any. Go 1.27 changed that.[^go127] The first beneficiary in the
standard library is the random number generator. It used to need `IntN`,
`Int32N`, `Int64N`, and their unsigned relatives. Now it also has one method for
all of them:

```text
func (r *Rand) N[Int intType](n Int) Int
```

So `r.N(5 * time.Second)` returns a `time.Duration`, which is what you want for
a random delay before a retry.

Suppose Dispatch kept a log of events. Each event would have a kind and a JSON
body whose shape depends on the kind. We can hold the body as a `jsontext.Value`
(Go 1.27) until we know what to decode it into:[^go127]

```go
// Event says what happened, with details that depend on its kind.
type Event struct {
	Kind string         `json:"kind"`
	Body jsontext.Value `json:"body"`
}

// Decode reads the body as a T.
func (e Event) Decode[T any]() (T, error) {
	var body T
	if err := json.Unmarshal(e.Body, &body); err != nil {
		var zero T
		return zero, fmt.Errorf("decoding the body of %s: %w", e.Kind, err)
	}
	return body, nil
}
```

```go
accepted, err := event.Decode[Accepted]()
fmt.Println(accepted.Order, accepted.Courier, err) // 1048211 212 <nil>
```

`T` appears only in the result, so the caller has to name it, and that reads
well: decode this event as an `Accepted`. Before 1.27 you would have written a
function, `DecodeEvent[T any](e Event)`. The method does nothing that the
function couldn't. It is easier to find, because an editor offers it when you
type the dot.

That is the main argument for generic methods, and it's a decent one. A module
whose `go` line is older doesn't get them:

```text
event.go:16:23: generic method requires go1.27 or later
	(-lang was set to go1.26; check go.mod)
```

If you publish a library, that line decides who can use it. Keep the function
until your users have caught up.

### An interface can't ask for one

Kofi has written enough TypeScript to know his next step. If events can decode
themselves, there should be an interface for things that decode themselves:

```go
type Decoder interface {
	Decode[T any]() (T, error)
}
```

```text
decoder.go:4:8: interface method must have no type parameters
```

"Fine," says Kofi. "Then I'll ask for one particular version." He tries it on
the random numbers, with an interface that has only the `int` form of `N`, so
that a test can supply its own dice:

```go
type dice interface{ N(n int) int }

var _ dice = rand.New(rand.NewPCG(1, 2))
```

```text
methods.go:13:14: cannot use rand.New(rand.NewPCG(1, 2)) (value of type
	*rand.Rand) as dice value in variable declaration: *rand.Rand does not
	implement dice (wrong type for method N)
		have N[Int rand.intType](Int) Int
		want N(int) int
```

You can call `r.N(6)` with an `int` and get an `int` back, and still the type
doesn't have a method `N(int) int`. It has a recipe for one. Interfaces are
satisfied by methods that a type has, and a generic method counts for nothing
there.

The reason lies in how Go builds programs. A package is compiled without knowing
who will use it. For ordinary methods that's no problem, because the compiler
generates code for all of them and the right one will be there. Now imagine an
`Event` in an interface value, handed to a package that asks for
`Decode[Refund]`. Nobody mentioned `Refund` when `Event` was compiled, so that
code was never made. To be safe the compiler would have to generate `Decode` for
every type there could be.[^blog-methods]

The Go team knew this when it designed generics, and saw little point in methods
that can't serve an interface. The FAQ said that it didn't expect Go to ever
have them. The proposal that was accepted in 2026 quotes that line and calls
itself a change of view. A method is also a way to organize code, and that is
worth having on its own.[^proposal] Older answers on the internet still tell you
it can't be done.

When you do need both, take one of two ways out.

Put the generic part in a function, and let the interface be plain. This works
for anything that carries JSON:

```go
// Message is anything that carries JSON.
type Message interface{ Payload() []byte }

// DecodeMessage reads the payload of m as a T.
func DecodeMessage[T any](m Message) (T, error)
```

Or put the type parameter on the interface:

```go
// Source hands out one T after another.
type Source[T any] interface{ Next() (T, error) }
```

That is allowed, since the type is settled when somebody writes `Source[Event]`,
long before a method is called.

The `reflect` package leaves generic methods out as well. Ask it for the methods
of `Event`, and it lists `Payload` and nothing else.

One more warning, since you will be tempted. Generic methods make chains
possible, `couriers.Filter(free).Map(toName).Take(3)`, and somebody on your team
has been waiting for this since 2009. In Go a loop does the same with fewer
pieces. It can return an error from the middle, and you can put a breakpoint in
it. Write the loop.

## A constraint that mentions itself

`time.Time` has no `<`, but it has a method `Compare` (Go 1.20).[^time-compare]
So does `netip.Addr` (Go 1.18),[^netip] and so might your own types. To accept
them all, the constraint has to say "a type that can compare itself with another
of the same type":

```go
// Comparer is a type whose values can be put in order.
type Comparer[T Comparer[T]] interface {
	Compare(T) int
}

// Earliest returns the smallest of its arguments.
func Earliest[T Comparer[T]](first T, rest ...T) T {
	for _, t := range rest {
		if t.Compare(first) < 0 {
			first = t
		}
	}
	return first
}
```

Read `T Comparer[T]` with a real type in it. `time.Time` fits if it has a method
`Compare(time.Time) int`, and it does.

The function could be written like that all along. What's new in Go 1.26 is the
first line, where `Comparer` appears in its own brackets.[^go126] Before, you
had to declare it with `[T any]`. Then `Comparer[int]` was a legal type that
made no sense. Now it's an error at the place where somebody writes it:

```text
methods.go:31:16: int does not satisfy comparer[int] (missing method Compare)
```

It's a small change, and you'll read such constraints more often than you write
them. In our own code we take a function instead of asking for a method. The
standard library does too. `time.Time.Compare` is the method written as a
function, with the receiver as its first argument. Pass it to `slices.MinFunc`
to do the same job as `Earliest`. A comparison function also works for `int`,
which will never have a `Compare` method.[^blog-when]

## The store that Ines sent back

Kofi's next pull request has a title with the word "foundation" in it:

```go
type Store[T any] interface {
	Get(ctx context.Context, id ID[T]) (T, error)
	List(ctx context.Context, filter Filter) ([]T, error)
	Save(ctx context.Context, value T) error
	Delete(ctx context.Context, id ID[T]) error
}
```

One store for orders, couriers, shifts, and payouts. Ines reads it twice and
asks when we delete a payout.

"Never," says Kofi. "Nadia would have me arrested."

"And which filters does `List` take for a shift?"

He looks. It takes a `map[string]any`, because the four lists have no filter in
common. Orders are found by status, shifts by zone and evening, payouts by week.
Accepting an offer changes an order and an offer in one transaction, and this
interface has no place for that at all. The four stores had the same words in
them. They didn't have the same code.

He throws it away and writes the queries that the callers need. Ian Lance Taylor
gave the advice that fits here when generics came out. Consider a type parameter
if you are about to write the exact same code again, and only the types
differ.[^blog-when] Two copies are fine. At the third, look whether they are the
same.

```mermaid
flowchart TD
  accTitle: Deciding whether to write a type parameter
  accDescr: First look in slices, maps and cmp. If the code differs by type or only calls methods, use an interface. If there are fewer than three uses today, write a plain function. Otherwise use a type parameter.
  A["In slices,<br/>maps, cmp?"] -- no --> B["Same code for<br/>every type?"]
  B -- yes --> C["Only calls<br/>methods?"]
  C -- no --> D["Three uses<br/>today?"]
  D -- yes --> G["Type parameter"]
  A -- yes --> S["Use it"]
  B -- no --> I["Interface"]
  C -- yes --> I
  D -- no --> P["Plain function"]
```

_Figure: Every question has an exit, and only the last one can end in brackets._

Ines's three functions leave at the first question, because `slices.Contains`
exists. The `ParseID` near the end of this chapter gets all the way through once
there are five kinds of ID. None of the three packages has it, its code is the
same for every kind, and it calls no methods on them.

The commonest detour is a function that only calls methods.
`func Export(w io.Writer)` says everything that `func Export[W io.Writer](w W)`
says, and it's easier to read. People write the second one because they've heard
that generics are faster. Further down we measure how much.

The strangest one takes a `T` and then asks what it is:

```go
func Describe[T any](v T) string {
	switch v := any(v).(type) {
	case OrderID:
		return "order " + strconv.FormatInt(int64(v), 10)
	case Meters:
		return strconv.Itoa(int(v)) + " m"
	}
	return "?"
}
```

This claims to accept every type and handles two. When each type needs its own
code, give the types a `String` method and let them speak for themselves.

And if there's only one type today, write the function for that one. You can add
the brackets when the second type arrives, and most callers won't notice. Taking
them out of a published function is harder, because by then somebody has written
`Largest[float64]`.

What's left for type parameters is worth having. Use them for functions on
slices and maps of anything, and for containers. They also help where a result
would otherwise come back as an `any`.

## What the compiler makes of it

There are two classic ways to build this. You can compile the function again for
each type, which is fast and makes programs large. Or you compile it once and
pass a description of the type along, which is small and slow. Go does something
in between. It makes one copy for all types of the same _shape_.[^faq-shape] In
1.27.5, two types have the same shape if they have the same underlying
type.[^shapify] Two kinds of ID that are both an `int64` share a copy, while
`int64` and `uint64` don't, although both are eight bytes. Pointers get special
treatment.

The program [`shapes`](./code/lessons/generic/shapes/main.go) calls a function
`last[T any]` with five types: two kinds of ID that are both an `int64`, a
string, and pointers to two different structs. Then we ask the finished file
what is in it:

```text
$ go build -o shapes ./generic/shapes
$ go tool nm shapes | grep 'last\['
100148050 R main..dict.last[*main.courier]
100148040 R main..dict.last[*main.order]
100148020 R main..dict.last[main.courierID]
100148010 R main..dict.last[main.orderID]
100148030 R main..dict.last[string]
10009b800 T main.last[go.shape.*uint8]
10009b8c0 T main.last[go.shape.int64]
10009b860 T main.last[go.shape.string]
```

The lines with a `T` are code, and there are three. The two IDs share one copy,
and the two pointers share another. The lines with an `R` are data. Each of the
five types has a small table, called a _dictionary_, that is passed along with
the call. In it the shared code finds whatever depends on the real type.

```mermaid
flowchart LR
  accTitle: Five types, three copies of the function
  accDescr: orderID and courierID share the int64 copy of last. The two pointer types share the pointer copy. string has a copy of its own.
  O[orderID] --> I["last for int64"]
  C[courierID] --> I
  PO["*order"] --> P["last for pointers"]
  PC["*courier"] --> P
  S[string] --> T["last for string"]
```

_Figure: The compiler counts shapes and not types, so a typed ID costs no extra
code._

You may have read that all pointers share a shape. Change `any` to `comparable`
in that program and count again. You get four copies, because `*order` and
`*courier` have now parted ways. In 1.27.5 the compiler merges pointer types
only if the constraint consists of nothing but methods, or of nothing at
all.[^shapify]

The dictionary explains when generic code is as fast as handwritten code and
when it isn't. We added up 1,000 numbers, and then the lengths of 1,000 trips,
where each length is a method call on a pointer:

| 1,000 times              | Plain function | Type parameter | Interface  |
| ------------------------ | -------------- | -------------- | ---------- |
| `total += n`             | 235 ns         | 239 ns         | impossible |
| `total += trip.Length()` | 244 ns         | 744 ns         | 1,168 ns   |

The times are from an Apple M4 Pro with Go 1.27.5, on four cores. An operator
such as `+` belongs to the shape, so the generic loop is the same loop. A method
belongs to the type, so shared code has to find it through the
dictionary.[^dict] The plain function doesn't call anything, because the
compiler copied the little method into the loop.

So a type parameter with methods lands between the two others here. The gap to
the interface is (1,168 − 744) ÷ 1,000, which is less than half a nanosecond per
call, in a loop that does nothing else. Don't choose between them on speed until
a profile ([chapter 27](./profiling-and-performance.md)) shows you that loop.
[Chapter 26](./inside-go.md) opens the dictionary.

## Order 212 doesn't exist

Suppose Tomasz, at the dispatch desk, could give an order to a courier by hand.
The function for it is short, and the first call has its arguments the wrong way
round:

```go
func assign(order, courier int64) error

err := assign(courier, order)
```

It compiles, since both are numbers. The test passes as well, because the fake
store in it believes whatever it is told. The real query looks for order 212
among the ones that are waiting, and finds nothing. That is luck. Order 212 did
exist once, it was somebody's lunch four years ago, and an update that checks
less would find it.

Two lines make this a compile error, and they don't need generics:

```go
type OrderID int64
type CourierID int64
```

With two kinds of ID we'd stop here. Suppose there are five, and each needs a
function that reads one and refuses zero. The third copy of `ParseCourierID`
differs from the first in one word, and you know what chapter you are in.

```go
// ID is the number of a T. IDs of different things are different types.
type ID[T any] int64

type (
	OrderID   = ID[Order]
	CourierID = ID[Courier]
)

// ParseID reads an ID as people type it.
func ParseID[T any](s string) (ID[T], error) {
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("reading an ID: %w", err)
	}
	if n <= 0 {
		return 0, fmt.Errorf("reading an ID: %d is not above 0", n)
	}
	return ID[T](n), nil
}
```

`T` appears in the name of the type and nowhere inside. An `ID[Order]` contains
no order, only an `int64`. The parameter is there to make `ID[Order]` and
`ID[Courier]` two types, and that is all it does. `Order` may even have a field
`ID ID[Order]` without the compiler running in circles.

Here is the same call again:

```text
ids.go:15:9: cannot use courier (variable of int64 type CourierID) as OrderID
	value in argument to assign
ids.go:15:18: cannot use order (variable of int64 type OrderID) as CourierID
	value in argument to assign
```

Know where the fence ends. `assign(212, 1048211)` still compiles, because a bare
constant becomes whatever type is wanted. You can also add two couriers
together, though nobody has found a use for it. Making the type a struct with a
hidden field closes both gaps. Then every ID in every test needs a constructor
call, and exercise 7 lets you find out if you mind.

### Why Dispatch lives without it

Open [the store](./code/dispatch-flat/internal/dispatch/store.go), and you'll
find `Accept(ctx, offerID, courierID int64)`. Its IDs are plain numbers. They
arrive in a URL or in JSON, pass through one or two functions, and leave in a
query. Typed IDs would mean a conversion or a type argument at most of those
borders. Only two methods of the store take two IDs that could trade places.

The queries catch most swaps as well. `Deliver` looks for an order with this
number that this courier is carrying, and order 212 was delivered years ago.
`Accept` is less safe. Offer numbers start at 1, so for a while they looked like
courier numbers. Swap 212 and 217 then, and there may be an open offer that
fits.

So a service of this size can do without. We'd still write the two plain types
on the first day of the next one, when they cost two lines. The generic `ID`
pays once you have several kinds of ID and code that treats them all alike.

## Which offers have run out?

An offer to a courier is good for 45 seconds. Then the worker closes it and asks
somebody else. So the worker keeps asking which open offers have a deadline that
has passed. A map can't answer that without a look at every offer. A sorted
slice can:

```go
// Index keeps values in the order of their keys. Values with equal keys stay in
// the order in which they were added. The zero Index is not usable. Make one
// with NewIndex or NewIndexFunc.
type Index[K, V any] struct {
	compare func(a, b K) int
	entries []entry[K, V]
}

type entry[K, V any] struct {
	key   K
	value V
}

// NewIndex returns an empty index for keys that < can compare.
func NewIndex[K cmp.Ordered, V any]() *Index[K, V] {
	return NewIndexFunc[K, V](cmp.Compare)
}

// NewIndexFunc returns an empty index that orders its keys by compare.
func NewIndexFunc[K, V any](compare func(a, b K) int) *Index[K, V] {
	return &Index[K, V]{compare: compare}
}
```

There are two constructors because there are two kinds of key. Numbers and
strings are `cmp.Ordered`, so `NewIndex` can fill in the comparison itself.
Times aren't, and with `NewIndexFunc` the caller brings one along. The type
itself accepts any `K`. If `cmp.Ordered` were in its declaration, no index by
time could exist.

We pay for the stored function with the zero value. A `var x Index[int, string]`
has no comparison function. The first `Add` works because there is nothing to
compare against. The second panics, which is why the doc comment tells callers
to use a constructor.

Adding a value means finding its place and moving the rest up:

```go
// Add puts a value in its place.
func (x *Index[K, V]) Add(key K, value V) {
	x.entries = slices.Insert(x.entries, x.behind(key), entry[K, V]{key, value})
}

// TakeUpTo removes the values with a key of at most limit, and returns them in
// order.
func (x *Index[K, V]) TakeUpTo(limit K) []V {
	taken := make([]V, x.behind(limit))
	for i := range taken {
		taken[i] = x.entries[i].value
	}
	x.entries = slices.Delete(x.entries, 0, len(taken))
	return taken
}

// behind returns the position after the last entry with a key of at most key.
func (x *Index[K, V]) behind(key K) int {
	i, _ := slices.BinarySearchFunc(x.entries, key,
		func(e entry[K, V], key K) int {
			if x.compare(e.key, key) <= 0 {
				return -1
			}
			return 1
		})
	return i
}
```

The comparison in `behind` never returns 0. It calls an equal key "too small",
so the search ends after the last of them. A new value lines up behind the ones
that came earlier. The whole type is in
[`index.go`](./code/lessons/generic/index.go), together with `First` and `Len`.

Here is the worker's question on Tuesday 10 November, when Dispatch still kept
its offers in memory. `at` makes a time on that day:

```go
open := NewIndexFunc[time.Time, OrderID](time.Time.Compare)
open.Add(at(18, 40, 45), 1026011)
open.Add(at(18, 40, 20), 1026007)
open.Add(at(18, 41, 10), 1026013)
open.Add(at(18, 40, 45), 1026012)

fmt.Println(open.TakeUpTo(at(18, 40, 45)))
fmt.Println(open.TakeUpTo(at(18, 40, 45)), open.Len())
```

```text
[1026007 1026011 1026012]
[] 1
```

Order 1026011 went in first and comes out second, because 1026007 ran out
earlier. It stays ahead of 1026012, which has the same deadline and went in
later. The second call finds nothing left to take, and one offer still open.

An index by distance needs no function at all, `NewIndex[Meters, string]()`.

Moving the rest up sounds expensive. We measured one offer coming in and one
running out, with others waiting:

| Offers waiting | Time for one in, one out |
| -------------- | ------------------------ |
| 100            | 87 ns                    |
| 10,000         | 4.5 µs                   |
| 1,000,000      | 0.45 ms                  |

The city has never had 10,000 open offers, and on that day 4.5 microseconds
won't be the topic. The usual textbook answer is a heap, and the standard
library has `container/heap`. It dates from before generics, so it hands you an
`any`, and you write five methods first. It also knows only which entry is the
smallest, while a sorted slice can answer questions about a range.

The index isn't safe for several goroutines, which is a matter for
[chapter 9](./sync-and-memory-model.md). It also forgets everything on a
restart. From [chapter 18](./databases.md) on, the offers live in Postgres, and
one `UPDATE` closes those that ran out. In [chapter 6](./iterators.md) you'll
learn to loop over such a type without copying the values into a slice first.

## Cheat sheet

| You want                                  | Write                                       |
| ----------------------------------------- | ------------------------------------------- |
| Any type, only stored and passed on       | `[T any]`                                   |
| `==`, or a map key                        | `[T comparable]`                            |
| `<` and sorting                           | `[T cmp.Ordered]`                           |
| `+` on numbers                            | A constraint that lists them, with `~`      |
| Times and structs in order                | `[T any]` and a `func(a, b T) int`          |
| A slice back with its own type            | `[S ~[]E, E any](s S) S`                    |
| The zero value                            | `var zero T`                                |
| A type that is only in the result         | The caller writes it: `ParseID[Courier]`    |
| A method with its own parameter (Go 1.27) | `func (e Event) Decode[T any]() (T, error)` |
| The same through an interface             | A function, or `type Source[T any]`         |
| A short name for a generic type (Go 1.24) | `type PerCourier[V any] = map[CourierID]V`  |
| To call methods and nothing else          | An interface, no brackets                   |

## Self-check

1. `containsInt` compiled with the mistake in it. Why would the same mistake not
   have compiled in `containsString`, or in `Contains[T]`?
2. What would `Sum([]Meters{1900, 300})` return if the constraint were
   `interface{ int }`? What if it were `interface{ ~int }`?
3. `NewFresh("on the bridge", until)` needs no brackets, and
   `event.Decode[Accepted]()` does. What is the difference between the two
   calls?
4. `r.N(6)` takes an `int` and returns an `int`. Why does `*rand.Rand` still not
   fit an interface with the method `N(int) int`?
5. A colleague changes `func Export(w io.Writer)` to
   `func Export[W io.Writer](w W)`, "because generics are faster". What do you
   answer?
6. `Index` is declared with `[K, V any]`, and `NewIndex` with
   `[K cmp.Ordered, V any]`. What would you lose if you moved the constraint to
   the type?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Write `CountFunc`, which counts the elements of any slice for which
   a function returns true. Which constraint does it need?
2. **Easy.** Predict what `%T` prints for `Sum([]Meters{})`, `Largest(1, 2.5)`,
   and `PerCourier[string]{}`. Then run it.
3. **Easy.** This doesn't compile. Repair it with one word, and say why the
   compiler complains about the first line and not about the loop.

   ```go
   func keys[K, V any](m map[K]V) []K {
   	list := make([]K, 0, len(m))
   	for k := range m {
   		list = append(list, k)
   	}
   	return list
   }
   ```

4. **Medium.** This compiles, and Marit gets a call about a courier who is 0
   meters away. Find the reason and repair the function. What can the caller do
   now that it couldn't do before?

   ```go
   func firstAbove[T cmp.Ordered](list []T, limit T) T {
   	for _, v := range list {
   		if v > limit {
   			return v
   		}
   	}
   	var zero T
   	return zero
   }
   ```

5. **Medium.** Write `GroupBy`, which takes a slice and a function that returns
   a key, and gives back a map from each key to its elements. Use it to group
   couriers by zone.
6. **Medium.** When a courier accepts an offer, it has to leave the index before
   its time. Add `Remove(key K, match func(V) bool) bool` to `Index`. Mind
   several values with the same key. Why does it take a function and not a `V`?
7. **Hard.** Change `ID` to `struct{ n int64 }`, so that a bare number no longer
   passes for one. Make a list of everything in this chapter that stops working,
   and repair it. Would you keep the change?
8. **Hard.** You want to reset a slice of counters. `resetAll([]counter{…})`
   fails with "method Reset has pointer receiver". Repair it by changing only
   the call. Then repair it so that the original call works, with a second type
   parameter that is constrained to be a pointer to the first.

   ```go
   type counter struct{ n int }

   func (c *counter) Reset() { c.n = 0 }

   func resetAll[T interface{ Reset() }](list []T) {
   	for _, r := range list {
   		r.Reset()
   	}
   }
   ```

9. **Hard.** With a million offers waiting, `TakeUpTo` spends its time moving
   the rest of them to the front. Change `Index` so that it doesn't have to move
   them each time. When do you give the memory back? Measure it.

## Sources

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26),
    sections "Changes to the language" and "Go command", 2026.

[^spec-inst]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Instantiations),
    section "Instantiations", Go 1.27.

[^spec-general]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#General_interfaces),
    section "General interfaces", Go 1.27.

[^blog-comparable]:
    Robert Griesemer,
    [_All your comparable types_](https://go.dev/blog/comparable), The Go
    Blog, 2023.

[^go118]:
    The Go Authors, [_Go 1.18 Release Notes_](https://go.dev/doc/go1.18),
    section "Generics", 2022.

[^faq-infer]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#type_inference),
    go.dev.

[^go121]:
    The Go Authors, [_Go 1.21 Release Notes_](https://go.dev/doc/go1.21),
    section "Changes to the language", 2023.

[^go127]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    sections "Changes to the language" and "New encoding/json/v2 and
    encoding/json/jsontext packages", 2026, and Nicholas Husin,
    [_Go 1.27 is released_](https://go.dev/blog/go1.27), The Go Blog, 2026.

[^issue]:
    The Go project, [issue 81627](https://github.com/golang/go/issues/81627),
    "cmd/compile: internal error when instantiating constrained generic type
    parameter", opened in September 2026, read on 30 December 2026.

[^blog-slices]:
    Ian Lance Taylor,
    [_Deconstructing Type Parameters_](https://go.dev/blog/deconstructing-type-parameters),
    The Go Blog, 2023.

[^blog-alias]:
    Robert Griesemer,
    [_What's in an (Alias) Name?_](https://go.dev/blog/alias-names), The Go
    Blog, 2024.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28),
    section "Compiler", read on 30 December 2026.

[^blog-methods]:
    Mark Freeman, [_Generic Methods_](https://go.dev/blog/generic-methods), The
    Go Blog, 2026.

[^proposal]:
    Robert Griesemer,
    [_spec: generic methods for Go_](https://github.com/golang/go/issues/77273),
    Go issue 77273, 2026. Accepted on 25 February 2026.

[^faq-receiver]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#types_in_method_declaration),
    section on receiver type parameters, go.dev.

[^time]:
    The Go Authors,
    [`time/time.go`](https://github.com/golang/go/blob/go1.27.5/src/time/time.go),
    comment on type `Time`, Go 1.27.5.

[^time-compare]:
    The Go Authors, [_Go 1.20 Release Notes_](https://go.dev/doc/go1.20),
    section "Minor changes to the library", entry "time", 2023.

[^netip]:
    The Go Authors, [_Go 1.18 Release Notes_](https://go.dev/doc/go1.18),
    section "New net/netip package", 2022.

[^rand-v2]:
    The Go Authors,
    [`math/rand/v2/rand.go`](https://github.com/golang/go/blob/go1.27.5/src/math/rand/v2/rand.go),
    type `intType`, Go 1.27.5, and
    [_Go 1.22 Release Notes_](https://go.dev/doc/go1.22), section "New
    math/rand/v2 package", 2024.

[^blog-when]:
    Ian Lance Taylor,
    [_When To Use Generics_](https://go.dev/blog/when-generics), The Go
    Blog, 2022.

[^faq-shape]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#generics_implementation),
    go.dev.

[^dict]:
    The Go Authors,
    [_Go 1.18 Implementation of Generics via Dictionaries and Gcshape Stenciling_](https://go.googlesource.com/proposal/+/refs/heads/master/design/generics-implementation-dictionaries-go1.18.md),
    section "Dictionary Format".

[^shapify]:
    The Go Authors,
    [`cmd/compile/internal/noder/reader.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/noder/reader.go),
    function `Shapify`, Go 1.27.5.

## Further reading

- Ian Lance Taylor's _When To Use Generics_, cited above. It's short, and it was
  written by one of the people who added them, which makes the warnings count
  for more.
- Axel Wagner, [_Generic interfaces_](https://go.dev/blog/generic-interfaces),
  The Go Blog, 2025. What you can do with type parameters on an interface, and
  when to turn back.
- Mark Freeman's article on generic methods, cited above, for the full argument
  about interfaces.
- The source of the
  [`slices`](https://cs.opensource.google/go/go/+/refs/tags/go1.27.5:src/slices/slices.go)
  package. It is the best collection of small generic functions there is, and
  most of them fit on a postcard.
