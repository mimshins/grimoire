---
title: Values, types and control flow
summary:
  The basic pieces of Go, taught through the bugs they cause, from a bonus that
  is always zero to a retry that stops waiting and a day of 23 hours.
type: open
status: reviewed
tags: [go, types, control-flow, time]
last-verified: 2026-12-30
chapter: 1
terms:
  zero value: "#one-file-from-the-top"
  exported name: "#one-file-from-the-top"
  conversion: "#numbers-dont-mix"
  untyped constant: "#constants-have-no-size-yet"
  iota: "#counting-with-iota"
  integer overflow: "#the-retry-that-stopped-waiting"
  pointer: "#did-bram-say-no-or-nothing"
  new: "#did-bram-say-no-or-nothing"
  switch: "#branches-and-loops"
  closure: "#functions-that-remember"
  loop variable: "#three-texts-to-wim"
  defer: "#defer-takes-notes-early"
  shadowing: "#two-variables-called-zone"
  time.Duration: "#the-sunday-with-23-hours"
  time.Time: "#the-sunday-with-23-hours"
---

# Values, types and control flow

## TL;DR

- Integers divide to integers, and Go never mixes two number types for you.
  Multiply before you divide, and keep money in whole cents.
- Integer overflow makes no sound. Limit a number before the arithmetic, because
  checking the result can be too late.
- A constant without a type fits wherever its value fits. That's why
  `30 * time.Second` works, and why `time.Sleep(30)` compiles and sleeps for 30
  nanoseconds.
- Since Go 1.22 each round of a loop has its own variable, if the `go` line in
  `go.mod` says 1.22 or later. `defer` still evaluates its arguments at once.
- To move a time by days, use `AddDate`. Some days have 23 hours.

## Everybody gets zero

On a Monday in October two programs work out the same payouts. Marit from
courier operations has her Python script, and that's the one that pays. Kofi,
who wrote TypeScript until a few weeks ago, has a Go version. It runs next to
hers for a trial, and they compare the numbers afterwards.

One of the numbers is a bonus. Couriers who accept most of what they're offered
get up to 20 euros extra, in proportion. Wim accepted 34 orders out of 40, so he
should get 17.00. Kofi copied Marit's line as it was, except that he counts in
cents:

```go
func bonus(accepted, offered int) int {
	return accepted / offered * 2000
}
```

Wim gets 0. So do the 59 couriers around him in the list. Aya, who accepted all
26 of hers, gets the full 2000. Nadia from finance saw the total before anybody
else did, and asked if they could switch to the new system a little earlier.

In Python and JavaScript, `34 / 40` is 0.85. In Go both numbers are integers, so
the result is one too, and the specification says that it is cut off toward
zero.[^spec-int] What is left is 0, and 0 times 2000 is still 0. Only Aya's
division came out at 1.

Kofi's first repair is the one you'd expect from somebody who has just learned
that. If integers are the problem, use floats:

```go
return int(float64(accepted) / float64(offered) * 2000)
```

On his laptop, with the couriers who rode that week, every bonus is now right.
Then it runs on the server, for everybody. Joost was ill all week and wasn't
offered a single order, and he turns out to owe the company 92 quadrillion
euros. Kofi tries Joost on his laptop and gets a perfectly reasonable 0. Here
are Wim and Joost on both machines, printed by
[`twocpus`](./code/lessons/values/twocpus/main.go):

```text
arm64
1700 0
...
amd64
1700 -9223372036854775808
...
```

Joost's share is 0 divided by 0. For floats that gives NaN, "not a number", and
the program carries on with it. Then `int(...)` has to turn NaN into an integer.
The specification lets such a conversion succeed, with a result that depends on
the implementation.[^spec-conv] Kofi's Mac has an ARM processor and says 0. The
server has an Intel one and says the smallest number it knows. A Mac can show
you both, because `GOARCH=amd64 go run ./values/twocpus` runs the Intel build
through Apple's translator, which is what we did.

There was never a need to leave the integers. Multiply first, and divide last:

```go
// Command bonus prints what couriers earn on top for accepting offers.
package main

import "fmt"

const maxBonus = 2000 // in cents

// bonus grows with the share of offers that a courier accepted.
func bonus(accepted, offered int) int {
	if offered == 0 {
		return 0
	}
	return accepted * maxBonus / offered
}

func main() {
	fmt.Println("Wim", bonus(34, 40))
	fmt.Println("Aya", bonus(26, 26))
	fmt.Println("Joost", bonus(0, 0))
}
```

```sh
$ go run ./values/bonus
Wim 1700
Aya 2000
Joost 0
```

The `if` has to stay. Dividing an integer by zero stops the program with
`integer divide by zero`. Go calls that a _panic_. It's rude, but a lot easier
to find than a courier's debt.

The same `if` would have saved the float version from Joost, and left it wrong.
For 201 offers out of 400 it gives 1004 cents, and the right answer is 1005.

A courier who accepted one offer in three gets 666 cents, and two thirds of a
cent are gone. For a bonus nobody minds. When three people split a bill,
somebody does, and [chapter 13](./publishing-a-library.md) sorts them out.

## One file, from the top

Every Go file starts by naming its _package_. The files in one directory form
one package, and they see each other's names without importing anything. The
name `main` is special: together with a function `main` it makes a program, and
any other name makes a library. The program ends when `main` returns.

`Println` has a capital letter because another package has to see it. That is
the whole system. A name that starts with an uppercase letter is _exported_, and
other packages can use it. Everything else, such as `bonus`, stays inside its
package.[^spec-exported] There is no `export` and no `private`, and you can tell
from the call which kind you're looking at.

The type comes after the name, and most of the time you can leave it out:

