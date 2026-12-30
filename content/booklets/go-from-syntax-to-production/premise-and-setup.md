---
title: The premise and the setup
summary:
  What Go gives you before you install anything else, when it is the wrong
  choice, and a first server that you run, test, debug, and build.
type: open
status: reviewed
tags: [go, tooling, dependencies]
last-verified: 2026-12-30
chapter: 0
terms:
  standard library: "#what-is-in-the-box"
  toolchain: "#install-one-go"
  gofmt: "#five-commands"
  gopls: "#an-editor-and-a-debugger"
  Delve: "#an-editor-and-a-debugger"
---

# The premise and the setup

## Four programs nobody restarts

Marit runs courier operations, and she can recite her crontab from memory. One
Python script plans the shifts. One offers waiting orders to couriers who are
close by. One pays everybody on Monday. A Node process, which is not hers, tells
customers where their food is. She wrote the scripts in a week, four years ago,
because somebody had to, and she isn't sorry.

They work. They also have rules. The offer script must not run twice at once, so
it starts by looking for a file called `running.txt`. The payout script needs
Python 3.9, because a library it uses was never updated. The Node process loses
all its connections when it restarts, so it is restarted at four in the morning,
by hand, by whoever is awake. One Tuesday in September that was Ines.

Ines is a backend engineer, and at ten past four she wrote a message to the team
that was longer than it needed to be. By lunch it had become her project. She
and Kofi are going to replace the four programs with one system, written in Go.
This book follows them.

The platform is invented, and so are its people and its bad nights. The code is
real. You can run all of it.

## What is in the box

Kofi came from TypeScript, and his first question about any project is what to
install. For the first two weeks of this one the answer was "nothing", and it
annoyed him.

Go comes with a _standard library_, the packages that ship with the compiler,
and it is an unusually large one. Here is what Dispatch needs, and where a
developer would usually go looking for it:

| The need                  | TypeScript or Python often adds | Go ships with              | Chapter |
| ------------------------- | ------------------------------- | -------------------------- | ------- |
| An HTTP server and routes | Express, FastAPI                | `net/http`                 | 17      |
| JSON, with rules          | Zod, Pydantic                   | `encoding/json/v2`, partly | 16      |
| Structured logs           | pino, structlog                 | `log/slog`                 | 20      |
| Tests, and a test server  | Vitest, pytest                  | `testing`, `httptest`      | 21      |
| Formatting and linting    | Prettier, ESLint, Ruff          | `gofmt`, `go vet`          | 7       |
| Package management        | npm, pnpm, uv                   | the `go` command           | 11      |
| Bundling for production   | esbuild, a container image      | `go build`, one file       | 14      |
| Profiling                 | 0x, py-spy                      | `runtime/pprof`, `go tool` | 27      |

Two of these are younger than most advice about Go: `log/slog` came with Go
1.21, and `encoding/json/v2` with Go 1.27. The word "partly" is there on
purpose. The new JSON package checks types and can refuse unknown fields, but it
won't check that a tip is positive. There is no WebSocket package, no Postgres
driver, and no argument parser that prints subcommands in color.

So the premise of this book is an order of work. Build it with what ships with
Go. Watch for the point where that starts to hurt, and be specific about the
pain. Then compare the libraries that treat it, and take one. By the last
chapter Dispatch has a short list of dependencies, and you will be able to say
what each of them was hired for.

### What a library costs

The usual argument against dependencies is that somebody might attack you
through one. That's true, and [chapter 12](./living-with-dependencies.md) deals
with it. But the everyday cost is duller.

Russ Cox, who led the Go project for years,[^cox] describes a dependency as code
from the internet that your program now runs. You'd never hire a developer with
as little checking, he points out.[^deps] You take over its bugs, its release
schedule, and its own dependencies. Marit's payout script is stuck on Python 3.9
for exactly that reason. Nobody chose Python 3.9. A library chose it, and then
its author changed jobs.

The standard library is a dependency too, of course. The difference is the
promise it comes with. Go's compatibility document says that programs written
for Go 1 are intended to keep compiling and running unchanged as new versions
appear. It lists its exceptions, security problems among them.[^compat] You will
see in [chapter 11](./modules-and-versions.md) how that is kept, and where it
creaks.

### When Go is the wrong choice

A book with this title ought to say so early.

Leyla from product wants a forecast of Friday's orders. She should get a
notebook and Python, whose libraries for data and machine learning have no equal
in Go. The same goes for the script that renames her exports once and is then
thrown away. Go asks you to deal with each error where it happens, and to write
down types that a script could leave out. That pays off in the second month, and
her script won't have one.

