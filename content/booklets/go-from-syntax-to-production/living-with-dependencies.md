---
title: Living with dependencies
summary:
  How to answer a vulnerability report, decide what is worth depending on,
  upgrade it on purpose, and keep tools and private code apart from the rest.
type: open
status: reviewed
tags: [go, dependencies, security, tooling]
last-verified: 2026-12-30
chapter: 12
terms:
  transitive dependency: "#who-asked-for-xnet"
  govulncheck: "#read-the-call-before-the-count"
  tools module: "#a-library-keeps-its-tools-to-itself"
  workspace: "#two-checkouts-one-build"
  GOWORK: "#two-checkouts-one-build"
  GOPRIVATE: "#where-does-go-send-the-name"
  GOAUTH: "#credentials-for-the-right-request"
  vendoring: "#carry-the-source-only-if-you-need-it"
---

# Living with dependencies

## TL;DR

- govulncheck tells you which known vulnerabilities your code can reach. Read
  the call trace first and the totals later.
- When a dependency is at its latest version and still brings in an old module,
  raise that module yourself. Then ask whether you need the dependency at all.
- A `tool` line (Go 1.24) shares its versions with your program. That's fine for
  a service with a few tools, and wrong for a library that others import.
- Use a workspace to change two modules together, and test with `GOWORK=off`
  before you believe it.
- Set `GOPRIVATE` before the first fetch, or the public proxy learns the names
  of your private modules. A matching checksum means that you got the same code
  as everyone else, good or bad.

## Nobody added that

On Wednesday 6 January Ines, the backend engineer on call, adds a security check
to the pipeline. It takes her ten minutes, and it goes red on the first run. The
complaint is about `golang.org/x/net`, in the small package that cleans up
delivery notes before they go to a courier's phone.

She asks Kofi, who wrote it with her in the autumn, why they need that. He
doesn't know what it is. They search the code and no file imports it. Git says
that the line in `go.mod` came in with a commit called "strip html from notes",
which Kofi wrote and Ines approved. So two people have looked at the line
before, and neither of them saw it.

That's the normal way to get a dependency. You pick one, and its friends come
along. This chapter follows that report until the check is green for a good
reason. Then it sorts out the tools, the forks, and the private repositories
that end up in the same `go.mod`.

The incident is invented, but the [program](./code/lessons/deps/notes/main.go)
and the report are real. Everything ran with Go 1.27.5 on an Apple M4 Pro, with
four cores. The scans are from 30 December 2026. The database has grown since,
so yours may list more, even where ours lists none. The commands start in the
book's `code/` directory and work on a copy of the samples, because we're going
to break them:

```sh
$ lab=$(mktemp -d)
$ cp -R lessons/deps/. "$lab"
$ cd "$lab/notes"
$ export GOWORK=off
$ go get golang.org/x/net@v0.26.0
go: downgraded golang.org/x/net v0.65.0 => v0.26.0
$ go mod tidy
$ go install golang.org/x/vuln/cmd/govulncheck@v1.11.0
$ go run . "<b>Don't</b> ring, the baby's asleep"
Don&#39;t ring, the baby&#39;s asleep
```

The book's repository is public, and with the old x/net in it we'd get the same
alarm as Ines. So it holds the repaired version, and the `go get` puts your copy
back to where Dispatch was in the autumn.

`go install` with a version builds a program and leaves your `go.mod`
alone.[^cmd] The result lands in `$(go env GOPATH)/bin`, which has to be on your
`PATH`. `GOWORK=off` stops Go from treating the sample as part of the book.

Have a look at the note, too. The package uses bluemonday, a sanitizer that
takes HTML and returns HTML, and in HTML an apostrophe may well be written
`&#39;`. The phone of Wim Dekker, courier 212, shows plain text. He has been
reading `Don&#39;t` since November, and assumed that it was a door code.

## Read the call before the count

_govulncheck_ is the Go team's scanner. It compares your modules with a database
of known vulnerabilities, and then checks whether your code can reach the
functions that are affected.[^scan] Here's what made the pipeline red, with the
end of the trace cut off:

```sh
$ govulncheck ./...
=== Symbol Results ===

Vulnerability #1: GO-2025-3595
    ...
  More info: https://pkg.go.dev/vuln/GO-2025-3595
  Module: golang.org/x/net
    Found in: golang.org/x/net@v0.26.0
    Fixed in: golang.org/x/net@v0.38.0
    Example traces found:
      #1: main.go:14:43: notes.Clean calls bluemonday.Policy.Sanitize, ...

Your code is affected by 1 vulnerability from 1 module.
This scan also found 10 vulnerabilities in packages you import and 11
vulnerabilities in modules you require, but your code doesn't appear to call
these vulnerabilities.
Use '-show verbose' for more details.
$ echo $?
3
```

The useful line is the trace. It starts at line 14 of our own `main.go`, where
`Clean` calls bluemonday. With `-show traces` you can follow it down to
`Tokenizer.Next` in x/net, the function with the bug. So this is code that runs
for every note. The advisory says that the tokenizer takes some tags for
self-closing when they aren't. It happens when an unquoted attribute value ends
in a slash.[^advisory] A sanitizer that misreads tags is worth fixing today.

The 21 others are a different matter. For 10 of them we import the package and
never call the broken function. For 11 we only require the module. X/net has an
HTTP/2 implementation in it as well as an HTML parser. A bug in the first is no
danger to a program that uses the second. A scanner that only compares versions
would have reported all 22 alike, and after a week of that nobody reads the
report. This is why we use govulncheck and not one of those.

The exit status agrees. It's 3 when your code calls something
vulnerable.[^scanexit] When the only findings were of the other two kinds, we
got 0. With `-format json` or `-format sarif` it's 0 whatever was found. A
pipeline that switches format for a nicer report goes green the same day.[^scan]
There's also no way to silence a finding, a limitation that the documentation
admits to.