```go
var meters int      // 0
var speed = 250     // an int, because 250 becomes one
zone := "north"     // the same, shorter, and only inside functions
const maxSpeed = 25 // can never change
```

Leaving out the type doesn't make a variable flexible. `zone` is a string from
its first line to its last, and `zone = 3` won't compile.

`meters` got no value, and yet it has one. Go has no `undefined`. A variable you
don't set starts as the _zero value_ of its type: `0` for numbers, `""` for
strings, `false` for booleans, and `nil` for pointers and a few other types. In
a struct, every field gets its own.[^spec-zero] Forgetting to set something is
therefore quiet. Joost's bonus of 0 looks the same whether you worked it out or
never got around to it.

We write `:=` when there is a value to give, and `var` when the zero is what we
mean. A reader can then see that starting from nothing was on purpose.

## Numbers don't mix

A bridge is closed, and Ines wants to know how fast the couriers still are:

```go
meters, minutes := 1900, 7.5
fmt.Println(meters / minutes)
```

```text
invalid operation: meters / minutes (mismatched types int and float64)
```

She has to write `float64(meters) / minutes`. Go never converts one number type
into another on its own. The FAQ gives the reason: the convenience isn't worth
the confusion about what is signed, how large it is, and whether it
overflows.[^faq-conv] After this Monday, Kofi is inclined to agree. The rule
holds even for `int` and `int64`, which are the same size on his laptop and
different types all the same.[^faq-int]

There are fifteen number types. Most days you need the first three of these:

| Type             | Use it for                                          |
| ---------------- | --------------------------------------------------- |
| `int`            | Counting and indexing. 64 bits on a 64-bit machine  |
| `int64`          | Cents, ids, anything you store or send              |
| `float64`        | What you measure: distances, coordinates            |
| `byte`           | Raw data. It's another name for `uint8`             |
| `uint64` and kin | Hashes, bit masks, file formats that insist on them |

Counting is not in the last row. A number of free couriers can't be negative, so
an unsigned type looks like the careful choice. Then somebody subtracts:

```go
var free uint = 2
fmt.Println(free - 3) // 18446744073709551615
```

An `int` would have said -1, and a check for `free < 0` would have caught it. An
unsigned number is never below 0, so there's nothing left to check. Use `int`.

### Conversions keep quiet

`float64(meters)` looks like a function call, but it has no way to report a
problem. When you convert to a smaller type, the bits that don't fit are
dropped, and nothing tells you:

```go
order := 1048211
fmt.Println(int16(order)) // -365
```

That is Bram Visser's dinner, as it would arrive in a system with 16-bit order
numbers. When a value from outside has to fit a smaller type, check it before
you convert. The limits are in `math`, under names such as `math.MaxInt16`.

One conversion has fooled nearly everybody. With courier 212,
`"courier " + string(courier)` gives `courier Ô`. Go takes the number for a
character, and Ô is the one with number 212. `go vet` reports it. What you want
is `strconv.Itoa(courier)`, or `fmt.Sprint`.

> [!NOTE]
> Go 1.28: `string(courier)` is expected to stop compiling, unless the number is
> a `byte` or a `rune`.[^go128] Release candidate 1 already refuses it, in
> modules whose `go` line says 1.28.

### If you come from Python

Python's `//` rounds down, and its `%` takes the sign of the right-hand side. In
Go division cuts toward zero, and `%` follows the left-hand side:

```go
fmt.Println(-7/2, -7%2) // -3 -1
```

It shows up when you walk backward around a circle. Sunday is day 0, and
yesterday was `(today - 1) % 7`. In Python that's 6. In Go it's -1, and using it
as an index ends in a panic. Write `(today + 6) % 7`.

### A float is a measurement

A menu arrives with prices like 4.35, and the import turns them into cents:

```go
price := 4.35
fmt.Println(price*100, int(price*100)) // 434.99999999999994 434
```

The cent is gone, because 4.35 has no exact form in binary, and `int` cuts. We
tried this on every price from 0.00 to 99.99, and 573 of the 10,000 lose a cent.
`math.Round` would save this one, and then you'd need it at the next conversion
too, and at the one after that. So keep money in whole cents from the moment it
enters the program, and use floats for what somebody measured.

Don't compare floats with `==` either. `twocpus` has one more line, which works
out `rate*hours - paid` for a rate of 0.1, 10 hours, and 1 already paid:

```text
arm64
...
5.551115123125783e-17
amd64
...
0
```

The compiler may join a multiplication and an addition into one instruction that
rounds once and not twice, and on ARM it did.[^spec-float] On Intel it can
happen too, in a build for newer processors with `GOAMD64=v3`.[^go125] Both
answers are fine, and only one of them is equal to 0. A test with `==` can pass
on every laptop in the team and fail on the build server.

## Constants have no size yet

Ines wants the worker to pause for 30 seconds. This compiles:

```go
time.Sleep(30 * time.Second)
```

Then she gives the 30 a name, and it doesn't any more:

```go
seconds := 30
time.Sleep(seconds * time.Second) // mismatched types int and time.Duration
```

It's the same 30. But the first one is a constant that hasn't been given a type,
an _untyped constant_. It is a plain number, as in mathematics, exact and with
no fixed size. It takes on a type where you use it, and any type will do that
can hold it.[^spec-const] Next to `time.Second` it becomes a `time.Duration`.
The variable `seconds` was given a type on its first line, and it was `int`.

So the first repair is to convert, `time.Duration(seconds) * time.Second`. The
better one is to make the variable a `time.Duration` from the start and never
hold a bare 30 at all.

Because constants are exact, they can disagree with the same sum done in
variables:

```go
a, b := 0.1, 0.2
fmt.Println(a + b)     // 0.30000000000000004
fmt.Println(0.1 + 0.2) // 0.3
```

