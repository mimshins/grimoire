---
title: What each version added
summary:
  The changes from Go 1.18 to 1.27 that you'll use, what to expect of 1.28, the
  habits to drop after years away, and how to move an old project up.
type: appendix
status: reviewed
tags: [go, versions, upgrades]
last-verified: 2026-12-30
chapter: C
---

# What each version added

Find the last Go you knew well, and read down from there. If that was years ago,
start with the old habits instead, because they're what a reviewer will notice
first.

The release notes for these ten versions would fill a book of their own. We kept
what you'd use in an ordinary week, and what can break a program that worked.
New processors, most of the cryptography, and the packages for people who write
compilers are left out. The full notes are linked under each release.

## If you've been away

Almost everything in the left columns still compiles, and that's the trouble
with it. There are two tables because a tool will do the first one for you.

### Go fix does these

`go fix` was rebuilt in 1.26, and in 1.27 it makes all of these
changes.[^go126][^modernize] It only offers what the `go` line in your `go.mod`
allows.[^gofix-blog]

| You used to write                             | Now                                    | Since | Chapter                             |
| --------------------------------------------- | -------------------------------------- | ----- | ----------------------------------- |
| `interface{}`                                 | `any`                                  | 1.18  | [7](./packages-and-layout.md)       |
| `strings.Index`, then two slices              | `strings.Cut`                          | 1.18  | [2](./slices-maps-strings.md)       |
| `atomic.AddInt64(&n, 1)`                      | `n.Add(1)`, with `n` an `atomic.Int64` | 1.19  | [9](./sync-and-memory-model.md)     |
| A loop that looks for an element              | `slices.Contains`                      | 1.21  | [2](./slices-maps-strings.md)       |
| `sort.Slice` for numbers or strings           | `slices.Sort`                          | 1.21  | [2](./slices-maps-strings.md)       |
| An `if` that keeps an integer in bounds       | `min` and `max`                        | 1.21  | [1](./values-types-control-flow.md) |
| `name := name` at the top of a `range` loop   | Nothing                                | 1.22  | [1](./values-types-control-flow.md) |
| `for i := 0; i < n; i++`                      | `for i := range n`                     | 1.22  | [1](./values-types-control-flow.md) |
| `range strings.Split(s, ",")`                 | `range strings.SplitSeq(s, ",")`       | 1.24  | [6](./iterators.md)                 |
| `context.WithCancel` and a `defer`, in a test | `t.Context()`                          | 1.24  | [21](./testing.md)                  |
| `wg.Add(1)`, `go`, and `defer wg.Done()`      | `wg.Go(f)`                             | 1.25  | [9](./sync-and-memory-model.md)     |
| A helper called `ptr` or `intPtr`             | `new(500)`                             | 1.26  | [1](./values-types-control-flow.md) |
| `var e *TooFarError` and `errors.As(err, &e)` | `errors.AsType[*TooFarError]`          | 1.26  | [4](./errors.md)                    |

### These are up to you

| You used to                                       | Now                                                    | Since | Chapter                                |
| ------------------------------------------------- | ------------------------------------------------------ | ----- | -------------------------------------- |
| Install a program with `go get`                   | `go install path@latest`. `go get` only edits `go.mod` | 1.18  | [14](./releasing-programs.md)          |
| Point `replace` at a directory while you work     | `go.work`                                              | 1.18  | [12](./living-with-dependencies.md)    |
| Seed the random numbers at startup                | Nothing. In new code, use `math/rand/v2` (1.22)        | 1.20  | [18](./databases.md)                   |
| Import `multierr` to return several errors        | `errors.Join`                                          | 1.20  | [4](./errors.md)                       |
| Add a logging library on the first day            | `log/slog`                                             | 1.21  | [20](./logs-metrics-traces.md)         |
| Add a router to read an ID from the path          | `"GET /orders/{id}"` and `r.PathValue`                 | 1.22  | [17](./http-servers-and-clients.md)    |
| Stop a timer and empty its channel before `Reset` | `Reset`                                                | 1.23  | [10](./context-and-patterns.md)        |
| Keep a `tools.go` full of blank imports           | `go get -tool`                                         | 1.24  | [12](./living-with-dependencies.md)    |
| Clean a path and check its beginning              | `os.Root`                                              | 1.24  | [15](./files-and-streams.md)           |
| Loop up to `b.N` in a benchmark                   | `for b.Loop()`                                         | 1.24  | [22](./fuzzing-benchmarks-synctest.md) |
| Clean up with `runtime.SetFinalizer`              | `runtime.AddCleanup`                                   | 1.24  | [26](./inside-go.md)                   |
| Set `GOMAXPROCS` to the container's limit         | Nothing, once your `go` line says 1.25                 | 1.25  | [26](./inside-go.md)                   |
| Sleep in a test and hope                          | `testing/synctest`                                     | 1.25  | [22](./fuzzing-benchmarks-synctest.md) |
| Import `encoding/json` in a new program           | `encoding/json/v2`                                     | 1.27  | [16](./json-and-encodings.md)          |
| Read a response to its end so it can be reused    | Close it, and `Close` reads the rest, up to a limit    | 1.27  | [17](./http-servers-and-clients.md)    |

