---
title: Modules, version selection and toolchains
summary:
  How Go picks the version of everything it builds, itself included, what each
  line of go.mod is for, what go.sum proves, and the commands that show it.
type: open
status: reviewed
tags: [go, dependencies, versioning, tooling]
last-verified: 2026-12-30
chapter: 11
terms:
  module: "#a-module-is-what-gets-a-version"
  module path: "#a-module-is-what-gets-a-version"
  major version suffix: "#pgx-from-january-2020"
  +incompatible: "#pgx-from-january-2020"
  pseudo-version: "#a-version-for-a-commit"
  minimal version selection: "#pick-the-versions-by-hand"
  build list: "#pick-the-versions-by-hand"
  indirect dependency: "#the-requirement-that-isnt-there"
  graph pruning: "#the-requirement-that-isnt-there"
  exclude: "#two-lines-that-only-you-obey"
  replace: "#two-lines-that-only-you-obey"
  retract: "#a-line-for-everybody-else"
  tool directive: "#a-tool-and-a-directory-to-skip"
  ignore directive: "#a-tool-and-a-directory-to-skip"
  go directive: "#one-line-five-jobs"
  toolchain directive: "#which-go-is-running"
  GOTOOLCHAIN: "#which-go-is-running"
  GODEBUG: "#old-behavior-on-request"
  go.sum: "#what-gosum-remembers"
  checksum database: "#who-checks-the-first-time"
  module proxy: "#who-checks-the-first-time"
  module cache: "#who-checks-the-first-time"
---

# Modules, version selection and toolchains

## TL;DR

- A module is the unit that gets a version. From version 2 on, the major version
  is part of its name, so `pgx` and `pgx/v5` are two different modules.
- A `require` line is a floor. Go takes the highest floor that anybody in the
  build has set, and never something newer. A new release changes nothing until
  you ask for it.
- `replace`, `exclude`, `godebug`, and `toolchain` count only in the module you
  are building. `require` and `go` reach everybody who depends on you.
- The `go` line decides five things: the oldest Go that may build the module,
  the language of its files, how the `go` command treats it, the old behavior
  your programs keep, and often which Go gets downloaded.
- `go.sum` holds fingerprints. It never chooses a version. Commit it, and treat
  a mismatch as an incident.

## Three red builds

It's ten past five on Friday 8 January, and Kofi has his coat on. He wrote a
small program this afternoon that prints how far a restaurant is from a
customer's door. It builds, it runs, and he pushes it. The first red build
arrives before the elevator does:

```text
go: go.mod requires go >= 1.27.5 (running go 1.27.1; GOTOOLCHAIN=local)
```

That's odd, because Kofi never installed 1.27.5 either. He downloaded Go once,
in September, and it was 1.27.1. He asks Ines, who looks after the pipeline, to
give it a newer Go. She does, and the next build gets a little further:

```text
main.go:7:2: example.com/geo@v1.4.0: replacement directory ../geo does not exist
```

It exists on his laptop. It's a copy of somebody else's library, in which he had
been trying out a repair. It turned out that v1.4.0 already has that repair, so
the line that points to the directory can go. Kofi deletes it in the browser,
because the laptop is in his bag by now. Third build:

```text
main.go:7:2: missing go.sum entry for module providing package
	example.com/geo (imported by example.com/friday); to add:
	go get example.com/friday
```