### What it can't see

The scan reads source, so it knows what could be called and has no idea what is.
A call through an interface counts for every type that might be behind it. A
call through reflection doesn't count at all.[^scan] So an interface can cost
you an afternoon on a false alarm. Reflection can give you a clean report while
the vulnerable function runs. And govulncheck scans the code on your disk, which
may not be what's on the server. For that, ask the binary:

```sh
$ go build -o "$lab/notes-bin" .
$ go version -m "$lab/notes-bin"
.../notes-bin: go1.27.5
        path    example.com/notes
        ...
        dep     golang.org/x/net        v0.26.0 ...
        ...
$ govulncheck -mode binary "$lab/notes-bin"
...
    Vulnerable symbols found:
      #1: html.Tokenizer.Next
...
```

Every Go binary carries the list of modules it was built from. With the old
builds at hand you can find out which releases need replacing, without guessing
from tags.

There's no trace in this mode, because a binary doesn't record who calls whom.
So a function that was linked in counts, even if nothing reaches it.[^scan] And
if you strip your releases with `-ldflags=-s`, the names of the functions are
gone as well. For the stripped version of this program the scan says 22
vulnerabilities instead of 1. That is the 1, the 10, and the 11 from before in
one heap, and you're back to a scanner that only compares versions. Scan it
before you strip it.

The database changes when your code doesn't. A build that was clean on Friday
can be affected on Monday, so we scan on a schedule as well as on every pull
request. A finding on the schedule goes to whoever is on call.

### No dependencies, eight vulnerabilities

The little server from [chapter 0](./premise-and-setup.md) imports nothing
outside the standard library. Here it is with the first release of Go 1.27. Run
this in another terminal, from `code/lessons`:

```sh
$ GOWORK=off GOTOOLCHAIN=go1.27.0 govulncheck ./start | tail -5
Your code is affected by 8 vulnerabilities from the Go standard library.
This scan also found 11 vulnerabilities in packages you import and 2
vulnerabilities in modules you require, but your code doesn't appear to call
these vulnerabilities.
Use '-show verbose' for more details.
$ GOWORK=off GOTOOLCHAIN=go1.27.5 govulncheck ./start
No vulnerabilities found.
```

The standard library is a dependency too, and you upgrade it by upgrading Go.
The repair is a newer patch release and a new build. The old binary has the old
library inside, and it will keep it until you replace it.

## Who asked for x/net?

X/net is a _transitive dependency_: it comes in through another one. The go
command can tell you which:

```sh
$ go mod why golang.org/x/net/html
# golang.org/x/net/html
example.com/notes
github.com/microcosm-cc/bluemonday
golang.org/x/net/html
$ go mod graph | grep x/net
example.com/notes golang.org/x/net@v0.26.0
github.com/microcosm-cc/bluemonday@v1.0.27 golang.org/x/net@v0.26.0
...
```

`go mod why` answers in packages: ours imports bluemonday, which imports the
parser. `go mod graph` answers in versions, one requirement per line, and there
it says that bluemonday v1.0.27 asks for x/net v0.26.0.[^cmd] You usually want
the first to find the culprit and the second to find out why the version is so
old.

```mermaid
flowchart LR
  accTitle: How a delivery note reaches a module that nobody added
  accDescr: Clean, which we wrote, calls bluemonday, which we chose. That calls the tokenizer in x/net v0.26.0, which came along with it.
  A["notes.Clean<br/>we wrote it"] -->|calls| B["bluemonday Sanitize<br/>we chose it"]
  B -->|calls| C["x/net Tokenizer.Next<br/>came along"]
```

_Figure: The bug is in a module that we never import, behind the one we chose._

How much came along in total? `go list -m all` prints nine lines for this
program, which is the honest answer to a different question. It counts modules
that somebody requires, whether or not any of their code is used. Ask for the
packages in the build instead, and look at where they come from:[^cmd]

```sh
$ go list -deps -f '{{with .Module}}{{if not .Main}}{{.Path}}{{end}}{{end}}' . |
> sort -u
github.com/aymerick/douceur
github.com/gorilla/css
github.com/microcosm-cc/bluemonday
golang.org/x/net
```

Four modules, two of them for parsing CSS. They removed two tags from a sentence
about a baby.

## Two repairs, with different deadlines

The obvious move is to update bluemonday and let it sort out its own affairs.
First see if there's an update, for the dependencies we chose ourselves and then
for x/net:

```sh
$ go list -m -u -f '{{if and .Update (not .Indirect)}}{{.Path}}{{end}}' all
$ go list -m -u golang.org/x/net
golang.org/x/net v0.26.0 [v0.65.0]
```

The first command prints nothing, because bluemonday v1.0.27 is the latest. It
has been since July 2024,[^bluemonday] and it still asks for the x/net of that
summer. You could wait for the next release. You don't have to, since the
version in a `go.mod` is a minimum and ours may ask for more:

```sh
$ go get golang.org/x/net@v0.38.0
go: upgraded golang.org/x/net v0.26.0 => v0.38.0
$ govulncheck ./...
=== Symbol Results ===

No vulnerabilities found.

Your code is affected by 0 vulnerabilities.
This scan also found 9 vulnerabilities in packages you import and 10
vulnerabilities in modules you require, but your code doesn't appear to call
these vulnerabilities.
Use '-show verbose' for more details.
```

That's the version from the `Fixed in` line, and the check is green. It's also
the least you could do. 19 known vulnerabilities are still in there, waiting for
somebody to call the right function. Unless the smallest possible change is what
you need tonight, take the current release:

```sh
$ go get golang.org/x/net@v0.65.0
go: upgraded golang.org/x/net v0.38.0 => v0.65.0
$ go mod tidy
$ go test -mod=readonly ./...
ok      example.com/notes       ...
$ govulncheck ./...
No vulnerabilities found.
```

