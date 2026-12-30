---
title: Iterators
summary:
  How a function can stand behind a for loop, what it must do when the loop
  stops early or something fails, and when a plain slice is still the better
  answer.
type: open
status: reviewed
tags: [go, iterators, api-design]
last-verified: 2026-12-30
chapter: 6
terms:
  iterator: "#a-loop-body-is-a-function"
  iter.Seq: "#a-loop-body-is-a-function"
  yield: "#a-loop-body-is-a-function"
  pagination: "#four-hundred-pages-one-loop"
  adapter: "#filter-and-take-written-by-hand"
  single-use iterator: "#can-you-loop-over-it-twice"
  iter.Pull: "#two-sequences-at-once"
---

# Iterators

## TL;DR

- An iterator is a function that calls your loop body once for each value. `for`
  accepts one since Go 1.23, and nothing runs until the loop does.
- When `yield` returns false, return. An iterator that carries on panics, and
  only in a loop that stops early.
- If a sequence can fail, return `iter.Seq2[T, error]`. Make the error the last
  pair, and say so in the doc comment.
- Open files inside the iterator, and `defer` the closing there. Never hold a
  lock while you yield.
- Return a slice when the data is small and in memory already. An iterator pays
  off when somebody will stop early, or when the data won't fit in memory.

## Forty seconds of nothing

```go
shifts, err := archive.LoadAll(ctx)
if err != nil {
	return err
}
printed := 0
for _, s := range shifts {
	if s.Length <= 10*time.Hour {
		continue
	}
	fmt.Println(s)
	if printed++; printed == 10 {
		break
	}
}
```

This prints the ten latest shifts that ran over ten hours. Marit plans the
couriers' weeks, and an insurer on the phone has just asked her for exactly
that. She presses enter. Nothing happens, and it keeps not happening. After 35
seconds she decides that the program hangs, presses Ctrl-C, and starts it again.

It would have answered after forty. Her old scripts left behind an archive of
200,000 shifts, and a small service hands them out in pages of 500, newest
first. `LoadAll` asks for all 400 pages, at about a tenth of a second each, and
joins them into one slice. Then the loop finds its tenth long shift on the first
page, and stops.

Kofi, who wrote `LoadAll`, gives it a limit. But a limit of ten returns ten
shifts, and maybe none of them was long, so the ten hours have to become a
parameter too. On Wednesday finance, which is Nadia, needs everything since 1
December. On Thursday somebody wants one courier. By Friday the function is
`Load(ctx, limit, minLength, since, courier)`. Every parameter is a line of
somebody's loop, posted through a slot in the door.

Ines reviews that version and turns it around. Let the caller keep the loop, and
have the archive call it:

```go
func (a *Archive) Each(ctx context.Context, f func(Shift) bool) error
```

`f` gets one shift at a time, and returns false when it has seen enough. That's
an old shape in Go. `sync.Map` has had a `Range` method like it for years. It
solves Marit's problem, and it takes away the `for`. There is no `break` and no
`continue` inside `f`, and a `return` leaves the wrong function.

Since Go 1.23 you can write the function Ines's way and still put a `for` in
front of it.[^go123]

## A loop body is a function

Here is a function that looks up couriers one at a time. The prints are there to
show who is working when:

```go
nearby := func(yield func(string) bool) {
	for _, name := range []string{"Aya", "Wim", "Joost"} {
		fmt.Println("looking up", name)
		if !yield(name) {
			fmt.Println("told to stop")
			return
		}
	}
}

for name := range nearby {
	fmt.Println("  offering to", name)
	if name == "Wim" {
		break
	}
}
fmt.Println("done")
```

```text
looking up Aya
  offering to Aya
looking up Wim
  offering to Wim
told to stop
done
```

The two take turns. Nobody looked up Joost, because the loop was over before his
name came. And the `break` in the loop turned up inside `nearby` as a `yield`
that returned false.

`nearby` is an _iterator_: a function that calls another function with one value
after the other. That other function is called `yield` by convention. Put an
iterator behind `range`, and the compiler makes a function out of your loop body
and passes it as `yield`.[^rewrite] You could do that by hand, and it would look
like this:

```go
nearby(func(name string) bool {
	fmt.Println("  offering to", name)
	if name == "Wim" {
		return false // break
	}
	return true // on to the next one
})
```

A `continue` becomes `return true`. A `return` in the loop body is more work.
The compiler stores your results, returns false to stop the iterator, and leaves
your function once the iterator is back. So `return`, `break`, `continue`, and
labels all mean what they mean in any other loop. You will only see the trick in
a stack trace, where the body shows up under a name like `main.main-range1`.

```mermaid
sequenceDiagram
  accTitle: A loop and an iterator take turns
  accDescr: The for loop calls the iterator with its body as yield. The iterator calls yield with Aya and gets true, then with Wim and gets false because the body breaks. The iterator returns and the loop is over.
  participant L as for loop
  participant I as iterator
  participant B as loop body
  L->>I: start, here is yield
  I->>B: yield("Aya")
  B-->>I: true
  I->>B: yield("Wim")
  B-->>I: false, it broke off
  I-->>L: return
```

_Figure: The iterator is in charge. It calls the loop body, and `false` is how
the body asks it to stop._

The `iter` package has names for the two function types you'll need:[^iter]

```go
type Seq[V any] func(yield func(V) bool)
type Seq2[K, V any] func(yield func(K, V) bool)
```

`Seq` gives a loop one variable, and `Seq2` gives it two, such as a key and a
value. There is no `Seq3`. `range` accepts a third form that yields nothing at
all, and `iter` has no name for that one.