Kofi's objection was a different one. Go has no sum types and no exhaustive
`match`, so the compiler won't tell you that you forgot a case. If you love
TypeScript's unions you will miss them for as long as you write Go.
[Chapter 3](./structs-methods-interfaces.md) shows what we do in their place,
and it doesn't pretend that it's as good.

And Go has a garbage collector. It is a good one, and
[chapter 26](./inside-go.md) takes it apart, but it does interrupt you now and
then. An audio driver should be written in something else.

What remains is a wide middle: servers, workers, command-line tools, and
anything that has to talk to many things at once. Dispatch is all of it.

## How to read this book

If you are new to Go, read Parts I and II in order, with a terminal open. You
know how to program, so the book won't explain what a loop is. It does stop
wherever a habit from TypeScript or Python would compile and then do the wrong
thing.

If you already write Go, skim Part I for the version marks. A feature that is
newer than Go 1.17 carries the release that added it, like this: `slices.Clip`
(Go 1.21). There are more of them than you'd guess. Loops, `new`, struct
literals, and methods have all changed since generics arrived in 1.18.
[Appendix C](./version-history.md) lists the ones that matter by release.

A new Go comes out about every six months. We use 1.27, released in August
2026.[^releases] The next one gets a box:

> [!NOTE]
> Go 1.28: a release candidate exists as we write, and the release is expected
> in February 2027. According to its draft notes, builds are typically about 20
> percent faster.[^go128]

From Part III on you can read by need. Where a chapter needs an earlier one, it
names it. Exercises have solutions in [appendix A](./solutions.md), and some of
them hand you broken code, because that's what most of the job is.

## Install one Go

