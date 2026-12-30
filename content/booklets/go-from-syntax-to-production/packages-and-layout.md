---
title: Packages and project layout
summary:
  How to name and cut Go packages, break an import cycle, avoid init, lay out a
  service, and let go vet, staticcheck, golangci-lint and go fix check the rest.
type: open
status: reviewed
tags: [go, architecture, tooling]
last-verified: 2026-12-30
chapter: 7
terms:
  package: "#a-name-that-says-what-is-inside"
  exported name: "#a-name-that-says-what-is-inside"
  import cycle: "#three-ways-out-of-a-cycle"
  init function: "#code-that-runs-before-main"
  internal: "#one-module-one-folder-three-programs"
  cmd directory: "#one-module-one-folder-three-programs"
  build constraint: "#the-file-that-wasnt-there"
  doc comment: "#comments-that-somebody-will-print"
  goimports: "#what-goes-where-in-a-file"
  gofumpt: "#what-goes-where-in-a-file"
  go vet: "#hamza-gets-everything-again"
  staticcheck: "#hamza-gets-everything-again"
  golangci-lint: "#one-command-for-many-linters"
  go fix: "#let-go-fix-do-the-dull-part"
---

# Packages and project layout

## TL;DR

- Name a package after what it knows, such as `geo` or `offers`. A package
  called `utils` gives no reason to keep anything out, so in the end everything
  imports it and it imports everything.
- Go refuses import cycles. Move the function to the type it talks about, or
  pull the shared part out into a small package. If neither works, let one side
  declare an interface.
- Keep `init` functions and mutable package variables out of your code. They run
  before `main`, in every program and every test that imports the package.
- Start with one module, `cmd/` for the programs, and as few packages under
  `internal/` as you can stand. Split when a part has a name and its own users.
- Run `go vet` and golangci-lint on every change, and `go fix` after every
  upgrade of Go. Then read the code anyway.

## A package called utils

Ruben answers the phones in customer support. At ten to five on a Thursday he
asked for one line of text. When a customer calls about a late order, he'd like
to read out which courier has the offer, and how far away that courier is.

Kofi, who came to the backend team from TypeScript, told him ten minutes. All
the pieces were there. The `offers` package had the offer. The `utils` package
had the function that measures distances, along with everything else that had
once needed a home. Kofi added four lines to it:

```go
// DescribeOffer returns the line that support reads out on the phone.
func DescribeOffer(o offers.Offer) string {
	return fmt.Sprintf("order %d, offered to %s, %d m away",
		o.Order, o.Courier, o.Meters)
}
```

Then he built it. We've shortened the paths:

```sh
$ go build -tags broken,cycle ./layout/before/...
package example.com/lessons/layout/before/cmd/dispatchctl
	imports .../before/utils from main.go
	imports .../before/offers from describe.go
	imports .../before/utils from offers.go: import cycle not allowed
```

Read it from the top, one arrow per line. The program imports `utils`. The new
file, `describe.go`, makes `utils` import `offers`. And `offers.go` has imported
`utils` since its first day, because an offer needs a distance. The last line
arrives at a package that is already on the list.

```mermaid
flowchart LR
  accTitle: The import cycle between utils and offers
  accDescr: dispatchctl imports utils. The utils package imports offers for DescribeOffer, and offers imports utils for Meters, so the two import each other.
  C[dispatchctl] --> U[utils]
  U -->|DescribeOffer| O[offers]
  O -->|Meters| U
```

_Figure: Each arrow was reasonable on the day somebody added it, and the two
between `utils` and `offers` can't both exist._

At six there was a second package, called `utils2`, with a copy of the distance
function in it. Ines was standing behind him by then. She has been on this
backend for years, and she has deleted a `utils2` before.

If you write TypeScript, the refusal looks petty. Node's `require` copes with a
cycle by handing one module an unfinished copy of the other's exports.[^node]
Most days that works. On the day it doesn't, a function is `undefined`, and it
depends on which file was loaded first. Go's specification makes a cycle
illegal, directly or through other packages.[^spec-import] You get the bad news
at ten to five, from the compiler, and nobody's phone rings.

But the cycle only brought it up. The trouble was older, and it began with the
name of the package.

## A name that says what is inside

A _package_ is a directory of Go files that are compiled together. Inside it,
every file sees every name. Outside, only an _exported name_ is visible, which
is one that starts with a capital letter. So a package is the one wall that Go
gives you, and its name is the sign on the door.

"Utils" is a poor sign. Nothing you could write is clearly out of place behind
it. Sameer Ajmani, writing for the Go team, warns that such packages collect
dependencies over time, and can make builds slower than they need to be.[^names]
Every package that wants one small function gets the whole collection, and
whatever the collection imports.

He also has a good test. If you can't find a name that works as a prefix for
what's inside, the boundary itself may be in the wrong place.[^names] Try it on
the contents of `utils`:

| It was in `utils`             | It became                | Because it knows about |
| ----------------------------- | ------------------------ | ---------------------- |
| `Meters(lat1, lon1, lat2, …)` | `geo.Meters(a, b Point)` | Positions on a map     |
| `ParsePoint(s)`               | `geo.Parse(s)`           | Positions on a map     |
| `DescribeOffer(o)`            | `Offer.String()`         | Offers                 |
| `DatabaseURL`                 | A field that `main` sets | One program's settings |

Three owners, one drawer. The first row got a second improvement on the way.
`Meters` used to take four floats in a row, and
[chapter 3](./structs-methods-interfaces.md) has shown where a courier ends up
when two of those change places. The fields of a `Point` have names.

### Names people will type

Callers always write the package name, so choose the two halves together.
`geo.Meters` reads well. `geo.GeoMeters` stammers, and so would
`offers.OfferBook`. Our type is called `offers.Book`.

Keep the name lowercase and one word if you can, without underscores. Uber's
style guide adds that a package name should not be plural.[^uber-names] We don't
follow that one. The standard library has `strings`, `errors`, and `slices`, and
a singular `offer` would take the name that everybody wants for the variable:

```go
offer := offers.Offer{Order: 1047630, Courier: "Wim", Meters: 323}
```

Export late. Start with a lowercase name, and give it a capital when a second
package needs it. Going the other way breaks whoever has started to use it. In a
library that means strangers, and [chapter 13](./publishing-a-library.md) is
about them.

## Three ways out of a cycle