(We've broken that line in two, and will do so with other long ones.)

"But it works on my machine," says Kofi. He has heard people make fun of that
sentence, and now he sees both sides of it. Ines pushed a `replace` of her own
in October. She tells him to take the machine out of the bag again.

Each message is about something that only his laptop knew. It had a newer Go,
which had announced itself in one line that he didn't read. It had a directory,
and it had never been asked for a checksum. The first two were in his `go.mod`
for everybody to read. To read that file like the `go` command does, we need
modules with more than one version. Nobody wants to publish some for practice.

[`shelf`](./code/lessons/modules/shelf/main.go) writes four invented modules,
and one fork, to a directory. The `go` command can download from a directory as
if it were a server. Run this in `code/lessons`:

```sh
$ eval "$(go run ./modules/shelf /tmp/shelf)"
```

It prints a few `export` lines, and `eval` applies them to this terminal and to
no other. They send the `go` command to `/tmp/shelf` before it tries the
internet. Its download cache and its settings file move there too. So nothing in
this chapter touches the Go setup you work with. If your own Go is older than
1.27.5, it will download that version once more, into the new cache.

The last line, `GOWORK=off`, is needed because the book's code is joined in a
_workspace_. The samples of this chapter stand outside it. Without that setting
they fail in a way that says little about the reason:

```text
main module (example.com/lessons) does not contain package
	example.com/lessons/modules/nearby
```

[Chapter 12](./living-with-dependencies.md) explains workspaces. If you ever see
this message at work, ask `go env GOWORK` which file is responsible.

We ran everything in this chapter on 30 December 2026. Commands that ask the
internet for the newest version will tell you something newer. We've left out
the lines that begin with `go: downloading`, except where one is the point.

## A module is what gets a version

A package is a directory of files that are compiled together. A _module_ is a
tree of packages that are released together, with one version number and a file
called `go.mod` at its root.[^mod-intro] The repository is where all of it is
kept. Mostly there is one module per repository. The money library of this book
has two, because its second major version lives in a subdirectory.

No package has a version of its own. If you import one small package out of
forty, you get the version of the whole module, and you upgrade all forty at
once.

`go mod init` starts a module:

```sh
$ go mod init example.com/new
go: creating new go.mod: module example.com/new
$ cat go.mod
module example.com/new

go 1.27.5
```

The _module path_ on the first line does two jobs. It's the prefix of every
import path inside, and it says where the code can be found. There is no
registry in which you claim a name. When somebody asks for
`github.com/jackc/pgx/v5`, the path itself leads to the repository. For a
program that nobody will import, any name would do. Use the repository's path
anyway, because changing it later means editing every import in the project.

Versions follow semantic versioning, and the `go` command takes the promises in
it at their word. From v1.4.0, a repair makes v1.4.1, an addition makes v1.5.0,
and a change that breaks callers makes v2.0.0. Version 0 promises nothing at
all. A pre-release such as v1.5.0-rc.1 sorts before v1.5.0, and `go get` picks
it only if you ask, or if there is no release.[^mod-versions]

### pgx from January 2020

What people coming from other languages trip over is the 2. From v2 on, the
major version has to be part of the module path.[^mod-suffix] Dispatch talks to
Postgres through a library called pgx, whose current major version is 5. This is
how you'd ask for it after years of npm, here in the module we've just made:

```sh
$ go get github.com/jackc/pgx
go: added github.com/jackc/pgx v3.6.2+incompatible
...
$ go list -m -f '{{.Version}} {{.Time}}' github.com/jackc/pgx
v3.6.2+incompatible 2020-01-24 22:16:15 +0000 UTC
```

We asked for the latest pgx and got one that is almost seven years old. And the
answer is correct. The module named `github.com/jackc/pgx` ends there.
`github.com/jackc/pgx/v5` is another module, which happens to live in the same
repository.

The reason is a rule about imports. If two packages have the same import path,
the newer one has to work wherever the older one did.[^mod-suffix] A version
that breaks callers therefore needs a new path. That is tiresome on the day you
upgrade, since every import changes. On all other days it pays off. A program
can hold v4 and v5 at once, while you move from one to the other file by file.

_+incompatible_ marks a tag of version 2 or higher from a repository that had no
`go.mod` at that point. The `go` command accepts those and treats them as
successors of version 1.[^mod-incompatible] If you find that word in a `go.mod`,
look up whether the library has a path with `/v2` or more by now. Usually
somebody forgot the suffix, or the library has been asleep.

### A version for a commit

Now and then you need a commit that nobody has tagged. Name the branch or the
commit, and the `go` command makes up a version for it:

```sh
$ go list -m github.com/jackc/pgx/v5@master
github.com/jackc/pgx/v5 v5.14.2-0.20261228143030-2affa9f42a4a
```

This is a _pseudo-version_, and it can be read:

```text A pseudo-version taken apart into base, time, and commit
  v5.14.2-0.20261228143030-2affa9f42a4a
  └──┬──┘ │ └─────┬──────┘ └────┬─────┘
     │    │       │             └─ the first 12
     │    │       │                characters of the
     │    │       │                commit
     │    │       └─ when it was committed:
     │    │          28 December 2026, 14:30:30 UTC
     │    └─ sorts it before the real v5.14.2
     └─ one patch after v5.14.1, the last tag before
        the commit
```

_Figure: The version sorts after the last release and before the next one, so an
upgrade to the real v5.14.2 replaces it without help._

One that begins with `v0.0.0` comes from a repository without a version tag
before the commit. You never have to type any of this. `go get module@branch`
writes it down for you. What it writes is the commit, so the branch can move on
without taking you along.

## Pick the versions by hand

[`nearby`](./code/lessons/modules/nearby/main.go) prints how long a courier
needs from the north of the city to the south. It takes the places from one
module and the time from another:

```go
fmt.Println(eta.Between(zones.North.Center, zones.South.Center))
```

Its `go.mod` asks for `eta` v1.2.0 and `zones` v1.1.0. Those two have
requirements too, and `go mod graph` prints everybody's:

```sh
$ cd modules/nearby
$ go mod graph
example.com/nearby example.com/eta@v1.2.0
example.com/nearby example.com/zones@v1.1.0
example.com/nearby go@1.27.0
example.com/eta@v1.2.0 example.com/geo@v1.4.0
example.com/eta@v1.2.0 example.com/units@v1.1.0
example.com/eta@v1.2.0 go@1.26.0
example.com/zones@v1.1.0 example.com/geo@v1.3.0
example.com/zones@v1.1.0 example.com/units@v1.2.0
example.com/zones@v1.1.0 go@1.26.0
go@1.27.0 toolchain@go1.27.0
```

Each line says that the left one needs the right one, at that version or higher.
Go itself is on the list, and we'll get to that. The rest makes a small graph:

```mermaid
flowchart LR
  accTitle: The requirement graph of nearby
  accDescr: nearby requires eta 1.2.0 and zones 1.1.0. eta requires geo 1.4.0 and units 1.1.0. zones requires geo 1.3.0 and units 1.2.0.
  N[nearby] --> E[eta 1.2.0]
  N --> Z[zones 1.1.0]
  E --> G4[geo 1.4.0]
  E --> U1[units 1.1.0]
  Z --> G3[geo 1.3.0]
  Z --> U2[units 1.2.0]
```

_Figure: `eta` and `zones` disagree about both libraries, and neither of them is
ahead in both._

Take a pencil. Start at `nearby`, follow every arrow, and write down each
version you come across. Then keep the highest for each module:

| Module | Versions on the way | You keep | Newest there is |
| ------ | ------------------- | -------- | --------------- |
| eta    | v1.2.0              | v1.2.0   | v1.2.0          |
| zones  | v1.1.0              | v1.1.0   | v1.2.0          |
| geo    | v1.3.0, v1.4.0      | v1.4.0   | v1.5.1          |
| units  | v1.1.0, v1.2.0      | v1.2.0   | v1.3.0          |

That's all there is to _minimal version selection_. The third column is the
_build list_. Russ Cox designed this. Its key, he writes, is to prefer the
oldest version that satisfies everybody.[^mvs] The last column plays no part. If
the author of `geo` releases v1.6.0 during dinner, tonight's build and
tomorrow's are the same.

`go mod tidy` does the walk too, and writes the result down. Then
`go list -m all` prints the list:

```sh
$ go mod tidy
$ go list -m all
example.com/nearby
example.com/eta v1.2.0
example.com/geo v1.4.0
example.com/units v1.2.0
example.com/zones v1.1.0
```

It agrees with the pencil. So we run it:

```sh
$ go run .
1,8 km, 8 min
```

### Where the comma came from

There's a comma in the distance. The author of `eta` has never seen one there.

Version 1.2.0 of `units` began to write decimals with a comma, which is right in
some countries and wrong on our tablets. The people behind `geo` noticed. For
geo v1.4.0 they went back to `units` v1.1.0, and `eta` followed them. Everybody
who tested `eta` saw a point.

But a requirement is a floor. "I need v1.1.0" means v1.1.0 or anything above,
and a library has no way to say "and please not v1.2.0". `zones` still asks for
v1.2.0, so v1.2.0 is what all of us get. Going back to an older version in your
own library protects you while you test it, and nobody else.

Asking for the way up is easy, since `units` v1.3.0 has the point again:

```sh
$ go get example.com/units
go: upgraded example.com/units v1.2.0 => v1.3.0
$ go run .
1.8 km, 8 min
```

`go get` wrote `units v1.3.0` into our `go.mod`, although we don't import
`units`. One more floor, higher than the others, and it's ours.

The way down is where people get hurt:

```sh
$ go get example.com/units@v1.1.0
go: downgraded example.com/units v1.3.0 => v1.1.0
go: removed example.com/zones v1.1.0
```

Look at the second line. `zones` v1.1.0 can't live with `units` v1.1.0, and
there is no older `zones`. So the command took `zones` out, while our program
was importing it. A newer one would have fitted, but on the way down `go get`
doesn't look up. Name both modules in one command if you know that.

With real libraries it's quieter still. In a copy of a module that uses pgx, we
asked for an older version of a text library:

```sh
$ go get golang.org/x/text@v0.40.0
go: downgraded github.com/jackc/pgx/v5 v5.14.1 => v5.11.0
go: downgraded golang.org/x/text v0.41.0 => v0.40.0
```

That's three minor versions of the database driver, gone with a request that
didn't mention it. Read what `go get` prints, each time, before you type
anything else. To put our program back:

```sh
$ go get example.com/zones@v1.1.0
go: module example.com/zones is deprecated: the zones now come with
	example.com/citymap.
go: upgraded example.com/units v1.1.0 => v1.2.0
go: added example.com/zones v1.1.0
```

### The requirement that isn't there

After `go mod tidy`, the `go.mod` of `nearby` has grown a second block:

```text
require (
	example.com/eta v1.2.0
	example.com/zones v1.1.0
)

require (
	example.com/geo v1.4.0 // indirect
	example.com/units v1.2.0 // indirect
)
```

`// indirect` marks a module that none of our own files import. Since Go 1.17
the file names every module that provides a package to our build or our tests,
however far away. In older projects you'll see far fewer of them.[^mod-go]

So any `go.mod` written since then is complete, and that saves work further up.
Look at the graph once more, for a line that starts with `geo@v1.3.0`. There is
none, although `geo` v1.3.0 has requirements. The `go` command reads what
`zones` says about itself, finds its whole list there, and doesn't open the
files behind it. This is _graph pruning_.[^mod-pruning]

It is why somebody's testing tool, three modules away, no longer raises versions
in your build. It works only for dependencies whose own `go` line is 1.17 or
higher. One old library in the list brings everything behind it along.

### If you come from npm or pip

Your hands know a system with two files, ranges in one and exact versions in the
other. Four habits from there go wrong here.

**Deleting the lock file to get fresh versions.** The versions are in `go.mod`.
We deleted the `go.sum` of `nearby` and ran `go mod tidy`, and got the same file
back, byte for byte. What you do lose is the evidence, as we'll see.

**Looking for the caret.** npm's `^1.2.0` allows newer versions, and the lock
file then holds on to one of them.[^npm-lock] In Go, `v1.2.0` already means
"this or higher, below 2". And since the lowest one that works is chosen,
nothing needs holding on to.

**Expecting two copies.** npm can install two versions of one package, each
nested below the package that wants it.[^npm-folders] A Go build has one version
of `geo`. That's why `nearby` may take a `geo.Point` from `zones` and pass it to
`eta`. With two copies they'd be two types with the same name.

**Updating in the pipeline.** `go build` already behaves like `npm ci`. If
`go.mod` or `go.sum` is incomplete, it stops and says so. The commands that
repair those files are `go get` and `go mod tidy`, and they belong on your
laptop, in a change that somebody reviews.[^supply]

pip users will miss the wait. pip takes the newest version of each package and
goes back when two of them don't get along. Its documentation warns that this
can take a long time.[^pip] Go never has to go back, because floors can't
contradict each other.

## Ten directives

A line in `go.mod` starts with a keyword, its _directive_. Go 1.27 knows ten,
and here's a file that uses them all. It belongs to the
[`kiosk`](./code/lessons/modules/kiosk/main.go), the tablet on a restaurant's
counter:

```text
module example.com/kiosk

go 1.26.0

toolchain go1.27.5

godebug urlstrictcolons=0

tool golang.org/x/tools/cmd/stringer

ignore ./web/node_modules

require example.com/zones v1.1.0

require (
	example.com/geo v1.4.0 // indirect
	example.com/units v1.2.0 // indirect
	golang.org/x/mod v0.44.0 // indirect
	golang.org/x/sync v0.25.0 // indirect
	golang.org/x/tools v0.54.0 // indirect
)

exclude example.com/geo v1.5.0 // Mixes up latitude and longitude.

// Rounds to the nearest meter. Remove when geo has it too.
replace example.com/geo v1.4.0 => example.com/kofi/geo v1.4.1

retract v0.3.0 // Published from the wrong branch.
```

Most modules need three of them. We made this one up to get to ten, and we've
left out the comment at the top that says so.

What matters most about each line is who obeys it. Your module can be the _main
module_, the one in which somebody types `go build`. It can also be a dependency
in someone else's build, and then half of the file falls silent:

| Directive            | What it says                               | Who obeys it              |
| -------------------- | ------------------------------------------ | ------------------------- |
| `module`             | My name, and whether I'm deprecated        | Everybody                 |
| `go`                 | The oldest Go that can build me            | Everybody                 |
| `require`            | The lowest version of a module that I need | Everybody                 |
| `retract`            | Versions of me that nobody should pick     | Whoever looks for updates |
| `toolchain`          | The Go that I'd like to be developed with  | Only the main module      |
| `godebug`            | Old behavior that my programs still want   | Only the main module      |
| `exclude`, `replace` | Versions I refuse, and code I use instead  | Only the main module      |
| `tool`               | Programs that my developers run            | Only the main module      |
| `ignore`             | Directories without Go code of mine        | Only the main module      |

If you are a library, then, a `replace` repairs your own tests and no one else's
build. This is on purpose. Two dependencies may both set a floor, but if both
could replace a third one, nobody could say which of them wins.[^mvs]

`module` and `require` we've met. `go`, `toolchain`, and `godebug` are about Go
itself and get the next section to themselves.

### Two lines that only you obey

**`exclude`** says that a version doesn't exist as far as you're concerned. The
kiosk uses it for `geo` v1.5.0, which mixed up latitude and longitude and made a
ride across the city half a kilometer shorter. With the line in place,
`go get example.com/geo@latest` can't pick that version, and a colleague can't
bring it back by accident.

It's tempting to use it on the comma as well. Watch what happens in `nearby`:

```sh
$ go mod edit -exclude=example.com/units@v1.2.0
$ go run .
go: ignoring requirement on excluded version example.com/units v1.2.0
go: updates to go.mod needed; to update it:
	go mod tidy
$ go mod tidy
go: dropping requirement on excluded version example.com/units v1.2.0
$ go run .
1.8 km, 8 min
```

The point is back, and it isn't thanks to v1.3.0. `go.mod` now says `units`
v1.1.0. A requirement on an excluded version is ignored, and has been since Go
1.16.[^mod-exclude] What remained were the two requests for v1.1.0.

So `zones`, which had asked for v1.2.0 or higher, now runs with less than it
asked for. Here nothing breaks. In general nobody has promised you that. If
`zones` called a function that v1.2.0 had added, the build would stop. If it
relied on a repair, the old bug would come back without a message.

Had nobody else asked for `units`, `go mod tidy` would have fetched the latest
version. Two sections of the Modules Reference still say that Go moves to the
next higher version. It stopped doing that in 1.16. To get past a bad version,
raise the floor with `go get`, and use `exclude` to keep the bad one from coming
back.

**`replace`** swaps the code of a module for other code. The version on the left
is optional, and the right side comes in two forms:

```text
replace example.com/geo => ../geo
replace example.com/geo v1.4.0 => example.com/kofi/geo v1.4.1
```

The first one is for this afternoon. You found a bug in a library and repaired a
copy next to your project. Now you want to see your program run with it.

The second is for the weeks after that. Your repair is waiting for an answer in
their repository, and meanwhile you use your fork. The fork keeps
`module example.com/geo` in its own `go.mod`, since that's the name its packages
are imported by.[^mod-replace] A `replace` adds nothing by itself. Something
still has to `require` the module.

A directory in a `replace` belongs to one laptop. For the afternoon,
[chapter 12](./living-with-dependencies.md) has something that can't be pushed
by accident. And a fork with a version on the left has a quieter way to
disappoint you:

```sh
$ cd ../kiosk
$ go list -m example.com/geo
example.com/geo v1.4.0 => example.com/kofi/geo v1.4.1
$ go get example.com/geo@v1.5.1
go: upgraded example.com/geo v1.4.0 => v1.5.1
$ go list -m example.com/geo
example.com/geo v1.5.1
```

The arrow is gone. The line still stands in `go.mod`, but it speaks about
v1.4.0, and nobody uses that anymore. Whether this is good news depends on
whether v1.5.1 contains your repair, and the `go` command can't know. It doesn't
mention it either. Write above every `replace` why it is there and when it may
go, and check `go list -m` after each upgrade.

There's one more reason to be sparing with both. `go install` with a version is
the usual way to hand a Go program to other people. It refuses a module that has
a `replace` or an `exclude`.[^mod-install] We tried it with a `replace` for a
module that the program never uses, and that was refused too.

### A line for everybody else

`retract` is addressed to your users. The kiosk's v0.3.0 was published from the
wrong branch. You can't unpublish it, because copies exist and somebody may be
building with it. So you release v0.3.1 with a `retract` line that names it.

From then on, `go get` passes over v0.3.0, and those who have it are told when
they look for updates. For a bad week, `retract [v0.1.0, v0.2.9]` covers a
range.[^mod-retract] `exclude` takes one version at a time.

This is what that looks like from the other side. The author of `geo` retracted
v1.5.0 a day after releasing it, and in `nearby` we ask for it all the same:

```sh
$ cd ../nearby
$ go get example.com/geo@v1.5.0
go: warning: example.com/geo@v1.5.0: retracted by module author:
	Mixes up latitude and longitude.
go: to switch to the latest unretracted version, run:
	go get example.com/geo@latest
go: upgraded example.com/geo v1.4.0 => v1.5.0
$ go run .
1.3 km, 6 min
```

You're warned, and you get it, wrong distance included. The text after `//` in
the author's file is what your terminal shows, so write that comment for a
stranger in a hurry.

When a whole module has come to its end, there is no directive for that. A
comment above the first line does it, in a new release:

```text
// Deprecated: the zones now come with example.com/citymap.
module example.com/zones
```

Both show up when somebody asks for updates, which you should do now and then:

```sh
$ go list -m -u all
example.com/nearby
example.com/eta v1.2.0
example.com/geo v1.5.0 (retracted) [v1.5.1]
example.com/units v1.1.0 [v1.3.0]
example.com/zones v1.1.0 [v1.2.0] (deprecated)
```

Square brackets hold the newer version. `go get -u ./...` raises every module
that your packages use to its latest version. `go get -u=patch ./...` picks
patch releases, and whatever those require.[^mod-get] Neither moves you to a new
major version, since that is another module.

```sh
$ go get -u=patch ./...
go: module example.com/zones is deprecated: the zones now come with
	example.com/citymap.
go: upgraded example.com/geo v1.5.0 => v1.5.1
$ go run .
1.8 km, 8 min
```

[Chapter 13](./publishing-a-library.md) does the publishing side, with a library
of our own.

### A tool and a directory to skip

`tool` (Go 1.24) names a program that your developers need, such as a code
generator. `go get -tool golang.org/x/tools/cmd/stringer` added the line, along
with the last three requirements in the second block. Now everybody who has the
repository can type `go tool stringer`, and they all run the same version. It
used to live in the README, under "Prerequisites", where everybody had a
different one. To drop a tool, ask for the version `none`, as in
`go get -tool golang.org/x/tools/cmd/stringer@none`, and let `go mod tidy`
remove what it needed. Chapter 12 shows what a tool's own dependencies can do to
yours.

`ignore` (Go 1.25) is for repositories in which Go isn't alone. The kiosk's
screen is a web page, so there's a `web` directory with its npm packages. One of
those packages brings Go code. We took the line out to see what happens:

```sh
$ cd ../kiosk
$ mkdir web && (cd web && npm install --silent --prefix . flatted)
$ go mod edit -dropignore=./web/node_modules
$ go list ./...
example.com/kiosk
example.com/kiosk/web/node_modules/flatted/golang/pkg/flatted
```

It would be compiled, tested, and linted as if it were ours. Put the line back
with `go mod edit -ignore=./web/node_modules`, and only `example.com/kiosk` is
left. A path that starts with `./` counts from the root of the module, and one
without it is skipped at any depth. The files are still part of the module when
it's published.[^go125]

## One line, five jobs

`go 1.27.0` looks like a note about who wrote the file. Until Go 1.20, an older
Go took it as one and tried to build the module anyway. Since Go 1.21 it's a
rule.[^go121] It answers five questions, and they aren't all answered by the
same file:

| The question                                | Decided by                        |
| ------------------------------------------- | --------------------------------- |
| May this Go build the module at all?        | The module's own line             |
| Which language are its files in?            | The module's own line             |
| How does the `go` command treat the module? | The module's own line             |
| Which old behaviors does a program keep?    | The main module, or the workspace |
| Which Go should be fetched to do it?        | The main module, or the workspace |

**The oldest Go that will do.** A Go that is older than the line refuses the
module. This one spreads. Your line has to be at least as high as the highest
line among your dependencies, and `go get` raises it if necessary.[^toolchain]
So a library that says `go 1.27.5` pushes everybody who uses it to 1.27.5. If
the kiosk, at `go 1.26.0`, adds that library, its own line goes up too. A
pipeline like Friday's, with 1.27.1 and `local`, then refuses the kiosk.

That matters because `go mod init` writes the exact version you happen to run.
Go 1.26.0 wrote an older one, to be gentle with users of libraries. Enough
people were confused that 1.26.1 went back.[^init] For a program, we write the
full version of a current release, with its security fixes. For a library, lower
the line to the oldest Go that you test with.

**The language.** The compiler reads each module's files by that module's line.
[`oldline`](./code/lessons/modules/oldline/main.go) says `go 1.25.0`, and one of
its files uses `new(500)`, which arrived in 1.26:

```sh
$ cd ../oldline
$ go build -tags broken .
# example.com/oldline
./broken.go:6:18: new(500) requires go1.26 or later (-lang was set to go1.25;
	check go.mod)
```

We built that with Go 1.27.5, which knows perfectly well what `new(500)` means.
It also has to compile code from before the loop variables changed
([chapter 1](./values-types-control-flow.md)), and this line tells it which is
which.

The library is another matter. The same module calls `strings.CutLast` from
1.27, and that compiles and runs, because the function is there in the Go we
have. On a colleague's Go 1.25 it wouldn't be. Since Go 1.27, `go test`
notices:[^go127]

```sh
$ go run .
212
$ go test .
# example.com/oldline
# [example.com/oldline]
./main.go:10:22: strings.CutLast requires go1.27 or later (file is go1.25)
FAIL	example.com/oldline [build failed]
FAIL
```

**The rules for the module itself.** The `go` command changes its habits by this
line too. From 1.14 it uses a `vendor` directory without being asked. From 1.17
it lists every module in `go.mod` that provides a package, however
indirect.[^mod-go]

### Which Go is running?

`go version` answers that, and the answer depends on the directory you're in.
Kofi's laptop has 1.27.1 installed. This is Kofi's project, once as he ran it
and once like the pipeline:

```sh
$ cd ../friday
$ GOTOOLCHAIN=auto go version
go version go1.27.5 darwin/arm64
$ GOTOOLCHAIN=local go version
go version go1.27.1 darwin/arm64
```

The `go` command you installed is allowed to step aside. It reads the main
module's `go.mod`, sees that a newer Go is wanted, downloads that one into the
module cache, and hands the command over. The variable `GOTOOLCHAIN` says how
far it may go:[^toolchain]

| `GOTOOLCHAIN`   | What happens                                            |
| --------------- | ------------------------------------------------------- |
| `auto`          | Use the installed Go, and fetch a newer one if asked to |
| `local`         | Use the installed Go, and fail if it's too old          |
| `path`          | Like `auto`, but only search the `PATH`, never download |
| `go1.27.1`      | Use exactly this one, and fail if it's too old          |
| `go1.27.1+auto` | Start from this one, and fetch a newer one if asked to  |

`auto` is the default when you install Go from go.dev. The official Docker image
sets `local`, and so does the usual GitHub action.[^docker] [^setup-go] That's
Friday's first red build. Nothing was misconfigured. A laptop is allowed to
download a compiler, and a pipeline wasn't.

That leaves the _`toolchain`_ line. It's for a module whose developers want a
newer Go than its users need. The two are set together, like versions of any
other dependency. In a new module, it looks like this:

```sh
$ go get go@1.26.0 toolchain@go1.27.5
go: downgraded go 1.27.5 => 1.26.0
go: added toolchain go1.27.5
```

The `go` line is a condition, and a Go that is too old refuses the module. The
`toolchain` line is a wish. `GOTOOLCHAIN` decides whether this machine may grant
it. Here is what a laptop with 1.27.1 does:

| `go.mod` says                     | `auto` | `local` | `go1.27.1` |
| --------------------------------- | ------ | ------- | ---------- |
| `go 1.27.5`                       | 1.27.5 | refuses | refuses    |
| `go 1.26.0`, `toolchain go1.27.5` | 1.27.5 | 1.27.1  | 1.27.1     |

Look at the second row under `local`. The pipeline ignores the wish without a
word, so if you need 1.27.5 there, install it there. When the next patch release
is out, `go get toolchain@patch` raises the line.[^mod-get]

A program has no users who build it with an older Go. So in Dispatch the `go`
line does both jobs and there is no `toolchain` line. If you find one that you
didn't write, an older Go probably left it. Up to 1.24, updating the `go` line
added one.[^go125]

If you can't work out why a certain Go is running, let it explain itself (Go
1.24):