The compiler added the second pair, on paper so to speak, and rounded once at
the end. If you try to reproduce a bug with a line of constants, you may find
that there is no bug.

Untyped constants are obliging, and two mistakes get through because of it. One
is an old friend. Both sides of `1 / 4` are whole numbers, so the result is a
whole number too, whatever you assign it to:

```go
var share float64 = 1 / 4
fmt.Println(share, 1/4.0) // 0 0.25
```

The other is `time.Sleep(30)`. The 30 can become a `time.Duration`, so it does,
and a `Duration` counts nanoseconds. The compiler has no reason to complain, and
neither has `go vet`. An HTTP client with `Timeout: 30` has the same problem.
Light travels nine meters in that time, and your server is farther away.
staticcheck, which we set up in [chapter 7](./packages-and-layout.md), reports
the `Sleep` and the `1 / 4`, though not the `Timeout`.[^sa1004]

### Counting with iota

Inside a `const` block, `iota` counts the constants, starting at 0. A constant
without a value repeats the expression above it:

```go
type vehicle int

const (
	unknown vehicle = iota // 0
	bike                   // 1
	scooter                // 2
	car                    // 3
)
```

The first line makes a new type out of `int`, and the block gives it four
values. It's a fine way to number things that never leave the program. Be
careful with those that do. Suppose the numbers are in the database, and next
spring somebody adds `cargoBike` below `bike`, because that's where it belongs.
Every scooter in the table is a cargo bike from then on. Add new names at the
end, or write the numbers out. [Chapter 3](./structs-methods-interfaces.md)
turns this into a proper enum.

## The retry that stopped waiting

Selma closes Quiet Table 1644 at half past ten and switches off the tablet in
the kitchen. The trial version of the worker still has a message for that
tablet. It tries, fails, and tries again after a second. Then it waits two
seconds, then four, and so on, but never more than five minutes:

```go
func delay(attempt int) time.Duration {
	return min(time.Second<<attempt, 5*time.Minute)
}
```

`min` and `max` have been part of the language since Go 1.21, and `<<` doubles
the second once per attempt. For two hours this behaves. At a quarter to one the
worker sends a handful of messages without a pause, waits five minutes, and does
it again. Shortly before half past one it stops waiting altogether. From then on
it sends as fast as the network lets it, until Ines, who is on call, is woken up
and stops it. This is what `delay` returned:

```text
attempt 0     1s
attempt 1     2s
attempt 8     4m16s
attempt 9     5m0s
attempt 33    5m0s
attempt 34    -351909h41m29.709551616s
attempt 37    5m0s
attempt 55    0s
```

Attempt 34 asks for a wait of minus forty years. A `Duration` is an `int64`, and
2 to the power of 34 seconds, counted in nanoseconds, doesn't fit into one. The
number _overflows_: the top bit, which holds the sign, gets set, and a very
large number becomes a very negative one. `time.Sleep` returns at once when it
gets one of those.

Go defines this exactly. The result wraps around, there's no panic, and the
compiler may not even assume that `x < x + 1`.[^spec-overflow] Which sign comes
out depends on the bit that lands on top, so attempt 37 waits its five minutes
as if nothing had happened. From attempt 55 on all the bits have been pushed
out, and the wait is 0 for good.

Look at what `min` did with it. The limit was supposed to protect us from large
numbers, and of the two it was offered, minus forty years was the smaller. The
limit also made the bug possible. Without it, attempt 34 would have come after
some five hundred years, and Selma would have been back.

Limit the input, and the arithmetic can't go wrong:

```go
func delay(attempt int) time.Duration {
	return min(time.Second<<min(attempt, 9), 5*time.Minute)
}
```

512 seconds is the first step above five minutes, so more than 9 doublings are
never needed. A real retry also adds some randomness and gives up at some point,
which is a subject for [chapter 23](./patterns-and-antipatterns.md).

An `int64` of cents holds 92 quadrillion euros, as Joost found out, so you won't
overflow one by adding up payouts. Multiplying two large numbers gets there much
sooner, and so do numbers that arrive in a request. Then you have to check. Go
won't do it for you, and for a sum it takes one comparison:

```go
// add returns a+b, and false if the sum doesn't fit.
func add(a, b int64) (int64, bool) {
	sum := a + b
	return sum, (sum > a) == (b > 0)
}
```

Adding something positive has to make a number larger, and if it didn't, the sum
has wrapped. Doing the damage first and looking at it afterwards is allowed
here, because Go says exactly what the damage will be.

## Did Bram say no, or nothing?

After dinner the app asks Bram for a tip. He can type 5.00, or 0, or put the
phone away. The payout treats the last two alike, but Leyla, the product
manager, wants to know how many people were asked and didn't answer. An `int64`
has no room for that. It's 0 before Bram answers, and 0 when the answer is no.

A _pointer_ has room. It holds the address of a value, or it holds `nil` and
points nowhere:

```go
type receipt struct {
	Food int64
	Tip  *int64 // nil until the customer has answered
}

silent := receipt{Food: 3850}
stingy := receipt{Food: 3850, Tip: new(int64(0))}
bram := receipt{Food: 3850, Tip: new(int64(500))}

fmt.Println(silent.Tip == nil, *stingy.Tip, *bram.Tip) // true 0 500
```

```text Three receipts, whose tips are nil, a pointer to 0, and a pointer to 500
            Food     Tip
          ┌────────┬───────┐
 silent   │  3850  │  nil  │
          └────────┴───────┘
          ┌────────┬───────┐     ┌───────┐
 stingy   │  3850  │   ────┼───> │   0   │
          └────────┴───────┘     └───────┘
          ┌────────┬───────┐     ┌───────┐
 bram     │  3850  │   ────┼───> │  500  │
          └────────┴───────┘     └───────┘
```

