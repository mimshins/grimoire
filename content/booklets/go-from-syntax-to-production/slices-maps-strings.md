---
title: Slices, maps and strings
summary:
  How Go's three everyday collections are laid out in memory, and how that
  explains lists that overwrite each other, maps that crash, and half a letter.
type: open
status: reviewed
tags: [go, slices, maps, strings]
last-verified: 2026-12-30
chapter: 2
terms:
  slice: "#a-slice-is-a-view"
  capacity: "#a-slice-is-a-view"
  append: "#what-append-really-does"
  backing array: "#a-slice-is-a-view"
  slices.Clip: "#three-ways-out"
  cmp.Or: "#sorting-by-more-than-one-thing"
  map: "#maps"
  nil map: "#missing-is-not-an-error"
  rune: "#strings-are-bytes"
---

# Slices, maps and strings

## TL;DR

- A slice is a small view of an array: where it starts, how long it is, and how
  far it may grow. Copying a slice copies the view and shares the elements.
- `append` writes into the shared array when there's room, and moves to a new
  one when there isn't. Use its result, and append only to a slice that has its
  array to itself.
- Copy slices and maps when they cross into a type that should own them.
- A missing map key gives the zero value. Reading a nil map works, writing to it
  panics, and two goroutines writing to one map can end the program or corrupt
  the map.
- A string is bytes, usually UTF-8. `len` counts bytes, and `range` walks
  through characters.

## Hamza gets everything

Tomasz dispatches on the evening shift, and at half past six he splits the
couriers. Everybody who is on duty covers both halves of the city. Lotte helps
out in the north, Hamza in the south. Kofi's first version is four lines:

```go
onDuty := make([]string, 0, 4)
onDuty = append(onDuty, "Aya", "Joost", "Wim")

north := append(onDuty, "Lotte")
south := append(onDuty, "Hamza")
```

At a quarter to eight Lotte calls to ask whether the app is broken, because she
hasn't had a single order. Hamza has had eleven, some of them on the wrong side
of the river. Kofi prints both lists:

```text
[Aya Joost Wim Hamza]
[Aya Joost Wim Hamza]
```

Nothing in the code mentions Hamza and `north` on the same line. Stranger still,
Kofi had a test, and the test passes. It starts from a list written out by hand,
and with that list the same two appends are correct:

```go
onDuty := []string{"Aya", "Joost", "Wim"}

north := append(onDuty, "Lotte") // [Aya Joost Wim Lotte]
south := append(onDuty, "Hamza") // [Aya Joost Wim Hamza]
```

So the bug depends on how the list was made, long before anyone appended to it.
To see why, you have to know what a slice is.

## A slice is a view

Underneath every slice there is an array, and arrays in Go are simple. `[3]int`
is three integers in a row. The length is part of the type, and assigning one
array to another copies all of it:

```go
a := [3]int{1, 2, 3}
b := a
b[0] = 99
fmt.Println(a, b) // [1 2 3] [99 2 3]
```

You'll rarely declare an array yourself. You use a slice, `[]int`, without a
number. The Go blog calls it a descriptor of an array segment, and it has three
parts: a pointer to the first element, a length, and a capacity.[^slices-intro]
The array it points into is the slice's _backing array_. The _capacity_ is how
many elements fit from the start of the slice to the end of that array.

Cutting a slice out of a slice makes a second view and copies no elements:

```go
route := []string{"kitchen", "bridge", "park", "door"}
middle := route[1:3]
fmt.Println(middle, len(middle), cap(middle)) // [bridge park] 2 3

middle[0] = "tunnel"
fmt.Println(route) // [kitchen tunnel park door]
```

The capacity of `middle` is 3, although it shows two elements. There's one more
behind them, the door, and `middle` is allowed to grow into it.

In Python, `route[1:3]` is a new list, and JavaScript's `slice` gives you a new
array too. In Go you're holding a window onto somebody else's data, and the
window opens.

## What append really does

The language specification describes `append` in two sentences. If the capacity
is too small, it allocates a new array and copies everything over. Otherwise it
reuses the array it has.[^spec-append]