Kofi's cycle had the most common cause, a function that lived with the wrong
owner. `DescribeOffer` talks about an offer and needs nothing else. Make it a
method of `Offer` and one of the two arrows is gone:

```go
// String returns the line that support reads out on the phone.
func (o Offer) String() string {
	return fmt.Sprintf("order %d, offered to %s, %d m away",
		o.Order, o.Courier, o.Meters)
}
```

**Move it to its owner**, then, is the first thing to try. It costs nothing, and
the result is usually easier to find as well.

The second way is to **pull out what both need**. `geo` is that sort of package.
It knows about points, it imports nothing of ours, and so anything may import
it. A package at the bottom like this can never be part of a cycle, as long as
you keep it at the bottom.

### When both sides really need each other

On Friday we met a cycle that neither trick could fix. When an order is ready,
`offers` has to ask who is on duty nearby. When a shift ends, `shifts` has to
withdraw that courier's offers. Each has a true reason to call the other.

Only one of those needs an import. **Let one side declare an interface** for
what it wants, and the import can go:

```go
// A Roster knows which couriers are on duty, and where.
type Roster interface {
	Near(p geo.Point, meters int) map[string]geo.Point
}

// Open offers an order to every courier on r who is within reach of the
// restaurant.
func (b *Book) Open(order int, restaurant geo.Point, r Roster) {
	for name, at := range r.Near(restaurant, reach) {
		b.open = append(b.open, Offer{
			Order: order, Courier: name, Meters: geo.Meters(at, restaurant),
		})
	}
}
```

That is in `offers`, and there's no mention of `shifts`. The `Shifts` type has a
`Near` method, so it fits, and it never had to say so
([chapter 3](./structs-methods-interfaces.md)). Whoever imports both can hand
one to the other:

```go
var book offers.Book
evening := shifts.New(&book)
evening.Start("Wim", geo.Point{Lat: 52.0932, Lon: 5.1190})
evening.Start("Aya", geo.Point{Lat: 52.0871, Lon: 5.1262})
evening.Start("Joost", geo.Point{Lat: 52.1200, Lon: 5.0700})

book.Open(1047630, restaurant, evening)
for _, o := range book.Pending() {
	fmt.Println(o)
}
evening.End("Wim")
fmt.Println(len(book.Pending()), "left")
```

```text
order 1047630, offered to Wim, 323 m away
order 1047630, offered to Aya, 517 m away
1 left
```

Joost is almost five kilometers away and gets nothing. The last line shows the
other direction at work, because ending Wim's shift took his offer with it. And
the first two are what Ruben had asked for. He got them a day late, and has read
them out to customers ever since.

```mermaid
flowchart LR
  accTitle: The imports after the repair
  accDescr: dispatchctl imports geo. The shifts package imports offers and geo. The offers package imports only geo. No arrow leads back.
  C[dispatchctl] --> G[geo]
  S[shifts] --> O[offers]
  S --> G
  O --> G
```

_Figure: Every arrow points toward `geo`, and `offers` calls into `shifts`
without knowing that it exists._

You don't have to draw this by hand. `go list` knows every import, and it will
print them:

```sh
$ go list -f '{{.ImportPath}} {{.Imports}}' ./layout/after/internal/geo
example.com/lessons/layout/after/internal/geo [fmt math strconv strings]
```

Before you reach for the interface, ask whether these are two packages at all.
If each one needs the other for everything it does, put them in one directory.
Files in a package may call each other in circles all day. We'll do exactly that
with Dispatch in Part IV, and split it only in [chapter 24](./architecture.md).

A test can cause a cycle too, when it needs a helper that imports the package
under test. Give the test file the package name `geo_test`. Go compiles those
files as a separate package, which may import both.[^packages]

## Code that runs before main

Ruben had met `utils` before Kofi did. The week before, he had installed
`dispatchctl` on his own laptop. He only wanted to know how far it was from the
restaurant to a customer's door, so that he could tell the customer something
true:

```sh
$ go run -tags broken ./layout/before/cmd/dispatchctl \
    52.0907,5.1214 52.1030,5.1020
2026/12/30 08:15:22 DATABASE_URL is not set
exit status 1
```

Measuring a distance doesn't involve a database. There's no such message in the
program's `main` either. It comes from our old friend `utils`:

```go
// DatabaseURL is where Dispatch keeps its data.
var DatabaseURL string

func init() {
	DatabaseURL = os.Getenv("DATABASE_URL")
	if DatabaseURL == "" {
		log.Fatal("DATABASE_URL is not set")
	}
}
```

An _init function_ runs by itself, before `main`. The order is laid down in the
specification. Imported packages go first. Within a package the variables get
their values, and then its `init` functions run, in the order of the
source.[^spec-init]

```mermaid
flowchart LR
  accTitle: What runs before main
  accDescr: The variables of utils are set, then the init function of utils runs, then the variables of main are set, then the main function starts.
  A[utils: variables] --> B[utils: init] --> C[main: variables] --> D[main function]
```

_Figure: The program ended in the second box, two steps before anything read
what Ruben had typed._

He could have set the variable to `banana` and got his answer. What worries us
more is that nobody agreed to this check. The author of `dispatchctl` wanted
`Meters`, and got a policy about databases with it. So does every test of every
package that imports `utils`. An `init` can't return an error, it can't take a
parameter, and you can't call it a second time with other values.

We therefore don't write them. Uber's guide says to avoid `init` where possible.
If there is no way around it, keep it deterministic and away from files, the
network, and the environment.[^uber-init] Our version is shorter. Whatever an
`init` would do becomes a function that returns an error, and `main` calls it.
[Chapter 19](./command-line-and-config.md) does this for configuration.

The repaired program imports `geo`, and Ruben gets his number:

```sh
$ go run ./layout/after/cmd/dispatchctl 52.0907,5.1214 52.1030,5.1020
1905 m
```

### Variables that everybody can write

`DatabaseURL` has a second problem. Any package may assign to it at any time.
Two tests that need two databases have to take turns. A test that forgets to put
the old value back breaks another one, in another file, on some days.

So give the value to whoever needs it, as a parameter or a struct field. The
common excuse is `var now = time.Now`, a variable that tests replace to control
the clock. Make it a field instead, and every test has its own clock. For most
tests [chapter 22](./fuzzing-benchmarks-synctest.md) has something better still.

Some package variables are harmless, because nobody ever writes to them:

- errors that callers compare with, such as `var ErrTaken = errors.New("taken")`
- a regular expression from `regexp.MustCompile`
- files that `//go:embed` puts into the program
- a small lookup table

You will meet one respectable use of `init`, too. Database drivers register
themselves in it, which is why programs contain a line like
`import _ "github.com/jackc/pgx/v5/stdlib"`. The blank name says that we import
the package only for what it does at the start. Put such an import in the `main`
package or in a test, as the Go team's review guide asks, and never in a
library.[^crc-blank]

An `init` may also start a goroutine. Please don't. Nobody holds a handle to it,
so nobody can stop it or wait for it, and it runs in every test.
[Chapter 8](./goroutines-channels-select.md) has more on goroutines without an
owner.

If a program of yours is slow to start, ask who is busy before `main`.
`GODEBUG=inittrace=1` prints a line for each package that had something to
do:[^runtime]

```sh
$ go build -o /tmp/dispatchctl ./layout/after/cmd/dispatchctl
$ GODEBUG=inittrace=1 /tmp/dispatchctl 52.0907,5.1214 52.1030,5.1020
...
init os @0.83 ms, 0.18 ms clock, 7824 bytes, 22 allocs
...
```

The second time is how long the work took. In our little program it never
reached a quarter of a millisecond. A library that compiles two hundred regular
expressions shows up here at once.

## One module, one folder, three programs

Search for "Go project layout" and you'll soon find a repository named
`golang-standards/project-layout`, with nineteen top-level directories. Its own
README says that it is not an official standard.[^layout-repo] Russ Cox, who led
the Go project at the time, opened an issue there to object. The vast majority
of Go packages, he wrote, don't live in `pkg/`, and Go repositories tend to be
much simpler.[^layout-issue]

There is an official page, and it's short. For a server it recommends the
commands in `cmd/` and the logic in `internal/`.[^layout] That is how Dispatch
starts:

```text The directories of Dispatch when it starts
dispatch/
├── go.mod                one module
├── cmd/                  three times package main
│   ├── dispatchd/        the server
│   ├── dispatch-worker/  expired offers, payouts
│   └── dispatchctl/      what support types
└── internal/
    ├── dispatch/         everything about couriers
    ├── config/           reads the settings, once
    └── telemetry/        logs, metrics, traces
```

_Figure: Three small programs share one large package, and no directory is there
only because other projects have it._

The _cmd directory_ is a habit, and the `go` command attaches no meaning to it.
It is a useful habit. Each directory below it is one program, and
`go build ./cmd/...` finds them all.

`internal` is different, because the `go` command enforces it. Whatever is in
`dispatch/internal` can only be imported by code somewhere below
`dispatch`.[^internal] In our lesson the parent is `layout/after`, and this
program is next door:

```sh
$ go build -tags broken ./layout/outsider
package example.com/lessons/layout/outsider
	layout/outsider/main.go:6:8: use of internal package .../internal/geo
	not allowed
```

Put everything there until somebody outside needs it. You can rename and delete
things under `internal` without asking anyone, because anyone who could complain
is in the same repository.

### Folders we don't make

**`pkg/`** adds a word to every import path and tells you nothing. Its one
message, that others may use this code, is already given by the code not being
in `internal`.

**`models/`, `services/`, `handlers/`** sort code by kind. In TypeScript that
costs you some scrolling, since a folder there is just a folder. In Go a folder
is a wall. An offer's data, its rules, and its HTTP handler land behind three
walls, so all their names must be exported. A change to offers touches three
packages. Sooner or later a model needs a service, and you're back at ten to
five on a Thursday. Sort by subject.

**A folder for every type** is the same mistake with more walls. A package can
have as many files as you like, and splitting a file is free. `offers.go` at 900
lines wants to become `offers.go` and `expiry.go`, side by side.

**`types/` and `interfaces/`** are `utils` in a suit.

### When a package should become two

A long file isn't a reason. We split when one of these is true:

- A part has a good name of its own, and someone who needs only that part. `geo`
  passed on both counts.
- A part drags in something heavy that the rest doesn't want, such as a database
  driver.
- A rule has to be protected. If only `offers` can write the field `open`, then
  only `offers` can get it wrong.

Splitting too late costs an afternoon of moving code. Splitting too early leaves
you with a wall in a place you guessed.

## The file that wasn't there

Customers are promised a time window, say 19:00 to 19:20. Ines wrote `plan.go`,
which checks whether a delivery is late, and put the type for the window in a
file next to it. She built it on her Mac:

```sh
$ go build -tags broken ./layout/window
# example.com/lessons/layout/window
layout/window/plan.go:9:13: undefined: Window
```

The type was open in the other half of her screen. She saved both files again,
to be sure. She restarted the editor. Then she asked Go what it thought was in
the package:

```sh
$ go list -tags broken -f '{{.GoFiles}} {{.IgnoredGoFiles}}' ./layout/window
[plan.go] [delivery_windows.go]
```

The second list holds the files that Go has decided to skip. The new file is
called `delivery_windows.go`, and Go reads that as "the part of `delivery` that
is for Windows". On a Windows machine the package compiles. Ines renamed the
file to `delivery_window.go`, and went for a walk.

A _build constraint_ decides whether a file belongs to a build. It has two
forms. A file name that ends in an operating system, a processor, or both is one
of them, as in `disk_linux.go` or `sum_arm64.go`. The other is a comment above
the package clause, with a blank line after it:[^constraints]

```go
//go:build unix

package pause
```

You need this when code can't even compile elsewhere. Suppose the worker should
stop taking new jobs when it receives the signal `SIGUSR1`. Windows has none, so
Go's `syscall` package for Windows doesn't have the name. We have two files,
[`signals_unix.go`](./code/lessons/layout/pause/signals_unix.go) and
[`signals_other.go`](./code/lessons/layout/pause/signals_other.go). The second
one starts with `//go:build !unix` and returns an empty list. Together they
cover every system, exactly once.

Look at the first name again. `unix` is not an operating system, so the ending
`_unix` does nothing. Leave out the comment, and the file is compiled on Windows
too, where it breaks. The tag `unix` arrived in Go 1.19, for `//go:build` lines
only.

If the code compiles everywhere and only behaves differently, skip all this and
write `if runtime.GOOS == "windows"`. The compiler then checks both branches,
wherever you are.

