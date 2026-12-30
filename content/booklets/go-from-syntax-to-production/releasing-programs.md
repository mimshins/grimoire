---
title: Releasing programs
summary:
  How a Go program learns its own version, how to build it for machines you
  don't have, and how to ship it so that people can check what they got.
type: open
status: reviewed
tags: [go, releases, builds, goreleaser]
last-verified: 2026-12-30
chapter: 14
terms:
  build information: "#what-the-file-already-knew"
  version stamping: "#what-the-file-already-knew"
  "-ldflags -X": "#the-old-way-with-linker-flags"
  go install: "#colleagues-who-have-go"
  cross-compiling: "#colleagues-who-dont"
  CGO_ENABLED: "#it-works-here-and-is-not-found-there"
  timetzdata: "#what-travels-inside"
  "-trimpath": "#the-same-bytes-twice"
  reproducible build: "#the-same-bytes-twice"
  GoReleaser: "#one-command-for-all-of-it"
  checksum: "#is-this-really-ours"
  SBOM: "#what-is-in-it"
  Homebrew tap: "#getting-it-to-people"
---

# Releasing programs

## TL;DR

- A Go program carries its version, commit, and compiler inside it.
  `go version -m` reads them from any Go binary, even one for another system.
- Tag the repository, then build from a clean checkout with its tags. Since Go
  1.24 the tag is the version, and you need no linker flags for it.
- Print the version in a `version` command and send it in the `User-Agent`. The
  server log then tells you who is running what.
- Build what you ship with `CGO_ENABLED=0` and `-trimpath`. The first makes a
  Linux program run on any distribution, and the second lets others rebuild it.
- GoReleaser does the matrix, the archives, the checksums, and the signature in
  one command. Run it as a snapshot until you like what you see.

## The one that Ines gave me

"dispatchctl is broken," wrote Ruben. He works in customer support, it was
Tuesday 15 December, eight minutes to nine, and he had a customer on the phone.

"Works here," wrote Kofi, who sits two floors up and writes the backend. He had
tried it with the same order. "Which version do you have?"

"The one Ines gave me."

It was a fair answer. It just didn't help. Ruben sent a picture of his screen.
We've broken the line to fit:

```text
dispatchctl orders show: read response: json: unable to unmarshal
JSON string into Go int64 within "/food"
```

On Monday the server had gotten its largest change since it went live. Offers
had moved into Postgres, and amounts were now sent with their currency. So when
something broke on Tuesday, everybody looked at the server. They read its log,
which was full of cheerful 200s. They went through Monday's migration line by
line. It took them forty minutes to look at the other end.

Ruben's `dispatchctl` was from October. Back then `food` was a number of cents,
and his program was still waiting for a number. Now the server sent it
`"21.50 EUR"`.

The bug took one new file to fix. What bothered Ines was the forty minutes. A
program had been handed to somebody in October, and by December nobody could say
which program it was. She asked Ruben to send her the file.

## What the file already knew

It was `dispatchctl.exe`, for the Windows laptop in customer support. Ines has a
Mac. She can't run that file, and she doesn't have to:

```sh
$ go version -m ruben/dispatchctl.exe
ruben/dispatchctl.exe: go1.27.2
	path	example.com/dispatch/cmd/dispatchctl
	mod	example.com/dispatch	v0.0.0-20261028161240-a189597b2fa6+dirty
	build	-buildmode=exe
	build	-compiler=gc
	build	CGO_ENABLED=0
	build	GOARCH=amd64
	build	GOOS=windows
	build	GOAMD64=v1
	build	vcs=git
	build	vcs.revision=a189597b2fa6b73730df97ff236c49252e7b85c9
	build	vcs.time=2026-10-28T16:12:40Z
	build	vcs.modified=true
```

You didn't ask for any of this. The go command writes it into every program it
builds. It is called _build information_: the compiler, the main package, the
modules, the settings, and the state of the repository. The part about the
repository came with Go 1.18.[^go118] If the program used other people's
modules, each would have a `dep` line with its version. `dispatchctl` uses none.

Read the `mod` line from the left. It's from 28 October. There were no tags
then, so Go made up a pseudo-version, the kind that
[chapter 11](./modules-and-versions.md) takes apart. It holds the time of the
commit and the start of its hash. Since Go 1.24 the go command works out this
version by itself, from the tags and the commit that it finds in your
repository.[^go124] That is _version stamping_. Before, this line said `(devel)`
for anything you had built in your own directory.

So the commit was found, in under a minute, and then came the last word on the
line. `+dirty` means that the working directory had changes in it that weren't
committed. Whatever Ruben has been running since October, it isn't the commit
with that hash.

Ines did find out what. She searched the file for `http://` and it contained an
address, 10.0.4.17, which appears nowhere in the history of the repository. It
belongs to the test server, where `dispatchd` ran until it went live on 6
November. She had typed it in so that Ruben wouldn't have to, built the program
on her own laptop, and sent it to him. Then she had undone the edit. On launch
day he set `DISPATCH_URL` to the real server, so the old address had done no
harm since. The author of the unknown version was sitting in her chair.

You can follow the rest of this chapter on your own machine.
[`lab.sh`](./code/lessons/release/lab/lab.sh) builds a scratch directory with
this repository in it, its history since October, and Ruben's file. Run it from
`code/lessons/`:

```sh
$ ./release/lab/lab.sh /tmp/lab
$ . /tmp/lab/env.sh
$ cd /tmp/lab/dispatch
```

Ruben's file is in `/tmp/lab/ruben`. The commits have the same hashes on your
machine as on these pages, because the script fixes the files, the names, and
the dates. If the code has changed since we wrote this, it tells you. The
signing key is made fresh, so its fingerprint differs.

## A program that can answer

Ruben can't be expected to run `go version`. He doesn't have Go. The program
should say it, and it can read its own build information:

```go
// Version describes the running program in one line, for a person to read out.
func Version() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return "unknown version"
	}
	return describe(info)
}
```

`debug` is `runtime/debug`. The struct it returns has the fields `GoVersion`,
`Main`, and `Deps`, and all the `build` lines are in a slice of keys and values.
`describe`, in [`stamp.go`](./code/lessons/release/stamp/stamp.go), picks out
the few that matter on a phone call:

```go
func describe(info *debug.BuildInfo) string {
	settings := make(map[string]string, len(info.Settings))
	for _, s := range info.Settings {
		settings[s.Key] = s.Value
	}
	source := "no commit recorded"
	if revision := settings["vcs.revision"]; revision != "" {
		source = fmt.Sprintf("commit %.12s", revision)
		if at, err := time.Parse(time.RFC3339, settings["vcs.time"]); err == nil {
			source += " of " + at.Format("2 January 2006")
		}
	}
	version := cmp.Or(info.Main.Version, "no version")
	return fmt.Sprintf("%s, %s, %s %s/%s", version, source,
		info.GoVersion, settings["GOOS"], settings["GOARCH"])
}
```

