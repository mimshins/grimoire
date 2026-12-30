---
title: Annotated files
summary:
  The files around the code of a Go project, whole and ready to copy, with the
  reason for each line that has one and what to change first.
type: appendix
status: reviewed
tags: [go, tooling, ci, deployment]
last-verified: 2026-12-30
chapter: E
---

# Annotated files

## Before you copy anything

Nobody writes a `.goreleaser.yaml` from memory. You take the one from your last
project, and with it a line about a server that was switched off two years ago.
So here are ours, whole, with a note wherever a line has a reason. When you
understand a line, you're allowed to delete it.

They come from the book's own code, except for two that say so: the `.gitignore`
and the workflow for GitHub. Where they contain our names, you need yours:

| File                | Where it goes              | Change before you use it                         | Argued in                                                            |
| ------------------- | -------------------------- | ------------------------------------------------ | -------------------------------------------------------------------- |
| `go.mod`            | The root of the module     | Don't copy it. Let `go mod init` write yours     | [11](./modules-and-versions.md), [12](./living-with-dependencies.md) |
| `go.work`           | Above the modules          | The directories, and drop the `replace`          | [12](./living-with-dependencies.md)                                  |
| `.gitignore`        | The root of the repository | Nothing                                          | [12](./living-with-dependencies.md), [14](./releasing-programs.md)   |
| `.golangci.yml`     | Beside `go.mod`            | `example.com`, and the module names in the walls | [7](./packages-and-layout.md), [24](./architecture.md)               |
| `check.sh`          | Beside `go.mod`            | Remove `cd dispatch`                             | [29](./building-shipping-running.md)                                 |
| `check.yml`         | `.github/workflows/`       | The database, or remove it                       | [29](./building-shipping-running.md)                                 |
| `.goreleaser.yaml`  | The root of the repository | Name, path, server, owner                        | [14](./releasing-programs.md)                                        |
| `Dockerfile`        | The root of the repository | The paths of the programs, and the digests       | [29](./building-shipping-running.md)                                 |
| `dispatchd.service` | `/etc/systemd/system/`     | Every `dispatch`, and both sizes of memory       | [29](./building-shipping-running.md)                                 |
| `compose.yaml`      | The root of the repository | User, password, and database                     | [18](./databases.md)                                                 |

The Go version stands in four of them. When you raise the `go` line in `go.mod`,
raise it in `go.work` and `.goreleaser.yaml` too, and change both the tag and
the digest in the `Dockerfile`. If you forget one, you'll hear about it, because
the older Go refuses the module. The official Go image forbids the upgrade on
purpose.[^go-image] This is what we got from a forgotten `go.work`:

```text
go: module . listed in go.work file requires go >= 1.27.6, but go.work
lists go 1.27.5; to download and use go 1.27.6:
	go work use
```

## go.mod, for a program

This is the file you shouldn't copy. Let the `go` command write yours:

```sh
go mod init github.com/you/service
go get -tool golang.org/x/vuln/cmd/govulncheck@v1.11.0
go mod tidy
```

[Ours](./code/dispatch/go.mod) shows what becomes of it in four months:

```gomod
module example.com/dispatch

go 1.27.5

require (
	example.com/money/v2 v2.0.0
	github.com/google/go-cmp v0.7.0
	github.com/jackc/pgx/v5 v5.14.1
	go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp v0.73.0
	go.opentelemetry.io/otel v1.48.0
	go.opentelemetry.io/otel/exporters/stdout/stdoutmetric v1.48.0
	go.opentelemetry.io/otel/exporters/stdout/stdouttrace v1.48.0
	go.opentelemetry.io/otel/metric v1.48.0
	go.opentelemetry.io/otel/sdk v1.48.0
	go.opentelemetry.io/otel/sdk/metric v1.48.0
	go.opentelemetry.io/otel/trace v1.48.0
	golang.org/x/crypto v0.62.0
)

require (
	github.com/BurntSushi/toml v1.4.1-0.20240526193622-a339e1f7089c // indirect
	github.com/cespare/xxhash/v2 v2.3.0 // indirect
	github.com/felixge/httpsnoop v1.1.0 // indirect
	github.com/go-logr/logr v1.4.4 // indirect
	github.com/go-logr/stdr v1.2.2 // indirect
	github.com/google/uuid v1.6.0 // indirect
	github.com/jackc/pgpassfile v1.0.0 // indirect
	github.com/jackc/pgservicefile v0.0.0-20240606120523-5a60cdf6a761 // indirect
	github.com/jackc/puddle/v2 v2.2.4 // indirect
	go.opentelemetry.io/auto/sdk v1.2.2 // indirect
	go.opentelemetry.io/otel/log v1.48.0 // indirect
	golang.org/x/exp/typeparams v0.0.0-20231108232855-2478ac86f678 // indirect
	golang.org/x/mod v0.44.0 // indirect
	golang.org/x/sync v0.25.0 // indirect
	golang.org/x/sys v0.51.0 // indirect
	golang.org/x/telemetry v0.0.0-20261209163622-71384a4e5764 // indirect
	golang.org/x/text v0.45.0 // indirect
	golang.org/x/tools v0.54.0 // indirect
	golang.org/x/vuln v1.11.0 // indirect
	honnef.co/go/tools v0.8.2 // indirect
)

tool (
	golang.org/x/vuln/cmd/govulncheck
	honnef.co/go/tools/cmd/staticcheck
)
```