Go sets a few more words itself, such as `cgo` and `go1.27`.[^constraints] Any
other word in a constraint is a tag that you switch on with `-tags`. The wrong
code in this book is behind `//go:build broken`. [Chapter 21](./testing.md)
hides tests that need a database behind `integration`. Mind what this does to
your tools. `go vet`, the linters, and your editor see one combination of tags
at a time. Whatever is behind another one rots unless something in CI checks it:

```sh
$ GOOS=windows go vet ./layout/pause
```

## What goes where in a file

The compiler doesn't care about the order of declarations. The reader does, so
write a file the way you'd explain it. The main type comes first, then its
constructor, then the methods that others call, in roughly the order they get
called. A helper goes below the first function that uses it. Uber's guide has
the same order of calls, and asks to keep the methods of one type together. It
puts helpers at the end of the file.[^uber-order]

Imports come in groups with a blank line between them, the standard library on
top. Two groups are usual, "ours" and "theirs" being one. We use three, because
in a file that imports a good deal you want to see at a glance which lines are
your own:

```go
import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"example.com/dispatch/internal/offers"
)
```

Rename an import only when two of them collide, or when the package's name
differs from the last part of its path. A version at the end, as in `pgx/v5`,
doesn't count.

### Leave early

Aya has been waiting outside a restaurant for ten minutes, and the order that
was ready inside went to somebody else. Tomasz, who hands out the work in the
evening, would like to know why. Ines opens the function that refuses couriers:

```go
func RefuseNested(c Courier, meters int) error {
	var err error
	if c.OnDuty {
		if c.Bike || meters <= 1500 {
			if c.Bags > 0 {
				err = nil
			} else {
				err = errors.New("no bag left")
			}
		} else {
			err = errors.New("too far on foot")
		}
	} else {
		return errors.New("off duty")
	}
	return err
}
```

It's correct. To find out when somebody is off duty, she reads to the last
`else` and matches it with an `if` ten lines up, with Tomasz on the phone. Turn
each condition around and leave as soon as you know:

```go
func Refuse(c Courier, meters int) error {
	if !c.OnDuty {
		return errors.New("off duty")
	}
	if !c.Bike && meters > 1500 {
		return errors.New("too far on foot")
	}
	if c.Bags == 0 {
		return errors.New("no bag left")
	}
	return nil
}
```

Now every reason stands next to its condition, and the normal case runs down the
left edge of the page. Aya had no bag left. The variable `err` has gone as well.
In general, declare a variable where you first need it, inside the `if` when it
isn't needed after it.

A call can hide its meaning too. For `accept(1048211, 212, true, false)` Uber's
guide suggests a comment, `true /* force */`,[^uber-naked] and
[chapter 23](./patterns-and-antipatterns.md) has something better.

### How long is a line?

As long as it has to be. Uber's guide has a soft limit of 99
characters.[^uber-lines] `gofmt` has none, and the Go team's review guide
advises against breaking a line only because it's long. Lines tend to grow with
the names in them, so shorten the names.[^crc-lines] We have no rule and no tool
for it. The code in this book is narrow because paper is.

`gofmt` settles nearly everything else, and it has no options for style, so
there is nothing to vote on. Two programs build on it. `goimports`, by the Go
team, also adds missing imports and removes unused ones.[^goimports] `gofumpt`
is a stricter fork by Daniel Martí. It removes empty lines at the start of a
block, for example, and its output is still valid `gofmt` output.[^gofumpt]
Version 0.12.0 is from September 2026. We use both, through golangci-lint, which
has them built in.

And `gofmt` can rewrite code by pattern, which few people know. A single
lowercase letter in the pattern stands for any expression.[^gofmt] This one has
no such letter, and replaces the old spelling in a whole project:

```sh
$ gofmt -l -w -r 'interface{} -> any' .
```

## Comments that somebody will print

A _doc comment_ stands directly above a declaration, with no blank line between.
It is a comment for people who will never open the file. `go doc` prints it, the
editor shows it next to the cursor, and pkg.go.dev makes a web page of it:

```sh
$ go doc ./layout/after/internal/geo
package geo // import "example.com/lessons/layout/after/internal/geo"

Package geo measures distances inside one city.

It treats the ground as flat. That is wrong by up to twenty meters over five
kilometers, and by a lot between cities.

func Meters(a, b Point) int
type Point struct{ ... }
    func Parse(s string) (Point, error)
```

The second paragraph is why the comment exists. The signature already says that
two points go in and a number comes out. It can't say that the answer is
nonsense for Paris to Tokyo.

Start with the name, and write whole sentences.[^comment] Then add what the
signature leaves open. What unit is it in? What does it return when there's
nothing to return? What does the zero value do? May two goroutines use a value
at once? Readers should assume they may not, says the Go documentation, unless
the comment on the type promises it.[^comment] `// SetName sets the name`
answers none of this, and you may delete it.

A name in square brackets, such as `[Point]`, becomes a link. A paragraph that
begins with `Deprecated:` makes tools warn whoever still uses the thing. And an
`Example` function in a test file is printed along with the documentation. It
also runs as a test, so it can't go out of date in silence.

`go doc` is worth learning properly, because it reads the version you have. It
has learned a few things lately:[^go125]

| Command                                                | Prints                            |
| ------------------------------------------------------ | --------------------------------- |
| `go doc strings.CutLast`                               | One function                      |
| `go doc -all ./layout/pause`                           | Everything a package exports      |
| `go doc -src strings.CutLast`                          | The source code                   |
| `go doc -u ./layout/after/internal/shifts.Shifts`      | Unexported fields too             |
| `go doc -ex strings` (Go 1.27)                         | The names of its examples as well |
| `go doc strings.ExampleCut` (Go 1.27)                  | One example, with its output      |
| `go doc github.com/google/go-cmp/cmp@v0.7.0` (Go 1.27) | A version you don't use           |
| `go doc -http` (Go 1.25)                               | Nothing. It opens your browser    |

## Hamza gets everything, again

Marit's scripts kept each evening's duty list in a text file, one courier per
line, written as `Wim;212`. Until the database is ready, Dispatch reads the same
files. One Tuesday Tomasz started the evening with three couriers and added two
more by command. The list then had one courier on it.

Here is the code that reads the file and the code that adds to it:

```go
func Load(path string) ([]string, error) {
	text, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var names []string
	for line := range strings.Lines(string(text)) {
		strings.TrimSpace(line)
		if !strings.Contains(line, ";") {
			return nil, fmt.Errorf("line %q has no courier id", line)
		}
		names = append(names, line)
	}
	return names, nil
}

func Add(path, name string) error {
	names, err := Load(path)
	names = append(names, name)
	err = Save(path, names)
	return err
}
```

