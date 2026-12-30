---
title: Reflection, code generation, unsafe and cgo
summary:
  Four ways past the edge of ordinary Go, what each of them can see, what each
  one costs, and how to tell when you should turn back.
type: open
status: reviewed
tags: [go, reflection, code-generation, unsafe, cgo]
last-verified: 2026-12-30
chapter: 28
terms:
  reflection: "#a-program-that-reads-its-own-types"
  kind: "#a-program-that-reads-its-own-types"
  settable: "#changing-a-value-you-cant-name"
  reflect.TypeFor: "#a-program-that-reads-its-own-types"
  reflect.TypeAssert: "#changing-a-value-you-cant-name"
  go generate: "#let-the-toolchain-type-it"
  stringer: "#let-the-toolchain-type-it"
  go/types: "#a-generator-of-our-own"
  unsafe.Pointer: "#the-six-patterns"
  unsafe.String: "#the-string-that-changed-its-mind"
  linkname: "#the-six-patterns"
  cgo: "#the-city-sends-a-c-file"
  runtime.Pinner: "#whose-memory-is-it"
---

# Reflection, code generation, unsafe and cgo

## TL;DR

- Reflection reads types, fields, and tags while the program runs. It suits code
  that must work for structs it has never met, and it turns compile errors into
  errors at run time. Make such code complain about everything it doesn't
  understand.
- Reflection can't see constants or comments, because a type doesn't list them.
  A generator can. Let it write the smallest possible file, commit that file,
  and let a test fail when it's out of date.
- Try them in this order: a plain function, a type parameter, reflection, a
  generator.
- `unsafe` has six documented patterns, plus a few functions with rules of their
  own. Look for a safe way with the same speed first. There usually is one.
- cgo calls C. You pay for it with your cross-compiling and your tools more than
  with nanoseconds. For a small piece of C, write it again in Go and test it
  against the original.

## Forty-five seconds, still

On Thursday 12 November it rained all day, and at five in the afternoon Marit
came over with a wet phone in her hand. The couriers are her department. An
offer runs out after 45 seconds, she said, and nobody gets a glove off, a phone
out, and a decision made in 45 seconds. Could it be 90?

It could. Dispatch had been live for six days, and Ines, who had written most of
it, had made sure that such things were settings. She put
`DISPATCH_OFFER_TTL=90s` into the environment of the server, restarted it, and
told Marit that it was done.

On Monday Marit was back, with a notebook. Hamza, one of her couriers, had
missed eleven offers over the weekend. She had sat next to him for one of them,
with a stopwatch. Forty-five.

The variable was there. The process had it, the value was right, and there was
no error in any log. Here is what it was meant to fill:

```go
type Settings struct {
	Addr          string        `env:"DISPATCH_ADDR" default:"127.0.0.1:8080"`
	OfferCouriers int           `env:"DISPATCH_OFFER_COURIERS" default:"3"`
	OfferTTL      time.Duration `evn:"DISPATCH_OFFER_TTL" default:"45s"`
}
```

If you've seen it, you did better than Ines, who wrote it, and two people who
approved it. The last line says `evn`.

To the compiler a tag is just a string. `go vet` checks its form, and the form
is perfect. Staticcheck had nothing to say either. And the code that reads the
tags [did what it was told](./code/lessons/reflection/firsttry/firsttry.go):

```go
v := reflect.ValueOf(settings).Elem()
for i := range v.NumField() {
	field := v.Type().Field(i)
	text := getenv(field.Tag.Get("env"))
	if text == "" {
		text = field.Tag.Get("default")
	}
	if err := set(v.Field(i), text); err != nil {
		return fmt.Errorf("%s: %w", field.Name, err)
	}
}
```

For `OfferTTL` there's no `env` tag, so `Get` returns an empty string. There's
no variable whose name is empty, so `getenv` returns an empty string too. The
default steps in, as defaults do. Three small functions were polite to each
other, and a courier stood in the rain.

## A program that reads its own types

What Ines had written uses _reflection_: a program looks at its own types and
values while it runs. You've been using it since
[chapter 0](./premise-and-setup.md). `fmt.Println` takes anything and prints its
fields, and a JSON package fills a struct it was never compiled with.

It works because of the pair from [chapter 3](./structs-methods-interfaces.md).
An interface value holds a type and a value, and the package `reflect` takes
that pair apart. `reflect.TypeOf(x)` gives you a `reflect.Type`, and
`reflect.ValueOf(x)` a `reflect.Value`. If you have no value at hand, only a
type, write `reflect.TypeFor[Settings]()` (Go 1.22).

Since Go 1.26 you can range over the fields of a struct type.[^go126] This walks
through a repaired `Settings`, whose types have become a little pickier:

```go
t := reflect.TypeFor[Settings]()
for field := range t.Fields() {
	fmt.Printf("%-14s %-15s %-7s %q\n",
		field.Name, field.Type, field.Type.Kind(), field.Tag.Get("env"))
}
```

```text
Addr           netip.AddrPort  struct  "DISPATCH_ADDR"
OfferCouriers  int             int     "DISPATCH_OFFER_COURIERS"
OfferTTL       time.Duration   int64   "DISPATCH_OFFER_TTL"
LogLevel       slog.Level      int     "DISPATCH_LOG_LEVEL"
```

Compare the second column with the third. A program has any number of types. A
_kind_ is what a type is made of, and there are only 26 of those.
`time.Duration` is a type, and its kind is `int64`. Code that asks only for the
kind will take `90s` for a whole number and fail to parse it. So ask about the
types you know first, and fall back to the kind.

The last column is the tag. `Tag.Get` can't tell a tag that is empty from one
that is missing, and says so in its documentation. `Tag.Lookup` returns a second
result that can.[^reflect] Remember it for the default below.

### Changing a value you can't name

Reading is the easy half. This is what happens when you try to write:

```go
s := Settings{OfferCouriers: 3}

byValue := reflect.ValueOf(s).FieldByName("OfferCouriers")
byPointer := reflect.ValueOf(&s).Elem().FieldByName("OfferCouriers")
fmt.Println(byValue.CanSet(), byPointer.CanSet()) // false true

byPointer.SetInt(5)
fmt.Println(s.OfferCouriers) // 5
```

`ValueOf(s)` is a function call, and its argument is a copy. Setting a field in
there would change the copy, and nobody would ever see it. So `reflect` calls
that value not _settable_, and refuses. Hand over a pointer, follow it with
`Elem`, and you're working on the original. Fields that aren't exported are
never settable, whichever way you came.[^laws]

`reflect` refuses by panicking. These are three mistakes and what each one says:

```go
byValue.SetInt(5)
byPointer.SetString("five")
reflect.ValueOf(&s).Elem().FieldByName("OferTTL").SetInt(90)
```

```text
reflect: reflect.Value.SetInt using unaddressable value
reflect: call of reflect.Value.SetString on int Value
reflect: call of reflect.Value.SetInt on zero Value
```

The third is for readers who come from JavaScript or Python, where assigning to
a misspelled name creates a new property and carries on. Here `FieldByName`
returned an empty `Value`, and touching it was the panic. In ordinary Go, the
last two lines wouldn't compile. The first would, and it would quietly change a
copy, so there `reflect` is stricter than the language.

Now the function that turns text into a field:

```go
func set(v reflect.Value, text string) error {
	if u, ok := reflect.TypeAssert[encoding.TextUnmarshaler](v.Addr()); ok {
		return u.UnmarshalText([]byte(text))
	}
	if v.Type() == reflect.TypeFor[time.Duration]() {
		d, err := time.ParseDuration(text)
		v.SetInt(int64(d))
		return err
	}
	switch v.Kind() {
	case reflect.String:
		v.SetString(text)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		n, err := strconv.ParseInt(text, 10, v.Type().Bits())
		if err != nil {
			return err
		}
		v.SetInt(n)
	default:
		return fmt.Errorf("no way to read a %s", v.Type())
	}
	return nil
}
```

It asks the type first whether it can read itself. `netip.AddrPort` and
`slog.Level` both have an `UnmarshalText` method, so an address and a log level
are checked by the people who know the rules. `reflect.TypeAssert` (Go 1.25) is
the type assertion from chapter 3 for a `reflect.Value`. The older spelling,
`v.Interface().(time.Duration)`, has to pack the value into an interface first.
For a duration, that costs an allocation which `TypeAssert` avoids.[^go125]

`Bits` tells `ParseInt` how large the number may be. Leave it out, and `SetInt`
will put 300 into an `int8` without a word, as 44. The `default` case matters as
well. A `float64` nobody has thought of gets an error, and not a zero.

### Make it complain

Ines threw the loader out on that same Monday and read each setting by hand. Ten
days later that failed too, in a way of its own
([chapter 19](./command-line-and-config.md)). The version below was never in
Dispatch. We wrote it to see what a loader with tags needs before you can trust
it. It also has a log level, as an example of a type that can read itself. You
call it like this:

```go
settings, err := Load[Settings](os.Environ(), "DISPATCH_")
```

The type parameter is [chapter 5](./generics.md) at work. The caller names the
type and gets one back, instead of passing an `any` that had better be a
pointer. Inside, generics are of no further help, because a type parameter can't
be asked for its fields. From there on it's reflection:

```go
var settings T
var errs []error
known := map[string]bool{}
for field, v := range reflect.ValueOf(&settings).Elem().Fields() {
	name := field.Tag.Get("env")
	if name == "" || known[name] || !v.CanSet() {
		errs = append(errs, fmt.Errorf(
			"field %s: no env tag, one used twice, or not exported", field.Name))
		continue
	}
	known[name] = true
	text, ok := env[name], true
	if text == "" {
		text, ok = field.Tag.Lookup("default")
	}
	if !ok {
		errs = append(errs, fmt.Errorf("%s: is not set, and has no default", name))
		continue
	}
	if err := set(v, text); err != nil {
		errs = append(errs, fmt.Errorf("%s: %w", name, err))
	}
}
for _, name := range slices.Sorted(maps.Keys(env)) {
	if strings.HasPrefix(name, prefix) && !known[name] {
		errs = append(errs, fmt.Errorf("%s: is set, and nothing reads it", name))
	}
}
return settings, errors.Join(errs...)
```

`env` is a map with the whole environment, and `known` remembers which variables
belong to a field. Our first version had no `known`. Somebody copies a line,
forgets to change the name in the tag, and two fields want the same variable.
That version gave it to the first, and the second got its default in silence,
which is November again.

The default is read with `Lookup`. A setting may be empty on purpose, with
`default:""`, and one without that tag has to be set. At the end we go through
the environment. A variable that begins with `DISPATCH_` and belongs to no field
is probably a typo, either in the struct or on the server. Given November's
struct, and a number that isn't one, `Load` now reports everything it has
against them:

```text
DISPATCH_OFFER_COURIERS: strconv.ParseInt: parsing "many": invalid syntax
field OfferTTL: no env tag, one used twice, or not exported
DISPATCH_OFFER_TTL: is set, and nothing reads it
```

Either of the last two lines would have saved Marit the notebook. The third is
the more valuable one, since it also catches the day on which somebody types
`DISPATCH_OFER_TTL` into a deployment file. It has a price, and we'd pay it
ourselves. `dispatchctl` reads `DISPATCH_URL`, and in a shell where that is set,
the server would refuse to start. Give each program its own prefix, or a list of
names that belong to others. An exercise in chapter 19 has you add the same
check to settings that are read by hand. The complete loader is in
[`settings.go`](./code/lessons/reflection/settings.go).

Any code of yours that reads tags should be this fussy. The compiler can't do it
for you.

### What it costs

We wrote the same loader once more by hand, field by field, and measured both.
All times in this chapter are from an Apple M4 Pro with Go 1.27.5, on four
cores.

| What it does                    | Time   | Allocations |
| ------------------------------- | ------ | ----------- |
| Load four settings, by hand     | 210 ns | 3           |
| Load four settings, `reflect`   | 740 ns | 20          |
| Read a field, `s.OfferCouriers` | 1.6 ns | 0           |
| Read it with `v.Field(1)`       | 1.8 ns | 0           |
| Read it with `v.FieldByName(…)` | 22 ns  | 0           |

The first two rows say "three and a half times slower", which sounds bad until
you ask how often it happens. A program loads its settings once. After a million
restarts, reflection has cost you half a second. A package that does it for
every request is a different conversation. The last two rows show where to begin
there: looking up a field by its name is the slow part, so do it once and keep
the index.

So speed is no reason to avoid reflection at startup. Dispatch still reads its
settings by hand, in the package that came out of the second accident. There are
sixteen of them, and some rules don't fit in a tag. The database URL, for
example, has to be one of Postgres.

## Withdrawn

For one week in December, offers had a sixth state. They still lived in memory
then. A restaurant can take an order back while couriers are still thinking
about it, and we wanted to tell that apart from an offer that ran out. The
constant went in where it belongs, after `Open`. The linter complained that the
`switch` in `String` didn't mention it ([chapter 7](./packages-and-layout.md)),
so it was added there. Tests passed.