Bluemonday has now been combined with an x/net that its authors never tried. The
test is what tells you if they get along, so it had better test the behavior you
bought the library for. Ours is
[one example](./code/lessons/deps/notes/main_test.go), with the escaped
apostrophes written down as correct.

Then read what changed. Nobody reads the diff of a whole module. But both
versions are in the module cache, in plain directories, and we use one package
of them:

```sh
$ go mod download golang.org/x/net@v0.26.0
$ cache=$(go env GOMODCACHE)/golang.org/x
$ diff -r "$cache/net@v0.26.0" "$cache/net@v0.65.0" | wc -l
   31333
$ diff -r "$cache/net@v0.26.0/html" "$cache/net@v0.65.0/html" | wc -l
    2731
```

31,333 lines is a number to scroll past. 2,731 is an hour with a coffee.

Leave a reason behind, because an indirect requirement that's higher than
anybody asks for looks like an accident. `go mod tidy` keeps the version, and it
keeps a comment on the line:

```gomod
golang.org/x/net v0.65.0 // indirect; GO-2025-3595, bluemonday asks for v0.26.0
```

So much for tonight. The second repair can wait until Thursday, and it's better.
Kofi reads the commit again and asks what the sanitizer is for. A customer types
a note, a courier reads it on a phone, and neither of them has ever typed a tag.
The phone shows text, so nothing in the note can do any harm there. If a web
page shows it one day, `html/template` escapes it at the moment it's written
into the page.[^template] What's left of `Clean` in the
[plain version](./code/lessons/deps/plain/main.go) is `strings.TrimSpace`:

```sh
$ cd "$lab/plain"
$ go run . "Don't ring, the baby's asleep"
Don't ring, the baby's asleep
$ go run . page "<b>Don't</b> ring"
<p>&lt;b&gt;Don&#39;t&lt;/b&gt; ring</p>
$ go list -m all
example.com/notes
```

Store what people typed, and escape it where it's shown, for the place where
it's shown. The four modules are gone, the scan has nothing left to find in
them, and Wim can read his notes. Bluemonday did its job correctly the whole
time. It's the right choice when you have to accept HTML from strangers and show
it as HTML. We had hired a locksmith to open a letter.

## A scorecard you can finish before lunch

It would have been cheaper to ask that question in the autumn. We now ask six
before a module goes into `go.mod`, and it takes an hour or so:

| Question                        | How to find out                                            |
| ------------------------------- | ---------------------------------------------------------- |
| What would we write without it? | Try the standard library on one real case                  |
| How hard is it to get rid of?   | Count the callers, and the places where its types leak     |
| What comes along?               | Add it to a copy, then the `go list -deps` line above      |
| Does it survive bad input?      | Read its tests for the failure you fear most               |
| Who fixes it?                   | Latest release, recent commits, answers to security issues |
| May we ship it?                 | The license, and the licenses of what it brings along      |

The first two decide most cases. A module that saves twenty lines should be
trivial to remove. A module that speaks the Postgres protocol saves a year, and
we accept that it will be with us until we retire. Russ Cox led the Go team when
he wrote the long version of this list. He makes a good case for looking at the
code itself.[^cox]

Here's what that gives for some modules we considered, on 30 December 2026. The
second column counts modules that provide code to the build, the first one
included:

| Module             | Modules | Packages | Latest release | Verdict                        |
| ------------------ | ------: | -------: | -------------- | ------------------------------ |
| bluemonday         |       4 |        7 | July 2024      | No, we don't accept HTML       |
| pgx, with its pool |       6 |       21 | December 2026  | Yes, the alternative is a year |
| go-cmp             |       1 |        5 | January 2025   | Yes, for tests                 |
| x/sync/errgroup    |       1 |        1 | October 2026   | Yes                            |
| google/uuid        |       1 |        1 | January 2024   | Not for new code, see below    |

Two of those dates look bad, and only one worries us. google/uuid had its last
release three years ago. It formats sixteen bytes, so there may never be a
reason for another. Bluemonday's is half a year younger, but it parses text that
strangers send, and somebody has to be there when a stranger finds something.

It still doesn't pass our first question anymore. For years google/uuid was what
you added when you needed an id. Since Go 1.27 the standard library has a `uuid`
package, and it covers what most programs did with the other one:[^uuid]

```go
token := uuid.New()   // random, for most purposes
event := uuid.NewV7() // starts with the time, for things you sort
later := uuid.NewV7()
fmt.Println(token != event, event.Compare(later)) // true -1

id, err := uuid.Parse("F81D4FAE-7DEC-11D0-A765-00A0C91E6BF6")
fmt.Println(id, err) // f81d4fae-7dec-11d0-a765-00a0c91e6bf6 <nil>
```

The documentation says to use `New` unless you need a particular kind. Today
that's version 4, which is random. `NewV7` puts a timestamp in front, so its ids
sort in the order they were made, as long as the clock doesn't go backwards.
Anyone who sees such an id can also read when it was made, so don't use it where
that's a secret. The [lines above](./code/lessons/deps/ids/ids_test.go) are a
test in a module without a single dependency. We also tried the type with pgx,
which encodes and decodes it as a Postgres `uuid` without extra code.

google/uuid can still do more. It makes ids from a name with `NewSHA1`, so that
the same input always gives the same id, and it tells you the version and the
time of an id that you got from somebody else.[^googleuuid] If you need either,
keep it. Otherwise replace it the next time you're in that code. It may stay in
your `go.mod` as an indirect line, as it does in Dispatch's, because
OpenTelemetry uses it.

You can also get a grade without reading anything. OpenSSF Scorecard runs
automated checks on a repository and gives it a number up to 10. In its data of
August 2026 bluemonday has 4.8 and pgx has 4.5.[^scores] For the check called
"Maintained" bluemonday got 0 and pgx got 10, and then the average hid it. Look
at the single checks, and ignore the total.