And this is what Tomasz did, with the three errors and then the file:

```go
fmt.Println(Save(path, []string{"Aya;201", "Joost;207", "Wim;212"}))
fmt.Println(Add(path, "Lotte;305"))
fmt.Println(Add(path, "Hamza;311"))
text, err := os.ReadFile(path)
fmt.Printf("%q %v\n", text, err)
```

```text
<nil>
<nil>
<nil>
"Hamza;311\n" <nil>
```

Nobody reported an error. Before you read on, it's worth a minute to find out
how that happened. There are two bugs, and neither would do this alone.

### What go vet sees

`go vet` comes with Go, and `go tool vet help` lists its 35 checks. They look
for code that compiles and is almost certainly a mistake. For another file of
ours it has plenty to say:

```sh
$ go vet -tags broken ./layout/tagged
layout/tagged/shift.go:19:9: Describe passes lock by value: ...
layout/tagged/shift.go:20:22: fmt.Sprintf format %s has arg s.Orders of ...
layout/tagged/shift.go:14:2: struct field tag `json:courier` not ...
```

That's a copied mutex, a `Sprintf` whose arguments don't fit, and a JSON tag
without its quotation marks. The field would be sent as `Courier`, with a
capital. All three are real, which is what you can expect here. The checks are
chosen so that false alarms are rare.[^gofix-blog]

`go test` runs vet as well, and that leads people to think they needn't. It only
runs about a third of the checks, those with the highest confidence.[^gotest] Of
the three mistakes above it reports the `Sprintf`. The copied lock and the
broken tag go through. Run `go vet ./...` on its own.

About the duty list, vet has no opinion:

```sh
$ go vet -tags broken ./layout/findings
```

> [!NOTE]
> Go 1.28: a preview, behind `GOEXPERIMENT=vetfiles`, is expected to let a
> package ship checks of its own. `go test` would then run them, in that package
> or in the packages that import it.[^go128]

### What staticcheck sees

_Staticcheck_ is Dominik Honnef's analyzer, and the first one to add. Version
2026.2.2 is from October. It has about 150 checks. The code of each tells you
its kind. `SA` looks for bugs, `S` for code that could be simpler, and `ST` for
style. `U1000` finds code that nothing uses.

```sh
$ go install honnef.co/go/tools/cmd/staticcheck@2026.2.2
$ staticcheck -tags broken ./layout/findings
layout/findings/roster.go:23:3: TrimSpace doesn't have side effects and its
return value is ignored (SA4017)
layout/findings/roster.go:49:2: this value of err is never used (SA4006)
```

There they both are. `strings.TrimSpace` returns a new string, and `Load` threw
it away. So when Tomasz added Lotte, `Load` returned each name with its newline,
as in `"Aya;201\n"`, and `Save` wrote another one behind it. The file now began
with `"Aya;201\n\nJoost;207\n\n"`. All four couriers were still in it, with
empty lines between them.

Then came Hamza's turn. `Load` read Aya, found an empty second line without a
semicolon, and returned nil and an error, exactly as it should. `Add` stored the
error in `err`, and two lines later it stored something else there. The compiler
was content, because `err` is used at the end. `names` was nil, so the new list
was Hamza, and `Save` wrote it over the other four.

`go vet` can't flag this kind of thing, because `strings.TrimSpace` isn't on its
list of functions whose result must be used. For the lost error it has no check
at all.

Out of the box staticcheck leaves the more debatable style rules off, and in our
experience the rest is worth reading every time. When it is wrong, say so on the
line above with `//lint:ignore SA4006` and a reason. The reason is
required.[^staticcheck]

## One command for many linters

There are more linters than anyone wants to install. _golangci-lint_ is a runner
that has over a hundred of them built in, staticcheck and vet included. Without
a configuration it runs five:

| Linter        | What it adds                                               |
| ------------- | ---------------------------------------------------------- |
| `govet`       | The checks of `go vet`                                     |
| `staticcheck` | Staticcheck's checks, except a few about style             |
| `unused`      | Code that nothing uses                                     |
| `errcheck`    | Errors that a call returned and nobody looked at           |
| `ineffassign` | Assignments that are overwritten before anybody reads them |

`errcheck` is the reason to bother. Neither vet nor staticcheck objects when you
ignore an error completely, and `Save` does that in the worst place:

```go
	w := bufio.NewWriter(f)
	for _, name := range names {
		fmt.Fprintln(w, name)
	}
	w.Flush()
	return nil
```

`Flush` is where the last bytes go into the file. If the disk is full, `Flush`
knows it and `Save` returns nil.

Version 2.16.0 is from December 2026. Its documentation recommends the released
binary over `go install`, and advises against `go tool`, since its many
dependencies would mix with yours.[^gl-install]
[Chapter 12](./living-with-dependencies.md) returns to that. This is what we'd
start a project with. It's in `code/lessons/layout`, as `.golangci.yml`:

```yaml
version: "2"

linters:
  default: standard # errcheck, govet, ineffassign, staticcheck, unused
  enable:
    - bodyclose # an HTTP response that nobody closes
    - depguard # imports we don't want
    - errorlint # == and type assertions on errors that may be wrapped
    - exhaustive # a switch that misses a case
    - gochecknoglobals # package variables
    - gochecknoinits # init functions
    - nolintlint # exceptions without a reason
    - revive # what golint used to say
  settings:
    depguard:
      rules:
        json:
          deny:
            - pkg: encoding/json$
              desc: use encoding/json/v2
    exhaustive:
      check: [switch, typeswitch]
    nolintlint:
      require-explanation: true
      require-specific: true
    revive:
      rules:
        - name: exported
        - name: package-comments
        - name: superfluous-else
        - name: early-return
        - name: indent-error-flow

formatters:
  enable:
    - gofumpt
    - goimports
  settings:
    goimports:
      local-prefixes: [example.com]

issues:
  max-issues-per-linter: 0
  max-same-issues: 0
  uniq-by-line: false
```

Each of the eight additions stands for a decision this book has made, so that
nobody has to repeat it in a review. `exhaustive` looks only at an ordinary
`switch` unless you ask for more.[^gl-settings] We want the type switches of
[chapter 3](./structs-methods-interfaces.md) checked as well, so we ask. The
last block needs explaining. By default golangci-lint shows at most 50 findings
per linter, three with the same text, and one per line of code.[^gl-reference]
You repair three, run it again, and three new ones appear. So we turn that off.