Ruben, who answers customers, tried the new filter for offers and typed
`withdrawn`. The program told him that no such state existed. Above that message
was a table with three offers in it, and the state of all three was "withdrawn".

He asked, politely, which of the two he should believe. The filter compared his
word with a list of all states, written out as a slice, and nobody had touched
the slice. `exhaustive` checks a `switch`. To a linter, a list with five of six
constants in it is simply a list.

Could the program make that list itself? Generics can't help, because a type
parameter knows nothing of constants. Reflection can't either. Look through the
methods of `reflect.Type` for one that lists the constants of a type, and you
won't find it. A constant is a name for the reader and the compiler. The
finished program contains the number 2 in various places. The name survives at
most in the debug information, where `reflect` doesn't look.

The names are in the source, so something has to read that.

### Let the toolchain type it

Go has a small convention for this. You leave a comment in a file, and the
command `go generate` runs what it says:

```go
//go:generate stringer -type=State -linecomment
//go:generate go run ../enumgen -type=State,Zone

// State says what became of an offer.
type State int

// The states of an offer. The zero value means that nobody set one.
const (
	Unknown   State = iota // unknown
	Open                   // open
	Withdrawn              // withdrawn
	Accepted               // accepted
	Declined               // declined
	Expired                // expired
)
```

`stringer` is a tool of the Go team. It writes the `String` method that we wrote
by hand in [chapter 3](./structs-methods-interfaces.md).[^stringer] With
`-linecomment` it prints the comment behind each constant, and without it the
constant's name. Those comments are then part of the program, so think before
you tidy them up. Install it with
`go install golang.org/x/tools/cmd/stringer@v0.54.0`, or better, pin it in
go.mod with the `tool` directive from
[chapter 12](./living-with-dependencies.md) and write `go tool stringer` here.

The second line runs a program of our own, which comes next. `-x` shows the
commands as they run:

```sh
$ go generate -x ./reflection/offer
stringer -type=State -linecomment
go run ../enumgen -type=State,Zone
```

There is nothing clever about `go generate`. It looks for lines that begin with
`//go:generate`, and runs each in the directory of its file, from top to bottom.
It knows no dependencies. Above all, nobody runs it for you: `go build` and
`go test` never do.[^gen-help] Put a space after the slashes, and it is an
ordinary comment that does nothing, silently.

Here is part of what `stringer` wrote into `state_string.go`:

```go
// Code generated by "stringer -type=State -linecomment"; DO NOT EDIT.

package offer

import "strconv"

func _() {
	// An "invalid array index" compiler error signifies that the constant
	// values have changed. ...
	var x [1]struct{}
	_ = x[Unknown-0]
	_ = x[Open-1]
	_ = x[Withdrawn-2]
	...
}

const _State_name = "unknownopenwithdrawnaccepteddeclinedexpired"
```

The function without a name is worth stealing. It indexes an array of length 1
with `Open-1`, which compiles only as long as `Open` is 1. If the constants move
and nobody runs the tool, the build stops. It has a gap. A new constant at the
end moves nothing, so the package still builds, and the new state prints as
`State(6)`. We tried.

### A generator of our own

Stringer writes `String`. We also want the list. A lazy generator is a good one,
so ours writes the list and nothing else, and this ordinary generic function
does the rest:

```go
// Parse returns the one of values that prints as text.
func Parse[T fmt.Stringer](text string, values []T) (T, error) {
	for _, v := range values {
		if v.String() == text {
			return v, nil
		}
	}
	var zero T
	return zero, fmt.Errorf("%q is none of %v", text, values)
}
```

You can test that function, step through it, and change it without running a
tool. Generated code is awkward in all three respects, so there should be little
of it.

Now for reading the source. The standard library has the parts of the compiler's
front end that we need. `go/parser` turns a file into a tree of syntax, whose
nodes are defined in `go/ast`. A first attempt would walk that tree and collect
the constants whose type is `State`. We printed what the tree knows about the
first three, namely the name, the type, and the number of values:

```text
Unknown State 1
Open <nil> 0
Withdrawn <nil> 0
```

`Open` has no type and no value. All that the file says about it is its name,
and the tree contains what the file says. That `Open` is a `State`, and that
`iota` makes it 1, follows from the rules of the language. The package that
knows those rules is `go/types`, the type checker.

So the generator parses the files, hands them to the type checker, and asks that
for the constants. This is the middle of
[`enumgen`](./code/lessons/reflection/enumgen/main.go), without the error
handling of `load`:

```go
found, err := build.ImportDir(dir, 0)
...
for _, name := range slices.Concat(found.GoFiles, found.CgoFiles) {
	if name == output {
		continue
	}
	path := filepath.Join(dir, name)
	f, err := parser.ParseFile(fset, path, nil, parser.SkipObjectResolution)
	...
	files = append(files, f)
}
// Errors are expected here: the package may call the functions that we are
// about to write.
conf := types.Config{
	Importer: importer.ForCompiler(fset, "source", nil),
	Error:    func(error) {},
}
pkg, _ := conf.Check(found.Name, fset, files, nil)
```

The first time it runs, the package doesn't compile, because somebody is already
calling `StateValues`, and `StateValues` is what we're here to write. A type
checker with an `Error` function carries on after a mistake and gives you what
it could work out.

That tolerance nearly cost us the point of the exercise. Our first version had
no `Importer`, so the type checker knew nothing of other packages. We gave it a
`type Limit int64` with these constants:

```go
const (
	Few  Limit = 1
	Many Limit = Limit(time.Second)
	Most Limit = Limit(time.Minute)
)
```

It wrote a list with `Few` and `Many`, and reported success. Without the package
`time`, both `Many` and `Most` had an unknown value, so the second looked like a
repetition of the first. Ruben's bug was back, from the tool that was meant to
end it. The importer reads the packages that ours imports, from their source.
What still can't be worked out is now an error.

A larger tool should use `golang.org/x/tools/go/packages`, which the
documentation of `go/parser` also recommends.[^parsedir]

Finding the constants is a loop over the names in the package:

```go
var found []*types.Const
for _, name := range pkg.Scope().Names() {
	c, ok := pkg.Scope().Lookup(name).(*types.Const)
	if !ok {
		continue
	}
	if c.Type() == types.Typ[types.Invalid] || c.Val().Kind() == constant.Unknown {
		return nil, fmt.Errorf("can't work out the constant %s", name)
	}
	t, ok := c.Type().(*types.Named)
	if ok && t.Obj().Name() == typeName && t.Obj().Pkg() == pkg {
		found = append(found, c)
	}
}
slices.SortFunc(found, func(a, b *types.Const) int {
	return cmp.Compare(a.Pos(), b.Pos())
})
```