`go 1.27.5` is a minimum, down to the patch release. That's right for a program,
since nobody imports it, and it's why there is no `toolchain` line
([chapter 11](./modules-and-versions.md)).

The first `require` block is what our code imports, and somebody can defend each
line of it ([appendix D](./library-matrix.md)). The second came along. Seven of
its twenty lines are there because of the two tools at the bottom, as you can
see by comparing it with [the file from December](./code/dispatch-flat/go.mod).
[Chapter 12](./living-with-dependencies.md) explains why a service can live with
that.

The `tool` block makes `go tool govulncheck` work in `check.sh` below, in the
same version for everybody. golangci-lint is missing on purpose, because its
authors want you to use the released binary.

What you won't find is a `replace`. December's file has one, for `money` in the
directory next door, and `go install` refused the program because of it
([chapter 14](./releasing-programs.md)). Commit `go.sum` along with `go.mod`,
always.

## go.mod, for a library

Everyone who imports a library gets its minimum versions too, so keep its file
as short as you can. This is all of [`money/v2`](./code/money/v2/go.mod):

```gomod
module example.com/money/v2

go 1.27.0
```

From the second major version on, the path ends in `/v2` or higher. The `go`
line is a minimum for your users as well, and ours is higher than it has to be.
In a public library, name the older of the two Go releases that still get fixes,
and test with both ([chapter 13](./publishing-a-library.md)). Tools go into
[a module of their own](./code/lessons/deps/library/tools/go.mod).

## go.work

```gomod
go 1.27.5

use (
	./dispatch
	./lessons
	./libs
	./modproxy
	./money
	./money/v2
)

// money/v2 is not published yet. dispatch/go.mod requires it by version, and
// the go command would go looking for that version without this line.
replace example.com/money/v2 v2.0.0 => ./money/v2
```

With [this file](./code/go.work), a change in `money` reaches Dispatch without a
release in between. `go work init` and `go work use` write the `use` block for
you. The `replace` is there because `money/v2` was never published. We took the
line out, and Dispatch stopped building: Go asked `example.com` for v2.0.0 and
got a 404. If your modules have real releases, you don't need it.

As a rule, don't commit a `go.work`. It describes the checkouts on your disk.
The Modules Reference has two objections: it can override one that a colleague
keeps in a directory above, and CI may test other versions than your users get.
It makes an exception for modules that are developed only with each
other.[^work] The book's code is such a case. If yours is too, commit
`go.work.sum` as well, and take both names out of the next file.

## .gitignore

The book's code sits in a larger repository and has no file of its own. We'd
start with this one, and we checked each line of it with `git check-ignore`:

```text
/dist/
go.work
go.work.sum
.env*
!.env.example
*.out
*.pprof
*.test
```

GoReleaser writes to `/dist/`. If Git sees that directory, Go counts it as a
change, and your release calls itself `v1.0.1+dirty`
([chapter 14](./releasing-programs.md)). The slash in front limits the line to
the root, so a `web/dist` that you embed isn't lost by accident.

A `.env` holds a password sooner or later. Commit an example without one. The
last three lines are for what an afternoon of testing leaves behind. The test
binary surprises people: run `go test -cpuprofile cpu.out` in `money`, and next
to `cpu.out` you'll find `money.test`.