Older guides tell you to run `golint`, whose README now calls it deprecated and
frozen.[^golint] Uber's guide has replaced it with _revive_,[^uber-lint] and so
have we, with five of its rules.

Tomasz's list is the first thing we try it on:

```sh
$ golangci-lint config verify -c layout/.golangci.yml
$ golangci-lint run --build-tags broken ./layout/findings
findings/roster.go:58:24: response body must be closed (bodyclose)
...
findings/roster.go:38:15: Error return value of `f.Close` is not checked ...
...
findings/roster.go:41:15: Error return value of `fmt.Fprintln` is not ...
...
findings/roster.go:43:9: Error return value of `w.Flush` is not checked ...
...
findings/roster.go:49:9: ineffectual assignment to err (ineffassign)
...
findings/roster.go:23:3: SA4017: TrimSpace doesn't have side effects and ...
...
findings/roster.go:49:2: SA4006: this value of err is never used (staticcheck)
...
7 issues:
* bodyclose: 1
* errcheck: 3
* ineffassign: 1
* staticcheck: 2
```

The paths are relative to the configuration file. The body that isn't closed is
in another function, which waits for a server to come up. It leaks a connection
for every answer, and a server that is still starting may give a good many.

Not all seven are bugs. The `Fprintln` writes to a `bufio.Writer`, which
remembers its first error and returns it from `Flush`
([chapter 4](./errors.md)).[^bufio] So it's enough to check `Flush`. You can
write `_, _ = fmt.Fprintln(w, name)` to say that you know. Beware of the
shortcut that the documentation offers, a preset called `std-error-handling`. It
silences `Close` and the prints, and `Flush` along with them.[^gl-false]

### The screen on the wall

The dispatch room has a screen on the wall, with a colored row for every offer.
Vet and staticcheck pass [its code](./code/lessons/layout/board/board.go). Our
configuration doesn't:

```sh
$ golangci-lint run --build-tags broken ./layout/board
board/board.go:8:2: import 'encoding/json' is not allowed from list ...
...
board/board.go:28:2: missing cases in expression switch: Withdrawn ...
...
board/board.go:24:5: words is a global variable (gochecknoglobals)
...
board/board.go:47:2: ineffectual assignment to rows (ineffassign)
...
4 issues:
* depguard: 1
* exhaustive: 1
* gochecknoglobals: 1
* ineffassign: 1
```

The second is the one Tomasz would have met. When an offer is withdrawn, its row
has no color and no word, and on a dark screen that looks like no row at all.
The first keeps the old JSON package out. The last is a line we've all written.
Nothing reads `rows` after it, so the garbage collector could have had them
anyway.

The third is about a table that nobody writes to. `gochecknoglobals` lets the
other harmless kinds pass by itself: errors, compiled expressions, embedded
files. A table needs an exception. Name the linter and give the reason, because
`nolintlint` insists on both:

```go
//nolint:gochecknoglobals // a table that nobody writes to
var words = map[State]string{ /* ... */ }
```

If a linter needs more than a handful of those, it doesn't suit you. Take it out
of the file.

### The bug nobody found

The file has a fifth mistake, in the function that waits for a server:

```go
		time.Sleep(500)
```

The author meant half a second, and in JavaScript it would have been. Here it is
500 nanoseconds, so the loop asks the server again as fast as it can.

You know the smaller brother of this bug, the `time.Sleep(30)` in
[chapter 1](./values-types-control-flow.md). Staticcheck reports that one, as
`SA1004`. But it only reports numbers up to 120, on the theory that a larger one
may be meant. A comment in the source gives the reason for 120: somebody could
have wanted two minutes.[^sa1004] Five hundred went through, past every tool in
this chapter. Ines found it, because the fan of the laptop came on.

So here is how we use all this. The tools go first and say the boring things,
and the person who reviews the change starts where they stopped:

| Who           | Finds                                         | What to expect            |
| ------------- | --------------------------------------------- | ------------------------- |
| The compiler  | Types, unused imports, import cycles          | You have no choice        |
| `go vet`      | Wrong formats, copied locks, broken tags      | Nearly always right       |
| staticcheck   | Lost results, lost errors, dead code          | Nearly always right       |
| golangci-lint | Unchecked errors, and the rules you agreed on | Right about your rules    |
| A colleague   | `time.Sleep(500)`                             | Slower, and has questions |

## Let go fix do the dull part

On a quiet Wednesday in November, Ines ran `go fix ./...` over all of Dispatch.
The diff was a pleasure to read, the tests passed, and she merged it. On Friday
evening Lotte stood in the rain at a door whose bell didn't work. The customer
had said so, in the note to the courier. Lotte's phone beeps when a stop has a
note. Since Wednesday it had beeped at every stop, so she had stopped looking.

The command had done that, and you should still run it. Go keeps adding better
ways to write old things, and somebody has to carry them into old code. `go fix`
was rewritten for Go 1.26, and now holds what the Go team calls
modernizers.[^go126] Each one recognizes an old pattern and replaces it, and is
meant to leave the behavior alone.

Here is a function in the style of 2020:

```go
func Report(names []string, limit int) map[string]interface{} {
	sorted := make([]string, len(names))
	copy(sorted, names)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })

	n := len(sorted)
	if n > limit {
		n = limit
	}
	lines := ""
	for i := 0; i < n; i++ {
		lines += sorted[i] + "\n"
	}
	return map[string]interface{}{"count": len(names), "lines": lines}
}
```

Ask for a preview first. Without `-diff`, `go fix` changes your files:

```sh
$ go fix -tags broken -diff ./layout/dated
...
-	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
+	slices.Sort(sorted)

-	n := len(sorted)
-	if n > limit {
-		n = limit
-	}
-	lines := ""
+	n := min(len(sorted), limit)
+	var lines strings.Builder
 	for i := 0; i < n; i++ {
-		lines += sorted[i] + "\n"
+		lines.WriteString(sorted[i] + "\n")
 	}
...
```

The slow `+=` from [chapter 2](./slices-maps-strings.md) is gone as well. One
old thing remains, the loop over `i`. Run `go fix` a second time and it becomes
`for i := range n`, because one repair can make room for another. The Go team
suggests repeating it until nothing changes, and says that twice is usually
enough.[^gofix-blog]