The names come back in alphabetical order. We sort them by their position, since
the author of the block put them in an order for a reason. If two constants have
the same value, the generator keeps the first.

What's left is to write Go, for which a template will do:

```go
var file = template.Must(template.New("file").Parse(
	`// Code generated by enumgen; DO NOT EDIT.

package {{.Package}}
{{range .Enums}}
// {{.Name}}Values returns every {{.Name}}, in the order of the source.
func {{.Name}}Values() []{{.Name}} {
	return []{{.Name}}{
		{{- range .Constants}}
		{{.}},
		{{- end}}
	}
}
{{end}}`))
```

Use `text/template`, and not its sibling `html/template`, which would escape
your quotes for a browser. Don't fight the template over blank lines and tabs
either. Pass the result through `format.Source`, which is gofmt as a function.
It also refuses anything that isn't valid syntax, so a broken template fails
when you generate and not when somebody builds.

The whole program has some 150 lines, and out comes this:

```go
// Code generated by enumgen; DO NOT EDIT.

package offer

// StateValues returns every State, in the order of the source.
func StateValues() []State {
	return []State{
		Unknown,
		Open,
		Withdrawn,
		Accepted,
		Declined,
		Expired,
	}
}
...
```

It works for the zones of the city as well, whose constants are strings:

```go
state, err := Parse("withdrawn", StateValues())
fmt.Println(state, int(state), err) // withdrawn 2 <nil>

_, err = Parse("harbour", ZoneValues())
fmt.Println(err) // "harbour" is none of [north harbor old town]
```

Is it worth a program to keep one slice up to date? For one enum, no. Write the
slice by hand, end the constants with `numStates = iota`, and let a test compare
that with the length of the slice. It works as long as the values start at 0 and
have no gaps. `numStates` is a plain number and not a `State`, so `exhaustive`
won't ask for it in a `switch`.

We used the generator for less than a week. On Monday 14 December offers moved
into Postgres. There an offer is open, accepted, expired, or closed, and a
`CHECK` in the schema holds the list. "Withdrawn" went, and so did the filter.
We'd write a generator again when several types need such a list and no database
keeps it for us.

### Who reviews a file that nobody wrote

Commit generated files. Your colleagues can then build without your tools, and
so can everybody who imports your package, for whom nobody runs
`go generate`.[^gen-blog]

Keep the first line exactly in the form you saw. It is a convention with a fixed
pattern, from `// Code generated` to `DO NOT EDIT.` with the full stop, and it
has to come before the package clause.[^gen-help] Tools go by it. golangci-lint,
for example, leaves out the findings in files that carry it.[^golangci] On
GitHub, a line in `.gitattributes` folds them up in a pull request:[^linguist]

```text
*_gen.go    linguist-generated
*_string.go linguist-generated
```

In the review, read the change to the generator, then look at one or two of the
files it wrote. A generated file that changed in a pull request where its source
didn't is a question to ask. Somebody edited it by hand, or somebody has another
version of the tool.

That leaves the day on which a constant is added and nobody generates. A CI job
can run `go generate ./...` and then `git diff --exit-code`, which fails if a
committed file changed. We prefer a test, because it also fails on your own
machine:

```go
func TestUpToDate(t *testing.T) {
	want, err := generate("../offer", []string{"State", "Zone"})
	if err != nil {
		t.Fatal(err)
	}
	have, err := os.ReadFile(filepath.Join("../offer", output))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(have, want) {
		t.Errorf("%s is out of date: run go generate ./reflection/offer", output)
	}
}
```

We added a seventh state called `Paused` at the end, in a copy, and generated
nothing:

```text
--- FAIL: TestUpToDate (0.00s)
    main_test.go:49: values_gen.go is out of date:
        run go generate ./reflection/offer
```

The test covers `values_gen.go` and not the file that `stringer` wrote. If you
change a comment behind a constant, only the CI job will notice, so have both.

## Which of them, then

By now there are three ways to write code for many types. They differ in when
they look, and so in what they can see:

|                       | Generics           | Reflection          | A generator     |
| --------------------- | ------------------ | ------------------- | --------------- |
| Looks at              | Types, as compiled | Types, as it runs   | The source      |
| Sees fields and tags  | No                 | Yes                 | Yes             |
| Sees constants        | No                 | No                  | Yes             |
| Sees comments         | No                 | No                  | Yes             |
| A mistake shows up as | A compile error    | An error or a panic | A stopped build |

```mermaid
flowchart LR
  accTitle: Choosing between generics, reflection, and generation
  accDescr: For one type, write a plain function. For several types, if constants or comments matter, write a generator. If fields or tags matter, use reflection. Otherwise use a type parameter.
  A{"More than<br/>one type?"} -- yes --> B{"Constants or<br/>comments?"}
  A -- no --> P["Plain function"]
  B -- yes --> E["Generator"]
  B -- no --> D{"Fields or<br/>tags?"}
  D -- yes --> R["Reflection"]
  D -- no --> G["Type parameter"]
```

_Figure: A generator is for what only the source knows. The rest can be done
without one._

The code of this chapter ends in three different boxes. `enumgen` serves `State`
and `Zone` and needs their constants, so it had to be a generator. `Load` takes
any struct and needs its tags, but no constants, so reflection will do. `Parse`
asks only that each value can print itself, and for that a type parameter is
enough.

There is a second reason to generate, which the figure leaves out: speed. A
generator can write out the code for each struct, and it will run like the code
you'd have written yourself. Wait for a profile that shows you the reflection
([chapter 27](./profiling-and-performance.md)). And measure against the current
package, not the one from the blog post.

If the choice is close, look at the person who comes after you. A type parameter
can be read in place. Reflection has to be run in your head. With a generator,
they have to know that it exists, and why their edit was gone the next morning.

## The string that changed its mind

On Tuesday 3 November, three days before we went live, four couriers tried out
the phones. Each phone sent its position about once a second for fifty minutes,
and the test server wrote the courier's name into a file, one name per line.
Afterward we wanted to know whose phone had been silent. Kofi, Ines's colleague
on the backend, wrote the program that counts the 12,000 lines:

```go
counts := map[string]int{}
lines := bufio.NewScanner(r)
for lines.Scan() {
	counts[string(lines.Bytes())]++
}
```

That makes 12,004 allocations, about one for each line, because `string(b)`
copies the bytes, and the copy goes into the map as a key. All that for four
names.

The package `unsafe` has a way around the copy. `unsafe.String` (Go 1.20) takes
a pointer to some bytes and a length, and calls them a string:

```go
b := lines.Bytes()
counts[unsafe.String(unsafe.SliceData(b), len(b))]++
```

Kofi tried it on a branch, and it went down to 11 allocations. His test, with
four lines, passed:

```text
map[Hamza:1 Joost:1 Lotte:1 Wim:1]
```

He is a suspicious person, so he also ran it on the real file:

```sh
$ go test -v -run Clever ./reflection/tally
...
    tally_test.go:43: 50 couriers: ["Ham" "Hamza" "Joo" "Joost" "Lot" "Lotte"
"Wim" "a\nH" "a\nHam" "a\nW" "e\nJoo" "e\nLot" "e\nW" "e\nWim" "m\nJoo" ...
```

Four couriers went in. Fifty came out, some with half a name, some with a line
break in the middle. (Your list may differ by one or two.) The test prints each
name once. In the map, "Hamza" is there several times, which a map isn't
supposed to be able to do.

A string can't change. Everything in Go relies on that, and a map does so more
than most, because it files each key under a hash of its contents. But these
strings are windows onto the scanner's buffer. When the buffer is empty, the
scanner fills it again, and every key that points into it now says something
else:

```text A map key that points into a buffer, before and after the buffer is refilled
 the buffer, filled for the first time
 ┌─────────┬─────────┬───────┬─────────┬─────┐
 │ Lotte\n │ Hamza\n │ Wim\n │ Joost\n │ ... │
 └─────────┴─────────┴───────┴─────────┴─────┘
   ↑ the key "Lotte" is 5 bytes from here

 the same buffer, filled again
 ┌───────┬─────────┬─────────┬─────────┬─────┐
 │ Wim\n │ Hamza\n │ Lotte\n │ Joost\n │ ... │
 └───────┴─────────┴─────────┴─────────┴─────┘
   ↑ the same key is 5 bytes from here,
     and reads "Wim\nH"
```

_Figure: Nobody assigned to the key. The bytes under it were replaced._

This is also how a name gets into the map twice. The third line of the new
buffer is "Lotte" again. The map looks where "Lotte" belongs, and the key it
filed there now reads "Wim\nH". That's no match, so it adds a second key and
starts counting from one. A later refill can make two such keys read the same.

The test had four lines, and the buffer holds 4,096 bytes, so it was never
filled a second time.