It takes the information as an argument, so a test can hand it a program from
Windows. A few lines in `run` make a command of it. They also print the address
of the server, for a reason that comes later:

```go
base := cmp.Or(getenv("DISPATCH_URL"), server)
if len(args) == 1 && args[0] == "version" {
	fmt.Fprintf(stdout, "dispatchctl %s\nserver %s\n", stamp.Version(), base)
	return exitOK
}
```

Then Ines put a tag on it, `git tag v1.0.0`. A small repair followed the same
morning, which you'll meet below, so by noon there was a second one:

```sh
$ go build -o ../bin/ ./cmd/dispatchctl
$ dispatchctl version
dispatchctl v1.0.1, commit 879cbc606c43 of 16 December 2026,
go1.27.5 darwin/arm64
server http://127.0.0.1:8080
```

The version appears nowhere in the code, so there is no constant to forget
before a release. The tag is the version, and the only way to get a new number
into the program is to give one to a commit.

Mind the order, though. Tag first and build second. The stamp is made when you
build, and a program that was built five minutes too early will say `v0.0.0-…`
for the rest of its life.

### Seven answers to one question

We built the same program in every way we could think of and asked each result
for its version:

| How it was built                    | What it says it is          |
| ----------------------------------- | --------------------------- |
| `go build`, clean, on the tag       | `v1.0.1`                    |
| With an edited file                 | `v1.0.1+dirty`              |
| One commit later                    | `v1.0.2-0.20261217081500-…` |
| In a clone without tags             | `v0.0.0-20261216112018-…`   |
| `go install …@v1.0.1`               | `v1.0.1`, with no commit    |
| `go run`, or without a repository   | `(devel)`, with no commit   |
| `go build main.go run.go tables.go` | Nothing. The field is empty |

Two of these rows cause trouble in practice. CI systems like to clone as little
as they can, and GitHub's checkout action fetches a single commit unless you
tell it otherwise.[^checkout] A release job that was started by the tag gets
away with it, because that tag comes along. A nightly build of `main` doesn't,
and calls itself `v0.0.0-…`. Ask for the whole history, with `fetch-depth: 0`.

The other one is `(devel)`, which you'll get from a container build that copies
the source and leaves out `.git`. The go command finds no repository and
continues without a word. Pass `-buildvcs=true` in your release build. It turns
some of these silences into errors, such as a machine that has no
`git`.[^gobuild] But when there's no repository at all it still says nothing,
and we tried. So let the release job run `dispatchctl version` and compare the
answer with the tag.

There is a third way to get `(devel)`, and it took us a while to find. Put the
module in a subdirectory of a repository whose root has no `go.mod`. The commit
is recorded, and the version isn't, even with a matching tag. In Go 1.27.5 the
go command looks for a module at the root of the repository, and gives up on the
version when there is none.[^pkggo] If your repository looks like that, print
the commit, or use the linker flag of the next section.

> [!NOTE]
> Go 1.28: the restricted build mode from
> [chapter 12](./living-with-dependencies.md), `GORESTRICTEDBUILD=1`, is
> expected to switch version stamping off, because it doesn't run `git`.[^go128]
> On the release candidate our program then says `(devel)`.

### Let the server ask

A `version` command helps when Ruben remembers it. It would be better not to
have to ask him. His program introduces itself with every request already, only
not very well. Here are two requests in the log of the server, one from his
`dispatchctl` and one from ours. We've cut them down:

```text
"route":"GET /orders/{id}","agent":"Go-http-client/1.1","status":200
"route":"GET /orders/{id}","agent":"dispatchctl/v1.0.1","status":200
```

`Go-http-client/1.1` is what Go's HTTP client sends over HTTP/1.1 if you don't
set a `User-Agent`.[^agent] One line in the client changes that:

```go
req.Header.Set("User-Agent", stamp.UserAgent("dispatchctl"))
```

From now on, a search in the log finds everybody who is behind, before they
call.

That leaves the copies that are already out there. You can't teach the October
version anything new. But it does know how to print an error that the server
sends, so the server can speak through it.
[`refuse`](./code/lessons/release/refuse/main.go) puts this in front of the
routes:

```go
func refuseOld(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.UserAgent(), "Go-http-client/") {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		body := map[string]string{"error": tooOld}
		if err := json.MarshalWrite(w, body); err != nil {
			log.Print("answering an old client: ", err)
		}
	})
}
```

And this is what the program from October makes of it:

```text
dispatchctl orders show: 400 Bad Request: this dispatchctl is too old,
get the new one from https://dispatch.example.com/tools
```

That sentence tells Ruben what to do, and he doesn't have to ask anybody. Read a
day of logs before you do this, because every other Go program that never set
its name will be turned away as well.

## The old way, with linker flags

Look into the build script of almost any Go project and you'll find something
like `-ldflags "-X main.version=1.0.1"`. It tells the linker to put a text into
a variable of your program. For years this was how a program got its version,
and most of what you'll read about the subject still says so.

It has sharp edges. [`linked`](./code/lessons/release/linked/main.go) declares
four things and prints them:

```go
const product = "dispatchctl"

var (
	channel string
	server  = "http://127.0.0.1:8080"
	builder = cmp.Or(os.Getenv("BUILDER"), "somebody")
)
```

We try to set all of them, and one more that doesn't exist:

```sh
$ go run -ldflags "-X main.channel=beta \
    -X main.server=https://dispatch.example.com \
    -X main.builder=Ines -X main.product=x -X main.chanel=beta" ./release/linked
product "dispatchctl"
channel "beta"
server  "https://dispatch.example.com"
builder "somebody"
```

Two worked. The other three did nothing, and nothing told us. The linker can
only set a string variable that starts out empty or with a constant text, so a
constant is out, and so is a variable whose value comes from a function
call.[^link] A misspelled name is ignored. And in any package but `main` you
have to write the full import path, `example.com/dispatch/internal/build.server`
and not `build.server`, or that is ignored too.

So don't use `-X` for the version. Go knows it already, and it's better at
noticing uncommitted changes than your script is. Keep the flag for facts that
Go can't know, like the address of the server that this build should talk to.
That's what Ines wanted in October. `dispatchctl` has a variable for it now:

```go
// server is the default address. A release sets it with -ldflags -X.
var server = "http://127.0.0.1:8080"
```

The flag has a price. When you build with `-trimpath`, which we get to below,
`go version -m` doesn't show the `-ldflags`.[^pkggo] Two copies of v1.0.1 with
different addresses then look the same from outside. That's why
`dispatchctl version` prints the server.

### When there is no repository