When a dependency earns its place, keep it in few places. After
[chapter 24](./architecture.md), the packages in Dispatch that calculate payouts
know about money and dates, and have never heard of pgx. The ones that talk to
Postgres use it directly, without a wrapper. A wrapper that renames the same
methods is a second library to maintain.

## Upgrade on purpose

For everything that isn't urgent, we upgrade one module at a time, or one group
that belongs together, and we name the version. `go get -u ./...` upgrades
whatever your packages use, direct or not, all at once. When something breaks
after that, you don't know which of them did it.

`-u=patch` is the careful version, which picks patch releases.[^cmd] A module
can still jump further, because a patch release of another one may ask for more.
Neither flag promises that anybody has tried the result with your program.

You can try a version without touching `go.mod`. Copy the two files, and point
`-modfile` at the copy. Back in `notes`, where we raised x/net to v0.65.0:

```sh
$ cd "$lab/notes"
$ cp go.mod trial.mod
$ cp go.sum trial.sum
$ go get -modfile=trial.mod golang.org/x/net@v0.38.0
go: downgraded golang.org/x/net v0.65.0 => v0.38.0
$ go test -modfile=trial.mod ./...
ok      example.com/notes       ...
$ go list -m golang.org/x/net
golang.org/x/net v0.65.0
```

The last line shows that the real file hasn't moved. Go finds the `.sum` file by
the name of the `.mod` file, so copy both.[^cmd] This is how we fill in the
"what comes along" row for a library that we may never use. It also finds the
version that broke something. Delete the two copies afterwards.

In CI the danger is the opposite, a `go.mod` that changes without anyone meaning
it. A build doesn't do that by itself, since `-mod=readonly` is the default. It
stops and tells you what's missing. What a build won't tell you is that a line
has become useless. The check from [chapter 11](./modules-and-versions.md) will,
so it belongs in the pipeline:

```sh
$ go mod tidy -diff
```

## The scanner changed the service

Ines ran govulncheck from her own `bin` directory. The pipeline needs the same
version, and so does Kofi's laptop. Since Go 1.24 a `go.mod` can name the
programs that a project needs.[^go124] These are the lines in
[Dispatch's own](./code/dispatch/go.mod):

```gomod
tool (
	golang.org/x/vuln/cmd/govulncheck
	honnef.co/go/tools/cmd/staticcheck
)
```

There's no version there. Versions are in the `require` block as always, with a
hash in `go.sum`. Run them with `go tool` and the last part of the path. This is
from the book's `code/dispatch`, in the other terminal:

```sh
$ go list tool | sort
golang.org/x/vuln/cmd/govulncheck
honnef.co/go/tools/cmd/staticcheck
$ go tool govulncheck ./...
No vulnerabilities found.
```

The first run builds the tool and the next ones take it from the cache.[^go124]
A new colleague clones the repository and has the right scanner, and the setup
page in the wiki gets shorter. Older projects do this with a file called
`tools.go` that imports programs it never uses. You can delete it.

It isn't free, though. The [small service](./code/lessons/deps/service/main.go)
has one dependency, x/sync. Add the scanner, and look for the line that has
nothing to do with scanning:

```sh
$ cd "$lab/service"
$ go list -m golang.org/x/sync
golang.org/x/sync v0.22.0
$ go get -tool golang.org/x/vuln/cmd/govulncheck@v1.11.0
...
go: upgraded golang.org/x/sync v0.22.0 => v0.25.0
...
go: added golang.org/x/vuln v1.11.0
$ go mod tidy
$ go run .
5 couriers on duty
```

The scanner needs x/sync v0.25.0.[^vulnmod] There's one version of a module per
build list, so now the service runs with it too. None of the scanner's code ends
up in the service, but the service is a slightly different program than it was a
minute ago. It works in the other direction as well:

```sh
$ go get golang.org/x/sync@v0.22.0
...
go: downgraded golang.org/x/sync v0.25.0 => v0.22.0
...
go: downgraded golang.org/x/vuln v1.11.0 => v1.7.0
```

We wanted the old x/sync back, and we got it, together with a scanner that's
four versions older. The `tool` line looks exactly the same as before.

For Dispatch we accept this. It has two tools, and they bring little along.
There too x/sync went from v0.22.0 to v0.25.0. We don't import it ourselves. The
connection pool of pgx does. The versions move in a diff that we read anyway.

## A library keeps its tools to itself

For a library the same line is a mistake. Whoever imports your library also gets
its minimum versions. We added govulncheck to the `go.mod` of a
[library](./code/lessons/deps/library/zones.go) that imports nothing at all. A
[program that uses it](./code/lessons/deps/caller/go.mod) stopped building, with
`go: updates to go.mod needed`. After a tidy it built again, and its errgroup
had gone from v0.22.0 to v0.25.0. The cause was a scanner in somebody else's
project.

The answer is a _tools module_: a second `go.mod`, in a directory of its own,
that holds the tools and nothing else. `-modfile` tells Go to use it. Our
library keeps stringer there, which generates a `String` method, next to
govulncheck:

```sh
$ cd "$lab/library"
$ go tool -modfile=tools/go.mod stringer -type=Zone
$ go list -modfile=tools/go.mod tool | sort
golang.org/x/tools/cmd/stringer
golang.org/x/vuln/cmd/govulncheck
$ go list -m all
example.com/zones
$ cd ../caller
$ go list -m golang.org/x/sync
golang.org/x/sync v0.22.0
$ go run .
zone North
```

```mermaid
flowchart LR
  accTitle: A tools module keeps tool versions away from the caller
  accDescr: The caller reads library/go.mod and never reaches the tools module.
  C[caller] -->|reads| L[library/go.mod]
  C --> A[x/sync v0.22.0]
  T[library/tools/go.mod] --> B[x/sync v0.25.0]
```

_Figure: Nothing leads from the caller to the tools module, so its versions
can't reach the caller._

To make such a module, start with
`go mod init -modfile=tools/go.mod example.com/zones/tools`. Add tools with
`go get -tool -modfile=tools/go.mod` and a path with a version. The long command
goes into a `//go:generate` line once, and after that people type
`go generate ./...`. One caution: `-modfile` refuses to work in a workspace, and
the message says so.

### When each is right

| You have                                  | Put the tool in                                |
| ----------------------------------------- | ---------------------------------------------- |
| A service with two or three light tools   | `tool` lines in its own `go.mod`               |
| A library that other people import        | A tools module                                 |
| A tool that moves versions you care about | A tools module                                 |
| golangci-lint                             | A released binary, with the version pinned     |
| Something you need this afternoon         | `go install path@version`, or `go run` with it |

[Chapter 7](./packages-and-layout.md) promised a word on golangci-lint. It
bundles more than a hundred linters and their dependencies, and its authors test
the combination they release. They ask you to use the binary, and give no
guarantee for `go install` or `go tool`.[^golangci] So the pipeline downloads
one, by version:

```sh
# Illustrative: we didn't run the installer for this chapter.
curl -sSfL https://golangci-lint.run/install.sh |
  sh -s -- -b "$(go env GOPATH)/bin" v2.16.0
```

You may have a rule against running other people's shell scripts, and it's a
fine rule. If you insist on `go tool`, they want a module file for golangci-lint
alone, used the way we used `tools/`.

Tools need upgrades too, and `go get -u ./...` passes them by. `go get tool`
takes all tools to their latest versions, and `go install tool` puts them on
your `PATH`. To get rid of one, use `@none` and then `go mod tidy`. Forget the
tidy, and the `tool` line is gone while everything it dragged in stays.

## Two checkouts, one build

Now a different kind of dependency, the kind you write yourself. Say the
staffing plan lives in one module and the app in another, and a change needs
both. You could tag the library, upgrade the app, find the mistake, and tag it
again. After `v0.1.7` you'll want a _workspace_ (Go 1.18). It's a file,
`go.work`, that lists modules on your disk, and Go builds with those directories
instead of the released versions.[^work]

The [app](./code/lessons/deps/workspace/app/go.mod) in the sample asks for
`example.com/staffing v0.1.0`, which doesn't exist anywhere yet. With a
workspace it doesn't matter:

```sh
$ unset GOWORK
$ cd "$lab/workspace"
$ go work init ./app ./staffing
$ cat go.work
go 1.27.5

use (
        ./app
        ./staffing
)
$ go list work
example.com/app
example.com/staffing
$ go run ./app
18 couriers tonight
$ (cd app && GOWORK=off go build .)
main.go:7:2: missing go.sum entry for module providing package ...
...
```

The last command is the important one. With the workspace off you see what
everybody else sees, and they see a program that doesn't build. `GOWORK=off` in
CI catches the release you forgot to make.

`./...` means the packages of the current directory's module, and the root of a
workspace often isn't in one. Then `go test ./...` fails. Use `go test work` (Go
1.25), which means all modules in the workspace.[^go125] And `go get` and
`go mod tidy` still work on one module, and don't look at the workspace for a
version. In our `app` they fail, because they go looking for v0.1.0 on the
internet.