Now look at the four lines again. `make([]string, 0, 4)` asked for an array with
room for four. Three couriers went in, and one place stayed empty. Both appends
start from the same view of three, so both write to the same fourth place:

```text Two slices that share one array, before and after the second append
 at first, cap 4
                 ┌───────┬───────┬───────┬─────────┐
 onDuty  len 3 > │ Aya   │ Joost │ Wim   │ (empty) │
                 └───────┴───────┴───────┴─────────┘
 after the first append
                 ┌───────┬───────┬───────┬─────────┐
 north   len 4 > │ Aya   │ Joost │ Wim   │ Lotte   │
                 └───────┴───────┴───────┴─────────┘
 after the second, in the same array
                 ┌───────┬───────┬───────┬─────────┐
 north   len 4 > │ Aya   │ Joost │ Wim   │ Hamza   │
 south   len 4 > │       │       │       │         │
                 └───────┴───────┴───────┴─────────┘
```

_Figure: There was room for one more name, so both appends put theirs in the
same place._

The list in the test had three names in an array of three. There was no room, so
each append moved to an array of its own, and nothing was shared. Whether the
bug shows depends on whether the array happens to be full. That's why it got
through the test, and why it will come and go in production.

### How much room there is

You can watch the capacity grow by appending one number at a time:

```go
var s []int
last := -1
for i := range 2000 {
	s = append(s, i)
	if cap(s) != last {
		last = cap(s)
		fmt.Print(last, " ")
	}
}
```

```text
4 8 16 32 64 128 256 512 848 1280 1792 2560
```

It doubles while the slice is small, and later grows more slowly. The numbers
belong to Go 1.27 and the size of an `int`. The first few also change with
`-race`, or when the slice outlives the function. The specification only
promises that the new array is large enough, so never write code that relies on
them. What they do show is that in a slice that grew this way, spare room is the
normal case, and an exactly full one is the exception.

### Three ways out

**Assign the result to the slice you appended to.** `s = append(s, x)` is the
form you'll write nearly always. The old view is gone, so there is no second
branch to collide with. It is safe as long as `s` has the array to itself.
`middle` doesn't. Append a stop to it, and you overwrite the door in `route`:

```go
middle = append(middle, "station")
fmt.Println(route) // [kitchen tunnel park station]
```

For a slice that you cut out of a longer one, you need one of the next two.

**Clip before you branch.** When two lists really start from the same one, take
away the spare room, so that each append has to move:

```go
north := append(slices.Clip(onDuty), "Lotte")
south := append(slices.Clip(onDuty), "Hamza")
```

`slices.Clip` (Go 1.21) returns the same view with its capacity cut down to its
length. You will also meet the older spelling,
`onDuty[:len(onDuty):len(onDuty)]`. The third number in the brackets sets the
capacity.

**Copy.** `slices.Clone(onDuty)` (Go 1.21) gives you a new array. Choose this
one if anybody is going to change the elements as well, because clipping
protects the empty places and leaves the shared ones shared.

Kofi used `Clip`. He also changed his test to start from `make`, which was the
part that Ines insisted on.

## Who owns this slice?

A function that receives a slice can change the caller's elements. Often that's
the point, as with sorting. It becomes a trap when a type keeps a slice for
later:

```go
// Shift is one evening's duty list.
type Shift struct{ couriers []string }

// NewShift copies names, so later changes by the caller don't reach the shift.
func NewShift(names []string) *Shift {
	return &Shift{couriers: slices.Clone(names)}
}

// Couriers returns a copy that the caller may change.
func (s *Shift) Couriers() []string { return slices.Clone(s.couriers) }
```

Leave out the first `Clone`, and the code that built the list still has a view
into the shift. Leave out the second, and anyone who calls `Couriers` and sorts
the result has just reordered the duty list. Uber's style guide makes this a
rule: copy slices and maps at the boundary, on the way in and on the way
out.[^uber] For a map that is `maps.Clone` (Go 1.21). We follow the rule for
types that live longer than a function call. A small helper that reads a slice
and returns doesn't need to copy anything.

### The loop variable is a copy

`range` hands you each element by value:

```go
for _, c := range couriers {
	c.Busy = true // changes c, and c is about to be thrown away
}
for i := range couriers {
	couriers[i].Busy = true // changes the slice
}
```

The first loop compiles, runs, and does nothing. In JavaScript `c` would be a
reference to the object, and the same loop would work.

### A small slice can hold on to a large array

A view keeps its whole array alive, however little of it you can see. The Go
blog warned about this in 2011, and it hasn't changed.[^slices-intro] Suppose we
read twenty exports of 10 MB each and keep only the first line, which
`bytes.Cut` (Go 1.18) finds:

```go
func firstLine(export []byte) []byte {
	line, _, _ := bytes.Cut(export, []byte("\n"))
	return line
}
```

[`retain`](./code/lessons/collections/retain/main.go) does that, and then does
it again with `bytes.Clone(line)` (Go 1.20):

```text
slices: 200 MB for 20 short lines
clones: 0 MB for 20 short lines
```

Twenty lines of six bytes were holding 200 MB. Strings behave the same way, and
`strings.Clone` (Go 1.18) is their cure. Reach for it when you keep a small
piece of something big for a long time. In a function that returns at once, the
copy is wasted work. And if the same few strings arrive a million times, the
`unique` package (Go 1.23) keeps one copy of each.

## The slices package

Before Go 1.21 you wrote a loop to find out whether a list contains a name, and
so did everybody else. Now there is a package:

| You want to            | Write                                               |
| ---------------------- | --------------------------------------------------- |
| Find something         | `slices.Contains(s, x)`, `Index`, `IndexFunc`       |
| Compare two slices     | `slices.Equal(a, b)`                                |
| Sort in place          | `slices.Sort(s)`, `slices.SortFunc(s, cmp)`         |
| Search a sorted slice  | `slices.BinarySearch(s, x)`                         |
| Remove some elements   | `s = slices.DeleteFunc(s, del)`                     |
| Remove repeated ones   | `slices.Sort(s)`, then `s = slices.Compact(s)`      |
| Join slices            | `slices.Concat(a, b)` (Go 1.22)                     |
| Work in batches of 100 | `for batch := range slices.Chunk(s, 100)` (Go 1.23) |

You can't write `a == b` for two slices, by the way. The compiler tells you that
a slice can only be compared to `nil`. It can't be a map key either, for the
same reason.

### Deleting leaves a hole at the end

Functions that make a slice shorter work inside the array they are given and
return a shorter view of it. The old view still exists:

```go
queue := []string{"Aya", "Joost", "Wim", "Lotte"}
alias := queue
queue = slices.DeleteFunc(queue, func(name string) bool {
	return name == "Joost"
})
fmt.Printf("%q\n%q\n", queue, alias)
```

```text
["Aya" "Wim" "Lotte"]
["Aya" "Wim" "Lotte" ""]
```

Look at the last place in `alias`. The function moved the names up and then
emptied the place that was left over. It has done so since Go 1.22. Before, a
second `"Lotte"` would have stayed there, and if the elements had been pointers,
they'd have kept their targets in memory.[^clear-tail]

If you forget the `queue =`, you keep the long view with the hole in it.
`go vet` reports that, as it does for nearly everything in this package whose
result you have to use.

### Sorting by more than one thing

An order should go to the nearest courier. Among equals the better rating wins,
and after that the name, so that the result is the same every time. A comparison
function, such as `cmp.Compare` (Go 1.21), returns a negative number, zero, or a
positive one, and `cmp.Or` (Go 1.22) returns the first of its arguments that
isn't zero. Together they read like the rule itself:

```go
slices.SortFunc(near, func(a, b courier) int {
	return cmp.Or(
		cmp.Compare(a.Meters, b.Meters),
		cmp.Compare(b.Rating, a.Rating), // b first: highest rating on top
		cmp.Compare(a.Name, b.Name),
	)
})
```

```text
Aya 400 4.9
Wim 400 4.7
Joost 700 4.2
```

`cmp.Or` evaluates all its arguments, even when the first one decides. For
numbers that costs nothing worth measuring. If one of the comparisons is
expensive, write out the `if` statements.