You'll hardly ever pass around a bare function like `nearby`. Write a function
or method that returns an iterator, and name it after what comes out:
`zone.Couriers()`, `archive.Shifts(ctx)`. If a type has one obvious sequence,
the method is called `All`, and a walk from the end is called `Backward`.[^iter]
The `go` line in your `go.mod` has to say 1.23 or later. With an older one, the
compiler refuses the loop and tells you which version it wants.

## When yield says stop

There is a shorter way to write `nearby`. Call `yield(name)` on a line of its
own, and don't look at the answer. It passes every test that reads the list to
the end, and it passes code review. Then Tomasz in dispatch opens a screen that
stops at the first courier who is free:

```text
panic: runtime error: range function continued iteration after function
  for loop body returned false
```

It's one line in the terminal, and it means what it says. `yield` returned
false, and the iterator called it again. The specification forbids
that,[^spec-range] and the compiler adds a small check to every such loop to
catch it.[^rewrite] That's kind, since the alternative is a loop body that runs
again after its `break`.

There are rarer ways to earn a panic here. Store `yield` somewhere, call it once
the loop is over, and you get `continued iteration after whole loop exit`. Or
put a `recover` in your iterator. It may catch a panic that came from the loop
body and was only passing through. Then you get
`recovered a loop body panic and did not resume panicking`, which seems fair.

Call `yield` only from the goroutine that called you, too. The loop body is
ordinary code, and it expects to run one turn at a time.

So give every iterator one test that breaks after the first value. It takes four
lines and finds the mistake that everybody makes first.

### Down a tree and out again

Stopping gets harder when the iterator calls itself. The city is divided into
zones, and a zone can have parts:

```go
// Zone is a part of the city. A zone may be divided into smaller ones.
type Zone struct {
	Name  string
	Parts []*Zone
}

// All returns the zone and everything in it, larger zones first.
func (z *Zone) All() iter.Seq[*Zone] {
	return func(yield func(*Zone) bool) { z.walk(yield) }
}

// walk reports whether the caller wants more.
func (z *Zone) walk(yield func(*Zone) bool) bool {
	if !yield(z) {
		return false
	}
	for _, part := range z.Parts {
		if !part.walk(yield) {
			return false
		}
	}
	return true
}
```

Suppose the loop breaks at the harbor, which is a part of the north. `yield`
returns false to the harbor's `walk`. If `walk` had no result, the north would
never hear about it, go on to the docks, and panic. That's why the recursion
lives in a method of its own that returns a `bool`. `All` starts it and drops
the last answer.

Look at how little code a walk takes this way. There is no stack to manage and
no position to keep, because the function calls do both for you.

## Four hundred pages, one loop

Now the archive. A page holds up to 500 shifts and the _cursor_ of the next
page, a short text that the service wants back. The last page has an empty one.
Fetching page by page like this is called _pagination_, and it means a loop over
pages around a loop over shifts. The caller should see only one of them:

```go
func (a *Archive) Shifts(ctx context.Context) iter.Seq[Shift] {
	return func(yield func(Shift) bool) {
		cursor := ""
		for {
			page, err := a.Fetch(ctx, cursor)
			if err != nil {
				return // and who finds out?
			}
			for _, s := range page.Shifts {
				if !yield(s) {
					return
				}
			}
			if page.Next == "" {
				return
			}
			cursor = page.Next
		}
	}
}
```

`a.Fetch` makes one request. [Chapter 17](./http-servers-and-clients.md) shows
what a decent one looks like. In our tests it is a function that cuts pages out
of a made-up archive and counts how often it's called. (All of this is in
[`archive.go`](./code/lessons/sequences/archive.go), where this version is named
`ShiftsAtFirst`.)

Marit's loop stays as it was, except that it ranges over `archive.Shifts(ctx)`.
It prints the same ten lines. The counter says 1 where it used to say 400.

```text Pages are fetched only when the loop reaches them
            ┌─ page 1 ─────────────┐ ┌─ page 2 ─────────────┐     ┌─ 400 ─┐
 archive    │ 500 shifts           │ │ 500 shifts           │ ... │       │
            └──────────────────────┘ └──────────────────────┘     └───────┘
 loop       s s s s s s ... s break
 request    ↑ for shift 1            ↑ only for shift 501
```

_Figure: The loop pays for the pages it reaches, and Marit's never left the
first._

Memory shrinks along with the waiting. All the shifts together take 9.6 MB, at
48 bytes each, and one page takes 24 KB. A loop that does run to the end still
takes forty seconds. But its first line appears after a tenth of one, and the
program needs no more memory for three years than for a day.

### Calling it does nothing

You might expect one line in front of the loop to have the shifts ready:

```go
shifts := archive.Shifts(ctx)
fmt.Println(*requests, "requests") // 0 requests
```

`Shifts` returned a function, and no loop has called it yet. That's what makes
an iterator cheap to create. It also means that a wrong address, an expired
password, or a canceled context won't be noticed on this line. It comes out in
the loop, maybe much later and in somebody else's code.

The `ctx` goes in at the point where the sequence is made, since an iterator
takes only `yield`. If the caller cancels it halfway, the next `Fetch` fails,
and that brings us to the comment we left in the code.

## Page three doesn't answer

An iterator has two ways to talk to the loop. It can yield a value, or it can
return, and returning already means "that was all". So when the service answers
the third request with a 503, this happens:

```go
count := 0
for range archive.Shifts(ctx) {
	count++
}
fmt.Println(count, "shifts") // 1000 shifts
```

There are 200,000. Nothing crashed, and nothing was logged. If this loop added
up hours for the payout, most couriers would get nothing. The program would
still exit with a happy 0.