_Figure: A tip of 0 exists and can be read. An unanswered question has nothing
to read._

`*int64` is the type "pointer to an int64", and `*bram.Tip` is the value it
points to. Ask `silent` for `*silent.Tip`, and the program panics, so check for
`nil` first.

`new` with a value in it came in Go 1.26.[^go126] Before that it accepted only a
type, `new(int64)`, and gave you a zero. You couldn't write `&500` either, since
a number has no address, so nearly every project that spoke JSON had a helper
called `ptr` or `Int64`. You can throw yours away. `go fix`, which was rebuilt
for the same release, replaces the calls for you.[^newexpr] Run it twice,
because the first run may only mark the helper.

The `int64` in there isn't decoration. 500 on its own becomes an `int`, so
`new(500)` is a `*int`, and the compiler won't take that for `Tip`. And mind
that `new(x)` points to a copy of `x`:

```go
waiting := 3
p := new(waiting)
*p++
fmt.Println(waiting, *p) // 3 4
```

If you want the address of `waiting` itself, that's `&waiting`.

### Everything is a copy

A function gets copies of its arguments, always.[^faq-value] It can do what it
likes with them, and the caller won't notice. If a function should change
something of yours, give it the address:

```go
func reassign(courier string)         { courier = "Aya" }
func reassignThrough(courier *string) { *courier = "Aya" }

courier := "Wim"
reassign(courier)         // still Wim
reassignThrough(&courier) // now it's Aya
```

Coming from TypeScript, you have passed objects around by reference your whole
life without having a word for it. Here you can see it in the call, because an
`&` says that the function may change this. A plain `courier` says that it
can't. Slices and maps are copied too, but the copy leads to the same elements,
and [chapter 2](./slices-maps-strings.md) shows what follows from that.

Returning the address of a local variable is fine. The variable lives as long as
somebody points to it, and the garbage collector cleans up afterwards. There's
no arithmetic on pointers and nothing to free.

Use a pointer to change something, or where "nothing there" is an answer. Don't
use one to save a copy of three numbers. A copy that small is cheap, and it can
never be `nil`.

> [!NOTE]
> Go 1.28: a literal is expected to work without its type wherever the compiler
> can tell what it must be.[^go128] On release candidate 1,
> `var r receipt = {Food: 3850}` compiles, and so does `return {Food: 3850}` in
> a function that returns a `receipt`.

## Branches and loops

Hamza rides into the tunnel, and his phone loses its signal. On the map of
Tomasz, who dispatches in the evening, he comes out on the other side and keeps
going. In fact he is standing in the tunnel with a flat tire, and he gets two
more orders before he can call anybody.

The app had noticed, and sent a report that said "offline". After it came a
straggler from before the tunnel, which the network delivered late. Ines wrote
the loop that reads these reports, and it was meant to stop at the first
"offline":

```go
reports := []string{"moving", "moving", "offline", "moving"}

seen := 0
for _, r := range reports {
	switch r {
	case "offline":
		break
	case "moving":
		seen++
	}
}
fmt.Println(seen) // 3
```

It should have seen 2. `break` leaves the innermost `for`, `switch`, or
`select`.[^spec-break] Here that is the `switch`, which was about to end anyway,
so the loop goes on to the straggler. staticcheck would have reported it. Give
the loop a name, and say which one you mean:

```go
reading:
	for _, r := range reports {
		switch r {
		case "offline":
			break reading
		case "moving":
			seen++
		}
	}
	fmt.Println(seen) // 2
```

A label looks like something from 1975, and people avoid it for that reason.
Moving the loop into its own function and writing `return` is often nicer. But
between a label and a `stopped := false` that three lines have to agree about,
take the label.

### One switch, two shapes

Ines typed that `break` out of habit, from languages where a case runs on into
the next one. In Go it doesn't. `switch` compares from top to bottom, runs the
first case that matches, and is done.

A case can list several values. And if you write nothing after the word
`switch`, each case is a condition of its own. That's how we work out what a
delivery costs, and it reads better than a staircase of `else if`:

```go
func fee(meters int, raining bool) int {
	switch {
	case meters > 5000:
		return 600
	case raining, meters > 2500:
		return 400
	default:
		return 250
	}
}
```

For a single question there is `if`, without parentheses and always with braces.
Its condition must be a `bool`. TypeScript and Python let you write `if count`,
and Go wants to hear `if count > 0`, or whatever it was that you meant.

You can put a short statement in front of the condition. The names it makes
exist only inside the `if` and its `else`, so this `err` can't be mistaken for
another one further down:

```go
if n, err := strconv.Atoi(id); err != nil {
	fmt.Println("not a courier id:", id)
} else {
	fmt.Println("courier", n)
}
```

If you need `n` after the closing brace, use two lines instead.

### One word for every loop

Go has no `while`, no `do`, and no `forEach`. It has `for`:

```go
for i := range 3 { … }           // 0, 1, 2 (Go 1.22)
for range 3 { … }                // three times, and nobody counts
for _, name := range names { … } // each element of a slice, chapter 2
for attempt < 5 { … }            // what others call while
for { … }                        // until a break or a return
for i := 0; i < n; i += 2 { … }  // when the steps are unusual
```

Ranging over a number was added in Go 1.22,[^go122] and it has replaced most
loops with three parts. They aren't quite the same, though. In a `range` loop
the next number comes from the loop, whatever you do to `i`:

```go
var ranged, counted []int
for i := range 6 {
	ranged = append(ranged, i)
	i += 2 // changes this round's i, and the next round gets a fresh one
}
for i := 0; i < 6; i++ {
	counted = append(counted, i)
	i += 2
}
fmt.Println(ranged, counted) // [0 1 2 3 4 5] [0 3]
```