`sort.Slice` still works, and you'll find it in older code. It takes indexes
rather than elements, which makes it possible to compare the wrong slice by
accident. Use `slices.SortFunc` in new code.

## Maps

On Monday the tips report had Wim at the top. On Tuesday he was fourth, with the
same numbers, and Nadia, who reads both for finance, asked which of the two
reports was the right one. Both were. The code behind them walked through a map.

### Order, and the lack of it

The specification says that the order of a map isn't specified, and need not be
the same from one loop to the next.[^spec-range] In practice it changes on
purpose, so that code which depends on it breaks early.[^go1] A JavaScript `Map`
and a Python `dict` keep the order of insertion, and code carried over from
there often assumes it without saying so.

When the order matters, sort the keys:

```go
for _, name := range slices.Sorted(maps.Keys(tips)) {
	fmt.Println(name, tips[name])
}
```

`maps.Keys` returns an iterator, and `slices.Sorted` collects it into a sorted
slice (both Go 1.23). [Chapter 6](./iterators.md) explains how those two fit
together. Printing a whole map with `fmt` sorts it by key for you.[^go112]
That's how the report got past us: in the debug print, Aya always came first.

Deleting from a map while you range over it is fine. The specification says that
an entry you removed before reaching it won't appear. An entry that you add
during the loop may show up or not, so don't.[^spec-range]

### Missing is not an error

Nadia's second question was about Joost, who had 0.00 beside his name. Did he
have a week without tips, or had the report never heard of him?

The code couldn't tell her. If a key is missing, a map gives you the zero value
of the value type and says nothing. Ask for the second result when the
difference matters:

```go
tips := map[string]int{"Wim": 500, "Aya": 0}
cents, ok := tips["Joost"] // 0 false
```

Often the difference doesn't matter, and then the zero is a present. Counting
and grouping need no special case for the first element, because the first `++`
starts from 0 and the first `append` from an empty slice:

```go
perZone[zone]++
byZone[zone] = append(byZone[zone], name)
```

The key can be anything that `==` works on, and that includes structs made of
strings and numbers. We count position reports per square of the city grid, and
need no key like `"3:7"` for it:

```go
type cell struct{ X, Y int }
seen := map[cell]int{}
seen[cell{3, 7}]++
seen[cell{3, 7}]++
fmt.Println(seen[cell{3, 7}], seen[cell{7, 3}]) // 2 0
```

Being so forgiving about reads, a map lets one mistake live for a long time.
Ines added a map of late orders per zone to a struct, and forgot it in the
constructor. The dispatch screen showed a zero for every zone, and Tomasz was
having a very good evening. Then the first order was late, the code tried to
count it, and the request died:

```go
var late map[string]int
fmt.Println(late["north"], len(late)) // 0 0
late["north"]++                       // panic: assignment to entry in nil map
```

A map that was declared and never made is nil. You can read from it as if it
were empty, and the first write is what finds it.

### You can't change half a value

```go
couriers := map[string]courier{"Wim": {}}
couriers["Wim"].Busy = true
```

```text
./main.go:7:2: cannot assign to struct field couriers["Wim"].Busy in map
```

A map may move its values around as it grows, so it won't let you point into
one. Take the value out, change it, and put it back. If you do that a lot, store
pointers, `map[string]*courier`, and then the assignment compiles. You have also
just agreed that everybody who looks up Wim shares the same Wim.

### Sets

Go has no set type. Use a map to `bool`, which reads well where you need it:

```go
onDuty := map[string]bool{"Wim": true, "Aya": true}
if onDuty["Wim"] {
```

You will also meet `map[string]struct{}`, whose values are empty and are
supposed to save memory. We filled both with a million names
([`sets`](./code/lessons/collections/sets/main.go)), and on Go 1.27.5 they took
the same 56 bytes per entry. For a handful of names, `slices.Contains` on a
slice beats both, and you don't need a set at all.

### One map, two goroutines

[`racy`](./code/lessons/collections/racy/main.go) lets two goroutines write to
one map. They don't even touch the same key. It is broken on purpose, so it only
builds if you ask for it:

```text
$ go run -tags broken ./collections/racy
fatal error: concurrent map writes

goroutine 18 [running]:
```

This isn't a panic, so no `recover` will catch it, and the whole program stops.
Maps aren't safe for concurrent use, and the Go blog names a mutex as one common
way to guard them.[^maps] Be glad of the crash. The runtime only promises to try
to notice these collisions,[^go16] and the ones it misses can corrupt your
memory.[^mem] [Chapter 9](./sync-and-memory-model.md) has the cures.

> [!NOTE]
> Go 1.28: `maps.Grow` is expected to make room in an existing map before you
> add many entries.[^go128] Until then, the only place to give a hint is
> `make(map[string]int, 5000)`.

## Strings are bytes

Selma owns a restaurant called Quiet Table 1644, and kunefe is on its menu. She
spells it künefe, with an umlaut. On the kitchen display, which shows the first
letters of each dish, there was a black diamond with a question mark in it.

```go
dish := "Künefe"
fmt.Println(len(dish), utf8.RuneCountInString(dish)) // 7 6
```

A Go string is a read-only sequence of bytes, and it isn't required to hold text
at all.[^strings] By convention it holds UTF-8, in which a plain letter takes
one byte and `ü` takes two. `len` counts bytes. Indexing and cutting use bytes
as well:

```text The bytes of Künefe, with two bytes for the second letter
 index     0      1    2      3      4      5      6
        ┌──────┬───────────┬──────┬──────┬──────┬──────┐
 bytes  │  4b  │  c3   bc  │  6e  │  65  │  66  │  65  │
        └──────┴───────────┴──────┴──────┴──────┴──────┘
 rune      K         ü        n      e      f      e
```

_Figure: `dish[:2]` ends in the middle of the ü, and that is the black diamond
on the kitchen display._

```go
fmt.Printf("%d %q %q\n", dish[1], dish[:2], dish[:3])
```

```text
195 "K\xc3" "Kü"
```

`dish[1]` is the number 195, the first half of an `ü`. It's a byte. If you
expected a string of one character, that was JavaScript or Python talking.

Go's word for a character is _rune_, a type that holds one Unicode code point.
`range` over a string decodes the UTF-8 and gives you runes, along with the
position of the byte where each one starts:

```go
for i, r := range dish[:4] {
	fmt.Println(i, string(r), r)
}
```

```text
0 K 75
1 ü 252
3 n 110
```

The index goes from 1 to 3. With that you can cut a string without breaking a
letter:

```go
// Shorten cuts s to at most n characters.
func Shorten(s string, n int) string {
	for i := range s {
		if n <= 0 {
			return s[:i]
		}
		n--
	}
	return s
}
```

`Shorten(dish, 2)` counts the K at 0 and the ü at 1, and reaches 3 with nothing
left to count. So it returns `dish[:3]`, which is `Kü`, and the display has its
two letters. The loop stops as soon as it has counted enough, so a long text
costs no more than a short one, and it allocates nothing. It isn't perfect. Some
things that a person sees as one character are several runes. A flag is one
example, and Selma's ü is another if her keyboard sent a plain u and the two
dots as a separate mark. Splitting those correctly needs a library. For our
display this will do.

### Cutting text up

Most parsing needs neither a regular expression nor an index. `strings.Cut` (Go
1.18) splits around the first separator, and `strings.CutLast` (Go 1.27) around
the last:

```go
zone, rest, found := strings.Cut("north:Wim:212", ":")   // north, Wim:212, true
name, id, _ := strings.CutLast("north:Wim:212", ":")     // north:Wim, 212
```

The third result says whether the separator was there. Code that used to find an
index, compare it with -1, and then slice with a `+1` becomes one line without
arithmetic.

`strings.Split` returns a slice with all the parts. If you only want to look at
them one by one, `strings.SplitSeq` (Go 1.24) hands them over without building
the slice, and you can stop early:

```go
for name := range strings.SplitSeq("Wim, Aya, Joost", ", ") {
	if name == "Aya" {
		fmt.Println("Aya is on duty")
		break
	}
}
```

### Putting text together