```sh
$ GODEBUG=toolchaintrace=1 GOTOOLCHAIN=auto go version
go: upgrading toolchain to go1.27.5 (required by go line in go.mod; upgrade
	allowed by GOTOOLCHAIN=auto)
go: using go1.27.5 toolchain from cache located at /tmp/shelf/cache/...
go version go1.27.5 darwin/arm64
```

`GOTOOLCHAIN` also makes the cheapest test of tomorrow's Go that you'll ever
run, since it installs nothing you'd have to remove:

```sh
$ GOTOOLCHAIN=go1.28rc1 go version
go: downloading go1.28rc1 (darwin/arm64)
go version go1.28rc1 darwin/arm64
```

Put `go test ./...` in the place of `go version` and you'll know in December
what February brings. A library should do the same with its oldest supported
version.

### Old behavior on request

Selma's restaurant is called Quiet Table 1644. When an order comes in, the
platform sends a ticket to the printer in her kitchen. The addresses of all
printers are checked by a program called
[`printer`](./code/lessons/modules/printer/main.go). Its `go.mod` says
`go 1.25.0`. In November somebody typed the number of the restaurant into the
address, and the program thought that was fine:

```sh
$ cd ../printer
$ go run .
ok: bakery-12:9100
ok: quiet-table:1644:9100
```