The error has to go somewhere, and the Go team hasn't said where. The original
proposal for `iter` recommended pairs of a value and an error, but that
paragraph was taken out before the package was released.[^no-errors] An issue
that asks for official advice has been open since February 2025.[^guidance] The
standard library of Go 1.27 has no pattern to copy either. None of its functions
returns an iterator with an error in it. So you have to choose, and there are
three designs to choose from.

### The error comes along with the value

The first one uses `Seq2`, and four lines of the iterator change:

```go
func (a *Archive) Shifts(ctx context.Context) iter.Seq2[Shift, error] {
	return func(yield func(Shift, error) bool) {
			...
			if err != nil {
				yield(Shift{}, fmt.Errorf("archive page %q: %w", cursor, err))
				return
			}
			for _, s := range page.Shifts {
				if !yield(s, nil) {
			...
```

Whoever writes the loop gets the error where they get the value, and handles it
like any other:

```go
for s, err := range archive.Shifts(ctx) {
	if err != nil {
		return err
	}
	...
}
```

Its weak spot is that Go lets you leave out a loop variable.
`for s := range archive.Shifts(ctx)` compiles, and so does the loop that only
counts, in [`ignored`](./code/lessons/sequences/ignored/main.go). With the
failing archive, counting now gives this:

```text
1001 shifts
```

A page holds 500, so where does the odd one come from? It is the zero `Shift`
that came with the error, a shift by nobody that took no time. `go vet` and
staticcheck have no complaint about this loop. errcheck does, and golangci-lint
(2.16, when we tried it) runs that one by default:

```text
main.go:16:2: Error return value of `archive.Shifts` is not checked (errcheck)
```

The pair has another problem, and no tool will help with that one. Alan Donovan
of the Go team pointed out that such a signature can be read in several
ways.[^tokens] Each element may fail by itself, with more to follow. The error
may mean that the sequence was cut short, or that it never started. It may even
come with half a value that you could still use. The type is the same for all of
them, so the doc comment has to say which one it is.

And `Seq2` has two places. If your sequence consists of pairs already, a key and
a value, you'll need a small struct to make room for the error.

### The error waits until after the loop

The second design returns two things, a plain sequence and a function to ask
afterwards:

```go
func (a *Archive) ShiftsThenErr(
	ctx context.Context,
) (iter.Seq[Shift], func() error) {
	var failed error
	shifts := func(yield func(Shift) bool) {
		failed = nil
		for s, err := range a.Shifts(ctx) {
			if err != nil {
				failed = err
				return
			}
			if !yield(s) {
				return
			}
		}
	}
	return shifts, func() error { return failed }
}
```

```go
shifts, failed := archive.ShiftsThenErr(ctx)
for s := range shifts {
	...
}
if err := failed(); err != nil {
	return err
}
```

This loop is a pleasure to read, and `shifts` fits everything that takes a
`Seq`, such as `slices.Collect`. Jonathan Amsterdam moved a project of his from
pairs to this design and wrote up why.[^errf] One of his reasons is that the
compiler takes part. If you never mention the second result, as in
[`forgotten`](./code/lessons/sequences/forgotten/main.go), you get no program:

```text
main.go:15:10: declared and not used: failed
```

He names the gaps in that too. You could mention `failed` without calling it, or
reuse a variable from an earlier loop, and then the compiler is satisfied.

The deeper trouble starts when the sequence goes on a journey. Pass `shifts` to
a function that writes a report, and the function has no idea that there is a
question to ask. It writes a complete-looking report about 1,000 shifts. The
error stays behind, with whoever made the sequence. There is only one `failed`
as well, so two loops over the same `shifts` share it.

### The error belongs to a type

You know the third design if you've used `bufio.Scanner`. A type does the
reading, and keeps the error until someone calls `Err`:

```go
r := archive.Reader()
for s := range r.All(ctx) {
	...
}
if err := r.Err(); err != nil {
	return err
}
```

It's a natural fit when there is an object anyway, one with a `Close` method or
settings of its own. But nothing at all reminds you to call `Err`, neither a
second result nor the compiler. People forget it with `bufio.Scanner` often
enough that a check for it is on its way:

> [!NOTE]
> Go 1.28: `go vet` is expected to report a loop around `bufio.Scanner.Scan` or
> `sql.Rows.Next` when the error is never looked at.[^go128] It won't know about
> your type.

### We use the pair

|                       | Pair             | Error function   | Type with `Err` |
| --------------------- | ---------------- | ---------------- | --------------- |
| You see the error     | in the loop      | after the loop   | after the loop  |
| If you forget it      | errcheck reports | often no program | silence         |
| Pass the sequence on  | error goes along | error stays      | error stays     |
| Two loops over it     | independent      | share one error  | share one error |
| Fits `slices.Collect` | no               | yes              | yes             |

In our code, a sequence that can fail is an `iter.Seq2[T, error]`. The error
ends it, comes last, and arrives with a zero value. The doc comment says that in
one sentence, every time:

```go
// Shifts returns the archived shifts, newest first. If a page can't be
// fetched, the last pair is a zero Shift and the error. Every loop over the
// sequence starts again at the newest shift.
```

The third row of the table decided it, because sequences get passed around,
wrapped, and filtered.

Two smaller things agree. A pair keeps no state outside the loop, so there's
nothing to share by accident. And readers will have met it before. In March 2026
Sean Liao searched GitHub for both signatures. He found the pair in some 3,600
files, and the error function in 80.[^survey] It was a quick search, and it
didn't look for types with an `Err` method.

We pay for it with an `if` at the top of every loop, and with a helper for those
who do want a slice. Ours is called `Collect`, after the one in `slices`:

```go
// Collect gathers seq into a slice, up to the first error.
func Collect[T any](seq iter.Seq2[T, error]) ([]T, error) {
	var all []T
	for v, err := range seq {
		if err != nil {
			return nil, err
		}
		all = append(all, v)
	}
	return all, nil
}
```

There are exceptions. If nothing can go wrong, return a `Seq`, because an error
that is always nil teaches people to ignore errors. If a type already has an
`Err` method, leave it in peace. And sometimes one bad line in a file shouldn't
end the reading. Then make the problem a part of the value, such as a field
`Problem` in the row. The error in the pair keeps its one meaning.

Whatever you pick, test the caller with a source that breaks on the third page.
Our fake archive takes the number of the request that should fail. Kofi added
that parameter after the 1001st shift.

## The file has to close

The oldest shifts aren't in the archive. Marit has them in text files, one line
per shift, and those get an iterator as well. The first version opens the file
and closes it with `defer`, as one does:

```go
f, err := os.Open(path)
if err != nil {
	return nil, err
}
defer f.Close()

return func(yield func(Shift, error) bool) {
	lines := bufio.NewScanner(f)
	...
}, nil
```

`path` is right, the file is there, and `err` is nil. The loop gets this:

```text
read testdata/shifts-2023.txt: file already closed
```

`defer` runs when the surrounding function returns. This function returns before
anybody has started to loop, so it opens a file, closes it, and hands out a way
to read it. The opening has to move inside:

```go
// Export returns the shifts in a text export, in the order of the file.
// The first error ends the sequence.
func Export(path string) iter.Seq2[Shift, error] {
	return func(yield func(Shift, error) bool) {
		f, err := os.Open(path)
		if err != nil {
			yield(Shift{}, err)
			return
		}
		defer f.Close()

		lines := bufio.NewScanner(f)
		for lines.Scan() {
			s, err := parseShift(lines.Text())
			if !yield(s, err) || err != nil {
				return
			}
		}
		if err := lines.Err(); err != nil {
			yield(Shift{}, fmt.Errorf("%s: %w", path, err))
		}
	}
}
```

Three things can fail in there: the opening, a line, and the reading itself.

Kofi doesn't like that a mistyped path now shows up in the loop, when `Export`
could have said so at once. He has a point. But think about the version that
opens early. If the caller gets an error from somewhere else and never loops,
who closes the file? With the opening inside, there is a file only while there
is a loop.

A small trace shows when the closing happens. The iterator prints `open`, defers
a print of `close`, and yields names. The loop defers something too:

```go
for name := range lookup {
	defer fmt.Println("the body's defer for", name)
	if name == "Wim" {
		break
	}
}
fmt.Println("after the loop")
```

```text
open
close
after the loop
the body's defer for Wim
the body's defer for Aya
```

`close` comes before `after the loop`. A `break`, a `return`, or a panic in the
body all end the iterator function, and that runs its `defer`. By the time your
next statement runs, the file is shut. The last two lines are the body's own.
The compiler turned the body into a function, but a `defer` in it still belongs
to the function you wrote, and waits for its end. That is what it does in any
loop, and it's as bad an idea here as in
[chapter 1](./values-types-control-flow.md).

The other side of this is that the file stays open for as long as your loop body
takes. Send an email in each turn, and the file is open for as many emails as
there are lines. For a file that's harmless. For a database connection it isn't,
and [chapter 18](./databases.md) opens with an evening when the connections ran
out.

## Can you loop over it twice?

```go
parts := strings.SplitSeq("Wim,Aya,Joost", ",")
fmt.Println(slices.Collect(parts))
fmt.Println(slices.Collect(parts))
```

```text
[Wim Aya Joost]
[Joost]
```

`strings.SplitSeq` (Go 1.24) returns a _single-use iterator_, and its
documentation says so in the last line.[^splitseq] The `iter` package says that
such an iterator walks its sequence once, and yields nothing if you call it
after the end.[^iter] `strings.Lines` is single-use too, and does exactly that.
`SplitSeq` in Go 1.27.5 yields the last piece, as you can see.

The neighbor, `strings.FieldsSeq`, says nothing about single use and starts from
the beginning each time.

Stop early, and it gets stranger. After a `break` at the first piece, a second
loop over `Lines` goes on with the second line. `SplitSeq` starts over and gives
you the first piece again. So read the last line of the comment, and take
"single-use" to mean "don't".

Our `Shifts` isn't of that kind. It starts over, because `cursor` is declared
inside the function that it returns, and every loop calls that function anew.
Declare `cursor` one line higher, and all loops share it.

Starting over has a price, and a Python habit hides it. A generator in Python is
exhausted after one pass, and a second loop over it finds nothing.[^py-glossary]
Annoying, but free. In Go the second loop does all the work again:

```go
shifts := archive.Shifts(ctx)  // an archive with two pages
first, err := Collect(shifts)  // two requests
...
second, err := Collect(shifts) // two more
```

If you need the values twice, collect them once. And if you write an iterator,
say in its comment what a second loop will do.

## What the library already has

Most days you'll use other people's iterators. Everything in this table came
with Go 1.23, unless it says otherwise:

| You want                               | Write                                         |
| -------------------------------------- | --------------------------------------------- |
| The keys of a map, sorted              | `slices.Sorted(maps.Keys(m))`                 |
| The values of a map as a slice         | `slices.Collect(maps.Values(m))`              |
| A map from pairs, or more pairs in one | `maps.Collect(seq)`, `maps.Insert(m, seq)`    |
| A slice from the back                  | `for i, v := range slices.Backward(s)`        |
| A slice where a sequence is wanted     | `slices.Values(s)`, or `slices.All(s)`        |
| Batches of 100                         | `slices.Chunk(s, 100)`                        |
| The parts or lines of a text           | `strings.SplitSeq`, `strings.Lines` (Go 1.24) |
| The fields of a struct type            | `reflect.TypeFor[Shift]().Fields()` (Go 1.26) |
| Every node of a piece of Go code       | `ast.Preorder(node)`                          |