Every night an export writes the day's deliveries into one long line, because
the accounting system wants it that way and is older than some of the couriers.
On a good Friday that's 5,000 names. Our first version built the line with
`s += name`, and it needed 40 MB of memory to make 15 KB of text.

Strings can't be changed, so each `+=` allocates a new string and copies
everything that was there before. On average the line is half finished, at 7.5
KB, and 5,000 strings of that size come to 37.5 MB. That is nearly all of
the 40. A `strings.Builder` appends to one buffer:

```go
var b strings.Builder
for i, name := range names {
	if i > 0 {
		b.WriteString(", ")
	}
	fmt.Fprintf(&b, "%d %s", i+1, name)
}
fmt.Println(b.String()) // 1 Wim, 2 Aya
```

If you already have the parts in a slice, `strings.Join` does it in one call.
And for two or three pieces, use `+`. It's the clearest, and the compiler joins
them in one go.

## When to give a size

After that export, somebody proposed to go through all our loops and give every
slice its size in advance. `make` can be told how much is coming. So we measured
that too, with 10,000 numbers in a slice, next to the 5,000 names:

| What it does                  | Time   | Memory  | Allocations |
| ----------------------------- | ------ | ------- | ----------- |
| `append` from an empty slice  | 36 µs  | 358 KB  | 19          |
| `append` with a capacity      | 19 µs  | 82 KB   | 1           |
| `s += name` in a loop         | 2.7 ms | 39.7 MB | 5,000       |
| `strings.Builder` in the loop | 17 µs  | 63 KB   | 17          |

The times are from an Apple M4 Pro with Go 1.27.5, on four cores. Yours will
differ, and the last column shouldn't by much.

The two halves of this table deserve different reactions. Building a string with
`+=` in a loop gets worse with every element, so avoid it always. The capacity
makes a fast thing twice as fast. Write `make([]T, 0, n)` when `n` is right
there, since it costs you nothing, and don't go looking for it anywhere else
until [a profile](./profiling-and-performance.md) sends you. We didn't go
through all our loops.

Mind the zero when you do. `make([]int64, n)` makes a slice that already has `n`
zeros in it, and appending to that starts after them. It's a popular way to end
up with a report whose first half is empty.

## nil or empty

A slice that was declared and never filled is nil. It has length 0, you can
range over it, and you can append to it. So there is no need to start with
`[]string{}`, and none to check for nil. Check `len(s) == 0`, which covers both.

The difference leaks out in a few places. `reflect.DeepEqual` sees it, for one.
The leak that everybody who has written an API in Go remembers is JSON:

```go
var none []string
v1, _ := json.Marshal(none)   // null
v2, _ := jsonv2.Marshal(none) // []
```

`encoding/json` turns a nil slice into `null`, and somewhere a frontend calls
`.map` on it. `encoding/json/v2` (Go 1.27) writes `[]`.
[Chapter 16](./json-and-encodings.md) has the rest of the differences.

## Cheat sheet

| Situation                           | Do this                              |
| ----------------------------------- | ------------------------------------ |
| Add to a slice                      | `s = append(s, x)`                   |
| Start two lists from one            | `append(slices.Clip(s), x)`          |
| Keep a slice you were given         | `slices.Clone(s)`                    |
| Keep a piece of something large     | `bytes.Clone(b)`, `strings.Clone(s)` |
| Change elements in a loop           | `for i := range s { s[i].X = … }`    |
| Know the size in advance            | `make([]T, 0, n)`, and mind the zero |
| Set elements to zero, empty a map   | `clear(s)`, `clear(m)` (Go 1.21)     |
| Sort by several things              | `slices.SortFunc` with `cmp.Or`      |
| Tell missing from zero              | `v, ok := m[k]`                      |
| Walk a map in order                 | `slices.Sorted(maps.Keys(m))`        |
| Share a map between goroutines      | A mutex (chapter 9)                  |
| Count characters                    | `utf8.RuneCountInString(s)`          |
| Split around the first or last mark | `strings.Cut`, `strings.CutLast`     |
| Build a string in a loop            | `strings.Builder`, or `strings.Join` |

## Self-check