If the body moves `i` around, as parsers like to do, keep the old form.

## Functions that remember

Selma wants numbered tickets, one series for the kitchen and one for the bar.
With a single counter the bar's first ticket was number 38, and the bartender
went looking for the other 37. Each series needs a counter of its own, and
nobody else should be able to touch it:

```go
func tickets() func() int {
	next := 0
	return func() int {
		next++
		return next
	}
}

kitchen, bar := tickets(), tickets()
fmt.Println(kitchen(), kitchen(), bar()) // 1 2 1
```

Functions are values. You can store one, pass one, and return one, as `tickets`
does. A function written inside another can use the variables around it, and
it's then called a _closure_.

`next` outlives the call that made it, and each call to `tickets` makes a new
one. The closure holds on to the variable itself. It doesn't take a copy of
whatever was in it at the time.

### What goes in, and what comes out

Three friends share a bill of 10.00, and somebody has to pay the odd cent. So
the function that splits it has two answers, and in Go it can return both:

```go
func split(cents, people int) (each, rest int) {
	return cents / people, cents % people
}

each, rest := split(1000, 3) // 333 1
```

The names of the results are optional. Use them where two have the same type and
somebody has to know which is which. If you want only one of them, write `_` in
the place of the other.

On the way in, three dots before the last type accept any number of arguments.
Inside the function they are a slice. If you already have a slice, put the dots
after it in the call:

```go
func total(cents ...int) int { … }

total()          // 0
total(500, 250)  // 750
total(tips...)   // the whole slice
```

The last form hands over your slice and makes no copy of the elements, so
`total` could change your tips. There are no default values and no named
arguments. [Chapter 23](./patterns-and-antipatterns.md) shows what we do when a
function wants nine settings.

## Three texts to Wim

Kofi found a small tool from 2023 that texts couriers before their shift. It
collects the messages first and sends them afterwards:

```go
var reminders []func()
for _, name := range []string{"Aya", "Joost", "Wim"} {
	reminders = append(reminders, func() { fmt.Println("text", name) })
}
for _, send := range reminders {
	send()
}
```

He ran it, and it printed this:

```text
text Wim
text Wim
text Wim
```

He copied the loop into Dispatch to look at it more closely, and there it
printed Aya, Joost, and Wim. It was the same code and the same compiler, on the
same afternoon. He says the second result worried him more than the first.

The difference is in `go.mod`. The old tool's file says `go 1.20`. Until Go
1.22, a loop had one variable, and every round put a new value into it. Three
closures held on to the same `name`, and by the time they ran, it said Wim. In a
module that declares Go 1.22 or later, every round gets a variable of its
own.[^loopvar]

```text One shared variable before Go 1.22, and three separate ones since
 go 1.20                              go 1.22 and later
                                                      ┌───────┐
 reminder 1 ──┐                       reminder 1 ───> │ Aya   │
              │     ┌───────┐                         ├───────┤
 reminder 2 ──┼───> │ Wim   │         reminder 2 ───> │ Joost │
              │     └───────┘                         ├───────┤
 reminder 3 ──┘                       reminder 3 ───> │ Wim   │
                                                      └───────┘
```

_Figure: The closures did the same thing in both versions. The loop gave them
one variable to share, or three._

This mistake has a long record. The Go team's article on the change mentions
trouble in production at many companies, and shows a case from Let's Encrypt.
Its author had copied one of the two loop variables, which was the right idea,
and needed to copy both.[^loopvar]

If you've written Go for a while, your fingers still type `name := name` at the
top of a loop. In a module on 1.22 or later that line does nothing, and `go fix`
removes it from `range` loops. A variable that you declare above the loop is
another matter. There is still only one of it, and every closure that uses it
gets the same one.

Installing a newer Go changes none of this, because the `go` line decides. Raise
the line from 1.20 to 1.27, and all the loops in the module change their meaning
in that commit. When Google tried it on its own code, it repaired far more than
it broke, and what broke was tests.[^loopvar-wiki] They had passed for the wrong
reason. Parallel subtests had all been looking at the last case, several times
over, and nobody had ever checked the others.

A single file can stay behind, too. In a module on 1.21 or later, a file with
`//go:build go1.21` at the top is compiled as Go 1.21.[^buildtag] That's how
[`legacy_test.go`](./code/lessons/values/legacy_test.go) shows you the old
output with a new compiler. In a codebase that has been through a few upgrades,
search for lines like that.

## defer takes notes early

`defer` puts a call aside until the function returns, no matter which `return`
it takes, and also if it panics. You write the cleanup right under the thing
that needs it, and can stop thinking about it. Calls run in reverse order, last
one first:

```go
defer fmt.Println("lock the door")
defer fmt.Println("switch off the oven")
fmt.Println("last order out")
```

```text
last order out
switch off the oven
lock the door
```

That's the order you want, because what you opened last often depends on what
you opened first.

The payout should print how many couriers were paid when it's done. One line at
the top looks like enough:

```go
paid := 0
defer fmt.Println("paid", paid)
for range 61 {
	paid++
}
```

```text
paid 0
```

The call waits until the end. Its arguments don't. Go evaluates them when it
reaches the `defer` line and writes them down, and at that moment `paid` was
0.[^spec-defer] Put the call into a closure, and there's nothing to write down.
The closure holds the variable and reads it when it runs:

```go
defer func() { fmt.Println("paid", paid) }()
```

```text
paid 61
```

The version of this that you'll meet in real code measures time. In
`defer log.Println("took", time.Since(start))` the clock is read right away, and
every function in the program takes no time at all. This one is common enough
that `go vet` looks for it, and says `call to time.Since is not deferred`.