There is a fixer for `b.N` too, but it's switched off by default, because it can
change what a benchmark of a few nanoseconds measures.[^modernize]

You still write `if err != nil`. Nobody has a fixer for that.

## Moving a project up several releases

An upgrade is two changes that people make in one commit. You install a newer
Go, and you raise the `go` line. Make them in two, because they break different
things.

A newer Go tries to treat an old module as the old Go did. It compiles the files
in the language of their `go` line. It also has switches for old behavior,
called _GODEBUG_ settings, and sets their defaults to match that line. They go
back as far as 1.20, so a module that says 1.18 gets the ones of 1.20
too.[^godebug]

So you can jump from 1.20 to 1.27 in one step, and most of what you'd fear stays
as it was. These are the exceptions worth knowing:

| What changes as soon as you build with it                                  | Since |
| -------------------------------------------------------------------------- | ----- |
| Certificates signed with SHA-1 are refused, with no way back               | 1.24  |
| Using a result before looking at `err` can panic, where it got away before | 1.25  |
| A redirect to add a trailing slash is a 307 and no longer a 301            | 1.26  |
| Timer channels have no buffer, whatever your `go.mod` says                 | 1.27  |
| TLS 1.0, 1.1, 3DES, and RSA key exchange have to be asked for in code      | 1.27  |
| `encoding/json` words some errors differently                              | 1.27  |
| gzip, zip, and PNG files may come out with other bytes                     | 1.27  |
| On a Mac, programs need macOS 13 or later                                  | 1.27  |

The rest waits for the `go` line:

| What changes when the line reaches it                                             | Line |
| --------------------------------------------------------------------------------- | ---- |
| An older Go refuses to build the module, or fetches one that can                  | 1.21 |
| `panic(nil)` is a run-time error                                                  | 1.21 |
| Each round of a loop has its own variable                                         | 1.22 |
| `ServeMux` reads methods and `{id}` in its patterns                               | 1.22 |
| `go test` fails on `fmt.Printf(s)` when `s` isn't a constant                      | 1.24 |
| `rand.Seed` does nothing                                                          | 1.24 |
| `GOMAXPROCS` follows the CPU limit of the container                               | 1.25 |
| `url.Parse` refuses `http://localhost:80:80/`                                     | 1.26 |
| `go test` fails on a `%w` with a pointer to an error whose methods don't need one | 1.27 |

Look at the row about containers. If you upgraded the image to get that, and
left the `go` line at 1.24, you didn't get it.

This is the order we'd do it in, each step a commit:

1. **Build with the new Go and leave the line alone.** If you have Go 1.21 or
   later, it can fetch the new one for a try:
   `GOTOOLCHAIN=go1.27.5 go test -race ./...`. Fix what the first table broke,
   and run it in production for a few days.
2. **Print what the old line still protects.**
   `go list -f '{{.DefaultGODEBUG}}'` with the path of your `main` package gives
   you the list. Go 1.27.5 prints 27 settings for a module at 1.20, and six for
   one at 1.25. Look each one up in the GODEBUG history.[^godebug] Many belong
   to TLS, certificates, and Windows, so it goes faster than it sounds.
3. **Raise the line**, with `go get go@1.27.0`, and then run `go mod tidy`.
   Raise it all the way at once. If the tests complain and you can't see why,
   write `godebug default=go1.21` in `go.mod` with the version you came from.
   That gives you the new language with the old behavior, so you know which half
   to search. Then remove it.
4. **Run `go fix ./...`** on a clean working tree, and again until it changes
   nothing. If you use `encoding/json/v2`, add `-omitzero=false`.
   [Chapter 7](./packages-and-layout.md) has the story of the phone that
   wouldn't stop beeping.