The documentation says what we did wrong. The bytes handed to `unsafe.String`
must not be modified for as long as the string exists.[^unsafe] That's a rule
you can keep, and `strings.Builder` does. Its `String` method is
[this very line](https://github.com/golang/go/blob/go1.27.5/src/strings/builder.go#L47),
and it's allowed there, since a builder only ever adds bytes behind the ones it
gave away.[^builder] `bufio.Scanner`, on the other hand, warns that its bytes
may be overwritten by the next `Scan`.

There is a safe way to get rid of the copies. When you look something up with
`m[string(b)]`, the compiler sees that the string is needed only for a moment,
and doesn't make one.[^compopt] Only storing a key needs a real string:

```go
n := counts[string(lines.Bytes())]
if n == nil {
	n = new(int)
	counts[lines.Text()] = n
}
*n++
```

Here `counts` is a `map[string]*int`, and each name is copied once. Now all
three versions on the 12,000 lines:

| Version            | Time   | Allocations | Correct |
| ------------------ | ------ | ----------- | ------- |
| Plain              | 240 µs | 12,004      | Yes     |
| `unsafe.String`    | 322 µs | 11          | No      |
| Look up, then copy | 229 µs | 12          | Yes     |

Look at the time of the first row against the third. We got rid of 11,992
allocations and won next to nothing. They were tiny, and the allocator is good
at tiny. The unsafe version is the slowest of the three, and it's wrong.

So use `unsafe.String` when you own the bytes and can say why they'll never
change again. And have a profile that shows the copy. We have found no such
place in Dispatch. The counting is gone as well. Positions are rows in Postgres
now, and `count` with `GROUP BY` does it there.

### An address is only a number

The older half of the package is about pointers. `unsafe.Pointer` can be turned
into a pointer to any type, and into a `uintptr`, which is an integer large
enough for an address. That second step is where most of the accidents happen:

```go
p := position{Lat: 52.0913, Lng: 5.1216}
addr := uintptr(unsafe.Pointer(&p)) + unsafe.Offsetof(p.Lng)

deep(1000) // the stack grows, so it moves to a larger place

p.Lng = 5.1300
stale := *(*float64)(unsafe.Pointer(addr))
fresh := *(*float64)(unsafe.Add(unsafe.Pointer(&p), unsafe.Offsetof(p.Lng)))
fmt.Println(stale, fresh)
```

```text
5.1216 5.13
```

Both read the longitude of `p`. One of them reads it from where `p` used to
live. A goroutine starts with a small stack, and when that is full, the runtime
copies it to a bigger one ([chapter 26](./inside-go.md)). It corrects all
pointers into the old stack on the way. `addr` isn't a pointer, though. It's an
integer that happens to look like an address, and nobody corrects integers. In a
real program, by then the old memory may belong to someone else.

The line with `fresh` does the same arithmetic in one expression, which is
allowed. `go vet` sees the difference:

```sh
$ go vet -tags broken ./reflection/moved
reflection/moved/main.go:21:23: possible misuse of unsafe.Pointer
```

The compiler can also add checks at run time, called `checkptr`, and `-race`
turns them on.[^checkptr] They look for misaligned pointers and for arithmetic
that leaves its object. Our program passes them and prints the same two numbers.
The documentation puts it plainly: silence from `go vet` is no guarantee that
the code is valid.[^unsafe]

### The six patterns

The package documentation lists what you may do with an `unsafe.Pointer`, and
adds that code outside the list is likely to be invalid, now or later.[^unsafe]
If your code uses `unsafe`, you should be able to say the number:

| Pattern                                                             | Where you meet it                        |
| ------------------------------------------------------------------- | ---------------------------------------- |
| 1. `*T1` to `*T2`, if `T2` has the same layout and isn't larger     | Handing Go structs to C, further down    |
| 2. A pointer to a `uintptr`, and never back                         | Printing an address                      |
| 3. There and back with arithmetic, in one expression                | `fresh` above, as `unsafe.Add` (Go 1.17) |
| 4. A `uintptr` in the arguments of `syscall.Syscall`                | Wrappers around system calls             |
| 5. The result of `Value.Pointer` or `UnsafeAddr`, converted at once | go-cmp, to read unexported fields        |
| 6. `reflect.SliceHeader` and `StringHeader`                         | Old code                                 |

Pattern 6 is history. Those two types are deprecated since Go 1.21, in favor of
`unsafe.Slice`, `SliceData`, `String`, and `StringData`.[^go121] For pattern 3,
Go 1.27 taught `go fix` to replace the old arithmetic:[^go127]

```text
$ go fix -tags broken -diff ./reflection/moved
...
-	return *(*float64)(unsafe.Pointer(uintptr(unsafe.Pointer(p)) +
		unsafe.Offsetof(p.Lng)))
+	return *(*float64)(unsafe.Add(unsafe.Pointer(p), unsafe.Offsetof(p.Lng)))
```

`unsafe.Slice(p, n)` (Go 1.17) makes a slice from a pointer and a length, for
example over an array that C allocated. The slice is good until C frees the
array.

Pattern 5 is how go-cmp reads a field that `reflect` won't hand out, if you ask
it to with `AllowUnexported`.[^gocmp] In a test, that's fine. Don't do it in a
program, where the author may change that field at any time.

Three members of the package are harmless. `unsafe.Sizeof`, `Offsetof`, and
`Alignof` only ask how a type is laid out, and for most types the answer is a
constant that the compiler fills in. The sizes in chapter 26 come from `Sizeof`,
and you'll see it stop a build in a moment.

There is one more way through the wall, `//go:linkname`, which binds a function
of yours to a private one in another package. Since Go 1.23 the linker refuses
new references of that kind to the insides of the standard library, unless the
library has marked them as allowed.[^go123]

## The city sends a C file

Early in January somebody at the city told Leyla, our product manager, that the
list of closed streets is public. Couriers had been finding them by riding into
them. The list gives places in meters east and north of the town hall. To turn
those into degrees, the city publishes a function, in C:

```c
typedef struct { double east, north; } grid_point;
typedef struct { double lat, lng; } degree_point;

// Converts n points. Returns 0, or -1 with errno set to EDOM and nothing
// promised about out, if a point is more than 20 km away.
int grid_to_degrees(const grid_point *in, degree_point *out, int n);
```

Go can call it. The tool for that is _cgo_, and it runs by itself when a file
imports the package `"C"`. The comment directly above the import is C code, and
`.c` files in the same directory are compiled along with it:

```go
/*
#cgo noescape grid_to_degrees
#cgo nocallback grid_to_degrees
#include "citygrid.h"
*/
import "C"

// One converts a single point.
func One(p grid.Point) (grid.Position, error) {
	in := C.grid_point{east: C.double(p.East), north: C.double(p.North)}
	var out C.degree_point
	if ret, err := C.grid_to_degrees(&in, &out, 1); ret != 0 {
		return grid.Position{}, fmt.Errorf("converting %v: %w", p, err)
	}
	return grid.Position{Lat: float64(out.lat), Lng: float64(out.lng)}, nil
}
```

`C.double` and `float64` are two types, so you convert each number. A C function
can be called with two results, and then the second is `errno` as a Go error.
Look at the first one before you believe it. C code may succeed and leave an old
`errno` behind.[^cgo] A small function of ours returned 0 for success after
something inside it had failed harmlessly, and Go gave us both:

```text
0 inappropriate ioctl for device
```

When the call has failed, `errors.Is(err, syscall.EDOM)` works as with any other
error. The comment must touch the import. Put an empty line between them, and
cgo ignores what you wrote.

### What a crossing costs

A file has a thousand points, and `One` crosses from Go to C and back for each.
C needs a stack of its own kind, because it knows nothing of stacks that
grow,[^cheney] and the way there and back takes longer than the arithmetic. We
can cross once and take everybody along:

```go
// These lines don't compile unless the Go and the C structs have one size.
var (
	_ = [1]struct{}{}[unsafe.Sizeof(grid.Point{})-C.sizeof_grid_point]
	_ = [1]struct{}{}[unsafe.Sizeof(grid.Position{})-C.sizeof_degree_point]
)

// All converts many points with one call. C counts them in an int, so there may
// be at most two billion.
func All(points []grid.Point) ([]grid.Position, error) {
	if len(points) == 0 {
		return nil, nil
	}
	out := make([]grid.Position, len(points))
	ret, err := C.grid_to_degrees(
		(*C.grid_point)(unsafe.Pointer(&points[0])),
		(*C.degree_point)(unsafe.Pointer(&out[0])),
		C.int(len(points)))
	if ret != 0 {
		return nil, fmt.Errorf("converting %d points: %w", len(points), err)
	}
	return out, nil
}
```

The two conversions are pattern 1. A `grid.Point` is two floats, a
`C.grid_point` is two doubles, and the memory looks the same. The block above
the function is Stringer's trick. If somebody adds a field to one struct and not
to the other, the build stops. It won't notice two fields that swap places, so a
test compares `All` with `One`.

| A thousand points      | Time   | Allocations |
| ---------------------- | ------ | ----------- |
| 1,000 calls to C       | 21 µs  | 0           |
| 1 call to C            | 1.4 µs | 1           |
| The same formula in Go | 1.0 µs | 0           |

One crossing takes about 20 nanoseconds. Go 1.26 made that some 30 percent
cheaper than it was,[^go126] and for a call that then works for a millisecond,
you can forget it. For a function that adds up two numbers, it's most of the
time.

The two `#cgo` lines (Go 1.24) promise that this function keeps no pointer and
never calls back into Go.[^go124] Without them we measured 28 µs and 2,000
allocations in the first row. If the second promise is false, the program
panics. If the first is, it may corrupt its memory.[^cgo]

### Whose memory is it

C and Go disagree about who cleans up. These are the rules between them,
shortened from the documentation of cgo:[^cgo]

- Go may pass a pointer to Go memory. For the duration of the call, that memory
  stays where it is.
- C may not keep the pointer after the call, unless the memory is pinned for
  that long.
- The memory may not itself contain pointers to other Go memory, unless you have
  pinned that.
- What C allocated, you free. `C.CString` allocates in C.

The third rule surprises people, because it depends on what is inside a struct.
Here is a C struct that holds a pointer to a list of distances, and we point it
at [a Go slice](./code/lessons/reflection/citygrid/route/main.go):

```go
legs := []float64{300, 1900, 250}
r := &C.route{legs: (*C.double)(unsafe.Pointer(&legs[0])), n: C.int(len(legs))}
fmt.Println(C.length(r))
```

```text
panic: runtime error: argument of cgo function has Go pointer to unpinned
Go pointer
```

This panic is a favor. The runtime does some cheap checks at each call, though
not every violation shows up in them. A `runtime.Pinner` (Go 1.21) tells the
garbage collector to leave an object alone until you say otherwise:

```go
var pinner runtime.Pinner
defer pinner.Unpin()
pinner.Pin(&legs[0])
```

With that in front of the call, it prints 2450. The conversion is pattern 1
again, from a `float64` to a `C.double`.

### It builds on this machine

Our servers run Linux, and we work on Macs. That has been a matter of one
variable since [chapter 0](./premise-and-setup.md):

```text
$ GOOS=linux go build ./reflection/citygrid
package example.com/lessons/reflection/citygrid: build constraints exclude all
Go files in ...
```

When you build for another system, cgo is off unless you turn it on, and a file
that imports `"C"` counts as not there.[^cgo] So we turn it on:

```text
$ GOOS=linux CGO_ENABLED=1 go build ./reflection/citygrid
# runtime/cgo
gcc_clearenv.c:16:2: error: implicit declaration of function 'clearenv' ...
```

Go can build for Linux on a Mac, and the C compiler that came with the Mac
can't. You need one that can, and you name it in the variable `CC`. `zig cc` was
designed with cross-compiling in mind.[^zig] The simpler way is to build on the
system you build for.

The C compiler is one item on the bill. Each colleague needs it too, and so does
the CI image. Your program may now need C libraries on the machine it runs on,
which is why [chapter 29](./building-shipping-running.md) builds with
`CGO_ENABLED=0`. A bug in the C code can take the whole process down, and Go's
race detector and profiler don't look inside.[^cheney]

> [!NOTE]
> Go 1.28: an experiment, `GOEXPERIMENT=cgobindings`, is expected to let a
> package call a C library that is already compiled, without a C compiler for
> the build.[^go128] It doesn't cover our case, in which the C comes as source,
> and its details may still change.

### Four ways around it

**Write it again in Go.** The city's function has twelve lines, and in Go it's
this:

```go
// Degrees converts one point.
func (p Point) Degrees() (Position, error) {
	if !(p.East > -20000 && p.East < 20000 && p.North > -20000 && p.North < 20000) {
		return Position{}, ErrFar
	}
	return Position{Lat: 52.0907 + p.North/111195, Lng: 5.1214 + p.East/68317}, nil
}
```

The condition looks upside down, and is so on purpose. Except for `!=`, every
comparison with NaN is false, so written like this, a NaN is refused. The C code
does the same, and we'd have missed it without reading that code.

Keep the C as a witness. Our
[test](./code/lessons/reflection/citygrid/citygrid_test.go) converts 10,000
points with both and compares them. It lives in the package with the C code, so
on a machine without a C compiler, that one package is skipped and everything
else builds. If you try to import `"C"` in the test file itself, you'll be told
that `use of cgo in test` is `not supported`. Call a wrapper, as we do.

The other three ways, with what we'd reach for in December 2026:

| Way                               | Example                                            |
| --------------------------------- | -------------------------------------------------- |
| Take a port that somebody made    | `modernc.org/sqlite` v1.64.0[^modernc]             |
| Run the C apart from your program | `os/exec`, or `wazero` v1.12.0[^wazero]            |
| Load a shared library without cgo | `purego` v0.11.3, which calls itself beta[^purego] |

SQLite is the usual case for the first. `github.com/mattn/go-sqlite3` (v1.14.55)
wraps the C with cgo,[^mattn] and `modernc.org/sqlite` is the same database
without it. We'd start with the port. `wazero` runs C that was compiled to
WebAssembly, and is itself written in Go. With `purego` you get your
cross-compiling back, and the rules about memory remain.

Take cgo itself when the library is large, the calls are few and long, and you
build on the system you ship to. Put it into one small package, which nobody
else needs in order to compile.

The port is written, and the C stays behind as its witness. Showing the closed
streets to couriers is on Leyla's list for February. Wim Dekker, who rides for
us, isn't waiting for it. He has sent her photographs of three holes so far, one
of them taken from inside.

## Cheat sheet

| You want to                           | Write                                                     |
| ------------------------------------- | --------------------------------------------------------- |
| Reflect on a type                     | `reflect.TypeFor[T]()` (Go 1.22)                          |
| Walk the fields of a value            | `for f, v := range value.Fields()` (Go 1.26)              |
| Know if a tag is there                | `f.Tag.Lookup("env")`                                     |
| Change something                      | `reflect.ValueOf(&x).Elem()`, then check `CanSet()`       |
| Get a typed value back                | `reflect.TypeAssert`, with the type in brackets (Go 1.25) |
| Run a generator                       | `//go:generate cmd args`, then `go generate ./...`        |
| Mark a generated file                 | `// Code generated by X; DO NOT EDIT.`                    |
| Read constants from source            | `go/parser`, then `go/types`                              |
| Get a `String` method for an enum     | `stringer -type=State`                                    |
| Look up bytes in a map without a copy | `m[string(b)]`                                            |
| Move a pointer                        | `unsafe.Add(p, n)`, never through a `uintptr` variable    |
| Stop the build when a size changes    | `var _ = [1]struct{}{}[unsafe.Sizeof(x)-16]`              |
| Free a C string                       | `defer C.free(unsafe.Pointer(s))`                         |
| Build without any C                   | `CGO_ENABLED=0 go build`                                  |

## Self-check

1. In November, `Tag.Get`, `getenv`, and the default all worked as documented.
   Which one line of the loader would you change first, and what would it have
   printed on that Thursday?
2. `s` is a `Settings`, and field 1 is `OfferCouriers`. Why does
   `reflect.ValueOf(s).Field(1).SetInt(5)` panic, although you could change `s`
   yourself on the next line?
3. A colleague proposes to list all constants of a type with reflection. What do
   you tell them, and why does `go/ast` alone not solve it either?
4. `stringer`'s nameless function didn't notice a new constant at the end. Why
   not, and what does notice?
5. Kofi's test of `unsafe.String` passed. What would a test need in order to
   fail?
6. A C function takes 2 milliseconds and is called ten times a second. Is the
   cost of the crossing an argument against cgo here? What is?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Predict type and kind of `time.Second`, `offer.OldTown`,
   `offer.Open`, `&settings{}`, and `[]offer.State{}`. Then print them.
2. **Easy.** Add a state `Paused` between `Open` and `Withdrawn`, and build
   before you generate. Read the errors. Then put it at the end instead, and
   compare.
3. **Easy.** Somebody added this line and says that `go generate` succeeds.
   `state_string.go` never appears. Repair it, and say why there was no error.

   ```go
   // go:generate stringer -type=State -linecomment
   ```

4. **Medium.** This should mask secrets before a struct is logged. It panics
   when you pass a struct, and with a different message when you pass a pointer.
   Repair it so that the caller gets a masked copy and the original stays as it
   was.

   ```go
   func redact(v any) {
   	for field, value := range reflect.ValueOf(v).Fields() {
   		if field.Tag.Get("secret") == "true" {
   			value.SetString("[redacted]")
   		}
   	}
   }
   ```

5. **Medium.** With forty settings, one flat struct gets long. Let `Load` accept
   a struct inside the struct, such as
   `Offer struct{ Couriers int; TTL time.Duration }` with tags on the inner
   fields. `netip.AddrPort` is a struct too, and must still work. So must every
   complaint, also for a name that is used once outside and once inside.
6. **Medium.** A program calls this once for each label it prints, and grows all
   day. The garbage collector is innocent. Find the leak and close it.

   ```go
   func Width(name string) int {
   	return int(C.width(C.CString(name)))
   }
   ```

7. **Medium.** Let `enumgen` also write `UnmarshalText` and `MarshalText`, so
   that JSON refuses a state that doesn't exist, in both directions. Write as
   little in the template as you can.
8. **Hard.** Operations wants an example file with all settings, their defaults,
   and what they mean. The meaning is in the comments above the fields. Write a
   generator for it, and explain why `Load` couldn't print this file.

## Sources

[^reflect]:
    The Go Authors, [_reflect_](https://pkg.go.dev/reflect@go1.27.5), Go 1.27.5
    documentation, `StructTag`.

[^laws]:
    Rob Pike,
    [_The Laws of Reflection_](https://go.dev/blog/laws-of-reflection), The Go
    Blog, 2011.

[^go125]:
    The Go Authors, [_Go 1.25 Release Notes_](https://go.dev/doc/go1.25),
    section "reflect", 2025.

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26),
    sections "reflect" and "Faster cgo calls", 2026.

[^stringer]:
    The Go Authors,
    [_stringer_](https://pkg.go.dev/golang.org/x/tools/cmd/stringer),
    golang.org/x/tools v0.54.0, December 2026.

[^gen-help]:
    The Go Authors,
    [_go command_](https://pkg.go.dev/cmd/go@go1.27.5#hdr-Generate_Go_files_by_processing_source),
    section "Generate Go files by processing source", Go 1.27.5.

[^gen-blog]:
    Rob Pike, [_Generating code_](https://go.dev/blog/generate), The Go
    Blog, 2014.

[^parsedir]:
    The Go Authors,
    [_go/parser_](https://pkg.go.dev/go/parser@go1.27.5#ParseDir), Go 1.27.5
    documentation, `ParseDir`.

[^golangci]:
    golangci-lint,
    [_Configuration File_](https://golangci-lint.run/docs/configuration/file/),
    `linters.exclusions.generated`, read on 30 December 2026.

[^linguist]:
    GitHub,
    [_Customizing how changed files appear on GitHub_](https://docs.github.com/en/repositories/working-with-files/managing-files/customizing-how-changed-files-appear-on-github),
    read on 30 December 2026.

[^unsafe]:
    The Go Authors, [_unsafe_](https://pkg.go.dev/unsafe@go1.27.5), Go 1.27.5
    documentation, `Pointer` and `String`.

[^builder]:
    The Go Authors,
    [`strings/builder.go`](https://github.com/golang/go/blob/go1.27.5/src/strings/builder.go),
    Go 1.27.5.

[^compopt]:
    The Go Authors,
    [_Compiler And Runtime Optimizations_](https://go.dev/wiki/CompilerOptimizations),
    Go Wiki, section "Map lookup by []byte".

[^checkptr]:
    The Go Authors, [_Go 1.14 Release Notes_](https://go.dev/doc/go1.14),
    section "Compiler", 2020.

[^go121]:
    The Go Authors, [_Go 1.21 Release Notes_](https://go.dev/doc/go1.21),
    section "reflect", 2023.

[^go127]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    section "go fix", 2026.

[^gocmp]:
    Google,
    [`cmp/export.go`](https://github.com/google/go-cmp/blob/v0.7.0/cmp/export.go),
    go-cmp v0.7.0.

[^go123]:
    The Go Authors, [_Go 1.23 Release Notes_](https://go.dev/doc/go1.23),
    section "Linker", 2024. Uses that were already common in open source keep
    working.

[^cgo]:
    The Go Authors, [_cgo command_](https://pkg.go.dev/cmd/cgo@go1.27.5), Go
    1.27.5 documentation, sections "Using cgo with the go command", "Go
    references to C", "Passing pointers", and "Optimizing calls of C code".

[^cheney]:
    Dave Cheney,
    [_cgo is not Go_](https://dave.cheney.net/2016/01/18/cgo-is-not-go), 2016.

[^go124]:
    The Go Authors, [_Go 1.24 Release Notes_](https://go.dev/doc/go1.24),
    section "Cgo", 2025.

[^zig]:
    Andrew Kelley,
    [_zig cc: a Powerful Drop-In Replacement for GCC/Clang_](https://andrewkelley.me/post/zig-cc-powerful-drop-in-replacement-gcc-clang.html), 2020.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28),
    section "Cgo", read on 30 December 2026.

[^mattn]:
    Yasuhiro Matsumoto,
    [_go-sqlite3_](https://pkg.go.dev/github.com/mattn/go-sqlite3), v1.14.55, 13
    December 2026.

[^modernc]:
    [_modernc.org/sqlite_](https://pkg.go.dev/modernc.org/sqlite), v1.64.0, 1
    December 2026.

[^wazero]:
    Tetrate, [_wazero_](https://pkg.go.dev/github.com/tetratelabs/wazero),
    v1.12.0, 28 May 2026.

[^purego]:
    Ebitengine, [_purego_](https://pkg.go.dev/github.com/ebitengine/purego),
    v0.11.3, 1 November 2026.

## Further reading

- Rob Pike's _The Laws of Reflection_, cited above. The third law is about
  setting values, and explains the word "settable" more patiently than we did.
- The
  [source of `stringer`](https://github.com/golang/tools/blob/v0.54.0/cmd/stringer/stringer.go).
  It is the next generator to read after ours, and it handles cases that ours
  ignores, such as build tags and types declared in tests.
- The documentation of
  [`unsafe.Pointer`](https://pkg.go.dev/unsafe@go1.27.5#Pointer), with all six
  patterns, and invalid code beside four of them. Read it once before you use
  the package, and again after.
- Dave Cheney's _cgo is not Go_, cited above. Its Go versions are those of 2016.
  The argument about tools and builds hasn't aged.
- The [Go proverbs](https://go-proverbs.github.io/), from a talk by Rob Pike.
  Four of the nineteen are warnings about this chapter.