Kofi changes one line, and not in the program:

```sh
$ go mod edit -go=1.27.0
$ go run .
ok: bakery-12:9100
parse "http://quiet-table:1644:9100/tickets": invalid port ":1644:9100"
	after host
exit status 1
```

The compiler is the same in both runs, and so is the standard library. What
changed is a default. Go 1.26 made `net/url` strict about colons in a host. That
could break working programs, so the old behavior stayed available behind a
setting, `urlstrictcolons`. There are dozens of these _GODEBUG_ settings, and
each has a default for each version of Go. Your program gets the defaults of the
version in the main module's `go` line, no matter how new the compiler
is.[^godebug]

This is a good arrangement, and it's why upgrading the compiler is boring.
Upgrading the `go` line is the change that needs a careful look. You can print
what you'd be giving up. For `printer`, before the edit:

```sh
$ go list -f '{{.DefaultGODEBUG}}' . | tr ',' '\n'
cryptocustomrand=1
httpservecontentmaxranges=1
tlssecpmlkem=0
tracebacklabels=0
urlstrictcolons=0
x509sslcertoverrideplatform=0
```

Six settings differ for a module at 1.25. After the edit the list is empty. Look
each one up in the GODEBUG history, and you have a checklist for the
upgrade.[^godebug] One of them isn't old behavior. With
`httpservecontentmaxranges=1`, a file server ignores a `Range` header that asks
for more than one range. The default allows 200.