Go looks for `go.work` in the current directory and every one above it. When a
build does something that `go.mod` can't explain, run `go env GOWORK`. There may
well be one in a parent directory, from an experiment last spring.

### Should you commit it?

Usually not. A workspace says which checkouts are on your disk, and nobody else
has your disk. It also hides mistakes, like the missing release above, from the
people who could fix them. The Go documentation advises against it too, partly
because CI would then test the wrong versions. It makes an exception for modules
that are only ever developed together.[^work] The code of this book is such a
case, so `code/go.work` is in the repository. Everywhere else we put `go.work`
and `go.work.sum` in `.gitignore`.

### Several modules in one repository

You need less of this than you think. Dispatch has three programs and one
module, because they're released together. A second module is for something with
its own releases, like `example.com/money`. It's also for something that must
keep its requirements to itself, like a tools module. For everything else, a
package is enough.

If you do split, the tags need care. A module in the subdirectory `money` gets
the tag `money/v1.2.0`. A plain `v1.2.0` is a release of the module at the root,
and Go will never connect it with `money`.[^submodules] Every change that
crosses the border now takes two releases in the right order.
[Chapter 13](./publishing-a-library.md) works with such a repository.

## A patch you can build today

Sometimes the bug is in a dependency and you can't wait for its authors.
`replace` in `go.mod` swaps the code of a module for something else, and the
simplest something else is a directory. Take the copy from the module cache, and
make it writable, since the cache isn't:

```sh
$ export GOWORK=off
$ cd "$lab/notes"
$ cp -R "$(go list -m -f '{{.Dir}}' golang.org/x/net)" ../net
$ chmod -R u+w ../net
$ go mod edit -replace golang.org/x/net=../net
$ go list -m golang.org/x/net
golang.org/x/net v0.65.0 => ../net
$ go run . hi
hi
$ go mod edit -dropreplace golang.org/x/net
```

Now you can put a print statement in the tokenizer, which is often the quickest
way to understand somebody else's code. A `go.work` with `use` for both
directories does the same without a change to `go.mod`, and then you can't
commit it by accident. Please don't edit the cache itself. Every project on your
machine builds from it.

A build server can't see your directory. To ship the patch you need a fork, and
[chapter 11](./modules-and-versions.md) has the rules for that. If the fork is
meant to last, give it a new module path and accept that you maintain a library
now.

## Where does Go send the name?

Sooner or later a company has a module that isn't for the public. Before anyone
types `go get`, look at what the go command does with a path it has never heard
of. The host here is invented and both attempts fail, but the first line of each
is what counts. `-x` prints every request:

```sh
$ go list -m -x git.dispatch.example/platform/invoices@latest
# get https://proxy.golang.org/git.dispatch.example/platform/invoices/@v/list
...
$ GOPRIVATE=git.dispatch.example \
> go list -m -x git.dispatch.example/platform/invoices@latest
# get https://git.dispatch.example/platform/invoices?go-get=1
...
```

By default Go asks the public proxy first. The proxy can't get at your code. But
it now has the name, and names say a lot. `platform/invoices` is harmless. The
module named after the company you're about to buy isn't.

`GOPRIVATE` takes a list of path prefixes, with wildcards such as
`*.dispatch.example`. For these Go skips the proxy and the checksum
database.[^private] Put it in place before the first fetch, on every laptop and
on the build servers. `go env -w GOPRIVATE=...` remembers it for your user. A
build server should set it in the pipeline's configuration, where people can see
it.

There are two more variables, and `GOPRIVATE` is only their default. `GONOPROXY`
decides which modules skip the proxy, and `GONOSUMDB` which skip the checksum
database.[^private] You need them apart in one situation: your company runs its
own proxy, and it serves private modules as well. Then the names stay out of the
checksum database, but the fetches should go to that proxy:

```sh
# Illustrative: there is no such proxy.
GOPROXY=https://modules.dispatch.example
GOPRIVATE=*.dispatch.example
GONOPROXY=none
```

Resist adding `,https://proxy.golang.org` behind it. A comma means that Go tries
the next one after a 404 or 410,[^private] so the first typo in a private path
goes straight to the public one.

`go.sum` still works for private modules. Their hashes are recorded at the first
download and compared from then on. What you lose is a second opinion about the
first one.

### Credentials for the right request

A private module needs a login, and "can't fetch invoices" can come from two
places that don't share one. First Go makes HTTPS requests, to a proxy or to
find out where a module's repository is. Then, without a proxy, it runs `git`.

`GOAUTH` (Go 1.24) is for the first kind. Its default is `netrc`, so a line for
the host in `~/.netrc` is enough. `GOAUTH="git /some/checkout"` asks Git's
credential helper instead. For short-lived tokens you can name a program of your
own that prints a header.[^goauth] It does nothing for the second kind. Git uses
the credentials that Git always uses. The classic trouble is a server that only
has an SSH key while Go asks Git for an HTTPS address. One line of Git
configuration turns the one into the other:

```sh
# Illustrative, for an invented host.
git config --global \
  url."git@git.dispatch.example:".insteadOf https://git.dispatch.example/
```

When it fails, run the command again with `-x` and look at the last request. A
line that begins with `# get https://` is a `GOAUTH` matter. A line with
`git ls-remote` or `git fetch` in it is Git's.

## Carry the source only if you need it

_Vendoring_ copies the packages that your module needs into its own `vendor/`
directory, and builds from there.[^vendor]

```sh
$ go mod vendor
$ tail -4 vendor/modules.txt
# golang.org/x/net v0.65.0
## explicit; go 1.26.0
golang.org/x/net/html
golang.org/x/net/html/atom
$ GOPROXY=off go test -mod=vendor ./...
ok      example.com/notes       ...
```

`GOPROXY=off` forbids downloads, and the test runs anyway. Of all of x/net only
two packages were copied, since we need no more.

If there's a `vendor` directory, Go uses it without being asked. It compares
`modules.txt` with `go.mod` first, so an upgrade without a new `go mod vendor`
stops with `inconsistent vendoring`. What it doesn't compare is the code. Nobody
notices an edit to a file in `vendor/`, not even `go mod verify`, which looks at
the module cache.[^vendor] The next `go mod vendor` then removes your clever fix
without a word. In a workspace the command is `go work vendor` (Go
1.22).[^go122]

People used to vendor so that a deleted repository couldn't break a build. The
public proxy can go on serving its copy after the repository is gone, as
[chapter 11](./modules-and-versions.md) explains. So we don't, and our pull
requests stay readable. Vendor when the build server has no network, or when
somebody has the duty to review every line that ships.

## Everybody gets the same bytes

[Chapter 11](./modules-and-versions.md) showed how `go.sum` and the checksum
database catch a proxy that slips you a different file. So if you ever see
`checksum mismatch` with `SECURITY ERROR`, believe it. Deleting `go.sum` makes
the message go away, in the way that taking out the battery helps with a smoke
alarm.

A match proves less than people think. In February 2025 the security company
Socket reported a module called `boltdb-go/bolt`. The well-known database is
`boltdb/bolt`. The copy had a backdoor in it, and the proxy had kept that
version since 2021. The author had moved the Git tag to clean code afterwards,
so anyone who checked on GitHub saw nothing wrong.[^socket] The proxy refuses to
serve it today. The log still remembers:

```sh
$ curl -s https://proxy.golang.org/github.com/boltdb-go/bolt/@v/list
SECURITY ERROR
The module proxy considers this module to be malicious
and will not serve it. It may be dangerous to execute
the code contained within this module.
$ curl -s https://sum.golang.org/lookup/github.com/boltdb-go/bolt@v1.3.1 |
> head -2
7586054
github.com/boltdb-go/bolt v1.3.1 h1:Qi+bTPBPQVlezArOFN/YwnVI3bIhNNEQmWg/xEEx6LM=
```

It's record number 7,586,054, and it's correct. Everybody who downloaded the
backdoor got exactly the same backdoor.

What would have helped is reading the path. Copy it from the project's own page
or from pkg.go.dev, never from a search result or from an assistant that sounds
sure. When you want to see the code, look at what Go downloaded, with
`go mod download -json` and the directory that it prints. A page on GitHub is
only what the author shows you today.

Go does take one weapon away from attackers. Fetching or building a module is
designed not to run any of its code, so there's nothing like an npm
`postinstall` script.[^supply] The code runs when you run it: in a program, in a
test, in `go generate`, in `go tool`. Run the tests of an unknown module on a
machine that has no production passwords.

