---
title: Cheat sheets
summary:
  Tables and short programs for looking things up, from what a symptom usually
  means to a first server with sane settings.
type: appendix
status: reviewed
tags: [go, reference, debugging]
last-verified: 2026-12-30
chapter: B
---

# Cheat sheets

This is the page to leave open in the other window. It doesn't explain much. The
number at the end of a row is the chapter that does.

If something is broken right now, start with the first table. If you've just
come from TypeScript or Python, start at the bottom.

## When something is wrong

Don't restart it yet. Two files tell you more than an hour of guessing, and they
go away with the process:

```sh
curl -s -o goroutines.txt 'localhost:6060/debug/pprof/goroutine?debug=1'
curl -s -o heap.pprof localhost:6060/debug/pprof/heap
```

Without that port, `kill -QUIT` followed by the process number prints every
goroutine to stderr. It also ends the program, so make it the last thing you do.

### A program that's running

| What you see                                              | Look at                                                       | It's often                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nothing answers, and the CPU has nothing to do            | The goroutine profile, twice                                  | A lock held during a network call, or [two locks in two orders](./sync-and-memory-model.md#two-locks-and-a-silent-server) ([27](./profiling-and-performance.md#when-nothing-moves-at-all))                                                                                                          |
| Everybody waits for the database, and Postgres is bored   | `WaitCount` in `db.Stats()`, or `db.Stat()` in pgxpool        | Rows that nobody closed ([18](./databases.md#the-worker-that-stopped-asking))                                                                                                                                                                                                                       |
| One request is slow, and the CPU has nothing to do        | `Total samples` beside the time it took, then a trace         | Many small questions, asked one after another ([27](./profiling-and-performance.md#working-or-waiting), [18](./databases.md#thirteen-questions-for-one-list))                                                                                                                                       |
| Pauses of up to 100 ms, only in a container               | `nr_throttled` in `cpu.stat`                                  | An old `GOMAXPROCS`, or a `go` line below 1.25 ([26](./inside-go.md#the-container-can-stop-every-thread))                                                                                                                                                                                           |
| Memory climbs for days                                    | The number of goroutines, and two heap profiles an hour apart | Goroutines that nobody ends ([10](./context-and-patterns.md#who-is-still-in-there)), answers whose body nobody closes ([17](./http-servers-and-clients.md#the-pool-you-already-have)), or a small slice of a large array ([2](./slices-maps-strings.md#a-small-slice-can-hold-on-to-a-large-array)) |
| Exit code 137                                             | Whether anybody had asked it to stop                          | Too little memory if nobody had, a slow goodbye if somebody had ([29](./building-shipping-running.md#how-much-machine-it-gets))                                                                                                                                                                     |
| `gcBgMarkWorker` at the top of a CPU profile              | The live heap beside `GOMEMLIMIT`                             | A limit too close to what's in use ([27](./profiling-and-performance.md#memory-tell-it-where-the-wall-is))                                                                                                                                                                                          |
| `context deadline exceeded`, and there are five deadlines | `context.Cause(ctx)`                                          | Nobody gave the deadlines names ([10](./context-and-patterns.md#who-ran-out-of-patience))                                                                                                                                                                                                           |
| The client got `EOF`, and your log says 200               | `WriteTimeout`                                                | A handler that took longer than that ([17](./http-servers-and-clients.md#the-clock-that-nobody-hears))                                                                                                                                                                                              |
| Each deploy cuts off a few requests                       | The last lines of `main`                                      | It returns when `Shutdown` begins ([17](./http-servers-and-clients.md#hanging-up-politely))                                                                                                                                                                                                         |
| A report is too short, and there's no error               | `rows.Err()`, `scanner.Err()`                                 | The loop ended early, and nobody asked why ([18](./databases.md#reading-rows-to-the-end), [15](./files-and-streams.md#the-notes-stop-at-1912))                                                                                                                                                      |
| An error that prints as `<nil>`                           | `%T` instead of `%v`                                          | A nil pointer inside an `error` ([3](./structs-methods-interfaces.md#an-interface-is-a-pair))                                                                                                                                                                                                       |
| Two lists end with the same person                        | Every `append` to a slice you were given                      | Two slices of one array ([2](./slices-maps-strings.md#what-append-really-does))                                                                                                                                                                                                                     |
| `assignment to entry in nil map`                          | Where the map should have been made                           | A struct built without its constructor ([2](./slices-maps-strings.md#missing-is-not-an-error))                                                                                                                                                                                                      |
| `concurrent map writes`, and `recover` didn't help        | `go test -race`                                               | A map without a mutex ([2](./slices-maps-strings.md#one-map-two-goroutines), [9](./sync-and-memory-model.md#a-lock-and-the-things-it-guards))                                                                                                                                                       |
| `send on closed channel`                                  | Who calls `close`                                             | A receiver, or one of several senders ([8](./goroutines-channels-select.md#who-closes))                                                                                                                                                                                                             |
| One panic took the server down                            | The `go` statements in your handlers                          | A goroutine that `net/http` doesn't watch over ([8](./goroutines-channels-select.md#one-panic-ends-them-all))                                                                                                                                                                                       |
| `unknown time zone`, only in the image                    | `-tags timetzdata`                                            | An image without time zones ([29](./building-shipping-running.md#five-oclock-in-a-city-it-has-never-heard-of))                                                                                                                                                                                      |
| "No such file" for a program that's there                 | `CGO_ENABLED=0`                                               | An image without a C library ([14](./releasing-programs.md#it-works-here-and-is-not-found-there))                                                                                                                                                                                                   |

### A program that won't build, or a test you can't trust

| What you see                                    | Look at                                              | It's often                                                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| It builds here and fails in CI                  | The command under this table, in a fresh clone       | A `go.work`, or a `replace` with a directory ([11](./modules-and-versions.md#back-to-friday))                                  |
| `go.mod requires go >= 1.27.5`                  | `go version`, and `GOTOOLCHAIN`                      | An older Go that may not fetch a newer one ([11](./modules-and-versions.md#which-go-is-running))                               |
| `missing go.sum entry`                          | `go mod tidy -diff`                                  | A `go.mod` edited by hand, or a `replace` that went ([11](./modules-and-versions.md#back-to-friday))                           |
| `checksum mismatch`                             | Who published that version, and when                 | A tag that was moved, or an attack. Leave `go.sum` alone until you know ([11](./modules-and-versions.md#what-gosum-remembers)) |
| `undefined`, and you're looking right at it     | `go list -f '{{.IgnoredGoFiles}}'`                   | A file called `something_linux.go` ([7](./packages-and-layout.md#the-file-that-wasnt-there))                                   |
| `import cycle not allowed`                      | The message, from top to bottom                      | Two packages that are really one ([7](./packages-and-layout.md#three-ways-out-of-a-cycle))                                     |
| `method Add has pointer receiver`               | The value you passed                                 | A missing `&` ([3](./structs-methods-interfaces.md#what-an-interface-can-hold))                                                |
| `all goroutines are asleep`                     | The brackets after `goroutine 1`                     | A channel that nobody closes, or nobody reads ([8](./goroutines-channels-select.md#all-goroutines-are-asleep))                 |
| Green, and it says `(cached)`                   | `-count=1`                                           | A test whose database changed ([21](./testing.md#passed-an-hour-ago))                                                          |
| One run in eighty fails                         | `-race -count=1000`, `-shuffle=on`, `-cpu 1,4`       | An order that nobody promised ([21](./testing.md#one-in-eighty))                                                               |
| A `synctest` test hangs                         | `-timeout 5s`, then the goroutines without `durable` | A mutex or a real connection in the bubble ([22](./fuzzing-benchmarks-synctest.md#what-moves-the-clock))                       |
| Something changed when you raised the `go` line | `go list -f '{{.DefaultGODEBUG}}'` with the old line | Old behavior that ended ([11](./modules-and-versions.md#old-behavior-on-request))                                              |

```sh
GOTOOLCHAIN=local GOENV=off GOWORK=off GOFLAGS= go build ./...
```

## Syntax on a page

This compiles, and a comment says what comes out wherever you might wonder.
[Chapter 1](./values-types-control-flow.md) and
[chapter 3](./structs-methods-interfaces.md) take it slowly.

```go
// Command syntax shows the language on one page.
package main

import (
	"errors"
	"fmt"
	"strings"
)

// Order can be used by other packages, because its name has a capital letter.
type Order struct {
	ID     int
	Status Status
	Tip    *int64 // nil when nobody has answered
	Items  []string
}

type Status int

const (
	Unknown Status = iota // 0, what a Status holds when nobody set it
	Ready
	Delivered
)

var ErrEmpty = errors.New("nothing in it")

// Add changes the order, so it takes a pointer. Count gets a copy.
func (o *Order) Add(items ...string) { o.Items = append(o.Items, items...) }
func (o Order) Count() int           { return len(o.Items) }

// A Counter is anything with this method. Nobody has to declare that it fits.
type Counter interface{ Count() int }

func First[T any](list []T) (first T, ok bool) {
	if len(list) == 0 {
		return first, false
	}
	return list[0], true
}

func check(o Order) error {
	if o.Count() == 0 {
		return fmt.Errorf("order %d: %w", o.ID, ErrEmpty)
	}
	return nil
}

func main() {
	defer fmt.Println("printed last, when main returns")

	bram := Order{ID: 1048211, Status: Ready, Tip: new(int64(500))} // Go 1.26
	bram.Add("pide", "pide", "kunefe")

	if item, ok := First(bram.Items); ok {
		fmt.Println(item, "and", bram.Count()-1, "more") // pide and 2 more
	}
	if err := check(Order{ID: 7}); errors.Is(err, ErrEmpty) {
		fmt.Println(err) // order 7: nothing in it
	}

	perItem := map[string]int{}
	for _, item := range bram.Items { // the index comes first
		perItem[item]++
	}
	for i := range 3 { // 0, 1, 2 (Go 1.22)
		fmt.Print(i, " ")
	}
	for perItem["pide"] > 0 { // the while loop
		perItem["pide"]--
	}

	switch { // no fallthrough, and the first true case wins
	case bram.Status == Delivered, bram.Tip == nil:
		fmt.Println("done, or no tip")
	case *bram.Tip >= 500:
		fmt.Println("generous")
	}

	var c Counter = bram
	switch v := c.(type) {
	case Order:
		fmt.Println("an order with status", v.Status)
	default:
		fmt.Printf("a %T\n", v)
	}

	shout := func(s string) string { return strings.ToUpper(s) + "!" }
	fmt.Println(shout("ready"), `raw \n text`)
}
```

The small things that send you to a search engine:

| You want                              | Write                                                                  | Chapter                                                            |
| ------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------ |
| A value, its fields, its type         | `%v`, `%+v`, `%T`, and `%q` to see the spaces                          | [4](./errors.md#write-the-message-for-ines)                        |
| A default for an empty value          | `cmp.Or(name, "guest")` (Go 1.22)                                      | [23](./patterns-and-antipatterns.md#a-struct-with-names-on-it)     |
| Half a minute                         | `30 * time.Second`, or `time.Duration(n) * time.Second`                | [1](./values-types-control-flow.md#the-retry-that-stopped-waiting) |
| The same time next week               | `t.AddDate(0, 0, 7)`, with `t` in the city's zone                      | [1](./values-types-control-flow.md#the-sunday-with-23-hours)       |
| The same moment                       | `a.Equal(b)`                                                           | [1](./values-types-control-flow.md#two-times-that-are-the-same)    |
| A date as text                        | `t.Format("2006-01-02 15:04")`                                         | [1](./values-types-control-flow.md#write-it-like-2-january-2006)   |
| Out of a loop, from inside a `switch` | `break` with a label, or `return`                                      | [1](./values-types-control-flow.md#branches-and-loops)             |
| Your own slice type to fit            | `func F[S ~[]E, E any](s S)`                                           | [5](./generics.md#why-slicescontains-has-two-parameters)           |
| Something to `range` over             | `func(yield func(T) bool)`, and stop when `yield` says false (Go 1.23) | [6](./iterators.md#when-yield-says-stop)                           |

## Slices and maps

Assigning a slice copies a small header, and both headers look at the same
array.

| You write                  | Do the two share?                                    | Chapter                                                                  |
| -------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------ |
| `b := a`, or `f(a)`        | Yes                                                  | [2](./slices-maps-strings.md#a-slice-is-a-view)                          |
| `b := a[1:3]`              | Yes, and `append(b, x)` writes over `a[3]`           | [2](./slices-maps-strings.md#what-append-really-does)                    |
| `b := slices.Clip(a[1:3])` | The elements, until the next `append` moves `b` away | [2](./slices-maps-strings.md#three-ways-out)                             |
| `b := slices.Clone(a)`     | No, but pointers and slices inside still do          | [2](./slices-maps-strings.md#three-ways-out)                             |
| `b := a`, for an array     | No                                                   | [2](./slices-maps-strings.md#a-slice-is-a-view)                          |
| `b := a`, for a struct     | No, except for the slices, maps, and pointers in it  | [1](./values-types-control-flow.md#everything-is-a-copy)                 |
| `n := m`, for a map        | Yes. `maps.Clone(m)` copies one level                | [2](./slices-maps-strings.md#who-owns-this-slice)                        |
| `for _, v := range a`      | No. Write to `a[i]` if you mean it                   | [2](./slices-maps-strings.md#the-loop-variable-is-a-copy)                |
| `s := string(b)`           | No. But a piece of a string keeps all of it alive    | [2](./slices-maps-strings.md#a-small-slice-can-hold-on-to-a-large-array) |

`make([]int, 3)` already has three zeros in it, and `append` goes behind them.
You probably meant `make([]int, 0, 3)`.

Nil is less trouble than you'd expect:

| Operation                              | nil slice      | nil map        |
| -------------------------------------- | -------------- | -------------- |
| `len`, `range`, `clear`                | Fine           | Fine           |
| Reading `x[k]`                         | **Panics**     | The zero value |
| Adding                                 | `append` works | **Panics**     |
| `delete(m, k)`                         |                | Fine           |
| JSON with `encoding/json`              | `null`         | `null`         |
| JSON with `encoding/json/v2` (Go 1.27) | `[]`           | `{}`           |

`v, ok := m[k]` tells a missing key from a zero. For a stable order, range over
`slices.Sorted(maps.Keys(m))` (Go 1.23).

## Errors

| You want                           | Write                                                             | Chapter                                                          |
| ---------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| To add what you were doing         | `fmt.Errorf("load order %d: %w", id, err)`                        | [4](./errors.md#write-the-message-for-ines)                      |
| To hide what's below you           | The same with `%v`                                                | [4](./errors.md#w-is-a-promise)                                  |
| To ask whether it's this one       | `errors.Is(err, sql.ErrNoRows)`, never `==`                       | [4](./errors.md#asking-an-error-what-it-is)                      |
| To get the details out             | `e, ok := errors.AsType[*fs.PathError](err)` (Go 1.26)            | [4](./errors.md#when-yes-or-no-isnt-enough)                      |
| To report several at once          | `errors.Join(errs...)`, which is nil if all of them are (Go 1.20) | [4](./errors.md#several-things-wrong-at-once)                    |
| To say that all went well          | `return nil`, and never a nil `*MyError`                          | [3](./structs-methods-interfaces.md#return-error-and-return-nil) |
| Not to lose the error from `Close` | `defer func() { err = errors.Join(err, f.Close()) }()`            | [4](./errors.md#when-closing-fails)                              |
| To stop the program                | Return to `main`, and call `os.Exit(1)` only there                | [4](./errors.md#leave-through-main)                              |

Log an error or return it. Whoever does both has every failure in the log twice.
The deferred `Close` needs a named result, `(err error)`, or it sets a variable
that nobody reads.

## Goroutines and channels

This is what each operation does.[^spec] The last column is where the panics
are:

| Operation            | nil channel    | Open channel                 | Closed channel                      |
| -------------------- | -------------- | ---------------------------- | ----------------------------------- |
| `ch <- v`            | Blocks forever | Waits for a receiver or room | **Panics**                          |
| `v := <-ch`          | Blocks forever | Waits for a value            | What's left, then zero values       |
| `v, ok := <-ch`      | Blocks forever | `ok` is true                 | `ok` is false when nothing is left  |
| `for v := range ch`  | Blocks forever | Waits for each value         | What's left, then it ends           |
| `close(ch)`          | **Panics**     | Closes it                    | **Panics**                          |
| A `case` in `select` | Never chosen   | Chosen when it needn't wait  | Always ready, and a send **panics** |
| `len(ch)`, `cap(ch)` | 0 and 0        | What's in it, and its size   | The same                            |

| You want                               | Take                                           | Chapter                                                                  |
| -------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------ |
| To hand a value to somebody else       | A channel, and the sender closes it            | [8](./goroutines-channels-select.md#who-closes)                          |
| To protect a value that stays          | `sync.Mutex`, never held during a network call | [9](./sync-and-memory-model.md#hold-it-for-memory-never-for-the-network) |
| A counter                              | `atomic.Int64` (Go 1.19)                       | [9](./sync-and-memory-model.md#when-its-only-a-number)                   |
| To wait for goroutines that can't fail | `wg.Go(f)` and `wg.Wait()` (Go 1.25)           | [9](./sync-and-memory-model.md#waiting-for-everybody)                    |
| To wait for some that can              | `errgroup.WithContext`, and `SetLimit` first   | [10](./context-and-patterns.md#twelve-months-at-once)                    |
| One limit for all requests together    | A buffered channel as a counter                | [10](./context-and-patterns.md#the-limit-belongs-to-the-computer)        |
| To do it once                          | `sync.OnceValue(f)` (Go 1.21)                  | [9](./sync-and-memory-model.md#do-it-once)                               |

Before each `go`, you should know who ends it, how it hears about that, and who
waits for it
([8](./goroutines-channels-select.md#three-questions-before-every-go)). A
goroutine that sends a single result gets `make(chan T, 1)`, so that it can
leave even if nobody is listening anymore.

## Contexts

| You want                          | Write                                                       | Chapter                                                         |
| --------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------- |
| The first parameter               | `ctx context.Context`, and never a struct field             | [10](./context-and-patterns.md#first-parameter-every-time)      |
| A deadline                        | `context.WithTimeout(ctx, d)`, then `defer cancel()`        | [10](./context-and-patterns.md#patience-in-writing)             |
| A deadline that says whose it was | `context.WithTimeoutCause(ctx, d, err)` (Go 1.21)           | [10](./context-and-patterns.md#who-ran-out-of-patience)         |
| The reason it ended               | `context.Cause(ctx)` (Go 1.20)                              | [10](./context-and-patterns.md#who-ran-out-of-patience)         |
| To wait and still listen          | `select` with `<-ctx.Done()` beside the other case          | [8](./goroutines-channels-select.md#whichever-comes-first)      |
| Work that outlives the request    | `context.WithoutCancel(ctx)`, with a new deadline (Go 1.21) | [10](./context-and-patterns.md#the-elevator)                    |
| To know about Ctrl+C and SIGTERM  | `signal.NotifyContext`, in `main`                           | [19](./command-line-and-config.md#when-somebody-presses-ctrl-c) |
| One for a test                    | `t.Context()` (Go 1.24)                                     | [21](./testing.md#a-test-is-a-function-that-complains)          |

A context asks, and nobody is stopped by force. A loop that computes has to look
at `ctx.Err()` now and then. In `WithTimeoutCause`, wrap
`context.DeadlineExceeded` in your error, so that `errors.Is` still finds it.

## The go command

A pattern like `./...` stops at the edge of the module. In a workspace, `work`
stands for all of its modules (Go 1.25). The explanations are in
[chapter 11](./modules-and-versions.md#a-tour-of-the-go-command), unless a row
says otherwise.

### Building and running

| Command                                                | What it does                                                                                                                             |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `go run ./cmd/dispatchd`                               | Builds it, runs it, and leaves no file in your directory                                                                                 |
| `go build -o bin/ ./...`                               | Builds everything, and puts the programs in `bin/`                                                                                       |
| `go install example.com/tool@v1.2.3`                   | Installs a program, and leaves your `go.mod` alone                                                                                       |
| `GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build ./...` | Builds for another machine, without C. `go tool dist list` names them all ([14](./releasing-programs.md#colleagues-who-dont))            |
| `go build -trimpath -ldflags='-s -w' ./...`            | Leaves out your paths and the debugger's tables ([14](./releasing-programs.md#ten-megabytes))                                            |
| `go build -ldflags='-X main.server=https://…'`         | Sets a string variable. Versions no longer need it ([14](./releasing-programs.md#the-old-way-with-linker-flags))                         |
| `go build -race ./...`                                 | Reports data races while it runs. For tests, too slow for all of production ([9](./sync-and-memory-model.md#let-the-race-detector-look)) |
| `go build -gcflags=-m=2 ./offers`                      | Says what moves to the heap, and why ([27](./profiling-and-performance.md#an-allocation-that-was-nearly-free))                           |
| `go version -m bin/dispatchd`                          | Shows the commit, the Go version, and the modules in a file ([14](./releasing-programs.md#what-the-file-already-knew))                   |

If a file named `default.pgo` lies beside `main`, `go build` uses it
([27](./profiling-and-performance.md#the-compiler-can-read-a-profile-too)).

### Asking

| Command                                         | What it answers                             |
| ----------------------------------------------- | ------------------------------------------- |
| `go doc -src strings.CutLast`                   | What does it do, and how?                   |
| `go doc github.com/jackc/pgx/v5@v5.7.0 Connect` | And in a version I don't have? (Go 1.27)    |
| `go list -m all`                                | Which versions were chosen?                 |
| `go list -m -u all`                             | Which could be newer?                       |
| `go list -m -versions example.com/geo`          | Which are there?                            |
| `go list -deps ./cmd/dispatchd`                 | What is really in this program?             |
| `go mod why -m golang.org/x/text`               | Who brought this here?                      |
| `go mod graph`                                  | Who asked for which version?                |
| `go env -changed`                               | What's different on this machine? (Go 1.23) |
| `go env GOMOD GOWORK`                           | Which files are in force here?              |

### Changing

| Command                                       | What it does                                                                                                                                 |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `go get example.com/geo@v1.5.1`               | Moves to that version, and to what it needs. `@none` removes it                                                                              |
| `go get -u=patch ./...`                       | Takes patch releases, and whatever those require. Plain `-u` takes everything newer ([12](./living-with-dependencies.md#upgrade-on-purpose)) |
| `go get go@1.27.5 toolchain@none`             | Raises the `go` line                                                                                                                         |
| `go get -tool example.com/gen@v0.4.0`         | Notes down a tool, and `go tool gen` runs it (Go 1.24)                                                                                       |
| `go mod tidy`                                 | Makes `go.mod` agree with your imports. `-diff` only looks (Go 1.23)                                                                         |
| `go mod verify`                               | Checks that nobody has changed the cached modules since the download                                                                         |
| `go mod vendor`                               | Copies the dependencies into the repository ([12](./living-with-dependencies.md#carry-the-source-only-if-you-need-it))                       |
| `go mod edit -replace=example.com/geo=../geo` | Edits `go.mod` from a script                                                                                                                 |
| `go work init . ../geo`                       | Builds with your copy of `geo`. `GOWORK=off` looks away from it ([12](./living-with-dependencies.md#two-checkouts-one-build))                |
| `go env -w GOPRIVATE=git.example.com`         | Remembers a setting. `-u` forgets it ([12](./living-with-dependencies.md#where-does-go-send-the-name))                                       |

### Checking

| Command              | What it does                                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gofmt -l .`         | Names the files that aren't formatted. `go fmt ./...` repairs them                                                                                                    |
| `go vet ./...`       | Finds code that compiles and is wrong ([7](./packages-and-layout.md#what-go-vet-sees))                                                                                |
| `go fix -diff ./...` | Shows what could be written in newer Go. Without `-diff` it rewrites your files, so commit first (Go 1.26, [7](./packages-and-layout.md#let-go-fix-do-the-dull-part)) |
| `go generate ./...`  | Runs the `//go:generate` lines. No build does that for you ([28](./reflection-codegen-unsafe-cgo.md#let-the-toolchain-type-it))                                       |
| `govulncheck ./...`  | Finds known vulnerabilities that you call. `-mode=binary` asks a finished file ([12](./living-with-dependencies.md#read-the-call-before-the-count))                   |
| `golangci-lint run`  | Runs the linters you've chosen ([7](./packages-and-layout.md#one-command-for-many-linters))                                                                           |

`go fix` may find more on a second run, because the first one made room for it.
If you use `encoding/json/v2`, run it with `-omitzero=false`.

## Every line of go.mod

There are ten directives.[^mod]
[Chapter 11](./modules-and-versions.md#ten-directives) shows each of them at
work. "Only you" means the module you're standing in. Whoever imports it never
sees those lines.

| Line                                      | What it says                                              | Who obeys                 |
| ----------------------------------------- | --------------------------------------------------------- | ------------------------- |
| `module example.com/geo`                  | The name that others import                               | Everybody                 |
| `go 1.26.0`                               | The oldest Go that will do, and the rules of the language | Everybody                 |
| `require example.com/units v1.1.0`        | At least this version                                     | Everybody                 |
| `retract v1.5.0 // Mixed up lat and lng.` | Don't use this one of ours                                | Whoever looks for updates |
| `toolchain go1.27.5`                      | The Go to work with, if yours is older                    | Only you                  |
| `godebug default=go1.25`                  | Behave as that release did (Go 1.23)                      | Only you                  |
| `exclude example.com/geo v1.5.0`          | This version doesn't exist                                | Only you                  |
| `replace example.com/geo => ../geo`       | Take the code from there                                  | Only you                  |
| `tool example.com/gen`                    | A program for developers (Go 1.24)                        | Only you                  |
| `ignore ./web/node_modules`               | Not in `./...` (Go 1.25)                                  | Only you                  |

`// indirect` marks a module that you don't import yourself. A comment above
`module` that begins with `// Deprecated:` sends people elsewhere.

In a program, `go` is the version you build with. In a library, it's the oldest
one you test, because it binds everybody who uses you. `go mod init` writes the
version you happen to run, so look at the line. And a module with a `replace` or
an `exclude` can't be installed with `go install …@version`.[^mod]

## Versions and publishing

| Since the last tag             | The next one                         | Chapter                                                         |
| ------------------------------ | ------------------------------------ | --------------------------------------------------------------- |
| You repaired something         | `v1.2.4`                             | [11](./modules-and-versions.md#a-module-is-what-gets-a-version) |
| You added something            | `v1.3.0`                             | [11](./modules-and-versions.md#a-module-is-what-gets-a-version) |
| You broke something, before v1 | `v0.5.0`                             | [13](./publishing-a-library.md#version-zero-is-for-being-wrong) |
| You broke something, after v1  | `v2.0.0`, and the path ends in `/v2` | [13](./publishing-a-library.md#version-2-is-another-module)     |
| You tagged the wrong commit    | One higher, with a `retract` in it   | [13](./publishing-a-library.md#take-it-back-in-public)          |

The tag carries the directory of the module, if it isn't the root of the
repository. A `v2` directory is the exception, and it stays out of the tag:

| Module lives in  | Import path ends in | Tag                 |
| ---------------- | ------------------- | ------------------- |
| `/`              | `money`             | `v1.3.0`            |
| `/v2`            | `money/v2`          | `v2.0.0`            |
| `/libs/money`    | `libs/money`        | `libs/money/v1.3.0` |
| `/libs/money/v2` | `libs/money/v2`     | `libs/money/v2.0.0` |

```sh
go mod tidy -diff && go vet ./... && go test -race ./...
gorelease                      # after the commit, before the tag
git tag v1.3.0
git push origin main v1.3.0
```

[`gorelease`](./publishing-a-library.md#version-zero-is-for-being-wrong)
compares what you export with the last release, and suggests the number. It
reads signatures and can't see that a string now looks different
([13](./publishing-a-library.md#the-friday-release)). For a first release, run
it with `-base=none -version=v0.1.0`.

Never move a tag that has been pushed. Tag a program before you build it, since
the version in the file comes from the tag
([14](./releasing-programs.md#seven-answers-to-one-question)). In CI that takes
a checkout with its history, `fetch-depth: 0` on GitHub.

## Tests

All four kinds in one file, for a function that says how many minutes a courier
needs ([21](./testing.md#cases-in-a-table),
[22](./fuzzing-benchmarks-synctest.md)):

```go
func minutes(meters int) int { return meters/250 + min(meters%250, 1) }

func TestMinutes(t *testing.T) {
	for _, tc := range []struct {
		name         string
		meters, want int
	}{
		{"at the door", 0, 0},
		{"rounds up", 251, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := minutes(tc.meters); got != tc.want {
				t.Errorf("minutes(%d) = %d, want %d", tc.meters, got, tc.want)
			}
		})
	}
}

func FuzzMinutes(f *testing.F) {
	f.Add(1900)
	f.Fuzz(func(t *testing.T, meters int) {
		if m := minutes(meters); meters >= 0 && (m < 0 || m > meters) {
			t.Errorf("minutes(%d) = %d", meters, m)
		}
	})
}

func BenchmarkMinutes(b *testing.B) {
	b.ReportAllocs()
	for b.Loop() {
		minutes(1900)
	}
}

func TestOfferEnds(t *testing.T) {
	synctest.Test(t, func(t *testing.T) { // a minute here takes no time
		ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
		defer cancel()
		synctest.Sleep(45*time.Second - time.Nanosecond)
		if ctx.Err() != nil {
			t.Error("too early")
		}
		synctest.Sleep(time.Nanosecond)
		if ctx.Err() == nil {
			t.Error("still open")
		}
	})
}
```

| Command                                                     | What it does                                                                                                        |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `go test ./...`                                             | Runs the tests of whatever has changed since the last time                                                          |
| `go test -race -shuffle=on ./...`                           | Looks for races, and for tests that need each other ([21](./testing.md#one-in-eighty))                              |
| `go test -run '^TestMinutes$/rounds' -v ./offers`           | Runs a single case                                                                                                  |
| `go test -count=1 ./...`                                    | Runs them even if nothing changed ([21](./testing.md#passed-an-hour-ago))                                           |
| `go test -coverprofile=c.out ./...`                         | Writes down what ran. `go tool cover -html=c.out` shows it ([21](./testing.md#what-the-percentage-knows))           |
| `go test -run '^$' -fuzz FuzzMinutes -fuzztime 1m ./offers` | Looks for an input that breaks it. Commit what it finds ([22](./fuzzing-benchmarks-synctest.md#commit-the-crasher)) |
| `go test -run '^$' -bench Minutes -count 10 ./offers`       | Measures ten times ([22](./fuzzing-benchmarks-synctest.md#ten-runs-and-a-second-opinion))                           |
| `benchstat old.txt new.txt`                                 | Compares two such files. `~` means that it found no difference                                                      |

A fuzz test can't know the right answer, so check something that always holds.
Run the old and the new benchmark in turns, because a laptop that gets warm is
also a difference. `b.Loop` needs Go 1.24.

Inside `synctest.Test` (Go 1.25) the clock jumps ahead when every goroutine is
waiting. `synctest.Sleep` (Go 1.27) also lets the others finish first. Keep real
networks out of it
([22](./fuzzing-benchmarks-synctest.md#a-server-in-the-bubble)).

## Profiles and traces

Serve them on a port of their own that only you can reach, such as
`127.0.0.1:6060` ([20](./logs-metrics-traces.md#the-door-at-the-back)).

| The question                   | Under `/debug/pprof/`                                             |
| ------------------------------ | ----------------------------------------------------------------- |
| What is computing?             | `profile?seconds=10`                                              |
| What is still in memory?       | `heap`                                                            |
| Who allocates?                 | `allocs`                                                          |
| Where does everybody stand?    | `goroutine?debug=1`                                               |
| Who will never wake?           | `goroutineleak` (Go 1.27). It misses some, so zero proves nothing |
| Where do goroutines wait?      | `block`, after `runtime.SetBlockProfileRate(100_000)`             |
| Who holds the others up?       | `mutex`, after `runtime.SetMutexProfileFraction(100)`             |
| What happened, in which order? | `trace?seconds=2`                                                 |

| Command                                                       | What it shows                                                |
| ------------------------------------------------------------- | ------------------------------------------------------------ |
| `go tool pprof -top cpu.pprof`                                | Which functions do the work                                  |
| `go tool pprof -top -cum cpu.pprof`                           | Which functions lead there                                   |
| `go tool pprof -list compute cpu.pprof`                       | One function, line by line                                   |
| `go tool pprof -http=localhost:8080 cpu.pprof`                | The flame graph, in a browser                                |
| `go tool pprof -sample_index=alloc_objects -top allocs.pprof` | Who allocates most often, where the default is most bytes    |
| `go tool pprof -top -diff_base old.pprof new.pprof`           | What has grown                                               |
| `go tool trace trace.out`                                     | The timeline, in a browser                                   |
| `go tool trace -pprof=sync trace.out > sync.pprof`            | Where goroutines waited for channels and locks, as a profile |

Read `Total samples` before anything else. If a request took two seconds and the
samples add up to a tenth of one, it was waiting. A CPU profile can't tell you
for what ([27](./profiling-and-performance.md#working-or-waiting)).

## The runtime's settings

Most services need two settings: `GOMEMLIMIT`, and a limit on their database
connections, which is in the second table.
[Chapter 27](./profiling-and-performance.md#two-settings-and-then-stop) has the
measurements.

| Setting                | If you do nothing                                                              | Our advice                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GOMEMLIMIT` (Go 1.19) | No limit                                                                       | 90 to 95 percent of the container, so `230MiB` for 256 MB. Write `MiB`, because `230MB` doesn't start ([27](./profiling-and-performance.md#memory-tell-it-where-the-wall-is)) |
| `GOMAXPROCS`           | Follows the container's CPU limit on Linux, with a `go` line of 1.25 or higher | Leave it, and remove old overrides ([27](./profiling-and-performance.md#cpu-raise-the-line-drop-the-library))                                                                 |
| `GOGC`                 | 100                                                                            | Leave it. A run with `off` shows the most you could win ([27](./profiling-and-performance.md#the-collector-last))                                                             |
| `GOTRACEBACK`          | `single`                                                                       | `all` for a server, so that a crash shows every goroutine ([27](./profiling-and-performance.md#the-rest-of-the-panel))                                                        |
| `GODEBUG=gctrace=1`    | Off                                                                            | One line for each collection, while you're looking ([26](./inside-go.md#who-pays-for-the-mark-work))                                                                          |

`GOMEMLIMIT` is a soft limit. Go exceeds it rather than spend all its time
collecting ([26](./inside-go.md#a-memory-limit-go-can-exceed)). To see what a
program ended up with, log both when it starts:

```go
logger.Info("limits", "procs", runtime.GOMAXPROCS(0),
	"memory", debug.SetMemoryLimit(-1)) // -1 only asks
```

More evenings are lost to the limits in your own code
([27](./profiling-and-performance.md#the-limits-in-your-own-code)):

| Limit                 | If you do nothing                               | Set                                                 |
| --------------------- | ----------------------------------------------- | --------------------------------------------------- |
| `database/sql`        | No maximum, and it keeps 2                      | `SetMaxOpenConns` and `SetMaxIdleConns`, both to 10 |
| `pgxpool`             | 4, or one per CPU of the machine if that's more | `MaxConns = 10`                                     |
| `MaxIdleConnsPerHost` | 2                                               | As many as you use at once with one host            |
| `errgroup`            | No limit                                        | `SetLimit`                                          |

## A first server

It logs JSON, gives every request five seconds, and lets a deploy pass without
anybody noticing. The route patterns need Go 1.22. Set `ADDR` and
`DATABASE_URL`, and run it.

```go
// Command first is a server with a logger, a database, and a polite end.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	workLimit = 5 * time.Second  // per request, well below WriteTimeout
	drain     = 5 * time.Second  // until the proxy has seen the 503
	farewell  = 10 * time.Second // for requests that have begun
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	ctx, stop := signal.NotifyContext(
		context.Background(), os.Interrupt, syscall.SIGTERM)
	context.AfterFunc(ctx, stop) // a second Ctrl+C ends it at once
	if err := run(ctx, logger, os.Getenv); err != nil {
		logger.Error("stopped", "error", err)
		os.Exit(1)
	}
}

func run(
	ctx context.Context, logger *slog.Logger, getenv func(string) string,
) error {
	db, err := open(ctx, getenv("DATABASE_URL"))
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer db.Close()

	server := &http.Server{
		Addr:              getenv("ADDR"), // ":8080" in a container
		Handler:           withLimit(routes(ctx, logger, db)),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       time.Minute,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelError),
	}
	failed := make(chan error, 1)
	go func() { failed <- server.ListenAndServe() }()
	logger.InfoContext(ctx, "listening", "addr", server.Addr)
	select {
	case err := <-failed:
		return fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
	}

	logger.InfoContext(ctx, "leaving", "cause", context.Cause(ctx))
	time.Sleep(drain) // requests are still answered, and /readyz says 503
	last, cancel := context.WithTimeout(context.WithoutCancel(ctx), farewell)
	defer cancel()
	return server.Shutdown(last)
}

func open(ctx context.Context, url string) (*pgxpool.Pool, error) {
	if url == "" {
		return nil, errors.New("DATABASE_URL is empty")
	}
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	config.MaxConns = 10 // times all processes, during a deploy
	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, workLimit)
	defer cancel()
	if err := db.Ping(ctx); err != nil { // the first real connection
		db.Close()
		return nil, err
	}
	return db, nil
}

func withLimit(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), workLimit)
		defer cancel()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func routes(
	leaving context.Context, logger *slog.Logger, db *pgxpool.Pool,
) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent) // asks nobody
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		if leaving.Err() != nil || db.Ping(r.Context()) != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /now", func(w http.ResponseWriter, r *http.Request) {
		var now time.Time
		err := db.QueryRow(r.Context(), "SELECT now()").Scan(&now)
		if err != nil {
			logger.ErrorContext(r.Context(), "now", "error", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		fmt.Fprintln(w, now.UTC().Format(time.RFC3339))
	})
	return mux
}
```

`/healthz` asks nobody, so a slow database doesn't get your servers restarted
([29](./building-shipping-running.md#alive-is-one-question-ready-is-another)).
The five seconds of `drain` give the proxy time to hear the 503
([29](./building-shipping-running.md#the-proxy-has-to-hear-it-first)). Together
with `farewell` that's 15 seconds, so whatever stops the process must allow
more. On your own machine, the second Ctrl+C is for the impatient.

`WriteTimeout` also ends a long download or a stream of events. Those need their
own deadline ([17](./http-servers-and-clients.md#one-route-needs-longer)).

If your server calls others, make one client and keep it. `http.DefaultClient`
waits forever ([17](./http-servers-and-clients.md#being-somebodys-client)):

```go
client := &http.Client{Timeout: 10 * time.Second}
```

Close the body of every answer, and look at `StatusCode`, because a 500 isn't an
error here. The pprof port and request IDs are in
[chapter 20](./logs-metrics-traces.md).

## If you come from TypeScript

| You're used to                                       | In Go                                                                    | Chapter                                                            |
| ---------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `b = a` gives you the same object                    | It copies a struct. Take `&a` if you want the same one                   | [1](./values-types-control-flow.md#everything-is-a-copy)           |
| `list.slice(1, 3)` copies                            | `list[1:3]` is a view, and an `append` can write into the original       | [2](./slices-maps-strings.md#a-slice-is-a-view)                    |
| `{...a}` copies one level                            | So does `b := a`, for a struct. This one feels like home                 | [1](./values-types-control-flow.md#everything-is-a-copy)           |
| A missing key is `undefined`                         | It's the zero value. Use `v, ok := m[k]`                                 | [2](./slices-maps-strings.md#missing-is-not-an-error)              |
| A `Map` keeps the order you put things in            | A different order each time, on purpose                                  | [2](./slices-maps-strings.md#order-and-the-lack-of-it)             |
| `5 / 2` is 2.5                                       | It's 2. For 2.5, convert both variables to `float64`                     | [1](./values-types-control-flow.md#numbers-dont-mix)               |
| `setTimeout(f, 30)` means milliseconds               | `time.Sleep(30)` is 30 nanoseconds                                       | [1](./values-types-control-flow.md#the-retry-that-stopped-waiting) |
| Nobody interrupts you between two `await`s           | Everything runs at once, and `n++` can lose a count                      | [8](./goroutines-channels-select.md#no-await-and-no-safe-moment)   |
| A promise to await later                             | `go` returns nothing. Ask for a channel or an `errgroup`                 | [8](./goroutines-channels-select.md#starting-is-the-easy-part)     |
| An error travels up until somebody catches it        | It's a value, and it stops where you ignore it                           | [4](./errors.md#there-is-no-try)                                   |
| `extends`                                            | Embedding forwards calls. The inner type never hears of the outer one    | [3](./structs-methods-interfaces.md#kofi-finds-extends)            |
| A union, and the compiler counts the cases           | A sealed interface, and a linter that counts                             | [3](./structs-methods-interfaces.md#one-of-these-and-nothing-else) |
| `^1.2.0` finds the newest, and a lock file remembers | You get the lowest version that suits everybody, and `go.mod` says which | [11](./modules-and-versions.md#if-you-come-from-npm-or-pip)        |

## If you come from Python

| You're used to                             | In Go                                                                | Chapter                                                            |
| ------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `-7 // 2` is -4, and `-7 % 2` is 1         | -3 and -1. Go rounds toward zero                                     | [1](./values-types-control-flow.md#if-you-come-from-python)        |
| Integers grow                              | An `int64` starts again from the other end, and says nothing         | [1](./values-types-control-flow.md#the-retry-that-stopped-waiting) |
| `a[1:3]` copies, and `a[-1]` is the last   | It's a view, and -1 doesn't compile or panics                        | [2](./slices-maps-strings.md#a-slice-is-a-view)                    |
| `len("güveç")` is 5                        | It's 7, because Go counts bytes                                      | [2](./slices-maps-strings.md#strings-are-bytes)                    |
| `d[k]` raises `KeyError`                   | You get the zero value. Use `v, ok := m[k]`                          | [2](./slices-maps-strings.md#missing-is-not-an-error)              |
| A dict keeps its order                     | A map doesn't                                                        | [2](./slices-maps-strings.md#order-and-the-lack-of-it)             |
| A method changes `self`                    | Only with a star in front of the type. Without it, you change a copy | [3](./structs-methods-interfaces.md#pointer-or-value)              |
| A traceback                                | The error says what you wrote into it, and nothing more              | [4](./errors.md#write-the-message-for-ines)                        |
| `with` closes the file when the block ends | `defer` waits for the end of the function, even in a loop            | [1](./values-types-control-flow.md#defer-takes-notes-early)        |
| `sys.exit()` still runs `finally`          | `os.Exit` skips every `defer`                                        | [4](./errors.md#leave-through-main)                                |
| Canceling a task raises an exception in it | A context only asks. Your code has to look                           | [10](./context-and-patterns.md#it-only-asks)                       |
| `yield` hands over a value and waits       | It's a function you call. When it returns false, stop                | [6](./iterators.md#habits-from-generators)                         |
| A missing JSON key fails when you use it   | The field is 0, and nobody tells you                                 | [16](./json-and-encodings.md#did-the-app-say-zero)                 |
| `t + timedelta(days=7)` keeps the hour     | `Add` counts hours. `AddDate` counts days                            | [1](./values-types-control-flow.md#the-sunday-with-23-hours)       |

The race detector is the first tool to get used to, from either side. Run it in
every test from the first day, `go test -race ./...`
([9](./sync-and-memory-model.md#let-the-race-detector-look)).

## Sources

[^spec]:
    The Go Authors,
    [The Go Programming Language Specification](https://go.dev/ref/spec),
    "Channel types", "Receive operator", "Send statements", "Select statements",
    and "Close".

[^mod]:
    The Go Authors, [Go Modules Reference](https://go.dev/ref/mod), "go.mod
    files" and "go install".