Sometimes you want the new Go and need one old behavior a little longer. That is
what the `godebug` directive (Go 1.23) is for:

```sh
$ go mod edit -godebug=urlstrictcolons=0
$ go run .
ok: bakery-12:9100
ok: quiet-table:1644:9100
```

It covers every program in the module. To take the new language now and the new
behavior later, raise the `go` line and write `godebug default=go1.25`. All six
settings come back. Then override them one at a time, and delete the line when
nothing breaks.

For a single program, write `//go:debug urlstrictcolons=0` at the top of its
`main` package. To try a setting on a program that's already built, put it in
the environment, as in `GODEBUG=urlstrictcolons=1 ./printer`. That one beats
both.

Such a line has an end date. The project promises to keep a setting for at least
two years, and some go away after that.[^godebug] When support for an old
behavior ends and your `go.mod` still asks for it, Go 1.27 refuses to
build.[^go127] Selma's address took Ines a minute to fix, and the line went with
it.

One trap is left for people with several modules. In a workspace, the `godebug`
lines and the version come from `go.work`, and those in `go.mod` are
ignored.[^godebug] Put `printer`, still at `go 1.25.0`, into a workspace that
says 1.27.0. On your machine the program refuses Selma's old address. In the
pipeline, without the workspace, it accepts the same address.

## What go.sum remembers

The other file is made of lines like these, from a module that uses pgx. We've
cut the hashes short:

```sh
$ cd ../roster
$ grep yaml go.sum
gopkg.in/yaml.v3 v3.0.0-20200313102051-9f266ea9e77c/go.mod h1:K4uyk7z7BCEP...
gopkg.in/yaml.v3 v3.0.1 h1:fxVm/GzAzEWqLHuvctI91KS9hhNmmWOoWu0XTYJS7CA=
gopkg.in/yaml.v3 v3.0.1/go.mod h1:K4uyk7z7BCEPqu6E+C64Yfv1cQ7kz7rIZviUmN+...
```

`h1` stands for SHA-256. One line covers all the files of a module, and the one
that ends in `/go.mod` covers only that file.[^mod-sum] The build list has
v3.0.1. So why is there an older version in the list? Because the `go` command
had to read that version's `go.mod` while it walked the graph. Nobody should be
able to tamper with that file either.

So don't read `go.sum` to find out which versions you use. It holds more than
that. `go list -m all` is the command for this question.

What the file proves is modest and useful. The code that the `go` command
downloaded is, byte for byte, what it was when somebody first added it. A tag in
a repository can be moved. To see what happens then, we changed four characters
of a hash in Kofi's repaired project, which looks the same to the `go` command:

```text
verifying example.com/units@v1.1.0: checksum mismatch
	downloaded: h1:TZRk3pQT/ic/6E51KGQT7CvgItRR0SiH/lIiaWV4PSw=
	go.sum:     h1:AAAA3pQT/ic/6E51KGQT7CvgItRR0SiH/lIiaWV4PSw=

SECURITY ERROR
This download does NOT match an earlier download recorded in go.sum.
The bits may have been replaced on the origin server, or an attacker may
have intercepted the download attempt.
...
```

The advice you'll find on the internet is to delete `go.sum` and run
`go mod tidy`. That makes the message go away, and the evidence with it. Find
out first why the bytes changed. Perhaps an author moved a tag, and perhaps it's
the thing the message says.

What the file doesn't prove is that the code is any good. If the first download
was malicious, `go.sum` will faithfully guard it.

### Who checks the first time?

A new line in `go.sum` can't be compared with an older one. For that there is a
public log. The _checksum database_ at `sum.golang.org` records the hash of
every public module version it has been asked about. Records are only ever
added, and the `go` command checks a proof of that before it believes
one.[^mod-sumdb] So the author of a library can't show you one v1.4.0 and me
another. You can look a version up yourself:

```sh
$ curl https://sum.golang.org/lookup/golang.org/x/text@v0.41.0
59512222
golang.org/x/text v0.41.0 h1:vz/seA0lnX87Othu2f/0L24RcgrXD9/YFTSuGjj3rH8=
golang.org/x/text v0.41.0/go.mod h1:jvf1O8ajNzZqhSrQBPbutR/EB83Cc0CFrezNQ...
...
```

The first number is the position in the log. The two lines after it are the ones
that go into your `go.sum`.

The code itself doesn't usually come from the repository. By default it comes
from `proxy.golang.org`, a _module proxy_ that Google runs. It keeps copies, and
can go on serving them after a repository has disappeared.[^mirror] The `go`
command goes to the repository when the proxy doesn't have the module. All of it
lands in the _module cache_, one directory for all your projects:

```mermaid
sequenceDiagram
  accTitle: Where a module comes from the first time
  accDescr: The go command looks in the module cache, downloads from the proxy, asks the checksum database for the hash, and stores the module and the go.sum line.
  participant G as go command
  participant C as Module cache
  participant P as Module proxy
  participant S as Checksum database
  G->>C: x/text v0.41.0?
  C-->>G: not here
  G->>P: info, go.mod, zip
  P-->>G: files
  G->>S: what is its hash?
  S-->>G: hash and proof
  G->>C: store, and add to go.sum
```