A library is different in step 3. Its line is a demand on everybody who imports
it, so raise it only as far as the oldest Go you support.
[Chapter 13](./publishing-a-library.md) has the details, and
[chapter 11](./modules-and-versions.md) has the rest about the line.

## Go 1.18

15 March 2022.[^history] The one with generics. Fuzzing and workspaces came in
the same release, and would have been the headline of any other.[^go118]

| What changed                                   | Why you'd care                                                    | Chapter                                |
| ---------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------- |
| Type parameters, `any`, `comparable`           | One `Contains` for all types, and the compiler still checks it    | [5](./generics.md)                     |
| `go test -fuzz`                                | It tries the inputs you didn't think of                           | [22](./fuzzing-benchmarks-synctest.md) |
| Workspaces, with `go.work`                     | Change a library and its user together, without touching `go.mod` | [12](./living-with-dependencies.md)    |
| `strings.Cut` and `bytes.Cut`                  | Split once, and learn whether the separator was there             | [2](./slices-maps-strings.md)          |
| Programs carry the commit they were built from | `go version -m` tells you what's really running                   | [14](./releasing-programs.md)          |
| `net/netip`                                    | An IP address that works with `==` and as a map key               | [25](./security.md)                    |

## Go 1.19

2 August 2022.[^history] A quiet release after a loud one. It's remembered for
the memory limit, if you run in containers.[^go119]

| What changed                                    | Why you'd care                                                     | Chapter                              |
| ----------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------ |
| `GOMEMLIMIT`                                    | Set it below the container's limit, and Go collects harder in time | [27](./profiling-and-performance.md) |
| `atomic.Int64`, `atomic.Pointer[T]`, and others | Nobody can read the value past the atomic by accident              | [9](./sync-and-memory-model.md)      |
| `exec.Command` ignores the current directory    | A stray `git` in a download folder doesn't get run                 | [19](./command-line-and-config.md)   |
| `flag.TextVar`                                  | Your own type as a flag, checked while parsing                     | [19](./command-line-and-config.md)   |
| `http.MaxBytesError`                            | You can answer 413 when a body is too large, and only then         | [17](./http-servers-and-clients.md)  |
| Links and lists in doc comments                 | Documentation that people can click through                        | [13](./publishing-a-library.md)      |

## Go 1.20

1 February 2023.[^history] Small repairs in places where everybody had a helper
of their own, `errors.Join` first among them.[^go120]

| What changed                                    | Why you'd care                                               | Chapter                                  |
| ----------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------- |
| `errors.Join`, and several `%w` in one `Errorf` | Report the failed write and the failed close                 | [4](./errors.md)                         |
| `context.WithCancelCause` and `context.Cause`   | Find out why it was canceled, beyond "context canceled"      | [10](./context-and-patterns.md)          |
| `http.ResponseController`                       | A deadline for one response, which a live stream needs       | [17](./http-servers-and-clients.md)      |
| `Cancel` and `WaitDelay` on `exec.Cmd`          | A child process that ends politely, or else ends             | [19](./command-line-and-config.md)       |
| `go build -cover`                               | Coverage of the whole program while it runs                  | [21](./testing.md)                       |
| `time.DateOnly` and `time.DateTime`             | You can stop looking up `2006-01-02`                         | [1](./values-types-control-flow.md)      |
| cgo is off where there is no C compiler         | Builds work in a small container instead of asking for `gcc` | [28](./reflection-codegen-unsafe-cgo.md) |

## Go 1.21

8 August 2023.[^history] If you skipped everything until here, this is the one
to read about. The `go` line became a rule, and the standard library got the
packages that generics had promised.[^go121]

| What changed                                      | Why you'd care                                                   | Chapter                              |
| ------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------ |
| The `go` line is a minimum, and Go fetches itself | Nobody needs a version manager                                   | [11](./modules-and-versions.md)      |
| GODEBUG defaults follow the `go` line             | A new compiler with the old behavior, until you say so           | [11](./modules-and-versions.md)      |
| `slices`, `maps`, and `cmp`                       | Your `utils` package gets shorter                                | [2](./slices-maps-strings.md)        |
| `log/slog`                                        | Structured logs without a dependency                             | [20](./logs-metrics-traces.md)       |
| `min`, `max`, and `clear`                         | Built in. `clear` empties a map, and sets a slice to zero        | [1](./values-types-control-flow.md)  |
| `context.WithoutCancel` and `context.AfterFunc`   | Finish the payment although the customer hung up                 | [10](./context-and-patterns.md)      |
| `sync.OnceValue` and `sync.OnceFunc`              | Load it once, on first use, in a line                            | [9](./sync-and-memory-model.md)      |
| Profile-guided optimization is on by default      | Put a CPU profile beside `main`, and most programs gain 2 to 7 % | [27](./profiling-and-performance.md) |