> [!NOTE]
> Go 1.28: a setting `GORESTRICTEDBUILD=1` is expected to stop `go build` from
> running version control programs and a C compiler. In the release candidate it
> does. The draft notes say that it isn't a sandbox, and that it doesn't
> restrict `go run`, `go test`, `go generate`, or `go tool`.[^go128]

## Let a bot open the pull request

Nobody upgrades modules for fun, so most teams let a bot propose it. Dependabot
comes with GitHub. Renovate has more settings and works in more places. We have
examples for [Dependabot](./code/lessons/deps/bots/dependabot.yml) and
[Renovate](./code/lessons/deps/bots/renovate.json), which we checked against
their schemas and haven't run on a live repository.

Ask for indirect modules. Renovate leaves them alone by default, except for the
modules of your tools.[^renovate] That keeps the noise down and would have been
useless in January. Bluemonday had no update, and x/net was indirect. In
Dependabot the setting is `dependency-type: all`.[^dependabot] If you have a
tools module, list its directory as well.

Make it wait. We take a new version only after 14 days. If an account was
stolen, somebody else will probably notice in the first two weeks. Security
fixes shouldn't wait, and in both bots they don't.[^dependabot][^age]

And group the small updates into one pull request a week. Forty separate ones
teach a team to press the button without looking.

There's a case for no bot at all. Filippo Valsorda, who used to lead the Go
security team, advises turning Dependabot off for Go. He suggests a daily
govulncheck, and a daily test run with the latest versions of everything, and
upgrading when it suits you.[^alerts] For a library with few dependencies we'd
do that. For a service we want the weekly nudge, so that no upgrade ever has to
skip two years.

Either way the scan stays. The bot knows that there is a newer version. The scan
knew that line 14 of `main.go` had a reason to care. Ines leaves it in the
pipeline, green, and Wim asks what happened to the door codes.

## Cheat sheet

| To do this                               | Use                                             |
| ---------------------------------------- | ----------------------------------------------- |
| Find known vulnerabilities you can reach | `govulncheck ./...`, and `-show traces`         |
| Scan a program that's already built      | `govulncheck -mode binary FILE`                 |
| See what a program was built from        | `go version -m FILE`                            |
| Find out why a package is here           | `go mod why PACKAGE`                            |
| Find out who asks for which version      | `go mod graph`, with `grep`                     |
| See if there's an update                 | `go list -m -u MODULE`                          |
| Upgrade to a version you chose           | `go get MODULE@v1.2.3`, then `go mod tidy`      |
| Try a version without changing `go.mod`  | A copy, and `-modfile=trial.mod`                |
| Fail CI on an untidy `go.mod`            | `go mod tidy -diff`                             |
| Add and run a project tool               | `go get -tool PATH@v1.2.3`, then `go tool NAME` |
| Upgrade all tools, or install them       | `go get tool`, `go install tool`                |
| Keep tools out of a library              | `-modfile=tools/go.mod`                         |
| Change two modules together              | `go work init ./a ./b`, then `go test work`     |
| See what others see                      | `GOWORK=off`                                    |
| Build against a patched copy             | `go mod edit -replace MODULE=../copy`           |
| Keep private names private               | `go env -w GOPRIVATE='*.example.com'`           |
| Watch every request Go makes             | `go list -m -x MODULE@latest`                   |
| Build without a network                  | `go mod vendor`                                 |

## Self-check

1. Ines ran `go get` for the latest bluemonday, and nothing changed. Why did
   that not help, and why was it all right to raise x/net herself?
2. After the first upgrade the scan still mentioned 19 vulnerabilities, and the
   pipeline went green. Why, and would you leave it like that?
3. How can a scanner in a library's `go.mod` change a program that never runs
   the scanner?
4. Your tests pass in the workspace and fail with `GOWORK=off`. Which result do
   you believe, and what did you probably forget?
5. Your company's proxy serves private modules. You set `GOPRIVATE`, and now the
   fetches of private modules don't reach the proxy. What happened?
6. A module's hash agrees with the checksum database. What do you know about the
   module now, and what don't you?

## Exercises

Solutions are in [appendix A](./solutions.md). A fresh copy of `notes` means a
new copy with x/net put back to v0.26.0, as at the start of the chapter.

1. **Easy.** In a fresh copy of `notes`, list the modules that provide code, and
   then the modules in the build list. Which ones are only in the second, and
   why?
2. **Easy.** Scan that copy with full traces. Name the first function that's
   ours and the last one in the trace. Upgrade to the first fixed version. The
   call is still there, so why is the finding gone?
3. **Medium.** Somebody ran `go get github.com/microcosm-cc/bluemonday@none` in
   `notes` and went home. The build is broken. Repair it so that the program
   prints notes as they were typed, with a passing test and nothing for
   `go mod tidy -diff` to complain about.
4. **Medium.** Run `go mod vendor` in a fresh copy of `notes`, and then raise
   x/net with `go mod edit -require=golang.org/x/net@v0.65.0`. Read the error
   and repair the build. Then find a way to build that ignores `vendor/`.
5. **Medium.** Do to our library what this chapter warns about: add govulncheck
   to its own `go.mod`, and make the caller build again. Then undo all of it, so
   that the caller is back at x/sync v0.22.0.
6. **Hard.** The workspace's `app` has to build with `GOWORK=off` before
   `staffing` is released. Make it so, with one change to its `go.mod`. What
   happens to somebody who imports `example.com/app` now?
7. **Hard.** A colleague sets `GOPROXY` to
   `https://modules.dispatch.example,https://proxy.golang.org`. The first one
   serves only private modules. What leaks, and when? Write settings that keep
   private names inside and still check public modules, and say which
   credentials they need.

## Sources