A closure can do one more thing. If the result has a name, a deferred closure
can still change it after the `return`:

```go
func pay() (cents int) {
	defer func() { cents += 500 }()
	return 3850
}
```

This returns 4350, and in a review we'd send it back. The honest use is for
errors from closing a file, and [chapter 4](./errors.md) has it.

Remember that `defer` waits for the _function_. In a loop over 400 files,
`defer f.Close()` keeps all 400 open until the end. Move the body of the loop
into a function of its own. And sometimes it waits forever. `os.Exit` stops the
program on the spot without running anything you deferred, which `log.Fatal`
does too, since it calls `os.Exit`.[^osexit]

## Two variables called zone

When the north is crowded, a courier should be sent somewhere quieter, and
`quietest` knows where:

```go
func zoneFor(crowded bool) (string, error) {
	zone := "north"
	if crowded {
		zone, err := quietest()
		if err != nil {
			return "", err
		}
		fmt.Println("moving to", zone)
	}
	return zone, nil
}
```

On a crowded evening the function prints the first of these lines. The second
comes from the caller, who prints what it got back:

```text
moving to south
sent to north
```

There are two variables here. `:=` in an inner block makes new ones, and the new
`zone` hides the outer one until the closing brace. That's called _shadowing_.
What makes it confusing is a convenience. If a name on the left already exists
**in the same block**, `:=` assigns to it and makes only the others. At least
one has to be new.[^spec-short] You get used to `err` being reused that way, and
then you add a pair of braces.

The repair is to declare `err` and assign with `=`:

```go
var err error
zone, err = quietest()
```

Leave out the `Println`, and the compiler helps, with
`declared and not used: zone`. Using the inner variable once is enough to
silence it. `go vet` doesn't check for shadowing. gopls, the language server
behind your editor, has a check that is off by default, because it reports too
much that is fine.[^gopls-shadow] We leave it off, keep functions short, and
look twice at any `:=` inside an `if`.

### Hiding a built-in

`len`, `new`, `max`, `string`, and even `true` aren't keywords. They are
ordinary names in a scope around your whole program, so you can hide them as
well. This compiles and prints `false`:

```go
true := false
fmt.Println(true)
```

Nobody does that. This, however, comes up in review about once a month:

```go
func clamp(v, min, max int) int {
	return min(max(v, min), max)
}
```

```text
invalid operation: cannot call min (variable of type int): int is not a function
```

It has a bright side. Because your own names win, Go could add `min`, `max`, and
`clear` in 1.21 without breaking a project that had written its own. Uber's
style guide says not to reuse any of these names,[^uber-names] and we follow it.
Call them `lo` and `hi`.

`min` and `max` take numbers and strings, one or more, and no slices. For a
slice there is `slices.Max` (Go 1.21). The third newcomer, `clear`, empties a
map. On a slice it sets every element to its zero value and leaves the length
alone:

```go
tips := map[string]int{"Wim": 500}
recent := []int{4, 8, 15}
clear(tips)
clear(recent)
fmt.Println(tips, recent) // map[] [0 0 0]
```

## The Sunday with 23 hours

This bug hasn't happened yet. It's due on 28 March.

Wim works every Sunday from five in the afternoon, and Dispatch plans his next
shift by adding a week. A week is seven days, and a day is 24 hours:

```go
city, err := time.LoadLocation("Europe/Berlin")
...
shift := time.Date(2027, time.March, 21, 17, 0, 0, 0, city)
fmt.Println(shift.Add(7 * 24 * time.Hour))
```

```text
2027-03-28 18:00:00 +0200 CEST
```

Six o'clock. Ines found it last week, by asking what the code does on the last
weekend of March. It's the kind of question you ask after your first year on
call. That night the clocks go forward:

```text The morning of 28 March 2027, without the hour from two to three
 on the wall     00:00  01:00  03:00  04:00         17:00  18:00
                 ├──────┼──────┼──────┼────  ─  ────┼──────┤
 hours passed    0      1      2      3             16     17
```

_Figure: Two o'clock never comes, so at five in the afternoon this Sunday is
only 16 hours old._

`Add` moves along the lower line, and it moved exactly 168 hours, as it was
told. From one Sunday at five to the next there are only 167 this time, so it
went an hour too far. People live on the upper line. `AddDate` follows them. It
moves the date, keeps the time on the wall if that day has it, and leaves it to
the time zone to say how long that is:[^adddate]

```go
fmt.Println(shift.AddDate(0, 0, 7)) // 2027-03-28 17:00:00 +0200 CEST
```

Use `Add` for periods, such as an offer that expires in 45 seconds. Use
`AddDate` for appointments. The `time` package has no constant for a day, and
its documentation says that this is on purpose, to avoid exactly this
confusion.[^nodays] When you catch yourself typing `24 * time.Hour`, stop and
ask whether you mean a day.

Marit's script got it right, by the way. Adding a `timedelta` of seven days to a
Python `datetime` makes no adjustment for the zone, even when it has
one.[^python-dt] That makes it 2 to 0.

### AddDate needs to know where you are

The line gets changed, Ines asks again, and the answer is still six o'clock. The
shift had been saved in UTC, as all our times are, and it came back in UTC:

```go
next := shift.UTC().AddDate(0, 0, 7).In(city)
fmt.Println(next) // 2027-03-28 18:00:00 +0200 CEST
```