A few details are easy to trip over. `strings.Lines` leaves the `\n` on each
line. `slices.Collect` returns nil when nothing came, which is an ordinary empty
slice, as [chapter 2](./slices-maps-strings.md) showed. And `bytes` has the same
functions as `strings`, except that their pieces are views into your data, with
everything that chapter 2 said about views.

In `reflect`, a type's methods, parameters, and results became sequences in Go
1.26 too,[^go126] and [chapter 28](./reflection-codegen-unsafe-cgo.md) has more
on those.

You don't have to hunt for old loops. `go fix`, rebuilt in Go 1.26, rewrites the
ones it's sure about.[^go126][^modernize] The second rewrite below needs Go
1.27:[^go127]

```text
-	for _, n := range strings.Split("a,b", ",") {
+	for n := range strings.SplitSeq("a,b", ",") {
...
-	for i := len(names) - 1; i >= 0; i-- {
-		fmt.Println(names[i])
+	for _, name := range slices.Backward(names) {
+		fmt.Println(name)
```

> [!NOTE]
> Go 1.28: `regexp` is expected to get iterators, among them `AllString` and
> `SplitSeq`. With those you can stop at the first match you like. `flag.All`
> walks through all flags, and a new field `IsSet` says whether each one was
> given.[^go128] We ran both on the release candidate.

## Filter and Take, written by hand

Kofi comes from TypeScript, and he has been looking for `.filter()` and
`.take()`. JavaScript's iterators have both, and `map` and `reduce` as
well.[^mdn-iterator] Python has `itertools`. Go has none of it.

It was discussed at length. A proposal called `x/exp/xiter` had `Filter`, `Map`,
`Zip`, `Merge`, and others. Russ Cox, who wrote it, wound it down in May 2025.
He saw no agreement on adding any of them, and thought they'd encourage too much
abstraction in many cases. He'd rather leave the field open for packages outside
the standard library.[^xiter]

The door isn't locked. The comment that closed the proposal asks for smaller
ones, for adapters that are used a lot.[^targeted] Somebody tried that in
November 2025 with `Map` and two others. It was closed as a duplicate. Sean
Liao, who closed it, suggested waiting at least two years and bringing hard
numbers.[^cooldown]

So you write the ones you need. Such a function takes a sequence and returns
another, and is called an _adapter_. This one filters pairs:

```go
// Where yields the values that keep accepts. Errors pass through.
func Where[T any](
	seq iter.Seq2[T, error], keep func(T) bool,
) iter.Seq2[T, error] {
	return func(yield func(T, error) bool) {
		for v, err := range seq {
			if err == nil && !keep(v) {
				continue
			}
			if !yield(v, err) {
				return
			}
		}
	}
}
```

With `Where` and a `Take`, Marit's report becomes:

```go
long := func(s Shift) bool { return s.Length > 10*time.Hour }
for s, err := range Take(Where(archive.Shifts(ctx), long), 10) {
	if err != nil {
		return err
	}
	fmt.Println(s)
}
```

It's correct, and it still needs one request. Now read it aloud. You have to
start in the middle, at `archive`, and work your way out on both sides. The loop
at the start of this chapter had an `if` and a `break`, and it read from top to
bottom. We write that loop.

An adapter earns its place when a second and a third function need the same
step. It also helps when a function wants a sequence and you have nearly the
right one.

Since Go 1.27 methods can have type parameters. So you could define a type
`Stream[V]` with a method `Map[U]`, and build the chain that Kofi misses. We
tried, and it works. Then everybody who hands you an `iter.Seq` has to be
converted first, and your colleagues have to learn your verbs. Kofi agreed after
a day. He kept the branch.

### Take is harder than it looks

Here is the obvious one. In
[`adapters.go`](./code/lessons/sequences/adapters.go) it is called `TakeGreedy`:

```go
func Take[T any](seq iter.Seq2[T, error], n int) iter.Seq2[T, error] {
	return func(yield func(T, error) bool) {
		for v, err := range seq {
			if n == 0 {
				return
			}
			n--
			if !yield(v, err) {
				return
			}
		}
	}
}
```

Ask it for 500 shifts, and you get 500. The archive gets two requests. `Take`
checks the count at the top of the loop, so it has to receive shift 501 to find
out that it doesn't want it. With a slice underneath nobody would ever notice.
With a paginated service it costs a tenth of a second. With a channel it may
wait forever, for a value that it's going to throw away.

And it works once. `n` belongs to the outer function, so the first loop counts
it down to zero, and the second loop gets nothing. That's an easy one to miss.
The `Limit` in the `xiter` proposal counted down its parameter in the same
way.[^xiter-code] Both repairs are small:

```go
return func(yield func(T, error) bool) {
	if n <= 0 {
		return
	}
	left := n
	for v, err := range seq {
		left--
		if !yield(v, err) || left == 0 {
			return
		}
	}
}
```

## Two sequences at once

For a few weeks Marit's script and Dispatch both write down the shifts. The
script started a new count when Dispatch came, and Dispatch takes over the ids
that it gives out. Every morning somebody wants to know which shifts Dispatch
has missed. There are two lists of ids, both ascending, and one `for` can only
walk through one of them.

`iter.Pull` turns an iterator around. It gives you a function `next`, which
returns one value each time you call it, and a function `stop`:

```go
next, stop := iter.Pull(slices.Values([]string{"Aya", "Wim"}))
defer stop()
fmt.Println(next()) // Aya true
fmt.Println(next()) // Wim true
fmt.Println(next()) //  false
```

You could pull from both lists. It's enough to pull from one and range over the
other:

```go
// Missing yields the values of want that have lacks. Both must be sorted in
// ascending order.
func Missing[T cmp.Ordered](want, have iter.Seq[T]) iter.Seq[T] {
	return func(yield func(T) bool) {
		next, stop := iter.Pull(have)
		defer stop()

		h, ok := next()
		for w := range want {
			for ok && h < w {
				h, ok = next()
			}
			if ok && h == w {
				continue
			}
			if !yield(w) {
				return
			}
		}
	}
}
```

```go
old := slices.Values([]int{5010, 5011, 5012, 5013, 5014})
dispatch := slices.Values([]int{5010, 5012, 5013, 5015})
for id := range Missing(old, dispatch) {
	fmt.Println(id)
}
```

```text
5011
5014
```

Follow the two positions. Both lists start at 5010, so the first turn yields
nothing. Then `w` is 5011, and `h` moves up to 5012. It has jumped over 5011, so
Dispatch can't have that shift, and `Missing` yields it. The next two ids match.
For 5014, `h` moves on to 5015, and 5014 comes out too. This works only because
both lists are sorted. In an unsorted one, 5011 could still come later.

A map with all of Dispatch's ids would do the job as well, and in half the
lines. Use the map while the ids fit in memory. This version keeps two of them
at a time, however long the lists are.

```mermaid
flowchart LR
  accTitle: Who calls whom, with range and with iter.Pull
  accDescr: With range, the iterator calls your loop body. With iter.Pull, your code calls next on two iterators, and each runs only until its next yield.
  subgraph range [With range]
    I1[iterator] -->|calls| B[your loop body]
  end
  subgraph pull [With iter.Pull]
    C[your code] -->|calls next| I2[iterator]
    C -->|calls next| I3[another iterator]
  end
```

_Figure: `iter.Pull` puts your code back in charge, so it can wait for two
sequences at a time._

`Missing` uses both halves of the figure. It ranges over `want`, so that
iterator calls its loop body once for each id. It pulls from `have`, so it can
ask for no id in one turn, and for several in another.

### What stop is for

An iterator is an ordinary function in the middle of a loop. When you call
`next`, it runs up to its next `yield` and is frozen there, with its variables
and its open files. If you don't come back, it stays frozen. `stop` wakes it one
last time with a `yield` that returns false, so that it can clean up and
return.[^iter]

Here is what happens to a thousand iterators that were started, asked for one
value, and forgotten:

```go
before := runtime.NumGoroutine()
for range 1000 {
	next, _ := iter.Pull(names)
	next()
}
fmt.Println(runtime.NumGoroutine() - before) // 1000
```

They don't go away. The new goroutine leak profile of Go 1.27, which
[chapter 10](./context-and-patterns.md) introduces, listed none of them when we
tried. Write `defer stop()` on the line after `iter.Pull`, always, even if you
mean to read to the end.

Pulling also costs more. Under `iter.Pull` lies a _coroutine_. The iterator gets
a goroutine of its own, and the two hand control to each other directly.[^coro]
In our measurement a value took 37 nanoseconds that way, and at most one and a
half in a `range` loop. Next to a request over the network neither is visible.
In a loop that adds up numbers, it is all you'd see.

## Keep the slice

By now everybody has a tool and sees nails, Ines included. In its first weeks,
in November, Dispatch kept a board in memory of who was on duty. It was a map
with a mutex around it, and she gave it an iterator:

```go
func (b *Board) All() iter.Seq2[string, time.Time] {
	return func(yield func(string, time.Time) bool) {
		b.mu.Lock()
		defer b.mu.Unlock()
		for name, since := range b.since {
			if !yield(name, since) {
				return
			}
		}
	}
}
```

The lock is taken, the lock is released, and even the `break` is handled. A
nightly job used it to sign off couriers who had forgotten to do that
themselves:

```go
for name, since := range board.All() {
	if time.Since(since) > 12*time.Hour {
		board.SignOff(name)
	}
}
```

You can run the crash yourself. Files that are meant to fail carry a build tag,
so `go` skips them unless you ask for it:

```sh
$ go run -tags broken ./sequences/locked
```

```text
fatal error: all goroutines are asleep - deadlock!

goroutine 1 [sync.Mutex.Lock]:
...
example.com/lessons/sequences.(*Board).SignOff(...)
main.main-range1(...)
example.com/lessons/sequences.(*Board).LockedAll.func1(...)
main.main()
```

In [our code](./code/lessons/sequences/board.go) the method is called
`LockedAll`, as a warning. Read the trace from the bottom. `main` started the
iterator, which took the lock. The iterator called `main-range1`, which is our
loop body. The body called `SignOff`, and `SignOff` is waiting for the lock that
its own caller's caller holds. Nobody will ever release it.

We were lucky to get a message. Go prints it when every goroutine is stuck, and
in a server there's always one that isn't. There the job would hang without a
word, then the next request that needs the board, and then all of them.

An iterator runs code it doesn't know in the middle of its own work. So never
call `yield` while you hold something that the caller might want: a lock, a
transaction, the only connection. The repair was one of the most boring methods
we had:

```go
// OnDuty returns a copy of the board that belongs to the caller.
func (b *Board) OnDuty() map[string]time.Time {
	b.mu.Lock()
	defer b.mu.Unlock()
	return maps.Clone(b.since)
}
```

A slice or a map is finished when you get it. Whoever made it has let go of
everything. You can ask for its length, look at it in a debugger, and loop as
often as you like. A sequence promises none of that.