Some files look like leftovers and aren't. Commit `default.pgo`, because the
build reads it ([chapter 27](./profiling-and-performance.md)). Commit what the
fuzzer writes to `testdata/fuzz`, together with the repair
([chapter 22](./fuzzing-benchmarks-synctest.md)).

## .golangci.yml, to start with

This one is in `code/lessons/layout`, for golangci-lint 2.16.0:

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

- **`version: "2"`** is the format of the file, and it needs the quotes.
- **`encoding/json$`** ends in a dollar sign, which makes it an exact match.
  Without it the rule is a prefix,[^glref] and it forbids the very package that
  it recommends. Before Go 1.27, delete `depguard` and its settings.
- **`local-prefixes`** is the line you must change. Put the beginning of your
  module path there, and your own imports get a group of their own.
- **`issues`** turns off three limits. By default you see at most 50 findings
  per linter, three with the same text, and one for each line of code.[^glref]

We left out `gosec`, which [chapter 25](./security.md) wants in CI. It's one
more line under `enable`, and it raises false alarms. We also left out the
preset `std-error-handling`. It would hide an ignored error from `Flush`, and
that's how you get half a file and no message
([chapter 7](./packages-and-layout.md)).

## .golangci.yml, with walls

Dispatch's own file, in `code/dispatch`, spends most of its lines on one linter.
The rules say which package may import which, and they are the architecture of
[chapter 24](./architecture.md):

```yaml
# golangci-lint v2. The depguard rules are the architecture: a module's core
# knows no database and no HTTP, and no module knows another.
version: "2"

run:
  build-tags:
    - integration

linters:
  enable:
    - bodyclose
    - depguard
    - errorlint
    - gochecknoglobals
    - gochecknoinits
    - noctx
  settings:
    depguard:
      rules:
        # A module is internal/<name>. Its top directory is the domain and use
        # cases; adapters are in the directories below.
        core:
          list-mode: lax
          files:
            - "**/internal/{access,shifts,offers,tracking,payouts}/*.go"
            - "!**/internal/*/{postgres,memory,httpapi,*test}/*.go"
            - "!$test"
          deny:
            - pkg: database/sql
              desc: the core declares a port; a postgres adapter implements it
            - pkg: github.com/jackc/pgx
              desc: the core declares a port; a postgres adapter implements it
            - pkg: net/http
              desc: HTTP belongs in the module's httpapi adapter
            - pkg: example.com/dispatch/internal/platform
              desc: plumbing is for adapters
            - pkg: example.com/dispatch/internal/config
              desc: the core takes what it needs through Deps
        access:
          files: ["**/internal/access/**"]
          deny:
            - &shifts
              pkg: example.com/dispatch/internal/shifts
              desc: modules meet in internal/app
            - &offers
              pkg: example.com/dispatch/internal/offers
              desc: modules meet in internal/app
            - &tracking
              pkg: example.com/dispatch/internal/tracking
              desc: modules meet in internal/app
            - &payouts
              pkg: example.com/dispatch/internal/payouts
              desc: modules meet in internal/app
        shifts:
          files: ["**/internal/shifts/**"]
          deny:
            - &access
              pkg: example.com/dispatch/internal/access
              desc: modules meet in internal/app
            - *offers
            - *tracking
            - *payouts
        offers:
          files: ["**/internal/offers/**"]
          deny: [*access, *shifts, *tracking, *payouts]
        tracking:
          files: ["**/internal/tracking/**"]
          deny: [*access, *shifts, *offers, *payouts]
        payouts:
          files: ["**/internal/payouts/**"]
          deny: [*access, *shifts, *offers, *tracking]
  exclusions:
    presets:
      - std-error-handling
    rules:
      # Test requests against a test server need no context of their own.
      - path: _test\.go
        linters: [noctx]

formatters:
  enable:
    - gofmt
    - goimports
```

Start with `build-tags`. It lets the linter see the tests that need Postgres.
Without it, files that begin with `//go:build integration` are skipped, and
nothing tells you.

The rule `core` is for the files directly in a module's directory, and the lines
with `!` take the adapters and the tests out again. `pkg` is a prefix, so
`github.com/jackc/pgx` covers v5 and all of its packages. `&shifts` gives an
entry a name and `*shifts` repeats it. That's plain YAML, and it saves us
fifteen copies. The `desc` is what a person reads on a Friday afternoon when the
build is red, so say where the code belongs.

To use this, put the `depguard` rules into the first file. Replace the five
names and `example.com/dispatch`, and then break each rule once to see it fail.
A glob with a typing mistake matches nothing and stays green for years.