_Figure: The files come from one server and their fingerprint from another, so
the proxy can't change the code unnoticed._

The next build finds the hash in `go.sum` and the files in the cache, and needs
neither server.

A proxy is a plain thing. It's a set of files at known addresses: a list of
versions, and for each version its date, its `go.mod`, and a zip. That's why our
shelf can be a directory, and `ls -R /tmp/shelf/example.com` shows all there is
to it. The shelf has set `GONOSUMDB=example.com` for you, since the database has
never heard of four modules in somebody's `/tmp`. Your company's private modules
need such an exception too. [Chapter 12](./living-with-dependencies.md) sets
that up, and [chapter 13](./publishing-a-library.md) builds a proxy that speaks
HTTP.

> [!NOTE]
> Go 1.28: the `go` command is expected to require a second signature from
> `sum.golang.org`, made with the post-quantum algorithm ML-DSA-44.[^go128] Its
> answers carry two signatures already. If you have written its old key into
> `GOSUMDB`, that setting keeps the old check.

The cache is read-only, so that no editor or test can change a dependency by
accident. Perhaps you once forced your way in, to add a debug line to a library,
and forgot about it. `go mod verify` finds it. We appended a comment to a file
of `units`, and ran this in a module that uses it:

```sh
$ go build .
$ go mod verify
example.com/units v1.2.0: dir has been modified (/tmp/shelf/cache/...)
```

The build didn't mind at all. It trusts what is in the cache and doesn't hash it
again each time.[^mod-auth] Only `verify` looks. Throw the changed copy away
with `go clean -modcache`, and it will be downloaded again when it's needed.

## A tour of the go command

Ines has inherited [`roster`](./code/lessons/modules/roster/main.go), a small
program that counts couriers in Postgres. One afternoon in December a scanner
names it in an alarming color, because of `gopkg.in/yaml.v3`. She has never
heard of that module, and she'd like to know whether to stay late.

Run these in the directory of `roster`. Or stay where you are and put the
directory after `-C` (Go 1.20), as in `go -C roster list -m all`.[^go120]

### Is it in my program, and why?

`go list` is the command for asking questions. With `-m` it answers about
modules, and `go list -m all` names 15 dependencies here, `yaml.v3` among them.
How many of them end up in the program? Ask about packages instead, and count
them by module:

```sh
$ go list -deps -f '{{with .Module}}{{.Path}}{{end}}' . | sort | uniq -c
   1 example.com/roster
   1 github.com/jackc/pgpassfile
   1 github.com/jackc/pgservicefile
  13 github.com/jackc/pgx/v5
   2 golang.org/x/text
```

Four. The other eleven are in the graph because something we use mentions them,
for its tests, its tools, or packages that we don't import. `yaml.v3` is one of
the eleven, so the program on the server doesn't contain it.

`go mod why -m` goes the other way. Give it a name, and it shows the shortest
chain of imports that leads there:

```sh
$ go mod why -m golang.org/x/text
# golang.org/x/text
example.com/roster
github.com/jackc/pgx/v5
github.com/jackc/pgx/v5/pgconn
golang.org/x/text/unicode/norm
$ go mod why -m gopkg.in/yaml.v3
# gopkg.in/yaml.v3
example.com/roster
github.com/jackc/pgx/v5
github.com/jackc/pgx/v5.test
github.com/stretchr/testify/assert
github.com/stretchr/testify/assert/yaml
gopkg.in/yaml.v3
$ go mod why -m golang.org/x/tools
# golang.org/x/tools
(main module does not need module golang.org/x/tools)
```

Look for `.test` in the second answer. Only pgx's own tests need the YAML
library, and Ines can go home. The third answer sounds like an error in the
list, but `go mod why` follows imports and `go list -m all` follows
requirements. For those there is the graph, and `grep` is all the tooling it
needs. Who asks for `x/text`, and which version?

```sh
$ go mod graph | grep ' golang.org/x/text@'
example.com/roster golang.org/x/text@v0.41.0
github.com/jackc/pgx/v5@v5.14.1 golang.org/x/text@v0.41.0
```

If one version puzzles you, `why` tells you who imports the module and `graph`
tells you who set the floor.

For the full story of one module, `-json` prints everything that `go list` knows
about it. And `-f` picks fields with a template:

```sh
$ go list -m -json github.com/jackc/pgx/v5
{
	"Path": "github.com/jackc/pgx/v5",
	"Version": "v5.14.1",
	"Time": "2026-12-26T20:21:14Z",
	...
	"GoVersion": "1.25.0",
	...
}
$ go list -m -f '{{if not (or .Indirect .Main)}}{{.Path}}{{end}}' all
github.com/jackc/pgx/v5
```

The template leaves out ourselves and everything indirect. What's left are the
dependencies that somebody chose. On an old project that line is a good first
look. `go help list` prints all the fields.

### What could I have?

The scanner will be back, so she also looks at what is newer:

```sh
$ go list -m -u all
...
github.com/stretchr/testify v1.11.1 [v1.12.1]
golang.org/x/mod v0.38.0 [v0.44.0]
golang.org/x/sync v0.22.0 [v0.25.0]
golang.org/x/text v0.41.0 [v0.45.0]
...
$ go list -m -versions github.com/jackc/pgx/v5
github.com/jackc/pgx/v5 v5.0.0-alpha.1 v5.0.0-alpha.2 ... v5.14.0 v5.14.1
$ go list -m github.com/jackc/pgx/v5@v5.7
github.com/jackc/pgx/v5 v5.7.6
$ go list -m 'github.com/jackc/pgx/v5@<v5.7'
github.com/jackc/pgx/v5 v5.6.0
```

What stands after the `@` is a _version query_. It can be a full version, the
beginning of one, a comparison, a branch, a commit, or `latest`. `go get`,
`go list -m`, and `go mod download` accept them.[^mod-queries] `go get` also
takes `none`.[^mod-get] Put a comparison in quotes, or your shell will take `<`
for a file.

Before you change version, read the documentation of the one you're going to.
`go doc` can do that without installing it (Go 1.27):

```sh
$ go doc github.com/jackc/pgx/v5@v5.7.0 Connect
package pgx // import "github.com/jackc/pgx/v5"

func Connect(ctx context.Context, connString string) (*Conn, error)
    Connect establishes a connection with a PostgreSQL server with a connection
    string. See pgconn.Connect for details.
```

### Changing things

`go get` changes one version and whatever has to follow. `go mod tidy` makes the
file match the code. It adds what's imported and missing, and removes what
nobody imports. For this it looks at the files for every system and every build
tag except `ignore`. That's why it can add a module that your laptop never
compiles.[^mod-tidy] Those two are enough for daily work, so when should you
edit the file by hand?

Any time, really. It's a text file, and your comments survive. For `require`
lines, use `go get`, since it also deals with the consequences. For the rest an
editor is fine. In scripts there's `go mod edit`, which has a flag for each
directive, and `go mod edit -json` prints the file for programs that want to
read it. It reads one file and thinks about nothing else, so it will happily
write down a version that doesn't exist.

Sooner or later two branches both change `go.mod`, and git can't merge them.
Keep the lines of both sides. If a module is there twice, keep the higher
version, because that's what the build would choose anyway. In `go.sum` keep all
lines. Then run `go mod tidy`. It removes what's too much. If your `go` line is
1.27 or higher, it also sorts scattered `require` blocks back into two.[^go127]

### What is in this binary?

A Go program carries a list of what it was built from. No source is needed to
read it, only the file:

```sh
$ go build -o roster .
$ go version -m roster
roster: go1.27.5
	path	example.com/roster
	mod	example.com/roster	(devel)
	dep	github.com/jackc/pgpassfile	v1.0.0	h1:/6Hmqy13Ss2z...
	dep	github.com/jackc/pgservicefile	v0.0.0-20240606120523-5a60cdf6a761	...
	dep	github.com/jackc/pgx/v5	v5.14.1	h1:9d8C8r51W0eh...
	dep	golang.org/x/text	v0.41.0	h1:vz/seA0lnX87...
	build	-buildmode=exe
	...
```

There are our four again. When a vulnerability makes the news at eleven in the
evening, run this on the file that's on the server. The repository only tells
you what the next deploy would contain. `go version -m` also takes a directory,
and with `-json` (Go 1.25) a script can read the answer.
[Chapter 14](./releasing-programs.md) fills in that `(devel)`.

### Settings and caches

`go env` prints every setting, and there are too many. Ask for one by name, or
only for those that differ from the defaults (Go 1.23). This belongs at the top
of every question to a colleague that starts with "on my machine":

```sh
$ go env -w GOFLAGS=-mod=mod
$ go env -changed
GOENV='/tmp/shelf/env'
GOFLAGS='-mod=mod'
GOMODCACHE='/tmp/shelf/cache'
GONOSUMDB='example.com'
GOPROXY='file:///tmp/shelf|https://proxy.golang.org'
$ go env -u GOFLAGS
```

It leaves out `GOWORK`, although the shelf has set it. Ask for that by name,
with `go env GOWORK GOMOD`. The second one prints which `go.mod` you're in.

`go env -w` stores a setting in a file, for every project and every terminal,
until you take it back with `-u`. Three years later it's still there. The one
above is advice you'll meet, and it's bad. It makes `go build` repair `go.mod`
and `go.sum` silently. Your laptop can never again have the third red build.
Your pipeline will have it instead.

A container build that fetches every module again after each change needs a
first step of its own. `go mod download` fetches the modules in `go.mod` and
compiles nothing. Afterwards you can prove that the build needs no network:

```sh
$ go mod download
$ GOPROXY=off go build .
```

`go mod vendor` goes further and copies the packages into a directory called
`vendor`, for you to commit. From then on the build reads them from
there.[^mod-vendor] [Chapter 12](./living-with-dependencies.md) says when that's
worth the diff.

One day the disk is full. `go clean -modcache` deletes every downloaded module,
for all projects, toolchains included. The `go` command never does that on its
own.[^mod-cache] Compiled packages have a cache too, which `go clean -cache`
empties, and `go clean -testcache` makes all tests run again.

`-modcache` is also how you delete our shelf, because the files in the cache are
write-protected and `rm` alone will complain. Do this when you've finished the
exercises:

```sh
$ go clean -modcache && rm -r /tmp/shelf
```

The settings of the shelf last until you close this terminal.

## Back to Friday

Kofi's laptop is on the desk again, and so is his coat.

The toolchain needed a decision and no repair. Nothing in his program depends on
1.27.5. He had typed `go get go`, which raises the line to the newest release
and fetches it:

```text
go: updating go.mod requires go >= 1.27.5; switching to go1.27.5
go: upgraded go 1.27.1 => 1.27.5
```

But this is a program of ours, and we want it built with the current security
fixes. So the pipeline got the newer Go. For a library, Kofi would have lowered
the line.

The directory goes, and then the checksum turns out to have been missing all
along:

```sh
$ cd ../friday
$ go mod edit -dropreplace=example.com/geo
$ go build .
main.go:7:2: missing go.sum entry for module providing package
	example.com/geo (imported by example.com/friday); to add:
	go get example.com/friday
$ go mod tidy
$ go run .
1.5 km
```

While `geo` came from a directory next door, there was nothing to record,
because a directory has no version and gets no hash. The file wasn't wrong. It
became incomplete at the moment the `replace` line went.

What would have saved the evening is one build without the laptop's help. Copy
the project somewhere else, and switch off everything that belongs to the
machine:

```sh
$ cp -R . /tmp/clean && cd /tmp/clean
$ GOTOOLCHAIN=local GOENV=off GOWORK=off GOFLAGS= go build ./...
```

`GOTOOLCHAIN=local` allows only the Go that you installed, like the pipeline. On
a laptop with 1.27.1 this prints Friday's first message, before anybody has
pushed.

`GOENV=off` ignores what `go env -w` has stored. If your `GOPRIVATE` is stored
there, set it on the same line, or private modules won't load. `GOWORK=off`
ignores a workspace, and an empty `GOFLAGS` ignores flags you forgot you'd set.
The new place takes care of directories next door. At work, use a fresh
`git clone` in place of the copy, because it also leaves behind the files you
forgot to commit.

In the pipeline itself, three commands come before the tests:

```sh
$ go mod tidy -diff
$ go mod verify
all modules verified
$ go build ./...
```

`go mod tidy -diff` (Go 1.23) changes nothing. It prints what `tidy` would do
and fails if that is anything at all, so it catches a `go.mod` that has drifted
from the code. `go mod verify` matters if your pipeline restores a module cache
from an earlier run. On a fresh machine there is nothing to find.[^mod-verify]
`tidy` has nothing to say here, and it's six o'clock.

## Cheat sheet

**The lines of go.mod**

| Line                              | A real reason to write it                  |
| --------------------------------- | ------------------------------------------ |
| `module example.com/dispatch`     | It's the module's name and address         |
| `// Deprecated: use …`, above it  | Tell users that the module has ended       |
| `go 1.27.5`                       | A program: this version or newer           |
| `go 1.26.0`, `toolchain go1.27.5` | A library: users may be older than you     |
| `godebug urlstrictcolons=0`       | Keep one old behavior while you repair     |
| `godebug default=go1.25`          | New language now, new behavior later       |
| `require m v1.2.3`                | Written by `go get` and `go mod tidy`      |
| `exclude m v1.5.0`                | Keep a known bad version from coming back  |
| `replace m => ../m`               | Try a repair this afternoon. Don't push it |
| `replace m v1.4.0 => fork v1.4.1` | Use your fork until they accept the repair |
| `retract v0.3.0 // why`           | Warn users off a release of yours          |
| `retract [v0.1.0, v0.2.9]`        | The same for a range                       |
| `tool m/cmd/stringer`             | Everybody runs the same version of a tool  |
| `ignore ./web/node_modules`       | Keep `./...` out of a directory            |

**The go command**

| Question                              | Command                                    |
| ------------------------------------- | ------------------------------------------ |
| Which versions am I building with?    | `go list -m all`                           |
| Which are out of date or retracted?   | `go list -m -u all`                        |
| Which versions exist?                 | `go list -m -versions m`                   |
| Which package needs this module?      | `go mod why -m m`                          |
| Who set this floor?                   | `go mod graph \| grep ' m@'`               |
| Add, raise, lower, remove             | `go get m@v1.2.3`, `go get m@none`         |
| Raise everything to the latest        | `go get -u ./...`                          |
| Take patch releases                   | `go get -u=patch ./...`                    |
| Remove a tool                         | `go get -tool m/cmd/x@none`                |
| Raise `go` to the newest release      | `go get go`                                |
| Set the Go version                    | `go get go@1.27.5 toolchain@none`          |
| Does go.mod match the code?           | `go mod tidy -diff`                        |
| Has anybody edited my cache?          | `go mod verify`                            |
| Fill the cache, for example in Docker | `go mod download`                          |
| Copy the dependencies into the repo   | `go mod vendor` (chapter 12)               |
| What's in this binary?                | `go version -m file`                       |
| What's special about this machine?    | `go env -changed`                          |
| Which go.mod and go.work am I in?     | `go env GOMOD GOWORK`                      |
| Run it in another module              | `go -C dir build ./...`                    |
| Which Go runs here, and why?          | `GODEBUG=toolchaintrace=1 go version`      |
| Does it work with the next Go?        | `GOTOOLCHAIN=go1.28rc1 go test ./...`      |
| Which old behaviors do I keep?        | `go list -f '{{.DefaultGODEBUG}}' ./cmd/x` |

