---
title: Glossary
summary: The book's terms, each in a sentence, with the page that explains it.
type: appendix
status: reviewed
tags: [go, reference]
last-verified: 2026-12-30
chapter: F
---

# Glossary

Look here for a word you've read and half forgotten. If the sentence doesn't
bring it back, follow the link to the page where somebody needed it.

Signs don't count in the order, so `-trimpath` is under T and `+incompatible`
under I. Where several chapters are named, the first one owns the word.

## A and B

- **adapter**: A function from sequence to sequence, a type that makes a
  function fit an interface, or the code that fits something real to a port.
  [Chapter 6](./iterators.md#filter-and-take-written-by-hand),
  [chapter 23](./patterns-and-antipatterns.md#log-it-twice-or-once),
  [chapter 24](./architecture.md#payouts-leaves-first).
- **addressable**: Having an address, as a variable does and a map element
  doesn't.
  [Chapter 3](./structs-methods-interfaces.md#what-an-interface-can-hold).
- **aggregate**: Objects that have to be consistent as a whole at every commit.
  [Chapter 24](./architecture.md#how-much-domain-driven-design).
- **allocation**: Splitting an amount so that the parts add up exactly, or
  taking memory from the heap.
  [Chapter 13](./publishing-a-library.md#three-people-split-a-bill),
  [chapter 26](./inside-go.md#a-pointer-isnt-an-allocation).
- **allocation profile**: Counts what was allocated, whether it still lives or
  not.
  [Chapter 27](./profiling-and-performance.md#many-small-strings-and-where-we-stopped).
- **Amdahl's law**: The most you can win by improving a part is the share it
  had.
  [Chapter 27](./profiling-and-performance.md#three-days-on-the-wrong-function).
- **API design**: Deciding what to show, because you'll have to keep it.
  [Chapter 13](./publishing-a-library.md#what-you-show-is-what-you-keep).
- **apidiff**: Compares two versions of an API, and can't see a change in
  behavior.
  [Chapter 13](./publishing-a-library.md#what-breaks-the-people-downstairs).
- **`append`**: Adds elements to a slice, in a new array if the old one is full.
  [Chapter 2](./slices-maps-strings.md#what-append-really-does).
- **Argon2id**: A password hash that is slow on purpose and needs memory for
  each guess. [Chapter 25](./security.md#what-to-keep-of-a-pin).
- **atomic operation**: Reads or changes one value in a single step.
  [Chapter 9](./sync-and-memory-model.md#when-its-only-a-number).
- **atomic write**: Writes a new file and renames it, so that nobody reads half
  of one.
  [Chapter 15](./files-and-streams.md#replacing-a-file-that-somebody-is-reading).
- **authentication, authorization**: Finding out who is calling, and whether
  that caller may do this to this thing.
  [Chapter 25](./security.md#one-line-of-it).
- **backing array**: The array that a slice points into, often shared with other
  slices. [Chapter 2](./slices-maps-strings.md#a-slice-is-a-view).
- **base64**: Bytes as text, four characters for every three.
  [Chapter 16](./json-and-encodings.md#when-it-isnt-json).
- **benchmark**: A function that runs code many times and reports the average.
  [Chapter 22](./fuzzing-benchmarks-synctest.md#the-faster-function-was-slower).
- **benchstat**: Compares two series of benchmark runs.
  [Chapter 22](./fuzzing-benchmarks-synctest.md#ten-runs-and-a-second-opinion).
- **block profile**: Where goroutines waited.
  [Chapter 27](./profiling-and-performance.md#goroutines-that-stand-in-line).
- **blue-green deployment**: Two complete sets of servers, and a switch between
  them.
  [Chapter 29](./building-shipping-running.md#blue-green-two-of-everything).
- **bounded context**: The part of a system in which one word has one meaning.
  [Chapter 24](./architecture.md#how-much-domain-driven-design).
- **bounds check**: The comparison of an index with the length, made before the
  access. [Chapter 27](./profiling-and-performance.md#four-instructions-fewer).
- **boxing**: Copying a value to somewhere an interface can point at.
  [Chapter 26](./inside-go.md#small-headers-can-retain-big-arrays).
- **bubble**: A test goroutine, everything it starts, and a clock of their own.
  [Chapter 22](./fuzzing-benchmarks-synctest.md#forty-five-seconds-in-no-time).
- **buffered channel**: A channel with room for a fixed number of values.
  [Chapter 8](./goroutines-channels-select.md#how-big-should-the-buffer-be).
- **`bufio.Scanner`**: Reads a file line by line. Unless you give it a larger
  buffer, it stops for good at a line over 64 KB.
  [Chapter 15](./files-and-streams.md#the-notes-stop-at-1912).
- **build constraint, build tag**: The file name ending or `//go:build` line
  that decides whether a file is compiled.
  [Chapter 7](./packages-and-layout.md#the-file-that-wasnt-there),
  [chapter 21](./testing.md#a-test-that-needs-a-database).
- **build information**: What the `go` command writes into every program about
  its origins. [Chapter 14](./releasing-programs.md#what-the-file-already-knew).
- **build list**: The versions a build uses, one for each module.
  [Chapter 11](./modules-and-versions.md#pick-the-versions-by-hand).
- **bulkhead**: A limit on the calls under way to one service.
  [Chapter 23](./patterns-and-antipatterns.md#full-is-an-answer).

## C

- **cache line**: The block of memory that a processor core fetches at once.
  [Chapter 9](./sync-and-memory-model.md#neighbors-on-a-cache-line).
- **canary release**: Gives the new version a little of the traffic and
  compares.
  [Chapter 29](./building-shipping-running.md#canary-a-few-couriers-first).
- **cancellation**: Closes the channel of a context and of every context made
  from it. [Chapter 10](./context-and-patterns.md#a-way-to-hear-that-its-over).
- **cancellation cause**: An error of your choice that says why a context ended.
  [Chapter 10](./context-and-patterns.md#who-ran-out-of-patience).
- **capacity**: How many elements fit from a slice's start to the end of its
  array. [Chapter 2](./slices-maps-strings.md#a-slice-is-a-view).
- **cardinality**: How many combinations of attribute values a metric has, which
  is what you pay for.
  [Chapter 20](./logs-metrics-traces.md#every-label-multiplies).
- **cgo**: The tool that lets Go call C.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#the-city-sends-a-c-file).
- **`CGO_ENABLED`**: The variable that switches cgo off, so that the program
  needs no C library.
  [Chapter 14](./releasing-programs.md#it-works-here-and-is-not-found-there).
- **channel**: Carries values of one type from one goroutine to another.
  [Chapter 8](./goroutines-channels-select.md#a-channel-is-a-meeting).
- **channel direction**: The arrow in a channel's type that allows only sending,
  or only receiving.
  [Chapter 8](./goroutines-channels-select.md#one-way-channels).
- **checksum**: A hash that shows damage, and doesn't stop an attacker.
  [Chapter 14](./releasing-programs.md#is-this-really-ours).
- **checksum database**: The public log of module hashes, to which records are
  only added. [Chapter 11](./modules-and-versions.md#who-checks-the-first-time).
- **circuit breaker**: Refuses calls to a service that keeps failing, and lets
  it rest.
  [Chapter 23](./patterns-and-antipatterns.md#the-bank-is-closed-on-monday).
- **`close`**: Tells receivers that no more values will come.
  [Chapter 8](./goroutines-channels-select.md#saying-there-is-no-more).
- **closure**: A function that uses variables from around it, and keeps them.
  [Chapter 1](./values-types-control-flow.md#functions-that-remember).
- **cmd directory**: The usual home of a module's programs, one directory for
  each.
  [Chapter 7](./packages-and-layout.md#one-module-one-folder-three-programs).
- **`cmp.Or`**: Returns the first of its arguments that isn't zero.
  [Chapter 2](./slices-maps-strings.md#sorting-by-more-than-one-thing).
- **`cmp.Ordered`**: The constraint for types that work with `<`.
  [Chapter 5](./generics.md#a-constraint-is-a-set-of-types).
- **cobra**: A library that builds a command-line program as a tree of commands.
  [Chapter 19](./command-line-and-config.md#three-libraries-one-command).
- **collector**: The garbage collector, or in OpenTelemetry a separate program
  that receives telemetry and passes it on.
  [Chapter 26](./inside-go.md#the-collector-cant-miss-a-handoff),
  [chapter 20](./logs-metrics-traces.md#sending-it-somewhere).
- **`comparable`**: The built-in constraint for types that work with `==`.
  [Chapter 5](./generics.md#comparable-with-an-asterisk).
- **config struct**: One struct with all settings, in which a zero means the
  default.
  [Chapter 23](./patterns-and-antipatterns.md#a-struct-with-names-on-it).
- **configuration**: What differs between one installation of a program and the
  next.
  [Chapter 19](./command-line-and-config.md#read-it-once-and-complain-about-everything).
- **conformance suite**: One set of tests for everything that implements an
  interface. [Chapter 21](./testing.md#who-tests-the-fake).
- **connection pool**: Open connections that goroutines take turns with.
  [Chapter 18](./databases.md#sqldb-is-a-pool),
  [chapter 17](./http-servers-and-clients.md#the-pool-you-already-have).
- **constraint**: An interface that says which types a type parameter accepts.
  [Chapter 5](./generics.md#what-the-brackets-say).
- **context**: A done channel with a reason, a deadline, and a few values,
  handed from call to call.
  [Chapter 10](./context-and-patterns.md#a-way-to-hear-that-its-over).
- **context value**: Something about a request that travels in its context, such
  as an ID. [Chapter 10](./context-and-patterns.md#what-travels-along).
- **`context.WithoutCancel`**: Keeps a context's values and drops its deadline
  and cancellation. [Chapter 10](./context-and-patterns.md#the-elevator).
- **conversion**: `T(x)`, which Go makes you write out between number types.
  [Chapter 1](./values-types-control-flow.md#numbers-dont-mix).
- **corpus**: The inputs a fuzzer starts from and keeps.
  [Chapter 22](./fuzzing-benchmarks-synctest.md#what-a-fuzzer-cant-guess).
- **coverage**: The share of statements that ran during the tests.
  [Chapter 21](./testing.md#what-the-percentage-knows).
- **CPU profile**: A pile of stack samples, about 100 per second of CPU time.
  [Chapter 27](./profiling-and-performance.md#nearly-all-of-it-in-one-loop).
- **CPU quota**: How much CPU time a container may use in each period.
  [Chapter 26](./inside-go.md#the-container-can-stop-every-thread).
- **critical section**: The code between `Lock` and `Unlock`.
  [Chapter 9](./sync-and-memory-model.md#hold-it-for-memory-never-for-the-network).
- **cross-compiling**: Building for another system or processor than your own.
  [Chapter 14](./releasing-programs.md#colleagues-who-dont).
- **`crypto/rand`**: The package for bytes that nobody can guess.
  [Chapter 25](./security.md#random-means-cryptorand).
- **CSRF**: Cross-site request forgery: another website makes a browser send
  your server a request.
  [Chapter 25](./security.md#the-day-nadia-gets-a-login-page),
  [chapter 17](./http-servers-and-clients.md#the-other-website).
- **CSV**: Rows of text separated by commas, until a name has a comma in it.
  [Chapter 15](./files-and-streams.md#a-spreadsheet-from-finance).
- **cumulative**: The time in a function's own code, plus the functions it
  called.
  [Chapter 27](./profiling-and-performance.md#nearly-all-of-it-in-one-loop).

## D and E

- **data race**: Two goroutines use the same memory at once, one of them writes,
  and not every access is atomic.
  [Chapter 9](./sync-and-memory-model.md#six-missing-positions).
- **`database/sql`**: The standard library's interface to SQL databases, with no
  database in it. [Chapter 18](./databases.md#sqldb-is-a-pool).
- **deadline**: The moment at which a context ends at the latest.
  [Chapter 10](./context-and-patterns.md#patience-in-writing).
- **deadlock**: Everybody waits for something that only another waiting
  goroutine could do.
  [Chapter 8](./goroutines-channels-select.md#all-goroutines-are-asleep).
- **decorator**: Wraps a value in another one with the same interface.
  [Chapter 23](./patterns-and-antipatterns.md#log-it-twice-or-once).
- **`defer`**: Puts a call aside until the function returns, and evaluates its
  arguments now.
  [Chapter 1](./values-types-control-flow.md#defer-takes-notes-early).
- **Delve**: The debugger for Go.
  [Chapter 0](./premise-and-setup.md#an-editor-and-a-debugger).
- **dependency injection**: A type gets what it needs from whoever creates it.
  [Chapter 24](./architecture.md#wiring-by-hand).
- **depguard**: A linter that compares imports with lists of what's allowed.
  [Chapter 24](./architecture.md#a-wall-the-linter-checks).
- **Deprecated**: The word that starts a comment telling users to move.
  [Chapter 13](./publishing-a-library.md#telling-people-to-leave).
- **dictionary**: A table that tells shared generic code about the real type.
  [Chapter 26](./inside-go.md#a-type-parameter-can-carry-a-method-address),
  [chapter 5](./generics.md#what-the-compiler-makes-of-it).
- **digest**: The hash that names one exact image, where a tag can move.
  [Chapter 29](./building-shipping-running.md#what-stands-in-production).
- **distroless**: Base images without a shell or a package manager.
  [Chapter 29](./building-shipping-running.md#which-almost-empty-box).
- **doc comment**: The comment directly above a declaration.
  [Chapter 7](./packages-and-layout.md#comments-that-somebody-will-print).
- **domain event**: A record that something happened which others care about.
  [Chapter 24](./architecture.md#how-much-domain-driven-design).
- **done channel**: A channel on which nothing is sent, closed to say stop.
  [Chapter 8](./goroutines-channels-select.md#an-owner-a-stop-and-a-wait).
- **draining**: Telling the proxy to send new work elsewhere, while still
  answering.
  [Chapter 29](./building-shipping-running.md#thirty-seconds-to-say-goodbye).
- **duplicate name**: The same name twice in one JSON object.
  [Chapter 16](./json-and-encodings.md#two-amounts-in-one-claim).
- **durably blocked**: Blocked until another goroutine of the same bubble acts.
  [Chapter 22](./fuzzing-benchmarks-synctest.md#what-moves-the-clock).
- **dynamic type**: The type of the value that an interface holds right now.
  [Chapter 3](./structs-methods-interfaces.md#an-interface-is-a-pair).
- **embed**: A comment that makes the compiler put a file into the program.
  [Chapter 15](./files-and-streams.md#files-inside-the-program).
- **embedding**: A struct field without a name, whose fields and methods can be
  used directly.
  [Chapter 3](./structs-methods-interfaces.md#kofi-finds-extends).
- **`encoding/json/v2`**: The JSON package of Go 1.27, which knows what JSON
  means in Go. [Chapter 16](./json-and-encodings.md#three-packages-one-engine).
- **entity**: Something that stays the same thing while its content changes.
  [Chapter 24](./architecture.md#how-much-domain-driven-design).
- **enum**: What Go lacks, and a type with a list of constants stands in for.
  [Chapter 3](./structs-methods-interfaces.md#everybody-said-yes).
- **environment variable**: A named string that a process gets from its parent.
  [Chapter 19](./command-line-and-config.md#read-it-once-and-complain-about-everything).
- **errgroup**: A `WaitGroup` for functions that return an error, with a limit
  if you like. [Chapter 10](./context-and-patterns.md#twelve-months-at-once).
- **error value**: An ordinary value, returned last, where nil means that
  nothing went wrong. [Chapter 4](./errors.md#an-error-is-a-value).
- **`errors.AsType`**: Looks through a wrapped error for one of a given type,
  and returns it. [Chapter 4](./errors.md#asking-an-error-what-it-is).
- **`errors.Is`**: Looks for one particular error, through all the wrapping.
  [Chapter 4](./errors.md#asking-an-error-what-it-is).
- **`errors.Join`**: Makes one error out of several, all of which can still be
  found. [Chapter 4](./errors.md#several-things-wrong-at-once).
- **escape analysis**: How the compiler decides whether a value may live on the
  stack. [Chapter 26](./inside-go.md#a-pointer-isnt-an-allocation).
- **Example function**: Documentation in a test file that is compiled, run, and
  compared with its output.
  [Chapter 13](./publishing-a-library.md#documentation-that-can-fail).
- **`exclude`**: Says that a version doesn't exist, for your own build.
  [Chapter 11](./modules-and-versions.md#two-lines-that-only-you-obey).
- **execution trace**: The runtime's record of every time a goroutine starts,
  stops, or blocks.
  [Chapter 27](./profiling-and-performance.md#working-or-waiting),
  [chapter 20](./logs-metrics-traces.md#a-hole-in-the-trace).
- **exemplar**: A measurement kept as an example, with the ID of its trace.
  [Chapter 20](./logs-metrics-traces.md#reading-a-histogram).
- **exit code**: The small number that a process leaves behind, zero if it
  worked. [Chapter 19](./command-line-and-config.md#what-the-exit-code-is-for).
- **expand and contract**: Add the new thing, move everybody over, remove the
  old. [Chapter 29](./building-shipping-running.md#two-versions-one-database).
- **exponential backoff**: Pauses between tries, whose upper limit doubles each
  time.
  [Chapter 23](./patterns-and-antipatterns.md#nine-requests-for-one-payment).
- **exported name**: A name with a capital first letter, visible to other
  packages.
  [Chapter 7](./packages-and-layout.md#a-name-that-says-what-is-inside),
  [chapter 1](./values-types-control-flow.md#one-file-from-the-top).

## F and G

- **fake**: A working implementation that takes a shortcut, such as keeping its
  data in memory. [Chapter 21](./testing.md#stand-ins-you-write-yourself).
- **false sharing**: Separate variables on one cache line that slow each other
  down. [Chapter 9](./sync-and-memory-model.md#neighbors-on-a-cache-line).
- **fan-out, fan-in**: Spreading work over goroutines, and bringing the results
  back into one channel.
  [Chapter 10](./context-and-patterns.md#when-a-pipeline-is-worth-it).
- **feature flag**: An `if` whose condition you can change without a deployment.
  [Chapter 29](./building-shipping-running.md#flags-shipped-but-switched-off).
- **finalizer**: The older way to run code once an object is unreachable.
  [Chapter 26](./inside-go.md#the-border-can-outlive-its-last-reader).
- **FIPS 140-3**: An American government standard for cryptography.
  [Chapter 25](./security.md#keeping-our-own-secrets).
- **flag, `FlagSet`**: A named option on a command line, such as `--week`, and
  the options of one command together.
  [Chapter 19](./command-line-and-config.md#what-flag-does-for-you).
- **flaky test**: Passes and fails on the same code.
  [Chapter 21](./testing.md#one-in-eighty).
- **flame graph**: A profile drawn as boxes whose width is their share.
  [Chapter 27](./profiling-and-performance.md#the-benchmark-had-learned-the-track).
- **flat**: The time in a function's own code.
  [Chapter 27](./profiling-and-performance.md#nearly-all-of-it-in-one-loop).
- **flight recorder**: An execution trace that keeps the last few seconds in
  memory. [Chapter 20](./logs-metrics-traces.md#a-hole-in-the-trace).
- **function type as strategy**: Behavior passed in as a function, without a
  class around it.
  [Chapter 23](./patterns-and-antipatterns.md#six-methods-one-caller).
- **functional options**: Settings passed as functions that change the defaults.
  [Chapter 23](./patterns-and-antipatterns.md#kofi-has-seen-a-talk).
- **fuzz test, fuzzing**: A test of what must hold for any input, and running it
  on inputs that a tool makes up.
  [Chapter 22](./fuzzing-benchmarks-synctest.md#a-hundred-thousand-reports-a-second).
- **Fx**: A framework from Uber that connects constructors at startup.
  [Chapter 24](./architecture.md#what-wire-and-fx-would-do-for-us).
- **G, M, P**: A goroutine, a thread, and a permit to run Go code, in the
  scheduler's source. [Chapter 26](./inside-go.md#two-permits-forty-goroutines).
- **GC assist**: Marking that a goroutine has to do itself, because it allocates
  so fast. [Chapter 26](./inside-go.md#who-pays-for-the-mark-work).
- **generic alias**: Another name for a type, with type parameters of its own.
  [Chapter 5](./generics.md#a-second-name-for-a-long-type).
- **generic method**: A method with type parameters of its own.
  [Chapter 5](./generics.md#brackets-on-a-method).
- **generic type**: A type with a blank in it, which you fill to get a type.
  [Chapter 5](./generics.md#a-type-with-a-blank-in-it).
- **go-cmp**: A library that compares two values and prints the difference.
  [Chapter 21](./testing.md#what-exactly-is-different).
- **go directive**: The line in `go.mod` that says which Go the module needs,
  and which language it's written in.
  [Chapter 11](./modules-and-versions.md#one-line-five-jobs).
- **`go fix`**: Rewrites old code to use newer parts of Go.
  [Chapter 7](./packages-and-layout.md#let-go-fix-do-the-dull-part).
- **`go generate`**: Runs the commands named in `//go:generate` comments.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#let-the-toolchain-type-it).
- **`go install`**: Builds a program at a given version, and puts it in Go's
  `bin` directory. [Chapter 14](./releasing-programs.md#colleagues-who-have-go).
- **`go.sum`**: The hashes of the modules and `go.mod` files that your builds
  have needed. [Chapter 11](./modules-and-versions.md#what-gosum-remembers).
- **`go/types`**: The type checker, as a package that your own tools can ask.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#a-generator-of-our-own).
- **`go vet`**: The checks that ship with Go, for code that compiles and is
  almost certainly wrong.
  [Chapter 7](./packages-and-layout.md#what-go-vet-sees).
- **`//go:fix inline`**: Tells `go fix` that a call may be replaced by the
  function's body.
  [Chapter 13](./publishing-a-library.md#a-rename-that-callers-dont-have-to-do).
- **`GOAUTH`**: Says where the login for Go's HTTPS requests comes from.
  [Chapter 12](./living-with-dependencies.md#credentials-for-the-right-request).
- **gob**: Go's own binary format, with no life outside Go.
  [Chapter 16](./json-and-encodings.md#when-it-isnt-json).
- **`GODEBUG`**: Settings that bring back the behavior of an older Go.
  [Chapter 11](./modules-and-versions.md#old-behavior-on-request).
- **gofmt**: Formats your code, and has no settings.
  [Chapter 0](./premise-and-setup.md#five-commands).
- **gofumpt**: A stricter gofmt.
  [Chapter 7](./packages-and-layout.md#how-long-is-a-line).
- **`GOGC`**: How much the heap may grow before the next collection, in percent.
  [Chapter 26](./inside-go.md#who-pays-for-the-mark-work).
- **goimports**: gofmt that also adds and removes imports.
  [Chapter 7](./packages-and-layout.md#how-long-is-a-line).
- **golangci-lint**: Runs many linters with one configuration.
  [Chapter 7](./packages-and-layout.md#one-command-for-many-linters).
- **golden file**: A file with a test's expected output.
  [Chapter 21](./testing.md#a-page-you-can-review).
- **`GOMAXPROCS`**: How many threads may run Go code at the same moment.
  [Chapter 26](./inside-go.md#the-container-can-stop-every-thread).
- **`GOMEMLIMIT`**: A soft limit for the memory that Go's runtime manages.
  [Chapter 26](./inside-go.md#a-memory-limit-go-can-exceed).
- **gopls**: The Go team's language server, for your editor.
  [Chapter 0](./premise-and-setup.md#an-editor-and-a-debugger).
- **`GOPRIVATE`**: The module paths that Go keeps from the public proxy and
  checksum database.
  [Chapter 12](./living-with-dependencies.md#where-does-go-send-the-name).
- **GOPROXY protocol**: Plain `GET` requests for files, so that a directory can
  be a module proxy.
  [Chapter 13](./publishing-a-library.md#a-shelf-of-your-own).
- **gorelease**: Compares a module with its last version and suggests the next
  number.
  [Chapter 13](./publishing-a-library.md#version-zero-is-for-being-wrong).
- **GoReleaser**: Builds, packs, signs, and publishes a program from one file of
  settings. [Chapter 14](./releasing-programs.md#one-command-for-all-of-it).
- **goroutine**: A function call that runs on its own, alongside the code that
  started it.
  [Chapter 8](./goroutines-channels-select.md#starting-is-the-easy-part).
- **goroutine leak**: A goroutine that will never end.
  [Chapter 8](./goroutines-channels-select.md#two-per-order).
- **goroutine leak profile**: The goroutines that can provably never go on.
  [Chapter 10](./context-and-patterns.md#asking-a-running-server).
- **`GOTOOLCHAIN`**: How far the `go` command may go to find another version of
  itself. [Chapter 11](./modules-and-versions.md#which-go-is-running).
- **govulncheck**: The Go team's scanner, which reports the known
  vulnerabilities that your code can reach.
  [Chapter 12](./living-with-dependencies.md#read-the-call-before-the-count).
- **`GOWORK`**: Set to `off`, it shows the build that everybody else gets.
  [Chapter 12](./living-with-dependencies.md#two-checkouts-one-build).
- **graceful shutdown**: Taking no new work, and finishing what has begun.
  [Chapter 17](./http-servers-and-clients.md#hanging-up-politely),
  [chapter 10](./context-and-patterns.md#leaving-politely),
  [chapter 29](./building-shipping-running.md#thirty-seconds-to-say-goodbye).
- **graph pruning**: Not reading behind a dependency whose own `go.mod` is
  complete.
  [Chapter 11](./modules-and-versions.md#the-requirement-that-isnt-there).
- **Green Tea**: The default collector since Go 1.26, which scans neighbors
  together.
  [Chapter 26](./inside-go.md#green-tea-marks-objects-and-queues-spans).
- **gzip**: Compression for streams, which turned 10 MB of zeros into 20 KB.
  [Chapter 15](./files-and-streams.md#an-archive-from-outside).

## H to L

- **handler**: Anything with a `ServeHTTP` method, which answers a request.
  [Chapter 17](./http-servers-and-clients.md#a-server-is-one-method).
- **happens before**: The order in which one goroutine's writes are certain to
  be seen by another. [Chapter 9](./sync-and-memory-model.md#the-bell).
- **health check**: Asks whether the process still works.
  [Chapter 29](./building-shipping-running.md#alive-is-one-question-ready-is-another).
- **histogram**: A metric that sorts measurements into buckets and counts each
  bucket. [Chapter 20](./logs-metrics-traces.md#one-courier-or-everybody).
- **HMAC**: A hash of a message mixed with a key that only the two sides have.
  [Chapter 25](./security.md#is-that-really-the-cash-register).
- **Homebrew tap**: A Git repository of recipes for `brew`.
  [Chapter 14](./releasing-programs.md#getting-it-to-people).
- **HTTP/2**: Runs many requests side by side over one connection.
  [Chapter 17](./http-servers-and-clients.md#http2-comes-with-the-certificate).
- **`http.ResponseController`**: Finds `Flush` and its like under the wrappers
  around a response writer.
  [Chapter 17](./http-servers-and-clients.md#the-wrapper-that-swallowed-flush).
- **`http.Transport`**: The part of a client that holds the connections, and a
  reason to share it.
  [Chapter 17](./http-servers-and-clients.md#the-pool-you-already-have).
- **idempotency key**: The name of the thing you want done, the same for every
  try. [Chapter 23](./patterns-and-antipatterns.md#paid-three-times).
- **idempotent**: Meant to have the same effect whether it's sent once or five
  times. [Chapter 17](./http-servers-and-clients.md#wim-loses-an-order-he-won).
- **ignore directive**: Names directories for the `go` command to skip.
  [Chapter 11](./modules-and-versions.md#a-tool-and-a-directory-to-skip).
- **image**: A file system, plus the command to start in it. While that command
  runs, it's a container.
  [Chapter 29](./building-shipping-running.md#what-stands-in-production).
- **import cycle**: Packages that import each other, which the compiler refuses.
  [Chapter 7](./packages-and-layout.md#three-ways-out-of-a-cycle).
- **`+incompatible`**: Marks a version from 2 up whose repository had no
  `go.mod` yet. [Chapter 11](./modules-and-versions.md#pgx-from-january-2020).
- **indirect dependency**: A module in your build that none of your own files
  import.
  [Chapter 11](./modules-and-versions.md#the-requirement-that-isnt-there).
- **init function**: Runs by itself, before `main`.
  [Chapter 7](./packages-and-layout.md#code-that-runs-before-main).
- **injection**: Text that arrives where part of it is read as an instruction.
  [Chapter 25](./security.md#a-note-from-selma).
- **`InsecureSkipVerify`**: Switches off the half of TLS that checks whom you're
  talking to. [Chapter 25](./security.md#the-certificate-error-that-went-away).
- **instantiation**: Putting real types in place of the type parameters.
  [Chapter 5](./generics.md#what-the-brackets-say).
- **integer overflow**: A result that doesn't fit its type and wraps around,
  without an error.
  [Chapter 1](./values-types-control-flow.md#the-retry-that-stopped-waiting).
- **interface**: A type that lists methods, and holds any value that has them.
  [Chapter 3](./structs-methods-interfaces.md#ninety-text-messages).
- **`internal`**: A directory whose packages can only be imported from below its
  parent.
  [Chapter 7](./packages-and-layout.md#one-module-one-folder-three-programs).
- **`io.Copy`**: Moves everything from a reader to a writer, through one small
  buffer. [Chapter 15](./files-and-streams.md#plumbing).
- **`io.EOF`**: The ordinary error value that means there is no more.
  [Chapter 15](./files-and-streams.md#read-fills-your-buffer).
- **`io/fs`**: Describes a tree of files to read, wherever it's kept.
  [Chapter 15](./files-and-streams.md#a-directory-you-can-pass-around).
- **`io.MultiWriter`**: Writes the same bytes to several writers.
  [Chapter 15](./files-and-streams.md#plumbing).
- **`io.Pipe`**: Two connected ends: what goes into one comes out of the other.
  [Chapter 15](./files-and-streams.md#when-both-sides-want-to-drive).
- **`io.Reader`, `io.Writer`**: The two small interfaces that fill your buffer
  and take your bytes.
  [Chapter 15](./files-and-streams.md#read-fills-your-buffer).
- **`io.TeeReader`**: Shows a writer everything that is read through it.
  [Chapter 15](./files-and-streams.md#plumbing).
- **iota**: Counts the constants in a `const` block, starting at 0.
  [Chapter 1](./values-types-control-flow.md#counting-with-iota).
- **`iter.Pull`**: Turns an iterator around, so that you ask for the next value.
  [Chapter 6](./iterators.md#two-sequences-at-once).
- **`iter.Seq`**: The type of an iterator that gives one value at a time.
  [Chapter 6](./iterators.md#a-loop-body-is-a-function).
- **iterator**: A function that calls another function, `yield`, with one value
  after the other. [Chapter 6](./iterators.md#a-loop-body-is-a-function).
- **jitter**: The random part of a pause, so that callers don't all come back at
  once.
  [Chapter 23](./patterns-and-antipatterns.md#come-back-at-different-times).
- **JSON Pointer**: A path to one place in a document, such as `/shifts/1/id`.
  [Chapter 16](./json-and-encodings.md#what-to-tell-the-sender).
- **JSON Web Token**: Signed claims about a caller, which a server can check
  without a database. [Chapter 25](./security.md#do-you-need-a-jwt).
- **jsontext**: The package that knows JSON's grammar, and nothing about your
  structs. [Chapter 16](./json-and-encodings.md#three-packages-one-engine).
- **kind**: What a type is made of, as `time.Duration` is made of an `int64`.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#a-program-that-reads-its-own-types).
- **`Last-Event-ID`**: The header in which a browser says which event it saw
  last. [Chapter 17](./http-servers-and-clients.md#a-stream-you-can-lose).
- **`-ldflags -X`**: Lets the linker put a text into a variable of your program.
  [Chapter 14](./releasing-programs.md#the-old-way-with-linker-flags).
- **linkname**: A comment that binds your function to a private one in another
  package. [Chapter 28](./reflection-codegen-unsafe-cgo.md#the-six-patterns).
- **liveness**: Whether a server should be restarted.
  [Chapter 20](./logs-metrics-traces.md#alive-and-ready).
- **load shedding**: Refusing some requests early, when there are too many.
  [Chapter 23](./patterns-and-antipatterns.md#full-is-an-answer).
- **`LogValuer`**: A type that decides what a log sees of it.
  [Chapter 20](./logs-metrics-traces.md#what-must-stay-out).
- **loop variable**: The variable of a `for` loop, new in each round since Go
  1.22. [Chapter 1](./values-types-control-flow.md#three-texts-to-wim).

## M to O

- **main module**: The module in which somebody types `go build`.
  [Chapter 11](./modules-and-versions.md#ten-directives).
- **major version suffix**: The `/v2` or higher at the end of a module path.
  [Chapter 13](./publishing-a-library.md#the-number-goes-into-the-import-path),
  [chapter 11](./modules-and-versions.md#pgx-from-january-2020).
- **map**: Finds a value by its key, or gives you the zero value.
  [Chapter 2](./slices-maps-strings.md#maps).
- **`MarshalerTo`**: The interface for a type that writes its own JSON, whatever
  the shape. [Chapter 16](./json-and-encodings.md#when-text-isnt-enough).
- **memory limit**: What the container may use, or `GOMEMLIMIT`, which you set a
  little below that.
  [Chapter 27](./profiling-and-performance.md#two-settings-and-then-stop),
  [chapter 26](./inside-go.md#a-memory-limit-go-can-exceed).
- **memory model**: The document that says when one goroutine is certain to see
  another's write. [Chapter 9](./sync-and-memory-model.md#the-bell).
- **method set**: The methods that a type offers, which decide the interfaces it
  fits. [Chapter 3](./structs-methods-interfaces.md#what-an-interface-can-hold).
- **metric**: A number that the program keeps while it runs, and reports now and
  then. [Chapter 20](./logs-metrics-traces.md#one-courier-or-everybody).
- **middleware**: A function that takes a handler and returns another one around
  it. [Chapter 17](./http-servers-and-clients.md#what-goes-around-a-handler).
- **migration**: A script that takes the schema from one version to the next.
  [Chapter 18](./databases.md#the-schema-travels-in-the-binary).
- **minimal version selection**: The highest version that anybody asks for, and
  nothing newer, for each module.
  [Chapter 11](./modules-and-versions.md#pick-the-versions-by-hand).
- **minor unit**: The smallest coin of a currency, such as a cent.
  [Chapter 13](./publishing-a-library.md#what-an-amount-is-made-of).
- **mock**: A stand-in that you program with expected calls and their answers.
  [Chapter 21](./testing.md#what-the-mock-was-told).
- **module cache**: The directory where downloaded modules are kept, for all
  projects. [Chapter 11](./modules-and-versions.md#who-checks-the-first-time).
- **module, module path**: A tree of packages released together, with a `go.mod`
  at its root, and the name that starts their import paths.
  [Chapter 11](./modules-and-versions.md#a-module-is-what-gets-a-version).
- **module of a service**: A directory under `internal/` with one subject and
  tables of its own. [Chapter 24](./architecture.md#what-one-file-cost).
- **module proxy**: A server, or a directory, that hands out modules by version.
  [Chapter 11](./modules-and-versions.md#who-checks-the-first-time),
  [chapter 13](./publishing-a-library.md#a-shelf-of-your-own).
- **monotonic clock**: A clock that only runs forward, for measuring.
  [Chapter 1](./values-types-control-flow.md#two-times-that-are-the-same).
- **multi-stage build**: A Dockerfile whose last stage takes only finished files
  from the others.
  [Chapter 29](./building-shipping-running.md#one-file-in-an-almost-empty-box).
- **mutex**: A lock that one goroutine can hold at a time.
  [Chapter 9](./sync-and-memory-model.md#a-lock-and-the-things-it-guards).
- **mutex profile**: Who made other goroutines wait.
  [Chapter 27](./profiling-and-performance.md#goroutines-that-stand-in-line).
- **N+1 queries**: One query for a list, and one more for each of its members.
  [Chapter 18](./databases.md#thirteen-questions-for-one-list).
- **NDJSON**: One JSON object on each line.
  [Chapter 16](./json-and-encodings.md#one-object-per-line).
- **network poller**: Waits for the network, so that goroutines needn't each
  hold a thread.
  [Chapter 26](./inside-go.md#a-waiting-goroutine-neednt-cost-a-thread).
- **`new`**: Returns a pointer to a new variable, with a value in it since Go
  1.26. [Chapter 1](./values-types-control-flow.md#did-bram-say-no-or-nothing).
- **nil channel**: A channel that was never made, on which everybody waits
  forever. [Chapter 8](./goroutines-channels-select.md#the-whole-table).
- **nil interface**: An interface with neither a type nor a value in it.
  [Chapter 3](./structs-methods-interfaces.md#an-interface-is-a-pair).
- **nil map**: A map that was never made: reading is fine, and writing panics.
  [Chapter 2](./slices-maps-strings.md#missing-is-not-an-error).
- **`NULL`**: A column without a value, which an ordinary Go string or number
  can't hold. [Chapter 18](./databases.md#null-is-not-a-zero).
- **`omitempty`, `omitzero`**: In JSON v2, leave out a field whose JSON is
  empty, or one whose Go value is zero.
  [Chapter 16](./json-and-encodings.md#leaving-things-out).
- **`os/exec`**: Starts other programs, without a shell in between.
  [Chapter 19](./command-line-and-config.md#starting-somebody-elses-program).
- **`os.Root`**: A directory that refuses every name leading outside.
  [Chapter 15](./files-and-streams.md#a-file-name-from-a-phone).

## P and Q

- **pacer**: Turns `GOGC` into a goal for the heap, and starts collecting in
  time. [Chapter 26](./inside-go.md#who-pays-for-the-mark-work).
- **package**: A directory of Go files that are compiled together and share
  their names.
  [Chapter 7](./packages-and-layout.md#a-name-that-says-what-is-inside).
- **pagination**: Handing out a long list in pages.
  [Chapter 6](./iterators.md#four-hundred-pages-one-loop).
- **panic**: A program's way of stopping when the mistake is its own.
  [Chapter 4](./errors.md#panic-is-for-our-own-bugs).
- **parallel test**: A test that lets the sequential ones finish, and then runs
  beside others. [Chapter 21](./testing.md#tests-side-by-side).
- **path traversal**: A file name that leads outside the directory it was meant
  for. [Chapter 15](./files-and-streams.md#a-file-name-from-a-phone).
- **pepper**: A second secret for hashes of PINs, kept outside the database.
  [Chapter 25](./security.md#what-to-keep-of-a-pin).
- **personal data**: Whatever relates to a person who can be identified.
  [Chapter 20](./logs-metrics-traces.md#who-is-in-your-logs).
- **pgx**: The Postgres driver we use, with an interface of its own.
  [Chapter 18](./databases.md#why-we-moved-to-pgx).
- **pipeline**: Stages connected by channels, each with its own goroutines.
  [Chapter 10](./context-and-patterns.md#when-a-pipeline-is-worth-it).
- **pkg.go.dev**: The public site for Go documentation.
  [Chapter 13](./publishing-a-library.md#documentation-that-can-fail).
- **pointer**: The address of a value, or nil.
  [Chapter 1](./values-types-control-flow.md#did-bram-say-no-or-nothing).
- **port**: An interface that a module declares for a conversation it needs with
  the outside. [Chapter 24](./architecture.md#payouts-leaves-first).
- **pprof**: The profiles of a running server, over HTTP, for you and not for
  strangers. [Chapter 20](./logs-metrics-traces.md#the-door-at-the-back).
- **precedence**: Which source of a setting wins when several have it.
  [Chapter 19](./command-line-and-config.md#who-gets-the-last-word).
- **preemption**: Interrupting a running goroutine so that another gets a turn.
  [Chapter 26](./inside-go.md#two-permits-forty-goroutines).
- **prepared statement**: A statement that the database has parsed and kept.
  [Chapter 18](./databases.md#prepared-statements-mostly-by-someone-else).
- **profile-guided optimization**: Showing the compiler a CPU profile, so that
  it knows what's hot.
  [Chapter 27](./profiling-and-performance.md#the-compiler-can-read-a-profile-too).
- **promoted field**: A field reached through an embedded one, without naming
  it. [Chapter 3](./structs-methods-interfaces.md#kofi-finds-extends).
- **propagation**: Sending a trace's ID along to the next program.
  [Chapter 20](./logs-metrics-traces.md#a-trace-ends-where-nobody-passes-it-on).
- **Protocol Buffers**: Binary messages with a schema and numbered fields.
  [Chapter 16](./json-and-encodings.md#when-it-isnt-json).
- **proxy**: The server in front, which passes each request on to one of yours.
  [Chapter 29](./building-shipping-running.md#what-stands-in-production).
- **pseudo-version**: A version made up by the `go` command for a commit without
  a tag. [Chapter 11](./modules-and-versions.md#a-version-for-a-commit).

## R

- **race condition**: The result depends on who gets there first, with or
  without a data race.
  [Chapter 9](./sync-and-memory-model.md#no-data-race-and-two-couriers).
- **race detector**: `-race`, which reports the data races it sees happen, and
  no others. [Chapter 9](./sync-and-memory-model.md#let-the-race-detector-look).
- **rate limit**: A fixed number of events per second.
  [Chapter 10](./context-and-patterns.md#ten-texts-a-second).
- **`ReadHeaderTimeout`**: How long a client may take to send its headers.
  [Chapter 17](./http-servers-and-clients.md#one-request-five-clocks).
- **readiness**: Whether a server should get requests now.
  [Chapter 29](./building-shipping-running.md#alive-is-one-question-ready-is-another),
  [chapter 20](./logs-metrics-traces.md#alive-and-ready).
- **receiver**: The parameter in front of a method's name.
  [Chapter 3](./structs-methods-interfaces.md#joost-never-goes-home).
- **`recover`**: Stops a panic, if a deferred function calls it directly.
  [Chapter 4](./errors.md#panic-is-for-our-own-bugs).
- **`reflect.TypeAssert`**: A type assertion for a `reflect.Value`.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#changing-a-value-you-cant-name).
- **`reflect.TypeFor`**: Gives you a type to look at when you have no value.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#a-program-that-reads-its-own-types).
- **reflection**: A program looks at its own types and values while it runs.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#a-program-that-reads-its-own-types).
- **registry**: A store from which machines download images.
  [Chapter 29](./building-shipping-running.md#what-stands-in-production).
- **release function**: The cleanup, returned by the function that took
  something.
  [Chapter 23](./patterns-and-antipatterns.md#the-week-that-stayed-locked).
- **`replace`**: Swaps a module's code for other code, in your own build.
  [Chapter 11](./modules-and-versions.md#two-lines-that-only-you-obey).
- **repository**: Where a module of a service keeps its data, without saying
  how. [Chapter 24](./architecture.md#payouts-leaves-first).
- **reproducible build**: The same source, Go, and settings give the same bytes.
  [Chapter 14](./releasing-programs.md#the-same-bytes-twice).
- **`retract`**: Takes a version back, in a newer `go.mod`, without deleting it.
  [Chapter 13](./publishing-a-library.md#take-it-back-in-public),
  [chapter 11](./modules-and-versions.md#a-line-for-everybody-else).
- **retry budget**: A limit for the retries of all callers together.
  [Chapter 23](./patterns-and-antipatterns.md#come-back-at-different-times).
- **rollback**: Deploying the previous image, and asking why afterward.
  [Chapter 29](./building-shipping-running.md#the-way-back).
- **rolling deployment**: Replacing one server after another.
  [Chapter 29](./building-shipping-running.md#rolling-one-server-at-a-time).
- **rounding**: Choosing a whole cent, where half goes up, or to the even
  neighbor. [Chapter 13](./publishing-a-library.md#half-a-cent-318-times).
- **`Rows.Err`**: Says whether a loop over rows ended early.
  [Chapter 18](./databases.md#reading-rows-to-the-end).
- **rune**: One Unicode code point.
  [Chapter 2](./slices-maps-strings.md#strings-are-bytes).
- **`runtime.Pinner`**: Keeps a Go object in place while C holds a pointer to
  it. [Chapter 28](./reflection-codegen-unsafe-cgo.md#whose-memory-is-it).

## S

- **safe point**: An instruction at which the runtime can stop a goroutine and
  scan its stack. [Chapter 26](./inside-go.md#two-permits-forty-goroutines).
- **salt**: Random bytes stored with a hash, so that each has to be attacked
  separately. [Chapter 25](./security.md#what-to-keep-of-a-pin).
- **sampling**: Choosing which traces to keep.
  [Chapter 20](./logs-metrics-traces.md#keeping-one-in-ten).
- **SBOM**: A list of the components in a program, for other tools to read.
  [Chapter 14](./releasing-programs.md#what-is-in-it).
- **scheduler**: The part of the runtime that matches goroutines to threads.
  [Chapter 26](./inside-go.md#two-permits-forty-goroutines).
- **sealed interface**: An interface that only its own package can implement.
  [Chapter 3](./structs-methods-interfaces.md#one-of-these-and-nothing-else).
- **`select`**: Waits for several channel operations and does the first that can
  go ahead. [Chapter 8](./goroutines-channels-select.md#whichever-comes-first).
- **semantic conventions**: OpenTelemetry's list of what to call things.
  [Chapter 20](./logs-metrics-traces.md#which-parts-will-hold-still).
- **semaphore**: Lets a fixed number of goroutines in at a time.
  [Chapter 10](./context-and-patterns.md#the-limit-belongs-to-the-computer).
- **sentinel error**: A variable that holds one particular error, for callers to
  compare with. [Chapter 4](./errors.md#asking-an-error-what-it-is).
- **serialization failure**: Code 40001, which means run the whole transaction
  again. [Chapter 18](./databases.md#when-postgres-says-again).
- **`ServeMux`**: A handler that picks another handler by method, host, and
  path. [Chapter 17](./http-servers-and-clients.md#a-server-is-one-method).
- **server-sent events**: A response that doesn't end, with events as lines of
  text. [Chapter 17](./http-servers-and-clients.md#where-is-my-food).
- **session token**: A random string that stands for a signed-in caller.
  [Chapter 25](./security.md#a-key-we-can-take-back).
- **settable**: Said of a `reflect.Value` that leads back to an original you may
  change.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#changing-a-value-you-cant-name).
- **shadowing**: An inner name that hides an outer one.
  [Chapter 1](./values-types-control-flow.md#two-variables-called-zone).
- **shape**: What types must have in common to share compiled code.
  [Chapter 5](./generics.md#what-the-compiler-makes-of-it).
- **`signal.NotifyContext`**: Turns a signal such as Ctrl-C into a context that
  ends. [Chapter 19](./command-line-and-config.md#when-somebody-presses-ctrl-c).
- **single-use iterator**: An iterator that walks its sequence once.
  [Chapter 6](./iterators.md#can-you-loop-over-it-twice).
- **singleflight**: Callers with the same question share one answer while it's
  being worked out.
  [Chapter 9](./sync-and-memory-model.md#one-answer-for-300-customers).
- **singleton**: One hidden instance for the whole process.
  [Chapter 23](./patterns-and-antipatterns.md#what-does-zero-mean).
- **size class**: One of the slot sizes to which small allocations are rounded
  up. [Chapter 26](./inside-go.md#a-49-byte-request-uses-a-64-byte-slot).
- **slice**: A view of an array: where it starts, its length, and its capacity.
  [Chapter 2](./slices-maps-strings.md#a-slice-is-a-view).
- **`slices.Clip`**: Cuts a slice's capacity down to its length.
  [Chapter 2](./slices-maps-strings.md#three-ways-out).
- **`slog.Handler`**: Decides where a log record goes and what it looks like.
  [Chapter 20](./logs-metrics-traces.md#a-line-you-can-question).
- **span**: Work with a start and an end in a trace, or a run of pages cut into
  equal slots in the heap.
  [Chapter 20](./logs-metrics-traces.md#three-seconds-of-nothing),
  [chapter 26](./inside-go.md#a-49-byte-request-uses-a-64-byte-slot).
- **sqlc**: Generates Go methods from your SQL.
  [Chapter 18](./databases.md#who-writes-the-sql).
- **SQLSTATE**: The five-character code of a database error.
  [Chapter 18](./databases.md#errors-come-with-a-code).
- **SSRF**: Server-side request forgery: making a server fetch what the attacker
  can't reach. [Chapter 25](./security.md#our-server-their-errand).
- **staging**: A small copy of production that no customer sees.
  [Chapter 29](./building-shipping-running.md#what-stands-in-production).
- **standard library**: The packages that ship with the compiler.
  [Chapter 0](./premise-and-setup.md#what-is-in-the-box).
- **staticcheck**: Dominik Honnef's analyzer, and the first linter to add.
  [Chapter 7](./packages-and-layout.md#what-staticcheck-sees).
- **stringer**: Writes the `String` method for a list of constants.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#let-the-toolchain-type-it).
- **struct literal**: A struct written out with its values, and better with the
  names. [Chapter 3](./structs-methods-interfaces.md#write-the-names).
- **struct tag**: A text on a field, for a package that reads it, such as its
  JSON name. [Chapter 3](./structs-methods-interfaces.md#tags),
  [chapter 16](./json-and-encodings.md#what-a-tag-can-say).
- **structured log**: A log made of named values instead of sentences.
  [Chapter 20](./logs-metrics-traces.md#a-line-you-can-question).
- **subcommand**: A word that chooses what a program does, such as `run` in
  `payouts run`.
  [Chapter 19](./command-line-and-config.md#a-command-is-a-row-in-a-table).
- **subtest**: A test inside a test, with its own name and verdict.
  [Chapter 21](./testing.md#cases-in-a-table).
- **sum type**: A type that is exactly one of a few others, which Go lacks.
  [Chapter 3](./structs-methods-interfaces.md#one-of-these-and-nothing-else).
- **Swiss table**: The design of Go's map since 1.24.
  [Chapter 26](./inside-go.md#a-map-reads-eight-control-bytes-at-once).
- **`switch`**: Takes the first case that fits, and doesn't fall into the next.
  [Chapter 1](./values-types-control-flow.md#branches-and-loops).
- **`sync.OnceValue`**: Runs a function once, and gives every caller the result.
  [Chapter 9](./sync-and-memory-model.md#do-it-once).
- **`sync.Pool`**: Keeps used objects for the next user, and may drop them.
  [Chapter 9](./sync-and-memory-model.md#syncpool).
- **`sync.RWMutex`**: A lock for any number of readers together, or one writer
  alone. [Chapter 9](./sync-and-memory-model.md#many-readers).
- **`sync.WaitGroup`**: Counts goroutines, and waits until all have finished.
  [Chapter 9](./sync-and-memory-model.md#waiting-for-everybody).
- **synctest**: The package for tests in which time passes without waiting.
  [Chapter 22](./fuzzing-benchmarks-synctest.md#forty-five-seconds-in-no-time).

## T

- **`t.Cleanup`**: Registers a function to run after the test, even from inside
  a helper. [Chapter 21](./testing.md#the-test-that-left-its-schemas-behind).
- **table-driven test**: One test body that loops over a list of cases.
  [Chapter 21](./testing.md#cases-in-a-table).
- **tabwriter**: Lines up columns of text.
  [Chapter 19](./command-line-and-config.md#tables-for-people-json-for-programs).
- **test cache**: Results that `go test` reuses while nothing it can see has
  changed. [Chapter 21](./testing.md#passed-an-hour-ago).
- **testify**: A popular library of assertions and mocks.
  [Chapter 21](./testing.md#testify-treated-fairly).
- **`TestMain`**: A function that `go test` calls in place of a package's tests.
  [Chapter 21](./testing.md#one-database-per-test).
- **`TextMarshaler`**: The interface for a type that spells itself as text.
  [Chapter 16](./json-and-encodings.md#a-type-that-spells-itself).
- **ticker**: A channel that delivers the time at regular intervals.
  [Chapter 10](./context-and-patterns.md#work-that-nobody-asked-for).
- **`time.Duration`**: A length of time in nanoseconds, which knows nothing
  about days.
  [Chapter 1](./values-types-control-flow.md#the-sunday-with-23-hours).
- **`time.Time`**: A moment, together with the time zone to show it in.
  [Chapter 1](./values-types-control-flow.md#the-sunday-with-23-hours).
- **`timetzdata`, `time/tzdata`**: The build tag, and the package behind it,
  that put the world's time zones into the program.
  [Chapter 14](./releasing-programs.md#what-travels-inside),
  [chapter 29](./building-shipping-running.md#five-oclock-in-a-city-it-has-never-heard-of).
- **tool directive**: Names a program that your developers need, in `go.mod`.
  [Chapter 11](./modules-and-versions.md#a-tool-and-a-directory-to-skip).
- **toolchain**: Compiler, standard library, and tools of one version.
  [Chapter 0](./premise-and-setup.md#install-one-go).
- **toolchain directive**: A wish in `go.mod` for a newer Go than your users
  need. [Chapter 11](./modules-and-versions.md#which-go-is-running).
- **tools module**: A second `go.mod` that holds the tools and nothing else.
  [Chapter 12](./living-with-dependencies.md#a-library-keeps-its-tools-to-itself).
- **trace**: The tree of spans that belongs to one request.
  [Chapter 20](./logs-metrics-traces.md#three-seconds-of-nothing).
- **transaction**: Several statements that succeed or fail as one.
  [Chapter 18](./databases.md#both-or-neither).
- **transactional outbox**: A table of messages, written in the transaction they
  report on. [Chapter 24](./architecture.md#a-transaction-fits-in-one-method).
- **transitive dependency**: A module that comes in through another one.
  [Chapter 12](./living-with-dependencies.md#who-asked-for-xnet).
- **`-trimpath`**: Keeps the names of your directories out of the finished
  program. [Chapter 14](./releasing-programs.md#the-same-bytes-twice).
- **type assertion**: Takes a value of a type you name out of an interface.
  [Chapter 3](./structs-methods-interfaces.md#looking-inside).
- **type inference**: The compiler works out the type arguments from the call.
  [Chapter 5](./generics.md#what-you-can-leave-out).
- **type parameter**: A name for a type that the caller picks.
  [Chapter 5](./generics.md#what-the-brackets-say).
- **type set**: All types that fit an interface.
  [Chapter 5](./generics.md#a-constraint-is-a-set-of-types).
- **type switch**: A `switch` on the type inside an interface.
  [Chapter 3](./structs-methods-interfaces.md#one-of-these-and-nothing-else).

## U to Z

- **unbuffered channel**: A channel without room, where a send waits for a
  receiver. [Chapter 8](./goroutines-channels-select.md#a-channel-is-a-meeting).
- **underlying type**: The type that a type is built on, as `Meters` is built on
  `int`. [Chapter 5](./generics.md#the-tilde-lets-your-own-types-in).
- **unknown member**: A name in the JSON for which your struct has no field.
  [Chapter 16](./json-and-encodings.md#refuse-what-you-dont-know).
- **`unsafe.Pointer`**: A pointer to anything, with six documented ways to use
  it. [Chapter 28](./reflection-codegen-unsafe-cgo.md#the-six-patterns).
- **`unsafe.String`**: Calls some bytes a string, and trusts you not to change
  them.
  [Chapter 28](./reflection-codegen-unsafe-cgo.md#the-string-that-changed-its-mind).
- **untyped constant**: An exact number that takes a type only where it's used.
  [Chapter 1](./values-types-control-flow.md#constants-have-no-size-yet).
- **value object**: A value defined by its content alone, like an amount.
  [Chapter 24](./architecture.md#how-much-domain-driven-design).
- **vendoring**: Copying the packages you need into your own `vendor` directory.
  [Chapter 12](./living-with-dependencies.md#carry-the-source-only-if-you-need-it).
- **version stamping**: The `go` command takes a program's version from the tag
  and the commit.
  [Chapter 14](./releasing-programs.md#what-the-file-already-knew).
- **weak pointer**: A pointer that doesn't keep its object alive.
  [Chapter 26](./inside-go.md#the-border-can-outlive-its-last-reader).
- **WebSocket**: A connection that starts as HTTP and then carries messages both
  ways. [Chapter 17](./http-servers-and-clients.md#when-the-phone-talks-back).
- **Wire**: A generator, from Google, that writes the code connecting
  constructors.
  [Chapter 24](./architecture.md#what-wire-and-fx-would-do-for-us).
- **worker pool**: Several goroutines that receive from one channel.
  [Chapter 10](./context-and-patterns.md#when-a-pipeline-is-worth-it).
- **workspace**: A `go.work` file that makes Go build with the modules on your
  disk. [Chapter 12](./living-with-dependencies.md#two-checkouts-one-build).
- **wrapping**: Putting an error inside a new one that adds context.
  [Chapter 4](./errors.md#write-the-message-for-ines).
- **write barrier**: Extra work at each pointer store while the collector is
  marking. [Chapter 26](./inside-go.md#the-collector-cant-miss-a-handoff).
- **`WriteTimeout`**: How long an answer may take, counted from the end of the
  request's headers.
  [Chapter 17](./http-servers-and-clients.md#one-request-five-clocks).
- **`yield`**: The function that an iterator calls with each value.
  [Chapter 6](./iterators.md#a-loop-body-is-a-function).
- **zero value**: What a variable holds when nobody has set it.
  [Chapter 1](./values-types-control-flow.md#one-file-from-the-top).
- **zero value of T**: Whatever the zero of an unknown type is, written
  `var zero T`. [Chapter 5](./generics.md#a-type-with-a-blank-in-it).