The rest of this file is more lenient than the first one, and it does use the
preset. We ran [chapter 7](./packages-and-layout.md)'s file over Dispatch and
got 29 findings. In 13 of them nobody checks the error of a print or of closing
a response. Another 13 are about how imports are grouped. We'd still start a new
project with the strict one, because 29 findings are much less work when they
arrive one at a time.

## check.sh

[This script](./code/lessons/shipping/check.sh) is the pipeline up to the build.
It runs on a laptop and in CI, so there's one list of checks to maintain
([chapter 29](./building-shipping-running.md)):

```sh
#!/bin/sh
# Everything that must pass before Dispatch is built for production. Run it from
# code/, with DATABASE_URL naming a database that the tests may write to.
set -eu
cd dispatch

echo "== format"
unformatted=$(gofmt -l .)
test -z "$unformatted" || { echo "$unformatted"; exit 1; }

echo "== vet and lint"
go vet ./...
golangci-lint run ./...

echo "== unit tests"
env -u DATABASE_URL go test -race ./...

echo "== tests with Postgres"
go test -race -tags integration ./...

echo "== known vulnerabilities"
go tool govulncheck ./...
```

In your project, remove `cd dispatch` and run it from the directory with
`go.mod`. It needs golangci-lint on the `PATH`, the `tool` line for govulncheck,
and a C compiler on Linux for `-race`.

`set -eu` stops at the first command that fails, and at a variable that nobody
set. `gofmt -l` reports success whatever it finds, so the script looks at what
it printed.

`env -u DATABASE_URL` takes the database away from the unit tests. If one of
them needs it after all, you find out here. The next run has the tag and the
database. Our integration tests fail without `DATABASE_URL` instead of skipping,
so a pipeline that has lost its database can't pass.

One check is missing. Chapters 11 and 12 want `go mod tidy -diff` in the
pipeline. In the book's code it can't work, because it ignores the workspace and
looks for `money/v2` on the internet. Yours has no such excuse, so add this
before the vet:

```sh
echo "== go.mod"
go mod tidy -diff
```

## A workflow for GitHub

This file isn't in the code directory. We checked it with actionlint 1.7.12 and
against GitHub's documentation, but GitHub has never run it. Save it as
`.github/workflows/check.yml`:

```yaml
name: check

on:
  pull_request:
  push:
    branches: [main]
  schedule:
    - cron: "17 3 * * *"

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    services:
      postgres:
        image: postgres:18
        env:
          POSTGRES_USER: dispatch
          POSTGRES_PASSWORD: dispatch
          POSTGRES_DB: dispatch
        ports:
          - "5432:5432"
        options: >-
          --health-cmd "pg_isready -h 127.0.0.1 -U dispatch"
          --health-interval=1s --health-retries=30
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-go@d8cbb8045d7f43706b9177cceb36c1f91a6644d5 # v7.1.0
        with:
          go-version-file: go.mod
          cache-dependency-path: go.sum
      - uses: golangci/golangci-lint-action@7ea8a6a1a5d2fe712d3dd4b2c555144a110eb5b6 # v10.0.0
        with:
          version: v2.16.0
          install-only: true
      - run: sh check.sh
        env:
          DATABASE_URL: postgres://dispatch:dispatch@127.0.0.1:5432/dispatch
```

It prepares a machine and calls `check.sh`. Keep it that small, and you can move
to another service in an afternoon.

`permissions` cuts the job's token down to reading the code, since whatever you
don't list is set to `none`.[^gh-syntax] The job uses no secrets either, as it
runs code that nobody has reviewed. Put deployment, and its keys, into a
workflow of its own.

The long numbers after `@` are commits, because a tag can be moved. GitHub now
prefers a lockfile for actions, and recommends commits to repositories that
can't use one.[^gh-secure] These three were the newest releases on 30 December
2026.[^actions] `go-version-file` takes the version from `go.mod`, and the
action sets `GOTOOLCHAIN=local`, so no other Go is downloaded later.[^setup-go]
`install-only` fetches the released golangci-lint and leaves running it to the
script.[^gl-action]

If you have no database, remove `services`, the `DATABASE_URL`, and the
integration line of the script.