The gain from profiles is the Go team's figure for its own set of programs.

## Go 1.22

6 February 2024.[^history] The release that fixed the loop variable. Its router
put a good many routers out of work, too.[^go122]

| What changed                              | Why you'd care                                                      | Chapter                                  |
| ----------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------- |
| Each round of a loop has its own variable | Closures and goroutines see the value you meant                     | [1](./values-types-control-flow.md)      |
| `for i := range 10`                       | Three fewer places for an off-by-one                                | [1](./values-types-control-flow.md)      |
| Methods and wildcards in `ServeMux`       | Many services need no router library                                | [17](./http-servers-and-clients.md)      |
| `math/rand/v2`                            | `rand.N(5 * time.Second)` is a random pause, with the type to match | [18](./databases.md)                     |
| `cmp.Or`                                  | The first value that isn't zero, for defaults and for sorting       | [2](./slices-maps-strings.md)            |
| `sql.Null[T]`                             | A nullable column of any type                                       | [18](./databases.md)                     |
| TLS servers start at version 1.2          | A good default you no longer have to set                            | [25](./security.md)                      |
| `reflect.TypeFor[T]()`                    | Replaces a line with a nil pointer in it that everybody had to copy | [28](./reflection-codegen-unsafe-cgo.md) |

## Go 1.23

13 August 2024.[^history] Iterators. `range` accepts a function, and `slices`
and `maps` learned to hand you one.[^go123]

| What changed                                    | Why you'd care                                                | Chapter                         |
| ----------------------------------------------- | ------------------------------------------------------------- | ------------------------------- |
| `range` over functions, and the package `iter`  | A million rows in a `for` loop, one at a time                 | [6](./iterators.md)             |
| `maps.Keys`, `slices.Sorted`, `slices.Collect`  | Sorted keys of a map: `slices.Sorted(maps.Keys(m))`           | [6](./iterators.md)             |
| Timers and tickers are collected without `Stop` | `time.After` in a loop is no longer a leak, and `Reset` works | [10](./context-and-patterns.md) |
| `Request.Pattern`                               | A label for metrics that doesn't contain the order's number   | [20](./logs-metrics-traces.md)  |
| The `godebug` line in `go.mod`                  | Keep one old behavior for a while, where everybody can see it | [11](./modules-and-versions.md) |
| `go mod tidy -diff`                             | CI can check that `go.mod` is tidy without changing it        | [11](./modules-and-versions.md) |
| The package `unique`                            | A million copies of the same few strings become a few         | [2](./slices-maps-strings.md)   |

## Go 1.24

11 February 2025.[^history] No single headline, and more that you'll use every
week than in any other release here.[^go124]

| What changed                                   | Why you'd care                                                            | Chapter                                |
| ---------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------- |
| `os.Root`                                      | A file name from a stranger can't lead out of the directory               | [15](./files-and-streams.md)           |
| The `tool` line and `go tool`                  | Everybody runs the same version of a generator                            | [12](./living-with-dependencies.md)    |
| The JSON tag `omitzero`                        | Leaves out an empty `time.Time`, which `omitempty` never did              | [16](./json-and-encodings.md)          |
| `t.Context()` and `t.Chdir`                    | Tests that clean up after themselves                                      | [21](./testing.md)                     |
| `b.Loop()`                                     | The compiler can't optimize your benchmark away                           | [22](./fuzzing-benchmarks-synctest.md) |
| `rand.Text`, and `rand.Read` that never fails  | A token in one call, with no error to forget                              | [25](./security.md)                    |
| The version comes from the Git tag             | No more linker flags to stamp a release                                   | [14](./releasing-programs.md)          |
| `strings.SplitSeq` and `strings.Lines`         | Go through the parts without building a slice                             | [6](./iterators.md)                    |
| Generic type aliases                           | A short name for `map[CourierID]V`                                        | [5](./generics.md)                     |
| A new map inside                               | Part of a runtime that takes 2 to 3 percent less CPU on average           | [26](./inside-go.md)                   |
| A post-quantum key exchange in TLS, by default | Nothing to do, unless you have an old `go` line or a fixed list of curves | [25](./security.md)                    |

The 2 to 3 percent is the average over the Go team's benchmarks. The notes name
two more changes behind it, in the allocator and in the runtime's own locks.