1. `a := s[:2]` and then `a = append(a, x)`. When does this change `s[2]`, and
   when does it not?
2. Kofi's test started from `[]string{"Aya", "Joost", "Wim"}` and passed. Why
   couldn't it have found the bug?
3. Why does `m["x"].Count++` fail for a `map[string]stats`, while `m["x"]++`
   works for a `map[string]int`?
4. A function returns the first 20 bytes of a downloaded file as a slice. What
   would make you add a `bytes.Clone`, and what would make you leave it out?
5. What does `len("ü")` return, and which question does that answer?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Write `Unique(names []string) []string`, which returns the names
   sorted and without repeats, and leaves its argument unchanged.
2. **Easy.** Count how often each word occurs in a customer's note, ignoring
   case and punctuation. Print the words by count, highest first, and
   alphabetically among equals.
3. **Easy.** Predict the output, then run it:
   `s := make([]int, 3); s = append(s, 1); fmt.Println(s, len(s))`.
4. **Medium.** This function should return the couriers who are free. It does,
   and it also ruins the list it was given. Explain how, and repair it in two
   ways.

   ```go
   func free(all []courier) []courier {
   	out := all[:0]
   	for _, c := range all {
   		if !c.Busy {
   			out = append(out, c)
   		}
   	}
   	return out
   }
   ```

5. **Medium.** The parts of a position report arrive as `"212;52.0907;5.1214"`.
   Parse it into a courier id and two numbers with `strings.Cut` only. Reject
   reports with too many or too few parts.
6. **Medium.** Tomasz wants the couriers grouped by zone, with each group sorted
   by distance, and the zones in alphabetical order. Write it with one map and
   the `slices` package.
7. **Medium.** `Shorten` now has to add `…` when it cut something, and the
   result may still not be longer than `n` characters. Write the test first.
8. **Hard.** A cache keeps the last 100 positions of each courier in
   `map[int][]position`. It appends the new position and then drops the oldest
   with `p = p[1:]`. Memory stays flat for a while, then jumps, and falls back.
   Explain what happens to the array. Then write a version that allocates once
   per courier, and never again when a position arrives.

## Sources

[^slices-intro]:
    Andrew Gerrand,
    [_Go Slices: usage and internals_](https://go.dev/blog/slices-intro), The Go
    Blog, 2011.

[^spec-append]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Appending_and_copying_slices),
    section "Appending to and copying slices", Go 1.27.

[^uber]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#copy-slices-and-maps-at-boundaries),
    section "Copy Slices and Maps at Boundaries".

[^clear-tail]:
    Valentin Deleplace,
    [_Robust generic functions on slices_](https://go.dev/blog/generic-slice-functions),
    The Go Blog, 2024.

[^spec-range]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#For_range),
    section "For statements with range clause", Go 1.27.

[^go1]:
    The Go Authors, [_Go 1 Release Notes_](https://go.dev/doc/go1#iteration),
    section "Iterating in maps", 2012.

[^go112]:
    The Go Authors, [_Go 1.12 Release Notes_](https://go.dev/doc/go1.12),
    section "fmt", 2019.

[^maps]:
    Andrew Gerrand, [_Go maps in action_](https://go.dev/blog/maps), The Go
    Blog, 2013.

[^go16]:
    The Go Authors, [_Go 1.6 Release Notes_](https://go.dev/doc/go1.6#runtime),
    section "Runtime", 2016.

[^mem]:
    The Go Authors, [_The Go Memory Model_](https://go.dev/ref/mem), version of
    June 6, 2022.

[^strings]:
    Rob Pike,
    [_Strings, bytes, runes and characters in Go_](https://go.dev/blog/strings),
    The Go Blog, 2013.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.

## Further reading

- Rob Pike,
  [_Arrays, slices (and strings): The mechanics of 'append'_](https://go.dev/blog/slices),
  The Go Blog, 2013. The same ground, built up from an `append` you write
  yourself.
- Valentin Deleplace's article, cited above. It shows how much thought went into
  the empty place at the end of `alias`.
- The documentation of the [`slices`](https://pkg.go.dev/slices) package. Read
  the list of functions once, and you'll stop writing half of them.