The `schedule` is for the vulnerability check, whose answer changes while your
code doesn't. GitHub runs it on the latest commit of the default branch, and
advises against the start of the hour, when everybody's jobs run.[^gh-events] If
something older is in production, check that out in a job of its own.
`timeout-minutes` is there because the default is six hours.[^gh-syntax]

For a release job, add `fetch-depth: 0` to the checkout. Otherwise Go may not
find your tag ([chapter 14](./releasing-programs.md)).

## .goreleaser.yaml

In the book it's
[`goreleaser.yaml`](./code/lessons/release/lab/goreleaser.yaml), without the
dot, because a script copies it into place. It releases `dispatchctl` for three
systems, with GoReleaser 2.20.7:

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

Change `project_name`, `main`, both paths in `hooks`, and the `owner` and `name`
at the end. `CHANGELOG.md` has to exist, or you remove its entry. Then go
through the rest:

- **`-X main.server=…`** sets a variable that only our program has. Remove it
  and keep `-s -w`. Without any `ldflags`, GoReleaser stamps the time of the
  build into the program,[^gr-go] and no two builds are the same again.
- **`GOTOOLCHAIN`** pins the compiler, because the `go` line only sets a
  minimum.
- **`timetzdata`** puts the time zones into the program, for Windows laptops
  that have none.
- **`builds_info` and `info`** keep your login name out of the archives.
- **`sboms`** needs a program called syft, and **`signs`** needs `RELEASE_KEY`,
  the path of a private SSH key. Without them, delete both blocks. The checksums
  still find a broken download, and they no longer prove who made it.

To publish, GoReleaser wants a token in `GITHUB_TOKEN`.[^gr-github] Try
`goreleaser check` first, and then `goreleaser release --snapshot --clean`,
which uploads nothing. There's no container image in here, because servers get
theirs from the next file. The Homebrew part and cosign are in
[chapter 14](./releasing-programs.md), for the day when strangers download your
program.

## Dockerfile and .dockerignore

[Chapter 29](./building-shipping-running.md) prints a short version. This is
[the whole one](./code/lessons/shipping/Dockerfile):

```dockerfile
FROM --platform=$BUILDPLATFORM golang:1.27.5@sha256:3e9fdd830830e9c6005d172aefd8a14aa1fd193c9975c6cb244b7810173f6d1a AS build
WORKDIR /src
COPY . .
ARG TARGETOS TARGETARCH
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -o /out/ \
    ./dispatch/cmd/dispatchd ./dispatch/cmd/dispatch-worker

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5
COPY --from=build /out/ /
ENV DISPATCH_ADDR=:8080
EXPOSE 8080
ENTRYPOINT ["/dispatchd"]
```

We build it from `code/`, where the workspace is. In a repository with a single
module, the last line of the first stage becomes
`./cmd/dispatchd ./cmd/dispatch-worker`, with your names. Both programs are in
the image, and the worker starts with `--entrypoint /dispatch-worker`.

The digests decide which images you get, wherever the tags point by
now.[^docker-pin] Each names a list with an image for every processor, so the
file works on an Apple laptop and on an Intel server. They were current on 30
December 2026, and yours should be newer. `--platform=$BUILDPLATFORM` runs the
compiler on the machine you have, and `TARGETOS` and `TARGETARCH` say what to
build for. No processor has to be emulated.[^docker-platform]

Many Dockerfiles copy `go.mod` first and run `go mod download`, to save the next
build some work. The two cache mounts do that here, and they keep compiled
packages too.[^docker-cache]

`EXPOSE` opens nothing. It's a note to whoever runs the image.[^docker-file]
`DISPATCH_ADDR` is the line that counts, because our server listens on
`127.0.0.1` unless you tell it otherwise.

There's no `-s -w`, since a few megabytes don't matter on a server and a
debugger might. There's no `HEALTHCHECK` either. It would need a program in the
image that can ask, and the proxy asks already.

The [ignore file](./code/lessons/shipping/Dockerfile.dockerignore) has two
lines:

```text
.git
**/.env*
```

Call yours `.dockerignore` and put it at the root of the build. Ours has the
longer name because Docker looks for that one beside a Dockerfile that lives
somewhere else.[^docker-context] Leaving out `.git` keeps your history out of
the build, and then Go can't stamp the version. Tag the image with the commit,
or pass the version in as [chapter 14](./releasing-programs.md) does.

## The systemd unit

For a Linux server without containers,
[`dispatchd.service`](./code/lessons/shipping/dispatchd.service) takes the place
of the image. It passed `systemd-analyze verify` under systemd 257, and we
haven't installed it anywhere:

```ini
[Unit]
Description=Dispatch API
Wants=network-online.target
After=network-online.target

[Service]
Type=exec
ExecStart=/opt/dispatch/current/dispatchd
EnvironmentFile=/etc/dispatch/dispatchd.env
DynamicUser=yes
Restart=on-failure
RestartSec=2s
TimeoutStopSec=30s
MemoryMax=256M
Environment=GOMEMLIMIT=230MiB

[Install]
WantedBy=multi-user.target
```

`Type=exec` makes `systemctl start` fail when the program can't be started, for
example because the file is missing.[^sd-service] `current` is a link to the
directory of the live release. To deploy or to go back, move the link and
restart.

The environment file holds `DATABASE_URL`, `DISPATCH_STAFF_TOKEN`, and
`DISPATCH_PUBLIC_URL`, one `NAME=value` on each line. Let root own it, with mode
`0600`. The systemd manual says that environment variables aren't suitable for
secrets, and offers `LoadCredential` instead.[^sd-exec] Use that in a program
that can read a secret from a file. Dispatch can't yet, and
[chapter 25](./security.md) says why we live with it.

`DynamicUser` creates a user when the service starts and removes it afterwards.
It also makes most of the disk read-only and gives the service a private
`/tmp`.[^sd-exec] A program that keeps files needs `StateDirectory` as well.

The two seconds in `RestartSec` are easy to dismiss. The default is a tenth of a
second,[^sd-service] and systemd gives up on a unit after five starts in ten
seconds.[^sd-limit] With the default, a database that is away for a moment can
leave you with a service that stays down.

`TimeoutStopSec` has to be longer than all the timeouts inside the program
together, and ours make about twenty seconds. `MemoryMax` is the wall, and
`GOMEMLIMIT` tells the garbage collector to work harder at 90 percent of it. The
manual would rather have `MemoryHigh` as the main control, with `MemoryMax`
behind it.[^sd-memory] We leave `MemoryHigh` out, because Go already slows
itself down before the wall. Change both numbers together.

There's no `DISPATCH_ADDR`, so the server listens on `127.0.0.1:8080`, for a
proxy on the same machine. If yours is on another one, set the address in the
environment file. For the worker, copy the unit and change the description and
`ExecStart`.

## compose.yaml

[This one](./code/compose.yaml) is for your laptop, and it has no other
ambition:

```yaml
# A Postgres for Dispatch on this machine only.
#
#   PG_PORT=5433 docker compose up -d --wait
services:
  postgres:
    image: postgres:18
    environment:
      POSTGRES_USER: dispatch
      POSTGRES_PASSWORD: dispatch
      POSTGRES_DB: dispatch
    ports:
      - "127.0.0.1:${PG_PORT:-5432}:5432"
    volumes:
      - pgdata:/var/lib/postgresql
    healthcheck:
      # -h makes the check wait for the real server, not the one that runs
      # while the data directory is being created.
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "dispatch"]
      interval: 1s
      retries: 30

volumes:
  pgdata:
```

Keep the `127.0.0.1` in front of the port. Without it, Docker publishes the port
to the outside world,[^docker-port] with a password that is printed in a book.
If your 5432 is taken, set `PG_PORT`, for example in a file called `.env` beside
this one, which Compose reads by itself.[^compose-env]

The volume belongs at `/var/lib/postgresql` for Postgres 18 and later. Up to 17
it has to be `/var/lib/postgresql/data`, and with the shorter path your data
doesn't survive a new container.[^postgres] The three variables count only while
the volume is empty.[^postgres] To change the password, delete everything with
`docker compose down -v` and start again.

Dispatch itself isn't in here. You'll restart it forty times a day, and
`go run ./cmd/dispatchd` is quicker than a new image. Don't take this file to
production, where the password would be the least of its problems. Nobody makes
backups of `pgdata`.

## Sources