## Go 1.25

12 August 2025.[^history] The one for people who test concurrent code, and for
everyone who had set `GOMAXPROCS` by hand in a container.[^go125]

| What changed                                   | Why you'd care                                                | Chapter                                |
| ---------------------------------------------- | ------------------------------------------------------------- | -------------------------------------- |
| `testing/synctest`                             | A test with a 24-hour timeout that finishes at once           | [22](./fuzzing-benchmarks-synctest.md) |
| `GOMAXPROCS` respects the container, on Linux  | Fewer pauses because the CPU quota ran out                    | [26](./inside-go.md)                   |
| `wg.Go(f)`                                     | You can't put `Add` in the wrong place                        | [9](./sync-and-memory-model.md)        |
| `http.CrossOriginProtection`                   | Protection against forged requests, without tokens in forms   | [17](./http-servers-and-clients.md)    |
| `trace.FlightRecorder`                         | The last seconds before a slow moment, saved after it         | [20](./logs-metrics-traces.md)         |
| `ReadFile`, `WriteFile`, `Rename` on `os.Root` | The methods that 1.24 left out                                | [15](./files-and-streams.md)           |
| `ignore` in `go.mod`                           | `./...` stops walking through `node_modules`                  | [11](./modules-and-versions.md)        |
| `go doc -http`                                 | Your package's documentation in a browser, before you publish | [13](./publishing-a-library.md)        |

## Go 1.26

10 February 2026.[^history] `new` takes a value, the garbage collector marks
memory in a new way, and `go fix` came back from the dead.[^go126]

| What changed                            | Why you'd care                                                      | Chapter                                  |
| --------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------- |
| `new(500)`                              | A pointer to a value, without a variable or a helper                | [1](./values-types-control-flow.md)      |
| `errors.AsType`                         | The error with its type, in one line, checked by the compiler       | [4](./errors.md)                         |
| `go fix` updates old code               | Most of the first table on this page                                | [7](./packages-and-layout.md)            |
| `//go:fix inline`                       | `go fix` moves your users' code to your new function                | [13](./publishing-a-library.md)          |
| The Green Tea garbage collector         | The Go team expects 10 to 40 percent less overhead where it's heavy | [26](./inside-go.md)                     |
| `slog.NewMultiHandler`                  | Text for you and JSON for the machine, from one logger              | [20](./logs-metrics-traces.md)           |
| `signal.NotifyContext` sets a cause     | The log says which signal stopped the server                        | [10](./context-and-patterns.md)          |
| `t.ArtifactDir`                         | With `-artifacts`, a test's files stay for CI to collect            | [21](./testing.md)                       |
| Calls into C cost about 30 percent less | It matters if you cross often. The C itself is no faster            | [28](./reflection-codegen-unsafe-cgo.md) |

## Go 1.27

19 August 2026.[^history] The version this book is written for. It'll be
remembered for the new JSON package, and for methods that can finally have type
parameters of their own.[^go127]

| What changed                                     | Why you'd care                                                    | Chapter                                |
| ------------------------------------------------ | ----------------------------------------------------------------- | -------------------------------------- |
| `encoding/json/v2` and `jsontext`                | Stricter defaults. The old package runs on it, and decodes faster | [16](./json-and-encodings.md)          |
| Generic methods                                  | `event.Decode[Accepted]()`, where you needed a function before    | [5](./generics.md)                     |
| Promoted fields as keys in a struct literal      | `Report{Lat: 52.1}`, though `Lat` is in an embedded struct        | [3](./structs-methods-interfaces.md)   |
| The goroutine leak profile                       | Ask a running server for goroutines that can never go on          | [10](./context-and-patterns.md)        |
| `httptest.NewTestServer`                         | A server on a network in memory, so it works with `synctest`      | [22](./fuzzing-benchmarks-synctest.md) |
| Closing an HTTP body reads the rest              | More connections get used again, with no work from you            | [17](./http-servers-and-clients.md)    |
| Database drivers can fill your types themselves  | An array column straight into a slice, if the driver supports it  | [18](./databases.md)                   |
| `strings.CutLast`                                | Splits at the last dot or slash                                   | [2](./slices-maps-strings.md)          |
| `go test` checks functions against the `go` line | You hear that a function is too new before a user does            | [11](./modules-and-versions.md)        |
| `go doc path@version`                            | Read about a library before you add it                            | [11](./modules-and-versions.md)        |