## Self-check

1. A library you use has a security fix in v1.8.1. You're on v1.8.0. Nothing in
   your repository changes. What will next week's build contain, and why is that
   both good and bad?
2. A library's `go.mod` contains `replace example.com/geo => ../geo`. Its tests
   pass. What do its users get?
3. Your `go` line says 1.25.0 and your compiler is 1.27.5. Which of these are
   from 1.25: the language, the standard library's functions, its behavior, the
   garbage collector?
4. Why does `go.sum` contain versions that aren't in your build?
5. A colleague deletes `go.sum` in the same commit in which an upgrade failed
   with a checksum mismatch. What do you ask her before you approve it?
6. Why can two dependencies raise each other's versions, but never forbid one?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** `roster` requires `pgservicefile` at
   `v0.0.0-20240606120523-5a60cdf6a761`. When was that commit made? What does
   `v0.0.0` say about the repository, and would a tag v0.1.0 be newer?
2. **Easy.** `go list -m all` in `roster` shows `golang.org/x/sync`, but it's in
   neither `go.mod` nor the program. Find out who requires it, and who imports
   it.
3. **Easy.** Make `go test` pass in `oldline`. There are two ways. Say which one
   you'd choose for a library that others use, and which for a program.
4. **Medium.** This `go.mod` doesn't load. The program imports only `units`.
   Repair it, and say what each line was meant to do.

   ```text
   module example.com/receipts

   go 1.27.0

   require (
   	example.com/units/v1 v1.3.0
   	example.com/geo/v2 v1.4.0
   )

   exclude example.com/units

   replace example.com/units v1.3.0 => example.com/units
   ```

5. **Medium.** `zones` v1.2.0 asks for `units` v1.1.0 only. Start with a fresh
   copy of `nearby`, run `go mod tidy`, and predict which `units` you'll have
   after `go get example.com/zones@v1.2.0`. Try it, and explain what you see.
   How do you get to v1.1.0?
6. **Medium.** This pipeline has been green for a year. Say what it has been
   testing, and repair it.

   ```sh
   rm -f go.sum
   go get -u ./...
   go mod tidy
   go test ./...
   ```

7. **Medium.** The `printer` module gets a second program that must refuse bad
   addresses, while `printer` itself still has to accept them. Both live in one
   module with `go 1.27.0`. Do it without a `godebug` line in `go.mod`.
8. **Hard.** Write `mvs`, a program that reads the output of `go mod graph` from
   standard input and prints the build list. Compare it with `go list -m all`
   for `nearby` and for `roster`. Leave out pre-releases, and mind that v1.10.0
   is newer than v1.9.0.

## Sources

[^mod-intro]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#introduction), sections
    "Modules, packages, and versions" and "Module paths", go.dev, read in
    December 2026.

[^mod-versions]:
    The Go Authors, [_Go Modules Reference_](https://go.dev/ref/mod#versions),
    sections "Versions", "Pseudo-versions", and "Version queries".

[^mod-suffix]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#major-version-suffixes),
    section "Major version suffixes".

[^mod-incompatible]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#incompatible-versions),
    section "+incompatible versions".

[^mvs]:
    Russ Cox, [_Minimal Version Selection_](https://research.swtch.com/vgo-mvs),
    research!rsc, 2018.

[^mod-go]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-mod-file-go), section "go
    directive".

[^mod-pruning]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#graph-pruning), section
    "Module graph pruning".

[^npm-lock]:
    npm, [_npm-install_](https://docs.npmjs.com/cli/v12/commands/npm-install),
    section "How npm install uses package-lock.json", npm 12 documentation.

[^npm-folders]:
    npm, [_folders_](https://docs.npmjs.com/cli/v12/configuring-npm/folders),
    npm 12 documentation.

[^supply]:
    Filippo Valsorda,
    [_How Go Mitigates Supply Chain Attacks_](https://go.dev/blog/supply-chain),
    The Go Blog, 2022.

[^pip]:
    pip developers,
    [_Dependency Resolution_](https://pip.pypa.io/en/stable/topics/dependency-resolution/),
    pip documentation, read in December 2026.

[^mod-exclude]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-mod-file-exclude),
    section "exclude directive".

[^mod-replace]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-mod-file-replace),
    section "replace directive".

[^mod-install]:
    The Go Authors, [_Go Modules Reference_](https://go.dev/ref/mod#go-install),
    section "go install".

[^mod-retract]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-mod-file-retract),
    section "retract directive".

[^go125]:
    The Go Authors, [_Go 1.25 Release Notes_](https://go.dev/doc/go1.25),
    section "Go command", 2025.

[^go121]:
    The Go Authors, [_Go 1.21 Release Notes_](https://go.dev/doc/go1.21),
    section "Changes to the language" and "Tools", 2023.

[^toolchain]:
    The Go Authors, [_Go Toolchains_](https://go.dev/doc/toolchain), go.dev.

[^init]:
    Go issue tracker,
    [_cmd/go: change go mod init default go directive back to 1.N_](https://github.com/golang/go/issues/77653),
    issue 77653, and its
    [backport to Go 1.26.1](https://github.com/golang/go/issues/77860), 2026.

[^go127]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    sections "GODEBUG", "go test", and "go mod tidy", 2026.

[^docker]:
    Docker Library,
    [_Dockerfile template of the golang image_](https://github.com/docker-library/golang/blob/master/Dockerfile-linux.template),
    GitHub, read in December 2026.

[^setup-go]:
    GitHub,
    [_setup-go, main.ts_](https://github.com/actions/setup-go/blob/main/src/main.ts),
    function `setGoToolchain`, read in December 2026.

[^godebug]:
    The Go Authors,
    [_Go, Backwards Compatibility, and GODEBUG_](https://go.dev/doc/godebug),
    go.dev.

[^mod-sum]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-sum-files), section
    "go.sum files".

[^mod-sumdb]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#checksum-database), section
    "Checksum database".

[^mirror]:
    Katie Hockman,
    [_Module Mirror and Checksum Database Launched_](https://go.dev/blog/module-mirror-launch),
    The Go Blog, 2019.

[^mod-auth]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#authenticating), section
    "Authenticating modules".

[^mod-queries]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#version-queries), section
    "Version queries".

[^mod-get]:
    The Go Authors, [_Go Modules Reference_](https://go.dev/ref/mod#go-get),
    section "go get".

[^mod-tidy]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-mod-tidy), section "go
    mod tidy".

[^mod-verify]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#go-mod-verify), section "go
    mod verify".

[^go120]:
    The Go Authors, [_Go 1.20 Release Notes_](https://go.dev/doc/go1.20),
    section "Go command", 2023.

[^mod-vendor]:
    The Go Authors, [_Go Modules Reference_](https://go.dev/ref/mod#vendoring),
    section "Vendoring".

[^mod-cache]:
    The Go Authors,
    [_Go Modules Reference_](https://go.dev/ref/mod#module-cache), section
    "Module cache".

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.

## Further reading

- Russ Cox's article on version selection, cited above. It has more graphs, and
  it argues with other package managers by name.
- The Go Authors, [_Go Modules Reference_](https://go.dev/ref/mod). Dry,
  complete, and better than any answer you'll find by searching for an error
  message.
- Russ Cox,
  [_Backward Compatibility, Go 1.21, and Go 2_](https://go.dev/blog/compat), The
  Go Blog, 2023. Why a new compiler keeps the behavior of your `go` line, and
  why there won't be a Go 2 that breaks your programs.