So return a slice by default. Return an iterator when you can name the caller
who will stop early, or the list that won't fit in memory. Return one, too, when
a type wants to show its elements and hide how it stores them. "It's more
flexible" isn't on that list, because a caller can turn a slice into a sequence
with `slices.Values`, free of charge.

### Nearly free of charge

We added up the long shifts among 10,000 durations in four ways. The times are
per element, on an Apple M4 Pro with Go 1.27.5 and four cores, from
[`cost_test.go`](./code/lessons/sequences/cost_test.go):

| How the loop gets its values         | Time   |
| ------------------------------------ | ------ |
| `range` over the slice               | 0.5 ns |
| `range` over `slices.Values`         | 0.5 ns |
| `range` over an `iter.Seq` parameter | 1.4 ns |
| `iter.Pull` over `slices.Values`     | 37 ns  |

In the second row the compiler could see both the iterator and the loop. It
joined them, and what is left does the same work as the plain loop. In the third
row a function got the sequence as an argument. It can't know which iterator
that is, so every value is a real function call, and that costs about a
nanosecond. Decide by how your code reads, unless a profile
([chapter 27](./profiling-and-performance.md)) shows you this very loop.

## Habits from generators

Python and JavaScript have generators, and `yield` is a keyword there. Go's
version looks familiar, and what differs is who gets paused. A generator stops
at `yield` and waits for the loop to call `next()`. In Go nothing is paused. The
iterator is running, and your loop body is a function that it calls. Only
`iter.Pull` freezes anything.

| A habit from there                             | What Go does                           |
| ---------------------------------------------- | -------------------------------------- |
| The second loop over a generator is empty      | It starts over, unless the docs object |
| An exception in the generator reaches the loop | An error is a value you have to take   |
| `next(it)` whenever you like                   | `iter.Pull`, and you owe it a `stop`   |
| `filter`, `take`, `islice`                     | An `if` and a `break`                  |
| `async` generators, `for await`                | The same `for`, since it may block     |

Cleanup didn't fit into the table. In Python a generator that you abandon
halfway runs its `finally` when it is closed, and that may be when the garbage
collector finds it.[^py-howto] We kept a reference to one, broke out of the
loop, and saw the `finally` run when the program ended. JavaScript's `for...of`
calls the iterator's `return` method on a `break`, if it has one.[^mdn-protocol]
In Go the iterator has returned before your next line runs, and its `defer` with
it.

The last row deserves suspicion. A loop over `archive.Shifts(ctx)` looks exactly
like a loop over a slice, and every 500th turn of it takes a tenth of a second.
TypeScript would have made you write `await`. In Go the only hint is the `ctx`
in the parentheses, which is one more reason to pass it there.

## Cheat sheet

| Situation                  | Do this                                       |
| -------------------------- | --------------------------------------------- |
| Return a sequence          | `func (z *Zone) All() iter.Seq[*Zone]`        |
| Yield a value              | `if !yield(v) { return }`                     |
| Walk a tree                | A helper that returns `yield`'s bool          |
| A sequence that can fail   | `iter.Seq2[T, error]`, error last, documented |
| Loop over it               | `for v, err := range seq`, check `err` first  |
| Files, connections         | Open and `defer` inside the returned function |
| Locks                      | Copy, unlock, then return the copy            |
| Need the values twice      | Collect once                                  |
| Sorted keys of a map       | `slices.Sorted(maps.Keys(m))`                 |
| First ten that match       | An `if`, a counter, and a `break`             |
| Two sequences side by side | `next, stop := iter.Pull(b)`, `defer stop()`  |
| Small, and in memory       | Return a slice                                |
| Test an iterator           | Break after one value, and loop twice         |
| Test its caller            | A source that fails halfway                   |

## Self-check

1. An iterator ignores the result of `yield`. Why do all tests pass that read
   the sequence to the end, and what happens on the first `break`?
2. `ctx` is canceled between `archive.Shifts(ctx)` and the loop. Where does the
   error show up, and why not earlier?
3. You hand the `shifts` from `ShiftsThenErr` to another function. Why can't it
   notice a failure, and why could it with an `iter.Seq2[Shift, error]`?
4. A colleague opens the file before returning the iterator, and closes it with
   a `defer` inside the iterator. This works in every test. When does it leak?
5. What would change in the deadlock of the board if the loop body only printed
   the names? Would you leave the iterator as it is?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Write `Quarters(start, end time.Time) iter.Seq[time.Time]`, which
   yields every quarter of an hour from `start` up to `end`, without `end`.
2. **Easy.** Predict what this prints, in order. Then run it.

   ```go
   seq := func(yield func(int) bool) {
   	defer fmt.Println("A")
   	for i := range 3 {
   		if !yield(i) {
   			fmt.Println("B")
   			return
   		}
   	}
   	fmt.Println("C")
   }
   for i := range seq {
   	if i == 1 {
   		continue
   	}
   	fmt.Println(i)
   	if i == 2 {
   		break
   	}
   }
   fmt.Println("D")
   ```

3. **Easy.** Write `fields[T any]() []string`, which returns the names of the
   exported fields of a struct type, sorted. Use only `reflect` and `slices`.
4. **Medium.** This joins sequences. Collecting the result works, and stopping
   early may not. Explain when it panics, and repair it.

   ```go
   func Concat[T any](seqs ...iter.Seq[T]) iter.Seq[T] {
   	return func(yield func(T) bool) {
   		for _, seq := range seqs {
   			seq(yield)
   		}
   	}
   }
   ```