There's also a `uuid` package now. If your only reason for a dependency was
`uuid.New()`, you can drop it ([chapter 12](./living-with-dependencies.md)).

## What to expect of Go 1.28

> [!NOTE]
> Go 1.28: a release candidate exists, and the release is expected in
> February 2027. This table follows the draft of its notes as of 30 December
> 2026.[^go128] Check anything here against the final notes.

| What is expected to change                        | Why you'd care                                                    | Chapter                                            |
| ------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------- |
| Literals without their type, where it's clear     | `var origin Point = {}`, and the same in a `return`               | [1](./values-types-control-flow.md)                |
| `string(n)` stops compiling for most integers     | It never meant "42". Only with `go 1.28` in `go.mod`              | [1](./values-types-control-flow.md)                |
| Builds are typically about 20 percent faster      | Nothing to do                                                     | [0](./premise-and-setup.md)                        |
| `go vet` looks for a forgotten `Err` after a loop | Half a file, or half a result, no longer passes for a whole one   | [15](./files-and-streams.md), [18](./databases.md) |
| `go fix` leaves `omitempty` alone                 | The flag from step 4 above can go                                 | [7](./packages-and-layout.md)                      |
| `sync.Counter`                                    | A counter that many goroutines can hit without waiting for a turn | [9](./sync-and-memory-model.md)                    |
| `http.Server` limits forms and query parameters   | Three settings on the server count for all handlers               | [17](./http-servers-and-clients.md)                |
| A new connection pool in `http.Transport`         | `MaxConnsPerHost` counts HTTP/2 as well, so check your numbers    | [17](./http-servers-and-clients.md)                |
| The `procmem` profile                             | It accounts for memory that the heap profile doesn't show         | [27](./profiling-and-performance.md)               |
| `GORESTRICTEDBUILD=1`                             | Build a stranger's code without starting Git or a C compiler      | [12](./living-with-dependencies.md)                |
| `maps.Grow`                                       | Make room in a map that already exists                            | [2](./slices-maps-strings.md)                      |
| Iterators in `regexp`                             | Stop at the first match you like                                  | [6](./iterators.md)                                |
| TLS clients look for revoked certificates         | It only helps where something keeps a local list up to date       | [25](./security.md)                                |

Two experiments come with it, and both are off unless you ask. In the first, a
package brings its own checks, and `go test` runs them in the code that imports
it. The second lets cgo do without a C compiler, if the library is already
compiled.

The Go team supports the two newest releases, so 1.26 gets no more security
fixes once 1.28 is out.[^history] If you're still on 1.26, that's your deadline.

## Sources

[^history]:
    The Go Authors, [_Release History_](https://go.dev/doc/devel/release),
    go.dev, read on 30 December 2026.

[^godebug]:
    The Go Authors,
    [_Go, Backwards Compatibility, and GODEBUG_](https://go.dev/doc/godebug),
    go.dev, read on 30 December 2026.

[^gofix-blog]:
    Alan Donovan,
    [_Using go fix to modernize Go code_](https://go.dev/blog/gofix), The Go
    Blog, 2026.

[^modernize]:
    The Go Authors,
    [`modernize/doc.go`](https://github.com/golang/go/blob/go1.27.5/src/cmd/vendor/golang.org/x/tools/go/analysis/passes/modernize/doc.go),
    Go 1.27.5.

[^go118]:
    The Go Authors, [_Go 1.18 Release Notes_](https://go.dev/doc/go1.18), 2022.

[^go119]:
    The Go Authors, [_Go 1.19 Release Notes_](https://go.dev/doc/go1.19), 2022.

[^go120]:
    The Go Authors, [_Go 1.20 Release Notes_](https://go.dev/doc/go1.20), 2023.

[^go121]:
    The Go Authors, [_Go 1.21 Release Notes_](https://go.dev/doc/go1.21), 2023.

[^go122]:
    The Go Authors, [_Go 1.22 Release Notes_](https://go.dev/doc/go1.22), 2024.

[^go123]:
    The Go Authors, [_Go 1.23 Release Notes_](https://go.dev/doc/go1.23), 2024.

[^go124]:
    The Go Authors, [_Go 1.24 Release Notes_](https://go.dev/doc/go1.24), 2025.

[^go125]:
    The Go Authors, [_Go 1.25 Release Notes_](https://go.dev/doc/go1.25), 2025.

[^go126]:
    The Go Authors, [_Go 1.26 Release Notes_](https://go.dev/doc/go1.26), 2026.

[^go127]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27), 2026.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.