UTC has no summer time. Every day there has 24 hours, so `AddDate` had nothing
to correct. Wim's five o'clock on 21 March is 16:00 in UTC, and `AddDate` gave
16:00 again for the week after. By then the city is two hours ahead of UTC and
no longer one, so its clocks say 18:00. Convert to the city first with
`In(city)`, do the calendar work, and then convert back. An offset such as
`+01:00` in a timestamp doesn't help either, because an offset doesn't know when
it will change. Only a zone with a name does. `time.LoadLocation` reads those
from the system, and a very bare container may not have any, which
[chapter 29](./building-shipping-running.md) takes care of.

Months have a trap of their own. One month after 31 January is 31 February, and
`AddDate` turns that into 3 March, or 2 March in a leap year. If you bill at the
end of the month, count from the first.

### A period has a type

A `time.Duration` is an `int64` that counts nanoseconds, and it prints itself in
a readable way. The type saves you from passing minutes to a function that
expects seconds, as long as you let it. So write `wait time.Duration` and not
`waitSeconds int`. Where a bare number can't be avoided, in a configuration file
or somebody else's JSON, put the unit in the name. Uber's guide gives the same
advice.[^uber-time]

Fractions need some care, because converting to `Duration` cuts them off:

```go
pause := 1.5
fmt.Println(time.Duration(pause) * time.Second)          // 1s
fmt.Println(time.Duration(pause * float64(time.Second))) // 1.5s
```

### Two times that are the same

A `time.Time` is an instant and also remembers a time zone. `==` compares both,
and more besides. `Equal` asks what you meant to ask:[^time-time]

```go
ordered := time.Date(2027, time.January, 12, 18, 40, 0, 0, time.UTC)
local := ordered.In(city) // 2027-01-12 19:40:00 +0100 CET

fmt.Println(ordered == local, ordered.Equal(local)) // false true
```

The "more besides" is a second clock. `time.Now` also reads the _monotonic
clock_, which only runs forward, and `time.Since` uses it. Your measurement
stays right when somebody corrects the computer's clock halfway through. The
extra reading doesn't survive a trip through a database or JSON, so a time you
load is rarely `==` to the one you saved.

The zero value of a `time.Time` is the first of January of the year 1. Test for
it with `IsZero`. Forget to, and `time.Since` reports that Bram has been waiting
for 2,562,047 hours. That's 292 years, the longest `Duration` there is, because
the real answer didn't fit.

### Write it like 2 January 2006

To format a time, most languages have letters, like `YYYY-MM-DD`. Go wants you
to write down how one particular moment would look, 2 January 2006 at 15:04:05:

```go
fmt.Println(ordered.Format("2006-01-02 15:04")) // 2027-01-12 18:40
fmt.Println(ordered.Format("YYYY-MM-DD hh:mm")) // YYYY-MM-DD hh:mm
```

In American order the parts of that moment count from 1 to 7: month, day, hour,
minute, second, year, zone. For that you have to read the hour as 3 in the
afternoon and the zone as -0700. It's charming once. For everything after that
there are constants, such as `time.DateOnly` (Go 1.20) and `time.RFC3339`.

## Cheat sheet

| You want to                       | Write                                        |
| --------------------------------- | -------------------------------------------- |
| Take a share of a whole number    | `part * total / all`, and check `all` for 0  |
| Mix two number types              | Convert one: `float64(n) * f`                |
| Turn a number into text           | `strconv.Itoa(n)`, never `string(n)`         |
| Keep a number in bounds           | `min(max(v, lo), hi)` (Go 1.21)              |
| Point to a value                  | `new(int64(500))` (Go 1.26), or `&x` for `x` |
| Repeat n times                    | `for range n`, `for i := range n` (Go 1.22)  |
| Leave a loop from inside a switch | A label and `break label`, or `return`       |
| Read a variable when a defer runs | `defer func() { … }()`                       |
| Assign to an outer variable       | `=`, with the new names declared before      |
| Turn a number into a period       | `time.Duration(n) * time.Second`             |
| Move by hours                     | `t.Add(3 * time.Hour)`                       |
| Move by days or months            | `t.In(city).AddDate(0, 0, 7)`                |
| Compare two times                 | `a.Equal(b)`, `a.Before(b)`                  |
| Find out if a time was ever set   | `t.IsZero()`                                 |

## Self-check

1. `accepted / offered * 2000` was wrong for sixty couriers and right for one.
   Which test data would you choose to find that, and which would hide it?
2. Why does `30 * time.Second` compile when `seconds * time.Second` doesn't? And
   why is it a pity that `time.Sleep(30)` does?
3. `min(time.Second<<attempt, 5*time.Minute)` has a limit in it. Why didn't the
   limit help, and what would `max(0, …)` around it have changed?
4. You raise the `go` line of an old module from 1.20 to 1.27, and one test
   fails. Nobody touched the code. What do you look at first, and is the test or
   the code more likely to be wrong?
5. A colleague stores every time in UTC and then says that daylight saving can't
   hurt him any more. When is he right?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Predict each line, then run it:
   `fmt.Println(7/2, 7/2.0, -7/2, 7%-2)`.
2. **Easy.** Write `clock(minutes int) string`, which turns 135 into `02:15`.
   Decide what it does with -5 and with 1500.
3. **Easy.** Declare constants for a kilobyte, a megabyte, and a gigabyte of
   1024 with one use of `iota`. What happens if you go on up to a yottabyte, and
   when does the compiler object?
4. **Medium.** This should print two lines, one before the payout and one after
   it, with the time it took. It prints one, at the wrong moment. Find the
   missing characters, and explain what the program did without them.

   ```go
   func timed(name string) func() {
   	start := time.Now()
   	fmt.Println(name, "started")
   	return func() { fmt.Println(name, "took", time.Since(start)) }
   }

   func payout() {
   	defer timed("payout")
   	time.Sleep(20 * time.Millisecond)
   }
   ```