5. **Medium.** Somebody moves `cursor := ""` in `Shifts` one line up, out of the
   returned function. The archive holds 1,200 shifts. How many does the first
   full loop see, and how many does the second? What if the first loop breaks on
   page two?
6. **Medium.** Write a generic `Pages[T any]` that turns any paginated `fetch`
   function into an `iter.Seq2[T, error]`. After a bad release, the archive
   answers every request with the same cursor. Make sure your iterator notices.
7. **Medium.** Write `Batch[T any](seq iter.Seq[T], n int) iter.Seq[[]T]`, a
   `slices.Chunk` for sequences. It's tempting to reuse one slice for all
   batches. Show what `slices.Collect` then returns.
8. **Hard.** `Missing` works on sequences that can't fail. Write
   `MissingShifts(want, have iter.Seq2[Shift, error])`, where both run from the
   highest id to the lowest. Decide what happens when `have` breaks off after
   500 shifts, and write down what a version that ignores the error would tell
   Marit.

## Sources

[^go123]:
    The Go Authors, [_Go 1.23 Release Notes_](https://go.dev/doc/go1.23),
    sections "Changes to the language" and "Iterators", 2024.

[^rewrite]:
    The Go Authors,
    [`cmd/compile/internal/rangefunc/rewrite.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/compile/internal/rangefunc/rewrite.go),
    package comment, Go 1.27.5.

[^iter]:
    The Go Authors, [Package `iter`](https://pkg.go.dev/iter), Go 1.27
    documentation, sections "Naming Conventions", "Single-Use Iterators", and
    "Pulling Values".

[^spec-range]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#For_range),
    section "For statements with range clause", Go 1.27.

[^no-errors]:
    Russ Cox, [_iter: new package for iterators_](https://go.dev/issue/61897),
    Go issue 61897, 2023, section "Errors", and
    [_iter: add doc comment from proposal_](https://github.com/golang/go/commit/fe36ce669c1a452d2b0e81108a7e07674b50692a),
    the commit that left it out, 2024.

[^guidance]:
    Daniel Martí and others,
    [_iter: document general guidance for writing iterator APIs_](https://go.dev/issue/71901),
    Go issue 71901, opened in February 2025 and open on 30 December 2026.

[^survey]:
    Sean Liao,
    [comment on Go issue 71901](https://github.com/golang/go/issues/71901#issuecomment-4018047439),
    March 2026. The numbers are results of a code search, without forks and
    archived repositories.

[^tokens]:
    Alan Donovan, comment on
    [_proposal: bufio: add Scanner.Tokens iterator_](https://github.com/golang/go/issues/76802#issuecomment-3656468189),
    Go issue 76802, December 2025. The proposal was withdrawn in February 2026.

[^errf]:
    Jonathan Amsterdam,
    [experience report](https://github.com/golang/go/issues/65236#issuecomment-1953399166)
    on Go issue 65236, 2024.

[^coro]:
    The Go Authors,
    [`runtime/coro.go`](https://github.com/golang/go/blob/go1.27.5/src/runtime/coro.go),
    Go 1.27.5.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.

[^splitseq]:
    The Go Authors, [`strings.SplitSeq`](https://pkg.go.dev/strings#SplitSeq),
    Go 1.27 documentation.

[^py-glossary]:
    Python Software Foundation,
    [_Glossary_](https://docs.python.org/3/glossary.html#term-iterator), entry
    "iterator", Python 3 documentation.

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26),
    sections "Go command" and "reflect", 2026.

[^go127]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    section "Go command", entry "go fix", 2026.

[^modernize]:
    The Go Authors,
    [Package `modernize`](https://pkg.go.dev/golang.org/x/tools/go/analysis/passes/modernize),
    analyzers `stringsseq` and `slicesbackward`.

[^mdn-iterator]:
    MDN contributors,
    [_Iterator_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator),
    MDN Web Docs.

[^xiter]:
    Russ Cox,
    [comment on _proposal: x/exp/xiter: new package with iterator adapters_](https://github.com/golang/go/issues/61898#issuecomment-2877009539),
    Go issue 61898, May 2025.

[^targeted]:
    Austin Clements,
    [comment on the same proposal](https://github.com/golang/go/issues/61898#issuecomment-2899385258),
    May 2025.

[^xiter-code]:
    Russ Cox,
    [_proposal: x/exp/xiter: new package with iterator adapters_](https://go.dev/issue/61898),
    Go issue 61898, 2023, function `Limit`.

[^cooldown]:
    Sean Liao,
    [comment on a proposal for `Map`](https://github.com/golang/go/issues/76481#issuecomment-3587512369),
    Go issue 76481, November 2025.

[^py-howto]:
    A. M. Kuchling,
    [_Functional programming guide_](https://docs.python.org/3/howto/functional.html),
    section "Passing values into a generator", Python 3 documentation.

[^mdn-protocol]:
    MDN contributors,
    [_Iteration protocols_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Iteration_protocols),
    MDN Web Docs.

## Further reading

- Ian Lance Taylor,
  [_Range Over Function Types_](https://go.dev/blog/range-functions), The Go
  Blog, 2024. The introduction by one of the people who built it, with a set and
  a binary tree as examples.
- Russ Cox, [_Coroutines for Go_](https://research.swtch.com/coro), 2023. Why
  `iter.Pull` needed something cheaper than a goroutine and a channel.
- Julien Cretel,
  [_Pure vs. impure iterators in Go_](https://jub0bs.com/posts/2025-05-29-pure-vs-impure-iterators-in-go/), 2025.
  A careful look at what "single-use" ought to mean.
- The [discussion of `x/exp/xiter`](https://go.dev/issue/61898). Nearly two
  years of good arguments about functions that you can write in ten lines.