[^scan]:
    The Go Authors,
    [_Govulncheck command documentation_](https://github.com/golang/vuln/blob/v1.11.0/cmd/govulncheck/doc.go),
    x/vuln v1.11.0, December 2026.

[^scanexit]:
    The Go Authors,
    [_Govulncheck exit codes_](https://github.com/golang/vuln/blob/v1.11.0/internal/scan/errors.go),
    x/vuln v1.11.0, December 2026.

[^vulnmod]:
    The Go Authors,
    [_x/vuln go.mod_](https://github.com/golang/vuln/blob/v1.11.0/go.mod),
    x/vuln v1.11.0, December 2026.

[^scores]:
    Google, deps.dev API, project data for
    [bluemonday](https://api.deps.dev/v3/projects/github.com%2Fmicrocosm-cc%2Fbluemonday)
    and [pgx](https://api.deps.dev/v3/projects/github.com%2Fjackc%2Fpgx), with
    OpenSSF Scorecard results of 24 August 2026, read December 2026.

[^advisory]:
    The Go Security Team,
    [_GO-2025-3595_](https://pkg.go.dev/vuln/GO-2025-3595), Go Vulnerability
    Database, April 2025.

[^cmd]:
    The Go Authors,
    [_Go command documentation_](https://pkg.go.dev/cmd/go@go1.27.5) and
    [_Go Modules Reference_](https://go.dev/ref/mod#mod-commands), Go 1.27.5.

[^bluemonday]:
    The bluemonday maintainers,
    [_v1.0.27 tag_](https://api.github.com/repos/microcosm-cc/bluemonday/git/ref/tags/v1.0.27),
    GitHub, July 2024. The Go proxy records the
    [version date](https://proxy.golang.org/github.com/microcosm-cc/bluemonday/@v/v1.0.27.info).

[^template]:
    The Go Authors,
    [_Package html/template_](https://pkg.go.dev/html/template@go1.27.5), Go
    1.27.5 documentation.

[^uuid]:
    The Go Authors, [_Package uuid_](https://pkg.go.dev/uuid@go1.27.5), Go
    1.27.5 documentation, and
    [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27), 2026.

[^googleuuid]:
    Google, [_Package uuid_](https://pkg.go.dev/github.com/google/uuid@v1.6.0),
    v1.6.0 documentation, January 2024.

[^cox]:
    Russ Cox,
    [_Our Software Dependency Problem_](https://research.swtch.com/deps),
    research!rsc, January 2019.

[^work]:
    The Go Authors,
    [_Go Modules Reference: Workspaces_](https://go.dev/ref/mod#workspaces), and
    Beth Brown,
    [_Get familiar with workspaces_](https://go.dev/blog/get-familiar-with-workspaces),
    The Go Blog, April 2022.

[^submodules]:
    The Go Authors,
    [_Managing module source_](https://go.dev/doc/modules/managing-source#multiple-modules),
    go.dev, read December 2026.

[^go122]:
    The Go Authors, [_Go 1.22 Release Notes_](https://go.dev/doc/go1.22),
    February 2024.

[^go124]:
    The Go Authors, [_Go 1.24 Release Notes_](https://go.dev/doc/go1.24),
    February 2025.

[^go125]:
    The Go Authors, [_Go 1.25 Release Notes_](https://go.dev/doc/go1.25),
    August 2025.

[^golangci]:
    The golangci-lint maintainers,
    [_Local Installation_](https://golangci-lint.run/docs/welcome/install/local/#install-from-sources),
    v2.16.0 documentation, December 2026.

[^private]:
    The Go Authors,
    [_Go Modules Reference: Private modules_](https://go.dev/ref/mod#private-modules),
    go.dev, read December 2026.

[^goauth]:
    The Go Authors,
    [_GOAUTH environment variable_](https://pkg.go.dev/cmd/go@go1.27.5#hdr-GOAUTH_environment_variable),
    Go 1.27.5 documentation.

[^vendor]:
    The Go Authors,
    [_Go Modules Reference: Vendoring_](https://go.dev/ref/mod#vendoring) and
    [_go mod verify_](https://go.dev/ref/mod#go-mod-verify), go.dev, read
    December 2026.

[^supply]:
    Filippo Valsorda,
    [_How Go Mitigates Supply Chain Attacks_](https://go.dev/blog/supply-chain),
    The Go Blog, March 2022.

[^socket]:
    Kirill Boychenko,
    [_Go Supply Chain Attack: Malicious Package Exploits Go Module Proxy Caching for Persistence_](https://socket.dev/blog/malicious-package-exploits-go-module-proxy-caching-for-persistence),
    Socket, February 2025.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    December 30, 2026.

[^dependabot]:
    GitHub,
    [_Dependabot options reference_](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference),
    GitHub Docs, read December 2026.

[^renovate]:
    Mend Renovate,
    [_Automated Dependency Updates for Go Modules_](https://docs.renovatebot.com/modules/manager/gomod/),
    version 45.59.1 documentation, December 2026.

[^age]:
    Mend Renovate,
    [_Minimum Release Age_](https://docs.renovatebot.com/key-concepts/minimum-release-age/),
    version 45.59.1 documentation, December 2026.

[^alerts]:
    Filippo Valsorda,
    [_Turn Dependabot Off_](https://words.filippo.io/dependabot/),
    words.filippo.io, February 2026.

## Further reading

- [_How Go Mitigates Supply Chain Attacks_](https://go.dev/blog/supply-chain),
  by Filippo Valsorda. Short, and the best account of why the go command behaves
  the way it does.
- [_Our Software Dependency Problem_](https://research.swtch.com/deps), by Russ
  Cox. Read it before you defend your next dependency in a review.
- [_Turn Dependabot Off_](https://words.filippo.io/dependabot/), for the case
  against our own advice, with the two scheduled jobs to use in its place.
- [_Go Modules Reference_](https://go.dev/ref/mod). Long and exact. Look things
  up in it, starting with the section on private modules.