A container build is the exception. Its source often arrives without `.git`,
because `.git` can be large and holds things that you don't want in an image. Go
can't stamp what it can't see. The machine that starts the build still has the
repository, so ask there and pass the answer in.
[`nogit`](./code/lessons/release/nogit/main.go) prefers what the linker gave it
and falls back on Go's own answer:

```go
// version is set by the linker when the go command can't see the repository.
var version string

func main() {
	if info, ok := debug.ReadBuildInfo(); ok {
		version = cmp.Or(version, info.Main.Version)
	}
	fmt.Println(version)
}
```

Its [`Dockerfile`](./code/lessons/release/nogit/Dockerfile) takes the version as
a build argument:

```dockerfile
ARG VERSION
RUN CGO_ENABLED=0 go build -trimpath \
	-ldflags "-X main.version=$VERSION" -o /nogit .
```

We put the directory into a repository of its own, with a tag. Then we built the
image without the argument, with it, and with an edited file. The IDs of the
images are left out:

```sh
$ docker build -q -t nogit . && docker run --rm nogit
(devel)
$ docker build -q -t nogit \
    --build-arg VERSION="$(git describe --tags --always --dirty)" . &&
    docker run --rm nogit
v1.0.1
$ echo >> main.go   # and the same command again
v1.0.1-dirty
```

`git describe` has its own spelling, with a hyphen before `dirty`. The other way
out is to build the program first, outside, and copy it into the image. Then the
stamp is Go's, and there's only one way in which programs get their version.

## Colleagues who have Go

Kofi doesn't need an archive or an installer. He has Go, and Go can fetch and
build a program by itself. The lab has put both tags on its proxy:

```sh
$ go install example.com/dispatch/cmd/dispatchctl@v1.0.0
go: downloading example.com/dispatch v1.0.0
go: example.com/dispatch/cmd/dispatchctl@v1.0.0
	(in example.com/dispatch@v1.0.0):
	The go.mod file for the module providing named packages contains one or
	more replace directives. It must not contain directives that would cause
	it to be interpreted differently than if it were the main module.
```

Well, nearly. With `@` and a version, `go install` builds the program apart from
your own module, and everybody should get the same result. So it refuses a
`go.mod` that contains `replace` or `exclude`, as
[chapter 11](./modules-and-versions.md) showed.[^modref] Ours still had
`replace example.com/money => ../money`, from the days before `money` was
published. On Kofi's disk that path may exist. On anybody else's it doesn't.

[Chapter 13](./publishing-a-library.md) put `money` on a module proxy, so the
line could go. That was the repair that became v1.0.1:

```sh
$ go install example.com/dispatch/cmd/dispatchctl@latest
go: downloading example.com/dispatch v1.0.1
$ dispatchctl version
dispatchctl v1.0.1, no commit recorded, go1.27.5 darwin/arm64
server http://127.0.0.1:8080
```

The proxy serves a zip of the source without its history, so there is no commit
to report. There is something better. `go version -m` now shows a checksum on
the `mod` line, the same one that would stand in a `go.sum`.

`@latest` picks the highest release and passes over pre-releases like
`v1.1.0-rc.1`, as long as there is a release. In a script, or in CI, write the
number. For tools that a project needs, the `tool` directive of
[chapter 12](./living-with-dependencies.md) is better still, because then the
version is in the repository.

This is the cheapest way to release a program, since all it takes is a tag. It
suits people who write Go. Everybody else would have to install a compiler to
look up an order.

## Colleagues who don't

Ruben has a Windows laptop. Tomasz dispatches from a Linux desktop, and Marit
runs courier operations from an old Mac with an Intel processor. In many
languages this is where you'd go looking for three machines to build on. Go's
compiler can write programs for all of its systems from any of them, which is
called _cross-compiling_, and it takes two variables:

```sh
$ GOOS=windows GOARCH=amd64 go build -o ../bin/ ./cmd/dispatchctl
$ ls ../bin
dispatchctl
dispatchctl.exe
modproxy
```

The first build for a new system compiles the standard library as well. On our
Apple M4 Pro, with Go 1.27.5 and four cores, that took under three seconds, and
after that well under one.

`go tool dist list` prints every pair that your Go can build for. In 1.27.5 that
is 47, among them things you've probably never typed, such as `aix/ppc64`. Eight
are _first class_, which means that a Go release waits until they
work.[^porting] Those are Linux, macOS, and Windows on Intel and AMD processors,
and Linux and macOS on 64-bit ARM, with a few 32-bit ones. Windows on ARM isn't
among them, although you can build for it.

We ship six: three systems, each for `amd64` and `arm64`. Add another when
somebody asks for it by name.

Also check how old a system may be. Go 1.27 programs need macOS 13 or later, and
Windows 10 or later.[^minimum] Upgrading Go can therefore cut off Marit's Mac
without a line of your code having changed. The release notes announce it one
version ahead.

### It works here and is not found there

Kofi built a version for Linux on a Linux machine, for a change, and tried it in
a small Alpine container. The file was there. He could list it. Then he ran it:

```text
sh: /lab/linux-cgo: not found
```

The missing file is another one. On Linux the standard library has two ways to
look up a host name. One is written in Go, and the other calls the C library of
the system.[^net] If a C compiler is around when you build natively, Go links
the C version in, so that it can be used when the system's settings ask for it.
The program then needs a C library when it starts:

```sh
$ ldd linux-cgo
	linux-vdso.so.1 (0x0000ffffb26ac000)
	libc.so.6 => /lib/aarch64-linux-gnu/libc.so.6 (0x0000ffffb24b0000)
	/lib/ld-linux-aarch64.so.1 (0x0000ffffb2670000)
```

Alpine uses a different C library, called musl. It has no
`ld-linux-aarch64.so.1`, and the shell reports that as if your program were
missing.

Go calls C through cgo, the subject of
[chapter 28](./reflection-codegen-unsafe-cgo.md), and one variable switches it
off:

```sh
$ CGO_ENABLED=0 go build ./cmd/dispatchctl
```

This one ran on Alpine, and on Debian too. When you cross-compile, cgo is off
unless you ask for it.[^cgo] So the Linux programs that Kofi builds on his Mac
are fine, and the one from the Linux machine in CI isn't. Set the variable for
everything you ship, and you don't have to remember who built it where.

You need cgo when you really use a C library. A driver that wraps the C code of
SQLite is a common reason. Then cross-compiling also takes a C compiler for each
target, and your release gets a good deal less pleasant.

On macOS you can forget about this. Since Go 1.20 the packages `net` and
`os/user` work there without a C compiler, whether cgo is on or off.[^go120]

### What travels inside

A Go program is one file, and people sometimes ship a directory next to it all
the same, with templates or SQL in it. Don't.
[Chapter 15](./files-and-streams.md) shows how `embed` puts files into the
program. For a release the point is that they can't get separated. `dispatchd`
carries its database migrations this way:

```go
//go:embed migrations/*.sql
var migrations embed.FS
```

You can ask which files a program will take along:

```sh
$ go list -deps -f '{{if .EmbedFiles}}{{.ImportPath}} {{.EmbedFiles}}{{end}}' \
    ./cmd/dispatchd
example.com/dispatch/internal/dispatch [migrations/001_init.sql]
```

One trap belongs to releases. Suppose the files are generated, a web interface
in `dist/` for example, and `.gitignore` keeps them out of the repository. The
release job generates them first, so the release is fine. Then somebody runs
`go install`, which knows only what is in the module:

```text
internal/ui/ui.go:5:12: pattern dist: no matching files found
```

Commit the generated files, or tell people that `go install` won't work.

A build tag is the other thing that changes what's inside.
[Chapter 7](./packages-and-layout.md) used tags to leave files out, and the
standard library has a few of its own. `-tags timetzdata` adds a copy of the
time zone database, about 450 KB.[^tzdata] You want it in a program for other
people's Windows laptops, which have no such files, and
[chapter 29](./building-shipping-running.md) has the whole story. Our release
has the tag, although `dispatchctl` prints all times in UTC so far.

Be slow to invent tags of your own. Each one doubles the number of programs that
somebody has to test. Three tags make eight programs for each system you ship,
while a setting leaves you with one. And don't use a tag to keep `payouts run`
out of the copy for customer support. Ruben could still send that request with
`curl`. Who may pay couriers is for the server to decide.

## The same bytes twice

Ines and Kofi each clone the repository at v1.0.1 and build it. Same commit,
same Go, same kind of Mac:

```sh
$ cd ..
$ git clone -q dispatch ines && git clone -q dispatch kofi
$ (cd ines && go build -o ../ines-plain ./cmd/dispatchctl)
$ (cd kofi && go build -o ../kofi-plain ./cmd/dispatchctl)
$ shasum -a 256 ines-plain kofi-plain
6233cd9952a76871...  ines-plain
69697a6029e37fa1...  kofi-plain
```

The two programs do the same thing, and they aren't the same file. Go records
where each source file was on the disk, for stack traces and the debugger, and
their directories have different names. That is a small leak as well, since your
login name is probably in there. `-trimpath` replaces the directory with the
path of the module:

```sh
$ (cd ines && go build -trimpath -o ../ines-trim ./cmd/dispatchctl)
$ (cd kofi && go build -trimpath -o ../kofi-trim ./cmd/dispatchctl)
$ shasum -a 256 ines-trim kofi-trim
9e550bf0e9a3a041...  ines-trim
9e550bf0e9a3a041...  kofi-trim
```

A stack trace still says which file and line, only from the module down, as in
`example.com/lessons/release/crash/main.go:11`.

It goes further than two Macs. We built v1.0.1 for Linux on macOS, and then
again inside a Linux container, both with `CGO_ENABLED=0`:

```text
97102a68979fc0ad...  built-on-linux
97102a68979fc0ad...  built-on-macos
```

Two operating systems, and not one bit of difference. A build is called
_reproducible_ when anyone with the same source, environment, and instructions
can recreate it bit by bit.[^repro] Go's own releases have been since Go 1.21,
and the post about how they got there is worth an evening.[^rebuild]

This is how you can check a build server. If somebody gets into it and slips
something into your program, the source looks innocent and the tests pass. But a
second machine that builds the same tag gets a different hash. You don't have to
do this for every release.

A few things will spoil it. The compiler has to be the same version, and the
`go` line in `go.mod` only sets a minimum, so the release job has to set
`GOTOOLCHAIN` too. Cgo brings in whichever C compiler the machine has. And the
classic is a build date, passed in with `-X main.date=$(date)`. It makes every
build unique, and tells you nothing that the time of the commit doesn't. When
two builds differ and you can't see why, compare what `go version -m` says about
them. Exercise 8 does it with a program.

## Ten megabytes

`dispatchctl` sends a request and prints a table. For Linux on `amd64` it is
10.0 MB, and somebody always asks why.

Most of it is a web client with TLS, HTTP/2, and JSON, and the runtime. The rest
is there for tools. The linker adds a symbol table and debug information in a
format called DWARF, and it can leave them out. `-w` drops the DWARF, and `-s`
drops both:

```chart
type: bar
title: Size of dispatchctl for Linux on amd64
subtitle: Built with -trimpath, as a file and compressed for the download
unit: " MB"
labels: ["No flags", "-ldflags=-w", "-ldflags=\"-s -w\""]
series:
  - name: Program
    values: [9.97, 7.32, 6.77]
  - name: In a .tar.gz
    values: [5.62, 2.98, 2.86]
source: Measured with Go 1.27.5, building v1.0.1 in the scratch repository.
```

_Figure: Without the debug information the file is a third smaller, and the
download half as large._

You lose less than people fear. A crash still prints a full stack trace, because
the runtime uses tables of its own for that. `go version -m` still works. Delve,
the debugger, starts with a warning:

```text
Warning: no debug info found, some functionality will be missing such as
stack traces and variable evaluation.
```

It still finds functions and sets breakpoints on them. It can't show you what is
in the variables there, which is what most people open a debugger for.

And govulncheck gets blunter, as [chapter 12](./living-with-dependencies.md)
showed, because it reads that table to see which functions are in there.[^vuln]
On Ruben's file it found six holes in functions that the program contains. We
stripped the same program, and it found eight.

Our rule follows from who will look at the file later. Strip what goes to
laptops. Nobody will attach a debugger to Ruben's copy, and he does have to
download it. Leave servers alone, where three megabytes are nothing and you may
want Delve one night.

If the size really hurts, look at what you import before you reach for flags.
The linker leaves out functions that can't be reached, and it has to be careful
with methods. When it finds code that looks up a method by a name that is only
known at run time, it keeps every exported method of every type in
use.[^deadcode] `text/template` does that. A program that only makes a web
request is 8.8 MB. The same program with one small template in it is 10.9.

Some projects go on to pack the file with a tool called UPX. We don't.
GoReleaser can run it for you, and its own page warns that packed programs don't
work on every system.[^upx] The archive is compressed already.

## One command for all of it

So a release is six builds with the right flags, six archives, a list of
checksums, a signature, and a place to put them. You could write that as a shell
script, and it would work until the day when somebody asks for a fourth system.