Download Go from [go.dev/dl](https://go.dev/dl/), or use your package manager.
Then ask it who it is:

```sh
$ go version
go version go1.27.5 darwin/arm64
```

If you come from Node or Python, your hand may already be reaching for a version
manager. You don't need one. The `go` command reads the project's `go.mod` file,
which says what version of Go the project needs. If that is newer than the one
you installed, the command downloads the right one and runs it, and has done so
since Go 1.21.[^toolchain] The compiler, the standard library, and the tools
travel together as one _toolchain_, so two projects can sit side by side on two
versions.

Being a release or two behind is therefore fine for this book. The first command
you run in our code will fetch what it needs. A setting called `GOTOOLCHAIN`
controls this, and a Go that didn't come from go.dev may have the download
turned off. If yours refuses to run our code, set it to `auto`.
[Chapter 11](./modules-and-versions.md) explains the rest.

## The first program

Bram Visser has ordered two cheese pides and a kunefe, and he would like to know
where they are. That is order 1048211, and it's on a bike with a courier called
Wim. Here is a server that can tell him:

```go
// Command start tells a customer how far away the food is.
package main

import (
	"encoding/json/v2"
	"log"
	"net/http"
	"strconv"
)

type ride struct {
	Courier string `json:"courier"`
	Meters  int    `json:"meters"`
	Minutes int    `json:"minutes"`
}

const metersPerMinute = 250 // a courier on a bike, in traffic

var rides = map[int]ride{
	1048211: {Courier: "Wim", Meters: 1900},
}

// minutes rounds up, because early is a nice surprise and late is not.
func minutes(meters int) int {
	return (meters + metersPerMinute - 1) / metersPerMinute
}

func where(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "an order is a number", http.StatusBadRequest)
		return
	}
	found, ok := rides[id]
	if !ok {
		http.Error(w, "no such order", http.StatusNotFound)
		return
	}
	found.Minutes = minutes(found.Meters)
	w.Header().Set("Content-Type", "application/json")
	if err := json.MarshalWrite(w, found); err != nil {
		log.Print("answering: ", err)
	}
}

func main() {
	http.HandleFunc("GET /orders/{id}", where)
	log.Print("listening on localhost:8080")
	log.Fatal(http.ListenAndServe("localhost:8080", nil))
}
```

You can probably read it without knowing Go, which is one of the better things
about Go.

`strconv.Atoi` returns two values, the number and an error. There is no
exception that could fly past you. The error is an ordinary value beside the
number, and it's up to you to look at it. You can drop it, and exercise 5 shows
what that costs. You will write `if err != nil` a great many times, and
[chapter 4](./errors.md) is about making it worth the typing.

The route is a string with a method and a placeholder in it. `net/http` learned
to read those in Go 1.22.[^mux] Before that you took the path apart by hand, or
used a router from somewhere else, and a lot of advice on the internet still
tells you to.

And `found` is a copy. Setting `found.Minutes` changes our copy and leaves the
map alone, which is what we want here. In JavaScript or Python the same lines
would have changed the shared object. That one difference causes a surprising
share of the bugs in a newcomer's first month, and chapters 2 and 3 return to
it.

This server isn't ready for the public. It has no timeouts, it keeps its data in
a variable, and anybody who can count can follow everybody's food.
[Chapter 17](./http-servers-and-clients.md) fixes the first,
[chapter 18](./databases.md) the second, and [chapter 25](./security.md) the
third.

### Run it

The code is in the book's `code` directory, and this program is in
[`lessons/start`](./code/lessons/start/main.go). From `code/lessons`:

```sh
$ go run ./start
2026/12/30 08:15:23 listening on localhost:8080
```

In a second terminal, be Bram:

```sh
$ curl localhost:8080/orders/1048211
{"courier":"Wim","meters":1900,"minutes":8}
$ curl localhost:8080/orders/7
no such order
```

The JSON doesn't end in a line break, so your prompt may stick to it. Now try
`curl -i -X POST` with the same address. You get a 405 and an `Allow` header,
and we never wrote a line about either.

## Five commands

`go run` compiled the program, put it in a temporary place, and started it. Four
more commands cover most days.

**`go test`** finds functions whose names start with `Test`, in files that end
in `_test.go`:

```go
func TestMinutes(t *testing.T) {
	for meters, want := range map[int]int{0: 0, 1: 1, 250: 1, 251: 2, 1900: 8} {
		if got := minutes(meters); got != want {
			t.Errorf("minutes(%d) = %d, want %d", meters, got, want)
		}
	}
}
```

There is no assertion library here, just an `if`. Wim's 1,900 meters at 250 a
minute take 7.6 minutes, and Bram should read 8. Suppose Kofi writes the obvious
`meters / metersPerMinute`. Integer division drops the remainder, and the test
says so:

```text
--- FAIL: TestMinutes (0.00s)
    main_test.go:8: minutes(1900) = 7, want 8
    main_test.go:8: minutes(1) = 0, want 1
    main_test.go:8: minutes(251) = 1, want 2
```

Look at the order of those lines. The table has 1 before 1900, and the output
doesn't, because Go visits a map in no particular order.

**`go vet`** reads your code and reports what compiles but looks wrong, such as
a `Printf` whose arguments don't fit its format. Its documentation admits that
it works by heuristics, so it can miss things and be mistaken.[^vet] It is
quick, and `go test` runs some of its checks anyway.

**`gofmt`** formats your code, and it has no settings to discuss. `go fmt ./...`
runs it on a whole project. The three dots mean "this directory and everything
below it", and you'll see them everywhere.

**`go doc`** prints documentation in the terminal, for the exact version you
have:

```sh
$ go doc strconv.Atoi
package strconv // import "strconv"

func Atoi(s string) (int, error)
    Atoi is equivalent to ParseInt(s, 10, 0), converted to type int.
```

Make this one a habit. Search results and assistants happily describe a Go from
four years ago.

The compiler has opinions of its own. Add an import that you don't use, and the
program won't build:

```text
# example.com/lessons/start
start/main.go:8:2: "os" imported and not used
```

It isn't a warning, and there's no flag to turn it into one. The Go FAQ explains
that unused imports slow down compilation, and that an unused variable may be a
bug.[^unused] You'll curse it for a week. Then your editor will manage the
imports, and you'll stop noticing.

### Build it

```sh
$ go build -o tracker ./start
```

This leaves one file, called `tracker`. On our machine it is 9.3 MB, and it
contains the program, the parts of the standard library it uses, and Go's
runtime. Copy it to a machine with the same operating system and processor, and
it runs. That machine doesn't need Go. On Linux, a file that you build on the
spot may still ask for the system's C library, and
[chapter 14](./releasing-programs.md) turns that off.

It doesn't need to be the same kind of machine as yours, either. This builds the
file for an ordinary Linux server, on a Mac:

```sh
$ GOOS=linux GOARCH=amd64 go build -o tracker ./start
```

```mermaid
flowchart LR
  accTitle: From source to a running server
  accDescr: The go command compiles your code, the standard library, and the Go runtime into one file for a chosen system, and that file is copied to a server.
  S[Your code] --> B[go build]
  L[Standard library] --> B
  R[Go runtime] --> B
  B --> F[One file for Linux]
  F --> V[Server without Go]
```

_Figure: Everything the program needs is inside the file, so the server has
nothing to install._

Ask the project what went into it:

```sh
$ go list -deps ./start | wc -l
     197
$ go list -deps -f '{{if not .Standard}}{{.ImportPath}}{{end}}' ./start
example.com/lessons/start
```

That is 197 packages, and the second command leaves out those that belong to Go.
The one that's left is ours.

## An editor and a debugger

Use the editor you like, as long as it speaks to `gopls`. That is the Go team's
language server, and it's what gives an editor completion, renaming, and errors
while you type.[^gopls] In VS Code it comes with the Go extension, and GoLand
has its own. Turn on "format on save" and "organize imports on save". Those two
settings remove most of the friction of the first week.

_Delve_ is the debugger. Your editor drives it when you click next to a line
number, and it also works in a terminal:

```sh
$ go install github.com/go-delve/delve/cmd/dlv@latest
$ dlv test ./start
(dlv) break minutes
Breakpoint 1 set at 0x104d879a0 for example.com/lessons/start.minutes() ./sta...
(dlv) continue
> [Breakpoint 1] example.com/lessons/start.minutes() ./start/main.go:24 ...
(dlv) args
meters = 1900
~r0 = 4379419200
(dlv) stepout
Values returned:
	~r0: 8
```

Your first stop may be at another distance, because the test walks through a
map. `~r0` is the name Delve gives to a result without a name. Before the
function has returned, it shows whatever was lying in memory, here some 4.4
billion minutes, or a little over eight thousand years. Wim is slow, but not
that slow. After `stepout` it is 8.

If `dlv` isn't found, the directory that `go install` writes to is missing from
your `PATH`. It is `$(go env GOPATH)/bin`, unless you've set `GOBIN`.

## What we are going to build

The new system is called Dispatch. It keeps track of who is on duty. When a
restaurant has food ready, it offers the order to couriers nearby, and the first
to accept gets it. It follows their positions, shows them live to the customer,
and works out on Monday what each courier has earned, tips included.

It consists of three programs and a library:

```mermaid
flowchart LR
  accTitle: The parts of Dispatch
  accDescr: Couriers and customers talk to dispatchd. Support and operations use dispatchctl, which sends its requests to dispatchd. dispatchd and dispatch-worker use Postgres.
  C[Couriers and customers] --> D[dispatchd]
  O[Support and operations] --> T[dispatchctl]
  D --> P[(Postgres)]
  T --> D
  W[dispatch-worker] --> P
```

_Figure: The server and the worker meet only in the database, so either can be
restarted without asking the other._

`dispatchd` is the server. `dispatch-worker` does what nobody is waiting for,
such as closing offers that went unanswered. `dispatchctl` is what Ruben in
customer support types when a customer calls, and it asks the server like
everybody else. The server and the worker count money with a small library,
`example.com/money`, which starts as a package inside Dispatch. In
[chapter 13](./publishing-a-library.md) we take it out, publish it, and find out
what it's like to have users.

We won't design it all up front. Parts I and II build pieces and break them.
Part IV joins the pieces into a service in the most direct way that works, and
it serves us well until [chapter 24](./architecture.md), when it stops doing so.

The book's present is one moment: Tuesday 12 January 2027, 18:40 in the evening,
UTC. Dispatch has been live since November by then, and many chapters look back
at how it got there. Bram's order comes to 43.50 euros, of which 5.00 is a tip.
He'll be hungry for thirty chapters.

The platform delivers about 2,000 orders a day. The data in `seed.sql` is a much
smaller sample, and the order numbers in this book are made up. Don't work out
the volume from either.

### The code directory

| Directory        | What it holds                                             |
| ---------------- | --------------------------------------------------------- |
| `lessons/`       | Small programs, in directories for most of the chapters   |
| `dispatch-flat/` | Dispatch as it stands before chapter 24                   |
| `dispatch/`      | Dispatch after chapter 24                                 |
| `money/`         | The library, with its second major version in `money/v2/` |
| `modproxy/`      | A module proxy for your own machine, from chapter 13      |
| `libs/`          | Examples that use other people's libraries                |
| `compose.yaml`   | A Postgres for your own machine, filled by `seed.sql`     |

Up to [chapter 17](./http-servers-and-clients.md) you need Go, and on Linux or
Windows a C compiler for the race detector of
[chapter 9](./sync-and-memory-model.md).[^race] From
[chapter 18](./databases.md) on you also need Docker, because Dispatch keeps its
data in Postgres.

## Cheat sheet

| Command                       | What it does                                         |
| ----------------------------- | ---------------------------------------------------- |
| `go run ./start`              | Compiles a program and starts it                     |
| `go test ./...`               | Runs all tests in this directory and below           |
| `go vet ./...`                | Reports code that compiles but looks wrong           |
| `go fmt ./...`                | Formats all code                                     |
| `go doc net/http.Error`       | Prints the documentation of one name                 |
| `go build -o tracker ./start` | Writes one executable file, called `tracker`         |
| `go install path@version`     | Builds a program and puts it in Go's `bin` directory |
| `go list -deps ./start`       | Lists every package that a program is built from     |
| `go env GOPATH`               | Prints one of the go command's settings              |
| `dlv test ./start`            | Starts the debugger on a package's tests             |

## Self-check

1. A colleague says that Go's standard library has no dependencies, so using it
   is free. What is wrong with that, and why does this book prefer it anyway?
2. Why does `go build` make a file that runs on a machine without Go, and what
   makes that file 9 MB?
3. Your project's `go.mod` asks for a newer Go than the one you installed. What
   happens when you run `go test`?
4. `found.Minutes = ...` did not change the map. What would the server have done
   in JavaScript, and when would you notice?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Add order 1048212 to the map, carried by a courier who is 0 meters
   away. What does the server answer, and is it what you'd tell the customer?
2. **Easy.** Build the program for Windows on a 64-bit Intel machine. Find the
   two values you need with `go tool dist list`.
3. **Easy.** Use `go doc` to find out what `http.Error` does to the headers of a
   response, and what it leaves for the caller to do.
4. **Medium.** Delete the `return` after "no such order". Predict what Bram sees
   for order 7. Then run it, and explain the output.
5. **Medium.** This version compiles and passes a quick look. Find the two bugs
   that a customer would meet and the two that only a developer would, and
   repair them.

   ```go
   func where(w http.ResponseWriter, r *http.Request) {
   	id, _ := strconv.Atoi(r.PathValue("id"))
   	found := rides[id]
   	found.Minutes = minutes(found.Meters)
   	json.MarshalWrite(w, found)
   }
   ```

6. **Hard.** Couriers slow down in the rain. Let the server read the speed from
   an environment variable, `METERS_PER_MINUTE`, when it starts. Decide what
   happens when it's missing, when it's `fast`, and when it's `0`. Then write a
   test that would have caught the last one.

## Sources

[^cox]:
    Russ Cox,
    [_passing torches to Austin and Cherry_](https://groups.google.com/g/golang-dev/c/0OqBkS2RzWw),
    golang-dev mailing list, 1 August 2024.

[^deps]:
    Russ Cox,
    [_Our Software Dependency Problem_](https://research.swtch.com/deps),
    research!rsc, 2019.

[^compat]:
    The Go Authors,
    [_Go 1 and the Future of Go Programs_](https://go.dev/doc/go1compat),
    go.dev.

[^releases]:
    The Go Authors, [_Release History_](https://go.dev/doc/devel/release),
    go.dev, and [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27), 2026.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.

[^toolchain]:
    The Go Authors, [_Go Toolchains_](https://go.dev/doc/toolchain), go.dev.

[^mux]:
    The Go Authors, [_Go 1.22 Release Notes_](https://go.dev/doc/go1.22),
    section "Enhanced routing patterns", 2024.

[^vet]:
    The Go Authors, [_vet command_](https://pkg.go.dev/cmd/vet), Go 1.27
    documentation, 2026.

[^unused]:
    The Go Authors,
    [_Frequently Asked Questions_](https://go.dev/doc/faq#unused_variables_and_imports),
    go.dev.

[^gopls]:
    The Go Authors,
    [_Gopls: The language server for Go_](https://go.dev/gopls/), go.dev.

[^race]:
    The Go Authors,
    [_Data Race Detector_](https://go.dev/doc/articles/race_detector), section
    "Requirements", go.dev.

## Further reading

- The Go Authors, [_A Tour of Go_](https://go.dev/tour/). An hour in the
  browser, if you'd like to have seen every piece of syntax once before
  [chapter 1](./values-types-control-flow.md).
- Russ Cox's article on dependencies, cited above. He wrote it two months after
  the `event-stream` attack was discovered, and it takes that attack apart.
- Alan Donovan and Brian Kernighan, _The Go Programming Language_,
  Addison-Wesley, 2015. It predates modules and generics, and it's still the
  best prose about the language itself.