It respects the `go` line in your `go.mod`, so code for Go 1.21 won't suddenly
use something from 1.24.[^gofix-blog] Run it after each upgrade, on a clean
working tree, in a commit of its own.

### Why the phone beeped

Among two hundred good changes, Ines's diff had taken one word out of this type:

```go
type Stop struct {
	Street string `json:"street"`
	Note   Note   `json:"note,omitempty"`
}
```

The fixer called `omitzero` knows that `omitempty` does nothing on a struct
field, so it deletes the word. That's true of the old JSON package. In
`encoding/json/v2` the same word works, and leaves out a struct that would be
written as `{}`:

```text
before go fix  {"street":"Oudegracht 12"}
after go fix   {"street":"Oudegracht 12","note":{}}
```

Every stop now had a note, and most of the notes were empty. The tests decoded
the JSON and compared the fields, and both lines decode to the same `Stop`. The
tool did drop a hint, on a line that scrolled by:

```text
fix: omitzero: ignoring alternative fix "Replace omitempty with omitzero ...
```

Until your tags are safe, run `go fix -omitzero=false ./...`. But a flag has to
be remembered by everybody, every time, so change the tag once:

```go
	Note   Note   `json:"note,omitzero"`
```

`omitzero` (Go 1.24) leaves out a field whose Go value is zero.[^go124] It works
in both JSON packages, and `go fix` doesn't touch it. To keep the two words
apart, ask what each one looks at. `omitzero` looks at the value in Go. On a
struct, `omitempty` in v2 looks at the JSON that would come out. Both leave out
an empty note, so for `Stop` the output is the same as before.

> [!NOTE]
> Go 1.28: `go fix` is expected to drop this fixer, for the reason above, and to
> gain a few others.[^go128] One of them turns `s[:len(s):len(s)]` into
> `slices.Clip(s)`. We ran the release candidate on our first `Stop`, and it
> left the tag alone.

## Cheat sheet

| Situation                                | Do this                                      |
| ---------------------------------------- | -------------------------------------------- |
| A function with no obvious home          | Put it next to the type it talks about       |
| `import cycle not allowed`               | Move it, pull out a lower package, interface |
| Two packages that always change together | Make them one                                |
| Who imports what                         | `go list -f '{{.ImportPath}} {{.Imports}}'`  |
| Setup before `main`                      | A function that returns an error             |
| Code that others must not import         | `internal/`                                  |
| Several programs in one module           | `cmd/<name>/main.go`                         |
| `undefined`, and the name is right there | `go list -f '{{.IgnoredGoFiles}}'`           |
| Code for one system only                 | `x_linux.go`, or `//go:build unix`           |
| List the files that aren't formatted     | `gofmt -l .`                                 |
| Replace a pattern everywhere             | `gofmt -w -r 'interface{} -> any' .`         |
| Read the source of a function            | `go doc -src strings.CutLast`                |
| Find likely bugs                         | `go vet ./...`, then `golangci-lint run`     |
| Allow one exception                      | `//nolint:name // reason`                    |
| Update old code after a Go upgrade       | `go fix -diff ./...`, then `go fix ./...`    |
| A struct that JSON should leave out      | The tag `omitzero`, which `go fix` keeps     |
| `omitempty` on a struct, with json/v2    | `go fix -omitzero=false ./...` on Go 1.27    |

## Self-check

1. Why does it help to break up `utils`, when the same functions exist
   afterwards and somebody still has to import them?
2. `offers` calls a method of `shifts.Shifts` at run time, and doesn't import
   `shifts`. How is that possible, and who does import both?
3. What would have happened to Ruben if `utils` had declared
   `var DatabaseURL = mustEnv("DATABASE_URL")` and had no `init`?
4. `go test ./...` passes in CI, and `go vet ./...` finds a broken struct tag in
   the same code. Why didn't the tests stop it?
5. Staticcheck and errcheck both care about errors. Which of these does each of
   them report: `w.Flush()`, and `err = Save(a)` followed by `err = Save(b)`?
6. A teammate wants to enable all of golangci-lint's linters, "to be safe". What
   would you expect to happen in a month?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Give better names to these, or say what you'd need to know first:
   `utils.FormatPoint`, `offers.OfferBook`, `geo.GetMeters`,
   `shift_helpers.EndShift`, `models.Courier`.
2. **Easy.** Find out with one command whether `./layout/after/cmd/dispatchctl`
   contains `net/http`, directly or through another package.
3. **Easy.** Predict which files of `./layout/pause` are compiled on macOS, on
   Windows, and for `GOOS=js GOARCH=wasm`. Check with `go list`. What does
   `Signals` return on each?
4. **Medium.** These two packages don't compile. Repair them in two different
   ways, and say which one you'd keep.

   ```go
   package shifts

   func (s *Shifts) End(courier string) error {
   	if s.pay.Running(courier) { // pay is a *payouts.Payouts
   		return fmt.Errorf("%s is being paid", courier)
   	}
   	return nil
   }
   ```

   ```go
   package payouts

   func (p *Payouts) Pay(courier string, s *shifts.Shifts) int {
   	return s.Hours(courier) * p.hourly // in cents
   }
   ```

5. **Medium.** Name three ways in which this package will spoil somebody's day.
   Then rewrite it so that two tests can run in parallel with different speeds.

   ```go
   package eta

   var metersPerMinute int

   func init() {
   	text, err := os.ReadFile("speed.txt")
   	if err != nil {
   		panic(err)
   	}
   	metersPerMinute, _ = strconv.Atoi(string(text))
   }

   // Minutes returns how long the way takes, rounded up.
   func Minutes(meters int) int {
   	return (meters + metersPerMinute - 1) / metersPerMinute
   }
   ```

6. **Medium.** Repair all five mistakes in
   [`roster.go`](./code/lessons/layout/findings/roster.go). Begin with a test
   that fails because of Hamza. Stop when golangci-lint is quiet and your laptop
   is too.
7. **Medium.** Enable `noctx` in the configuration and run it on `roster.go`.
   Then decide whether it belongs in the file for good.
8. **Hard.** `geo` must never import another package of ours. Write a test that
   fails when it does, with nothing but the standard library and the `go`
   command. Break the rule once to see the test fail.

## Sources

[^node]:
    Node.js,
    [_Modules: CommonJS modules_](https://nodejs.org/api/modules.html#cycles),
    section "Cycles", Node.js documentation.

[^spec-import]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Import_declarations),
    section "Import declarations", Go 1.27.