[GoReleaser](https://goreleaser.com) is that script, written by people who have
heard all the complaints. It reads one file. We use version 2.20.7, released on
22 December 2026, and this is our whole
[`.goreleaser.yaml`](./code/lessons/release/lab/goreleaser.yaml), in parts:

```yaml
version: 2
project_name: dispatchctl

before:
  hooks:
    - go vet ./cmd/dispatchctl
    - go test ./cmd/dispatchctl

builds:
  - main: ./cmd/dispatchctl
    env:
      - CGO_ENABLED=0
      - GOTOOLCHAIN=go1.27.5
    goos: [darwin, linux, windows]
    goarch: [amd64, arm64]
    flags:
      - -trimpath
    tags:
      - timetzdata
    ldflags:
      - -s -w -X main.server=https://dispatch.example.com
    mod_timestamp: "{{ .CommitTimestamp }}"
```

You know every line of this by now, except the last. `mod_timestamp` gives the
files the time of the commit, because the time of the build would end up in the
archives and make each one different. Do write the `ldflags` out. If you leave
them away, GoReleaser passes `-s -w` and also sets `main.version` and
`main.date` with `-X`, and that date is the time of the build.[^grgo]

```yaml
archives:
  - name_template: "{{ .ProjectName }}_{{ .Version }}_{{ .Os }}_{{ .Arch }}"
    format_overrides:
      - goos: windows
        formats: [zip]
    builds_info:
      owner: root
      group: root
    files:
      - src: CHANGELOG.md
        info:
          owner: root
          group: root
          mtime: "{{ .CommitDate }}"

checksum:
  name_template: checksums.txt
```

The names in curly braces are templates, filled in for each target. Windows gets
a zip, since that's what a double click opens there. The `owner` lines look
fussy. We added them after we listed the first archive and saw the login name of
whoever had built it.

The last part is about trust and publishing, and the next section explains the
first two entries:

```yaml
sboms:
  - artifacts: archive

signs:
  - artifacts: checksum
    cmd: ssh-keygen
    args: [-Y, sign, -n, file, -f, "{{ .Env.RELEASE_KEY }}", "${artifact}"]

changelog:
  filters:
    exclude: ["^docs:", "^test:"]

release:
  github:
    owner: example
    name: dispatch
  draft: true
```

`draft: true` makes a release that only you can see, until you press the button.
Keep it for the first few.

### A release that goes nowhere

`goreleaser check` reads the file and finds the typing mistakes. Then comes a
_snapshot_, which does all the work and uploads nothing.[^snapshot] Install
[GoReleaser](https://goreleaser.com/getting-started/install/) first, and
[syft](https://oss.anchore.com/docs/installation/syft/) for the `sboms` part. We
used syft 1.58.0. Without it, add `--skip=sbom`. We've left out some lines:

```sh
$ goreleaser check
  • checking                                  path=.goreleaser.yaml
  • 1 configuration file(s) validated
$ goreleaser release --snapshot --clean
  • skipping announce, publish, and validate...
  ...
  • running before hooks
    • running                    hook=go vet ./cmd/dispatchctl
    • running                    hook=go test ./cmd/dispatchctl
  • building binaries
    • building                   ... target=linux_amd64_v1
    • building                   ... target=linux_arm64_v8.0
    ...
  • archives
  • software bill of materials
  • calculating checksums
  • signing artifacts
  • release succeeded after 22s
```

Everything is in `dist/`:

```text
checksums.txt
checksums.txt.sig
dispatchctl_1.0.1-SNAPSHOT-879cbc6_darwin_amd64.tar.gz
dispatchctl_1.0.1-SNAPSHOT-879cbc6_darwin_arm64.tar.gz
dispatchctl_1.0.1-SNAPSHOT-879cbc6_linux_amd64.tar.gz
dispatchctl_1.0.1-SNAPSHOT-879cbc6_linux_arm64.tar.gz
dispatchctl_1.0.1-SNAPSHOT-879cbc6_windows_amd64.zip
dispatchctl_1.0.1-SNAPSHOT-879cbc6_windows_arm64.zip
...
```

Unpack one and run it. Look at what it says and not only whether it starts:

```sh
$ dist/dispatchctl_darwin_arm64_v8.0/dispatchctl version
dispatchctl v1.0.1, commit 879cbc606c43 of 16 December 2026,
go1.27.5 darwin/arm64
server https://dispatch.example.com
```

The archive is called a snapshot, and the program inside says v1.0.1. That's
correct. GoReleaser made up the first name, and Go took the second from the tag.
The two agree in a real release, because GoReleaser takes its version from the
tag too.

Our first try didn't say that. It said `v1.0.1+dirty`, for all six programs,
from a repository in which nobody had changed a thing. GoReleaser writes into
`dist/` before it compiles, `dist/` is a new directory in your repository, and
Go counts an untracked file as a change. The cure is `/dist/` in your
`.gitignore`.

```mermaid
flowchart TB
  accTitle: What one release command does
  accDescr: A tag on a clean commit goes into six builds. The builds become archives, the archives are listed in a checksum file, the checksum file is signed, and everything is published.
  T[Tag on a clean commit] --> B[Six builds]
  B --> A[Archives]
  A --> C[Checksums]
  C --> S[Signature]
  S --> P[Published]
```

_Figure: Each step trusts the one before it, so a mistake in the build ends up
on the web page with a valid signature._

Put the test server's 10.0.4.17 into the `-X` line by mistake. The tests still
pass, because they run before the builds and without that flag. All six programs
get the wrong address, the hashes match, and the signature is good. No later
step runs the program, so do that yourself on the snapshot.

For the real thing you push the tag and run `goreleaser release` in CI, with a
token that may write to the repository. We haven't run that part. It refuses to
start with uncommitted changes:

```text
  ⨯ release failed after 0s
    error=
    │ git is in a dirty state
    │ Please check in your pipeline what can be changing the following files:
    │  M CHANGELOG.md
```

That's the check that would have stopped Ines in October.

For one internal tool on one system you don't need GoReleaser. `go build` and
`scp` will do. It earns its place at the second operating system, and it isn't a
dependency of your program. If it vanished tomorrow, you'd still have the
`go build` lines it was running.

## Is this really ours?

Six archives now sit on a web page. Two different things can go wrong between
that page and Ruben. The download may be damaged, or it may be replaced.

`checksums.txt` has a line with a hash for every file, so it shows damage. It
doesn't help against an attacker, because whoever can swap the archive on that
page can swap the list beside it. For that we need a _signature_ on the list. It
is made with a private key that isn't on the page, and checked with a public key
that people got from somewhere else. We used `ssh-keygen`, because it's on every
developer's machine already and can sign files as well as log you
in.[^sshkeygen]

Check the signature first. A list that somebody else wrote proves nothing, even
if every hash in it is right. Here is a download of one archive:

```sh
$ mkdir ../download && cd ../download
$ cp ../dispatch/dist/checksums.txt* .
$ cp ../dispatch/dist/*_linux_amd64.tar.gz .
$ ssh-keygen -Y verify -f ../allowed_signers -I releases@example.com \
    -n file -s checksums.txt.sig < checksums.txt
Good "file" signature for releases@example.com
with ED25519 key SHA256:v+BpcvIXaZSrYESNxsKF9Axo7o8VyRt2+klTUcTiDO4
$ shasum -a 256 -c --ignore-missing checksums.txt
dispatchctl_1.0.1-SNAPSHOT-879cbc6_linux_amd64.tar.gz: OK
$ cd ../dispatch
```

`allowed_signers` is one line with the name and the public key. The `file` after
`-n` says what the signature is for, so that one made for an email can't be
passed off as one for a release. Change one digit in `checksums.txt`, and the
answer is different:

```text
Signature verification failed: incorrect signature
Could not verify signature.
```

On Linux the second command is `sha256sum`. On Windows, `Get-FileHash` in
PowerShell prints the hash, and you compare it with the list yourself. We
haven't run that one.

The private key is what this costs. It has to be where releases are made, it
must not leak, and one day somebody has to replace it. For programs that
strangers download, use cosign from the Sigstore project. In CI it works without
a key to look after. You prove who you are with the identity that the CI system
gives your job. A short-lived certificate ties the signature to that identity,
and the event is written to a public log.[^cosign] The log is why we didn't use
it for an internal tool.

In the release file, cosign takes the place of `ssh-keygen`.[^grsign] This part
and the next command are illustrative, we haven't run them:

```yaml
signs:
  - artifacts: checksum
    cmd: cosign
    signature: "${artifact}.sigstore.json"
    args: [sign-blob, "--bundle=${signature}", "${artifact}", --yes]
```

Whoever downloads the files then checks the list like this:

```sh
repo=https://github.com/example/dispatch
cosign verify-blob --bundle checksums.txt.sigstore.json \
  --certificate-identity \
    "$repo/.github/workflows/release.yml@refs/tags/v1.0.1" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  checksums.txt
```

The two `--certificate` flags carry the weight. They say that the signature must
come from this workflow, in this repository, for this tag. Anybody can get a
signature from cosign. Only your release job can get that one.

And be honest about who will check. Ruben won't. A signature helps when software
verifies it: a package manager, an install script, or the job that puts
`dispatchd` on a server.

### What is in it

An _SBOM_, a software bill of materials, is a list of the components in a
program, in a format that other tools can read. GoReleaser has a program called
syft write one for each archive.[^sbom] Ours, for `dispatchctl`, names the
program itself, the archive, and one more thing:

```json
{
  "name": "stdlib",
  "versionInfo": "go1.27.5",
  "licenseDeclared": "BSD-3-Clause"
}
```

That's the shortest bill you'll see this year. For a Go program it contains
little that `go version -m` doesn't. Make one when a customer or a law asks.

The question behind the list is a different one. What was fine when you shipped
it, and isn't now? Ines ran govulncheck on the file from October:

```sh
$ govulncheck -mode=binary ../ruben/dispatchctl.exe
...
Vulnerability #4: GO-2026-7038
    Excessive memory consumption from unused JSON errors in decoding in
    encoding/json
  Standard library
    Found in: encoding/json/v2@go1.27.2
    Fixed in: encoding/json/v2@go1.27.5
...
Your code is affected by 6 vulnerabilities from the Go standard library.
```

Nobody touched that file for seven weeks, and today govulncheck finds six
problems in it. The program has the old library inside, and only a new build
replaces it ([chapter 12](./living-with-dependencies.md)). On our new build
govulncheck says "No vulnerabilities found." The files that we ship are
stripped, so don't scan those. Once a week, check out the tag of the last
release, build it without `-s`, and scan the result. It tells you when it's time
for a v1.0.2 with no changes in it at all.

## Getting it to people

The best channel is the one your users already use for everything else:

| Channel            | For                         | What it takes                       |
| ------------------ | --------------------------- | ----------------------------------- |
| A page of archives | Anybody, by hand            | A link that they can find again     |
| `go install`       | People who write Go         | A tag, and no `replace`             |
| A Homebrew tap     | Macs, and developers' Linux | A second repository, for the recipe |
| winget, Scoop      | Windows                     | A manifest for each release         |
| deb and rpm        | Linux machines you manage   | A package repository of your own    |
| A container image  | Servers                     | Chapter 29                          |

GoReleaser can produce the files for all of these. Start with the first two. Add
a third when you've noticed that people don't update, since that is what a
package manager is for: `brew upgrade` brings the new version along with
everything else.

A _Homebrew tap_ is a Git repository, called `homebrew-tap` for example, that
holds recipes.[^tap] For ready-made programs the recipe is a _cask_, and
GoReleaser writes it after each release:

```yaml
homebrew_casks:
  - repository:
      owner: example
      name: homebrew-tap
    homepage: https://dispatch.example.com/tools
    description: What support and operations type to talk to Dispatch
    skip_upload: true
```

`skip_upload` keeps it on your disk, in `dist/homebrew/`. This is the part for
new Macs, with the hash and the address cut short:

```ruby
cask "dispatchctl" do
  version "1.0.1-SNAPSHOT-879cbc6"

  on_macos do
    on_arm do
      sha256 "425a37aaf3dded9d..."
      url "https://github.com/example/dispatch/releases/download/..."
    end
```

It's an address and a hash, so `brew` checks the download for you. A cask may
also contain code, and that runs with your rights. Homebrew therefore asks for
trust before it loads anything from a tap that isn't its own, since version 6.
Give people the full name, `brew install --cask example/tap/dispatchctl`. It
trusts that one cask and nothing else in the tap.[^trust]

Many guides still show a section called `brews`, which made formulas. GoReleaser
has deprecated it.[^brews] And if your repository is private, `brew` can't fetch
the archives without a download script of your own.[^cask]

### What Marit's Mac says

Marit was the first to try a download, on her old Mac, and the Mac refused. It
couldn't check the program for malicious software, it said. macOS wants two
things from software that comes from outside the App Store: a signature from a
registered developer, and Apple's approval, which is called
_notarization_.[^apple] Our program has neither. Our signature on the list means
nothing to a Mac. A cask doesn't get around this. GoReleaser's page warns that
people may read that the program "is damaged and cannot be opened".[^cask]

For three colleagues, a sentence in the instructions is enough. Marit went to
Privacy & Security in the settings and clicked Open Anyway. You don't want to
teach that to customers. Pay for the account with Apple, which is 99 dollars a
year, and let GoReleaser sign and notarize.[^notarize] Windows looks at the
reputation of a file and of the certificate that signed it, and warns if it
knows neither.[^smartscreen] So for customers on Windows you need a code signing
certificate too.

Some programs update themselves. Think twice about that. It means that a program
on every laptop fetches code and runs it, with whatever checks you remembered to
write. Printing "v1.2.0 is out" gets you most of the benefit.

## What the number promises

For a library, [chapter 13](./publishing-a-library.md) said exactly what may
change in a minor version, because a compiler checks it. Semantic versioning
asks you to say what your public API is,[^semver] and nobody imports
`dispatchctl`, so we had to think about it.

We count whatever somebody else has built on. The commands and flags count, and
so do the exit codes. The variables it reads count, like `DISPATCH_URL`. The
output counts as well, as soon as it goes into a script. Nadia in finance has a
spreadsheet that reads the column `FOOD`. In October it said `2150`, and now it
says `21.50 EUR`. That was a breaking change, and it's a good thing that it
happened before version 1. We promise the names in the `--json` output, and we
tell people that the table is for reading.

There is a second promise, to the server. Old copies stay around for months, as
we now know, so `dispatchd` has to answer last season's `dispatchctl` or turn it
away with a sentence.

### The tag that did nothing

Suppose you do break something, commit it, and want to say so with a 2:

```sh
$ git tag v2.0.0
$ go build -o ../bin/ ./cmd/dispatchctl
$ dispatchctl version
dispatchctl v1.0.2-0.20261217081500-d459eaf30ed0, commit d459eaf30ed0 ...
```

Go didn't take the tag. From version 2 on, a module's path has to end in `/v2`,
and that holds for programs too, although nobody imports them. So Go passes over
the tag and counts from v1.0.1.[^modref]

GoReleaser doesn't share that opinion. We gave it a clone in which v2.0.0 was
the only tag, and it wrote archives named `dispatchctl_2.0.0_…`. The program
inside them introduced itself as `v0.0.0-20261216112018-879cbc606c43`. So the
page says 2, the program says 0, and you're back on the phone with Ruben.

You can rename the module to `example.com/dispatch/v2`, and then every import in
the repository has to change. For a library that is the price of being kind to
your users. For a program with three users in the same building it buys little.
We stay on v1, and add a new flag or column instead of changing an old one. If
you need a v2, pay for the path, and never let the two disagree.

### Write it for Ruben

GoReleaser puts a changelog on the release page, made from the commits since the
last tag. This is what it wrote for v1.0.1:

```text
## Changelog
* 879cbc60... fix: take money from the proxy, not from next door
```

Kofi knows what that means. A list of commits is a record of what we did. The
people who read a changelog want to know what will be different for them, and
the site Keep a Changelog makes the same case: it should be curated, and written
for people.[^keep] So we keep a file by hand, and it goes into every archive:

```text
## v1.0.1, 16 December 2026

- `go install` works. Version 1.0.0 could not be installed with it.

## v1.0.0, 16 December 2026

The first version with a number. If yours can't tell you its version,
replace it.

- `dispatchctl version` says what you are running. Read it out when you
  call us.
- Amounts have a currency: `38.50 EUR`, where it used to say `3850`.
  Scripts that read these columns have to change.
```

Write each entry in the commit that makes the change, while you still know why.
`goreleaser release --release-notes` takes your text and uses it in place of the
list.

On Wednesday afternoon Ruben got a zip, from a page this time. He unpacked it,
typed `dispatchctl version`, and read it out to Kofi over the phone, all of it,
digit by digit, including the hash. Nobody had the heart to stop him.

## Cheat sheet

| You want to                             | Do this                                      |
| --------------------------------------- | -------------------------------------------- |
| Know what a file was built from         | `go version -m file`                         |
| Check a whole directory of programs     | `go version dir`                             |
| Read it inside the program              | `debug.ReadBuildInfo()`                      |
| Give a program its version              | `git tag v1.0.1`, then build                 |
| Get the tag in CI                       | Fetch the whole history, `fetch-depth: 0`    |
| Set something that Go can't know        | `-ldflags "-X main.server=https://…"`        |
| Install a program at a version          | `go install path@v1.0.1`                     |
| Build for another system                | `GOOS=windows GOARCH=amd64 go build`         |
| List the systems                        | `go tool dist list`                          |
| Run on any Linux                        | `CGO_ENABLED=0`                              |
| Time zones on Windows                   | `-tags timetzdata`                           |
| Let others rebuild it                   | `-trimpath`, and the same Go version         |
| Make it a third smaller                 | `-ldflags "-s -w"`, for laptops only         |
| Try a release                           | `goreleaser release --snapshot --clean`      |
| Check a download                        | `shasum -a 256 -c --ignore-missing sums.txt` |
| Look for known holes in a built program | `govulncheck -mode=binary file`, unstripped  |

## Self-check

1. Ruben's file said `+dirty`. Why couldn't Ines rebuild it from the commit, and
   what in our new release process prevents a second one?
2. A container image reports `(devel)`, although the repository is tagged. Name
   two likely reasons, and say how you'd tell them apart from the output of
   `go version -m`.
3. Why does `go install …@v1.0.0` refuse a `replace` line that `go build`
   accepts in the same module?
4. A program for Linux works when it's built on your Mac, and fails on Alpine
   when CI builds it on Linux. What differs?
5. The checksum of a download matches. What do you know now, and what don't you?
6. You haven't changed `dispatchctl` for three months. Why might you release it
   again?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Find a Go program on your machine that you didn't build, such as
   `dlv` or `gopls`. Which version is it, which Go built it, and how many
   modules are in it?
2. **Easy.** Run `go version` on the directory where `go install` puts your
   programs. Which was built with the oldest Go, and how do you bring it up to
   date?
3. **Easy.** Build `dispatchctl` for a Raspberry Pi with a 32-bit system. You
   need a third variable for the processor. Find it and its values with
   `go help environment`.
4. **Medium.** This build script should give the program its version, and the
   program prints an empty one. The variable is declared in
   `internal/build/build.go`. Find the mistakes, repair them, and then say why
   we'd delete the script.

   ```go
   package build

   import "os"

   var version = os.Getenv("VERSION")
   ```

   ```sh
   go build -ldflags "-X build.Version=$(git describe --tags)" ./cmd/dispatchctl
   ```

5. **Medium.** Clone the lab repository, delete the `.gitignore`, and commit
   that. Run a snapshot release and ask the result for its version. GoReleaser
   can run a command after each build, in `hooks.post`. Use it to make the
   release fail when a program is dirty, for all six systems.
6. **Medium.** The release job below produced six archives, and yet the download
   for Linux fails on Alpine, says `v0.0.0-…`, and has a different hash each
   time. Find three causes.

   ```sh
   git clone --depth 1 --no-tags "$REPO" src && cd src
   go build -trimpath -ldflags "-s -w -X main.date=$(date +%s)" \
     ./cmd/dispatchctl
   ```

7. **Medium.** `refuseOld` turns away every Go program without a name. Support
   has a second one, `shiftprint`. It only reads `GET /shifts`, and nobody has
   time to change it this month. Let it through until 1 February 2027, in a way
   that nobody has to remember to take out, and test both sides of the date.
8. **Hard.** Write `why`, which takes two Go programs and prints what differs in
   their build information. Use `debug/buildinfo`. Test it on Ruben's file and
   on yours.
9. **Hard.** Let the server refuse every `dispatchctl` below a minimum version
   from its `User-Agent`. Decide what to do with `dispatchctl/devel`, with a
   pre-release, and with a version you can't read.

## Sources

[^go118]:
    The Go Authors, [_Go 1.18 Release Notes_](https://go.dev/doc/go1.18),
    section "go version", 2022.

[^go124]:
    The Go Authors, [_Go 1.24 Release Notes_](https://go.dev/doc/go1.24),
    section "Go command", 2025.

[^checkout]:
    GitHub, [_actions/checkout_](https://github.com/actions/checkout), README,
    read on 30 December 2026.

[^gobuild]:
    The Go Authors,
    [_go command_](https://pkg.go.dev/cmd/go#hdr-Compile_packages_and_dependencies),
    section "Compile packages and dependencies", Go 1.27 documentation, 2026.

[^pkggo]:
    The Go Authors,
    [_cmd/go/internal/load/pkg.go_](https://github.com/golang/go/blob/go1.27.5/src/cmd/go/internal/load/pkg.go),
    function `setBuildInfo`, source code of Go 1.27.5.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.

[^agent]:
    The Go Authors,
    [_Package net/http_](https://pkg.go.dev/net/http@go1.27.5#Request.Write),
    method `Request.Write`, Go 1.27 documentation, 2026.

[^link]:
    The Go Authors, [_link command_](https://pkg.go.dev/cmd/link), Go 1.27
    documentation, 2026.

[^modref]:
    The Go Authors, [_Go Modules Reference_](https://go.dev/ref/mod#go-install),
    sections "go install" and "Major version suffixes".

[^porting]:
    The Go Authors, [_Porting policy_](https://go.dev/wiki/PortingPolicy), Go
    wiki, read on 30 December 2026.

[^minimum]:
    The Go Authors,
    [_Minimum requirements_](https://go.dev/wiki/MinimumRequirements), Go wiki,
    read on 30 December 2026.

[^net]:
    The Go Authors, [_Package net_](https://pkg.go.dev/net#hdr-Name_Resolution),
    section "Name Resolution", Go 1.27 documentation, 2026.

[^cgo]:
    The Go Authors, [_cgo command_](https://pkg.go.dev/cmd/cgo), Go 1.27
    documentation, 2026.

[^go120]:
    The Go Authors, [_Go 1.20 Release Notes_](https://go.dev/doc/go1.20),
    section "Cgo", 2023.

[^tzdata]:
    The Go Authors, [_Package tzdata_](https://pkg.go.dev/time/tzdata), Go 1.27
    documentation, 2026.

[^repro]:
    Reproducible Builds,
    [_Definitions_](https://reproducible-builds.org/docs/definition/), read on
    30 December 2026.

[^rebuild]:
    Russ Cox,
    [_Perfectly Reproducible, Verified Go Toolchains_](https://go.dev/blog/rebuild),
    The Go Blog, 2023.

[^vuln]:
    The Go Authors,
    [_govulncheck command_](https://pkg.go.dev/golang.org/x/vuln/cmd/govulncheck),
    section "Limitations", read on 30 December 2026.

[^deadcode]:
    The Go Authors,
    [_cmd/link/internal/ld/deadcode.go_](https://github.com/golang/go/blob/go1.27.5/src/cmd/link/internal/ld/deadcode.go),
    comment on function `deadcode`, source code of Go 1.27.5.

[^upx]:
    GoReleaser, [_UPX_](https://goreleaser.com/customization/builds/upx/), read
    on 30 December 2026.

[^grgo]:
    GoReleaser,
    [_Go_](https://goreleaser.com/customization/builds/builders/go/),
    documentation of the Go builder, read on 30 December 2026.

[^snapshot]:
    GoReleaser,
    [_Snapshots_](https://goreleaser.com/customization/publish/snapshots/), read
    on 30 December 2026.

[^sshkeygen]:
    The OpenBSD Project, [_ssh-keygen(1)_](https://man.openbsd.org/ssh-keygen),
    manual page, read on 30 December 2026.

[^grsign]:
    GoReleaser,
    [_Signing archives, installers, packages, and checksums_](https://goreleaser.com/customization/sign/sign/),
    read on 30 December 2026.

[^cosign]:
    Sigstore,
    [_Signing overview_](https://docs.sigstore.dev/cosign/signing/overview/),
    Cosign documentation, read on 30 December 2026.

[^sbom]:
    GoReleaser, [_SBOMs_](https://goreleaser.com/customization/sbom/), read on
    30 December 2026.

[^tap]:
    Homebrew, [_Taps (Third-Party Repositories)_](https://docs.brew.sh/Taps),
    read on 30 December 2026.

[^trust]:
    Homebrew, [_Tap Trust_](https://docs.brew.sh/Tap-Trust), read on 30
    December 2026.

[^cask]:
    GoReleaser,
    [_Homebrew Casks_](https://goreleaser.com/customization/publish/homebrew_casks/),
    sections "Signing and Notarizing" and "Private GitHub Repositories", read on
    30 December 2026.

[^brews]:
    GoReleaser,
    [_Deprecation notices_](https://goreleaser.com/resources/deprecations/),
    read on 30 December 2026.

[^apple]:
    Apple,
    [_Safely open apps on your Mac_](https://support.apple.com/en-us/102445),
    Apple Support, read on 30 December 2026.

[^notarize]:
    GoReleaser,
    [_Notarize macOS Applications_](https://goreleaser.com/customization/sign/notarize/),
    read on 30 December 2026.

[^smartscreen]:
    Microsoft,
    [_Microsoft Defender SmartScreen_](https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/),
    read on 30 December 2026.

[^semver]:
    Tom Preston-Werner, [_Semantic Versioning 2.0.0_](https://semver.org/),
    semver.org.

[^keep]:
    Olivier Lacan,
    [_Keep a Changelog 1.1.0_](https://keepachangelog.com/en/1.1.0/),
    keepachangelog.com.

## Further reading

- Russ Cox's post on reproducible toolchains, cited above. Half of it is a list
  of the places where a build picks up something you never meant to give it.
- The documentation of
  [`debug.BuildSetting`](https://pkg.go.dev/runtime/debug#BuildSetting). It
  explains many of the keys that `go version -m` can show, though not `-ldflags`
  or `-tags`.
- GoReleaser's page on
  [the Go builder](https://goreleaser.com/customization/builds/builders/go/).
  Read the comments in the long example, and you'll know what the tool can do.
- The [Homebrew Cask Cookbook](https://docs.brew.sh/Cask-Cookbook), for the day
  when the generated recipe isn't enough.