5. **Medium.** This should wait between attempts, twice as long each time, and
   return the last error. Three bugs from this chapter are in it. Repair it, and
   say which of them you would have noticed in production.

   ```go
   func retry(attempts int, pause int, send func() error) error {
   	var err error
   	for i := range attempts {
   		err := send()
   		if err == nil {
   			return nil
   		}
   		time.Sleep(time.Duration(pause << i))
   	}
   	return err
   }
   ```

6. **Medium.** Write `mondays(from time.Time, n int) []time.Time`, which returns
   the next `n` Mondays at 09:00 in the zone of `from`. Test it across 28 March
   and across 31 October 2027.
7. **Medium.** Bram can change his order until the kitchen starts. Design a
   struct for such a change: a new note, a new tip, or both. The kitchen must be
   able to tell "no note any more" from "leave the note as it is".
8. **Hard.** Write `mul(a, b int64) (int64, bool)`, which reports whether the
   product fits. Test it with `math.MinInt64` and -1, in both orders, and
   explain why that pair is special.

## Sources

[^spec-int]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Integer_operators),
    section "Integer operators", Go 1.27.

[^spec-conv]:
    The same,
    [section "Conversions between numeric types"](https://go.dev/ref/spec#Conversions).

[^spec-exported]:
    The same,
    [section "Exported identifiers"](https://go.dev/ref/spec#Exported_identifiers).

[^spec-zero]:
    The same,
    [section "The zero value"](https://go.dev/ref/spec#The_zero_value).

[^faq-conv]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#conversions), section
    "Why does Go not provide implicit numeric conversions?", go.dev.

[^faq-int]:
    The same, section
    ["What is the size of an int on a 64 bit machine?"](https://go.dev/doc/faq#q_int_sizes).

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28),
    section "Changes to the language", read on 30 December 2026.

[^spec-float]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Floating_point_operators),
    section "Floating-point operators", Go 1.27.

[^spec-const]:
    The same, sections [_Constants_](https://go.dev/ref/spec#Constants) and
    [_Constant expressions_](https://go.dev/ref/spec#Constant_expressions).

[^go125]:
    The Go Authors, [_Go 1.25 Release Notes_](https://go.dev/doc/go1.25),
    section "AMD64", 2025.

[^sa1004]:
    Dominik Honnef and contributors,
    [_Staticcheck: Checks_](https://staticcheck.dev/docs/checks/#SA1004), checks
    SA1004 and SA4025. The `break` further down is SA4011.

[^spec-overflow]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Integer_overflow),
    section "Integer overflow", Go 1.27.

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26),
    section "Changes to the language", 2026.

[^newexpr]:
    The Go Authors,
    [_Gopls: Analyzers_](https://go.dev/gopls/analyzers#newexpr), analyzer
    "newexpr", go.dev.

[^faq-value]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#pass_by_value),
    section "When are function parameters passed by value?", go.dev.

[^spec-break]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Break_statements),
    section "Break statements", Go 1.27.

[^go122]:
    The Go Authors, [_Go 1.22 Release Notes_](https://go.dev/doc/go1.22),
    section "Changes to the language", 2024.

[^loopvar]:
    David Chase and Russ Cox,
    [_Fixing For Loops in Go 1.22_](https://go.dev/blog/loopvar-preview), The Go
    Blog, 2023.

[^loopvar-wiki]:
    The Go Authors,
    [_Go Wiki: LoopvarExperiment_](https://go.dev/wiki/LoopvarExperiment),
    go.dev.

[^buildtag]:
    The Go Authors,
    [_go command_](https://pkg.go.dev/cmd/go#hdr-Build_constraints), section
    "Build constraints", Go 1.27 documentation.

[^spec-defer]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Defer_statements),
    section "Defer statements", Go 1.27.

[^osexit]:
    The Go Authors, package documentation of
    [`os.Exit`](https://pkg.go.dev/os#Exit) and
    [`log.Fatal`](https://pkg.go.dev/log#Fatal), Go 1.27.

[^spec-short]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Short_variable_declarations),
    section "Short variable declarations", Go 1.27.

[^gopls-shadow]:
    The Go Authors, [_Gopls: Analyzers_](https://go.dev/gopls/analyzers#shadow),
    analyzer "shadow", go.dev.

[^uber-names]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#avoid-using-built-in-names),
    section "Avoid Using Built-In Names".

[^adddate]:
    The Go Authors, package documentation of
    [`Time.AddDate`](https://pkg.go.dev/time#Time.AddDate), Go 1.27.

[^nodays]:
    The Go Authors, package documentation of
    [`time`, constants](https://pkg.go.dev/time#pkg-constants), Go 1.27.

[^python-dt]:
    Python Software Foundation,
    [_datetime: Basic date and time types_](https://docs.python.org/3/library/datetime.html#datetime-objects),
    Python 3 documentation.

[^uber-time]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#use-time-to-handle-time),
    section "Use "time" to handle time".

[^time-time]:
    The Go Authors, package documentation of
    [`time.Time`](https://pkg.go.dev/time#Time) and
    [monotonic clocks](https://pkg.go.dev/time#hdr-Monotonic_Clocks), Go 1.27.

## Further reading

- Rob Pike, [_Constants_](https://go.dev/blog/constants), The Go Blog, 2014. The
  long version of why 30 is not an `int` yet.
- David Chase and Russ Cox's article on loops, cited above. It explains how you
  change what working code means without breaking it.
- Rob Pike, [_Go's Declaration Syntax_](https://go.dev/blog/declaration-syntax),
  The Go Blog, 2010. For everyone who wonders why the type comes last.
- The [package documentation of `time`](https://pkg.go.dev/time). Read the part
  about monotonic clocks before you store your first timestamp.