[^go-image]:
    Docker Library,
    [Dockerfile of `golang:1.27`](https://github.com/docker-library/golang/blob/master/1.27/trixie/Dockerfile),
    variable `GOTOOLCHAIN`, read on 30 December 2026.

[^work]:
    The Go Authors, [_Go Modules Reference_](https://go.dev/ref/mod#workspaces),
    section "Workspaces", go.dev, read on 30 December 2026.

[^glref]:
    golangci-lint,
    [`.golangci.reference.yml`](https://github.com/golangci/golangci-lint/blob/v2.16.0/.golangci.reference.yml),
    v2.16.0, 2026.

[^gh-syntax]:
    GitHub,
    [_Workflow syntax for GitHub Actions_](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax),
    GitHub Docs, read on 30 December 2026.

[^gh-secure]:
    GitHub,
    [_Secure use reference_](https://docs.github.com/en/actions/reference/security/secure-use),
    GitHub Docs, read on 30 December 2026.

[^gh-events]:
    GitHub,
    [_Events that trigger workflows_](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule),
    section "schedule", GitHub Docs, read on 30 December 2026.

[^actions]:
    The releases of
    [actions/checkout](https://github.com/actions/checkout/releases/tag/v7.0.1),
    [actions/setup-go](https://github.com/actions/setup-go/releases/tag/v7.1.0),
    and
    [golangci-lint-action](https://github.com/golangci/golangci-lint-action/releases/tag/v10.0.0),
    read on 30 December 2026.

[^setup-go]:
    GitHub,
    [`src/main.ts`](https://github.com/actions/setup-go/blob/v7.1.0/src/main.ts),
    function `setGoToolchain`, and
    [README](https://github.com/actions/setup-go/blob/v7.1.0/README.md),
    actions/setup-go v7.1.0, 2026.

[^gl-action]:
    golangci-lint,
    [_golangci-lint-action_](https://github.com/golangci/golangci-lint-action/blob/v10.0.0/README.md),
    README of v10.0.0, 2026.

[^gr-go]:
    GoReleaser,
    [_Go_](https://goreleaser.com/customization/builds/builders/go/),
    documentation of the Go builder, read on 30 December 2026.

[^gr-github]:
    GoReleaser,
    [_GitHub_](https://goreleaser.com/customization/publish/scm/github/),
    section "API Token", read on 30 December 2026.

[^docker-pin]:
    Docker,
    [_Building best practices_](https://docs.docker.com/build/building/best-practices/#pin-base-image-versions),
    section "Pin base image versions", Docker Docs, read on 30 December 2026.

[^docker-platform]:
    Docker,
    [_Multi-platform builds_](https://docs.docker.com/build/building/multi-platform/),
    section on cross-compilation, Docker Docs, read on 30 December 2026.

[^docker-cache]:
    Docker,
    [_Optimize cache usage in builds_](https://docs.docker.com/build/cache/optimize/),
    section "Use cache mounts", Docker Docs, read on 30 December 2026.

[^docker-file]:
    Docker,
    [_Dockerfile reference_](https://docs.docker.com/reference/dockerfile/#expose),
    section "EXPOSE", Docker Docs, read on 30 December 2026.

[^docker-context]:
    Docker,
    [_Build context_](https://docs.docker.com/build/concepts/context/#dockerignore-files),
    section ".dockerignore files", Docker Docs, read on 30 December 2026.

[^docker-port]:
    Docker,
    [_Port publishing and mapping_](https://docs.docker.com/engine/network/port-publishing/),
    Docker Docs, read on 30 December 2026.

[^compose-env]:
    Docker,
    [_Set, use, and manage variables in a Compose file with interpolation_](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/),
    Docker Docs, read on 30 December 2026.

[^postgres]:
    Docker Library,
    [_postgres_](https://github.com/docker-library/docs/blob/master/postgres/README.md),
    description of the official image, read on 30 December 2026.

[^sd-service]:
    The systemd project,
    [_systemd.service_](https://github.com/systemd/systemd/blob/v257/man/systemd.service.xml),
    manual page of version 257, settings `Type=` and `RestartSec=`.

[^sd-exec]:
    The systemd project,
    [_systemd.exec_](https://github.com/systemd/systemd/blob/v257/man/systemd.exec.xml),
    manual page of version 257, settings `Environment=`, `EnvironmentFile=`, and
    `DynamicUser=`.

[^sd-limit]:
    The systemd project,
    [_systemd-system.conf_](https://github.com/systemd/systemd/blob/v257/man/systemd-system.conf.xml),
    manual page of version 257, settings `DefaultStartLimitIntervalSec=` and
    `DefaultStartLimitBurst=`.

[^sd-memory]:
    The systemd project,
    [_systemd.resource-control_](https://github.com/systemd/systemd/blob/v257/man/systemd.resource-control.xml),
    manual page of version 257, setting `MemoryMax=`.