[^names]:
    Sameer Ajmani, [_Package names_](https://go.dev/blog/package-names), The Go
    Blog, 2015.

[^uber-names]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#package-names),
    section "Package Names".

[^packages]:
    The Go Authors,
    [_go command_](https://pkg.go.dev/cmd/go#hdr-Package_lists_and_patterns),
    section "Package lists and patterns", Go 1.27 documentation, 2026.

[^spec-init]:
    The Go Authors,
    [_The Go Programming Language Specification_](https://go.dev/ref/spec#Package_initialization),
    sections "Package initialization" and "Program initialization", Go 1.27.

[^uber-init]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#avoid-init),
    section "Avoid init()". The guide also has "Avoid Mutable Globals" and "No
    goroutines in init()".

[^crc-blank]:
    The Go Authors,
    [_Go Code Review Comments_](https://go.dev/wiki/CodeReviewComments#import-blank),
    section "Import Blank", Go wiki.

[^runtime]:
    The Go Authors,
    [_Package runtime_](https://pkg.go.dev/runtime#hdr-Environment_Variables),
    section "Environment Variables", Go 1.27 documentation, 2026.

[^layout-repo]:
    [_Standard Go Project Layout_](https://github.com/golang-standards/project-layout),
    README, read on 30 December 2026.

[^layout-issue]:
    Russ Cox,
    [_this is not a standard Go project layout_](https://github.com/golang-standards/project-layout/issues/117),
    issue 117 of golang-standards/project-layout, 2021.

[^layout]:
    The Go Authors,
    [_Organizing a Go module_](https://go.dev/doc/modules/layout), go.dev.

[^internal]:
    The Go Authors,
    [_go command_](https://pkg.go.dev/cmd/go#hdr-Internal_Directories), section
    "Internal Directories", Go 1.27 documentation, 2026.

[^constraints]:
    The Go Authors,
    [_go command_](https://pkg.go.dev/cmd/go#hdr-Build_constraints), section
    "Build constraints", Go 1.27 documentation, 2026. For the `unix` tag,
    [_Go 1.19 Release Notes_](https://go.dev/doc/go1.19), 2022.

[^uber-order]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#function-grouping-and-ordering),
    section "Function Grouping and Ordering". Early returns are under "Reduce
    Nesting", and small scopes under "Reduce Scope of Variables".

[^uber-naked]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#avoid-naked-parameters),
    section "Avoid Naked Parameters".

[^uber-lines]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#avoid-overly-long-lines),
    section "Avoid overly long lines".

[^crc-lines]:
    The Go Authors,
    [_Go Code Review Comments_](https://go.dev/wiki/CodeReviewComments#line-length),
    section "Line Length", Go wiki.

[^goimports]:
    The Go Authors,
    [_goimports command_](https://pkg.go.dev/golang.org/x/tools/cmd/goimports),
    golang.org/x/tools documentation, 2026.

[^gofumpt]:
    Daniel Martí, [_gofumpt_](https://github.com/mvdan/gofumpt), README and
    release v0.12.0, 2026.

[^gofmt]:
    The Go Authors, [_gofmt command_](https://pkg.go.dev/cmd/gofmt), Go 1.27
    documentation, 2026.

[^go125]:
    The Go Authors, [_Go 1.25 Release Notes_](https://go.dev/doc/go1.25), 2025,
    and [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27), 2026, both in the
    section on the go command.

[^comment]:
    The Go Authors, [_Go Doc Comments_](https://go.dev/doc/comment), go.dev.

[^gofix-blog]:
    Alan Donovan,
    [_Using go fix to modernize Go code_](https://go.dev/blog/gofix), The Go
    Blog, 2026.

[^gotest]:
    The Go Authors, [_go command_](https://pkg.go.dev/cmd/go#hdr-Test_packages),
    section "Test packages", Go 1.27 documentation, 2026.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.

[^staticcheck]:
    Dominik Honnef,
    [_Configuration_](https://staticcheck.dev/docs/configuration/), Staticcheck
    documentation, read on 30 December 2026.

[^gl-install]:
    golangci-lint,
    [_Local Installation_](https://golangci-lint.run/docs/welcome/install/local/),
    documentation for v2.16.0, 2026.

[^gl-reference]:
    golangci-lint,
    [_Configuration File_](https://golangci-lint.run/docs/configuration/file/),
    documentation for v2.16.0, 2026.

[^gl-settings]:
    golangci-lint,
    [_Settings_](https://golangci-lint.run/docs/linters/configuration/), page on
    linters, entry `exhaustive`, documentation for v2.16.0, 2026.

[^bufio]:
    The Go Authors, [_Package bufio_](https://pkg.go.dev/bufio#Writer), type
    `Writer`, Go 1.27 documentation, 2026.

[^gl-false]:
    golangci-lint,
    [_False Positives_](https://golangci-lint.run/docs/linters/false-positives/),
    section "Exclusion Presets", documentation for v2.16.0, 2026.

[^golint]:
    The Go Authors, [_golint_](https://github.com/golang/lint), README, archived
    repository, read on 30 December 2026.

[^uber-lint]:
    Uber,
    [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md#linting),
    section "Linting".

[^sa1004]:
    Dominik Honnef,
    [`staticcheck/sa1004/sa1004.go`](https://github.com/dominikh/go-tools/blob/2026.2.2/staticcheck/sa1004/sa1004.go),
    Staticcheck 2026.2.2, 2026.

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26),
    section "Go command", 2026.

[^go124]:
    The Go Authors, [_Go 1.24 Release Notes_](https://go.dev/doc/go1.24),
    section on `encoding/json`, 2025.

## Further reading

- Sameer Ajmani's article on package names, cited above. It is ten minutes long,
  and has a worked example of breaking up a `util` package.
- The Go Authors, [_Effective Go_](https://go.dev/doc/effective_go), the parts
  on names and commentary. Some of the rest shows its age.
- The Go Authors,
  [_Go Code Review Comments_](https://go.dev/wiki/CodeReviewComments). The list
  that reviewers on the Go project got tired of typing.
- Alan Donovan's article on `go fix`, cited above. The second half explains how
  such tools are built.
- The [list of staticcheck's checks](https://staticcheck.dev/docs/checks/), each
  with a reason. Skim the `SA` ones, and you will recognize a few.
