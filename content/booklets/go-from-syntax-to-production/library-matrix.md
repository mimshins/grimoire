---
title: Library decision matrix
summary:
  For each need, how far the standard library takes you, the sign that it has
  stopped being enough, and the library we'd take then.
type: appendix
status: reviewed
tags: [go, dependencies, libraries]
last-verified: 2026-12-30
chapter: D
---

# Library decision matrix

Find your need in the left column, and read to the right until you can stop.
Most of the time that's the second column. If the sign in the third one isn't
something that happened to you this month, you don't need the fourth.

The verdicts belong to the chapters, and the last column says which one argues
for it. Under each table are the facts about the libraries, for the day when you
have to defend one of them in a review.

Three rows carry a star. Their chapters stop at the problem and name no library,
so the pick is ours, and we made it from the documentation.

## How to read the facts

We looked all of this up on **30 December 2026**. Versions and dates are from
the Go module proxy,[^proxy] and upkeep and licenses from each project's
repository.[^repos] A version is out of date the week after you print it. The
rest ages more slowly.

- **Upkeep** is "active" if somebody committed to the project in the last three
  months of 2026. Otherwise you get the month of the last commit. An old date
  isn't always bad news. A library that compares two values can be finished. One
  that parses what strangers send can't.
- **Modules** are two numbers. For "6 of 15", we imported the library into an
  empty program, and `go list -m all` showed 15 modules. Six of them put code
  into the build. The library itself counts in both. You ship the first number.
  The second one can still raise your versions, as
  [chapter 12](./living-with-dependencies.md) shows. We counted on macOS. A
  build for Linux changes three first numbers: client_golang has 9,
  testcontainers-go 42, and modernc.org/sqlite 8.
- **Go** is the `go` line of the library, the oldest version it accepts. Since
  Go 1.21 an older one refuses, or fetches a newer Go first.[^toolchain]

One more thing about licenses. Nearly all of these are MIT, BSD, Apache, or ISC,
which mostly ask you to pass on their text. go-retryablehttp and golang-lru are
under the MPL, which also wants the source of their own files passed on, with
your changes. For anything beyond that, ask somebody who is paid to know.

## HTTP

| You need                    | Start with                                   | It's enough until                                       | Then take                                                 | Chapter                             |
| --------------------------- | -------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------- |
| Routes with methods and IDs | `net/http`                                   | Several groups of routes each have their own middleware | **chi**. The handlers stay as they are                    | [17](./http-servers-and-clients.md) |
| A whole framework           | `net/http`, and a handler type with an error | The team wants one, and will keep to it                 | **Echo**. Leave Gin where it runs. Don't start with Fiber | [17](./http-servers-and-clients.md) |
| A page that updates itself  | Server-sent events, with `net/http`          | The other side has a lot to say too                     | **coder/websocket**. Leave gorilla where it works         | [17](./http-servers-and-clients.md) |

| Library and version                                                         | Released, upkeep                  | License      | Modules  | Go   |
| --------------------------------------------------------------------------- | --------------------------------- | ------------ | -------- | ---- |
| [chi](https://pkg.go.dev/github.com/go-chi/chi/v5) v5.5.0                   | 14 Oct 2026, active               | MIT          | 1 of 1   | 1.24 |
| [Echo](https://pkg.go.dev/github.com/labstack/echo/v5) v5.5.0               | 12 Dec 2026, active               | MIT          | 1 of 8   | 1.25 |
| [Gin](https://pkg.go.dev/github.com/gin-gonic/gin) v1.13.0                  | 26 Dec 2026, active               | MIT          | 19 of 56 | 1.26 |
| [Fiber](https://pkg.go.dev/github.com/gofiber/fiber/v3) v3.8.0              | 14 Dec 2026, active               | MIT          | 16 of 25 | 1.26 |
| [coder/websocket](https://pkg.go.dev/github.com/coder/websocket) v1.8.17    | 18 Dec 2026, active               | ISC          | 1 of 1   | 1.26 |
| [gorilla/websocket](https://pkg.go.dev/github.com/gorilla/websocket) v1.5.3 | 14 Jun 2024, last commit Mar 2025 | BSD-2-Clause | 1 of 1   | 1.12 |

## JSON, text, IDs, and money

| You need                          | Start with                               | It's enough until                                     | Then take                                                            | Chapter                             |
| --------------------------------- | ---------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------- |
| To read and write JSON            | `encoding/json/v2`                       | It stays enough                                       | Nothing                                                              | [16](./json-and-encodings.md)       |
| Rules for what a request says     | A method that checks the values          | You have a few dozen types of request                 | **validator**. Its `required` refuses a tip of 0                     | [16](./json-and-encodings.md)       |
| Small messages between services   | JSON                                     | Many services in several languages talk a lot         | **protobuf**                                                         | [16](./json-and-encodings.md)       |
| An ID                             | `uuid` (Go 1.27)                         | You make IDs from a name, or read the time out of one | **google/uuid**                                                      | [12](./living-with-dependencies.md) |
| Text from strangers on a page     | `html/template`, which escapes it        | They must be able to send HTML                        | **bluemonday**, and raise `x/net` yourself                           | [12](./living-with-dependencies.md) |
| Money                             | An `int64` of cents that checks overflow | You show prices in many countries                     | **bojanz/currency**. go-money doesn't check, decimal has no currency | [13](./publishing-a-library.md)     |
| To cut a name without breaking it | `for range`, which goes by runes         | Flags, or a plain u with its two dots behind it       | **uniseg**, which goes by what a person sees \*                      | [2](./slices-maps-strings.md)       |

| Library and version                                                             | Released, upkeep                  | License      | Modules | Go       |
| ------------------------------------------------------------------------------- | --------------------------------- | ------------ | ------- | -------- |
| [validator](https://pkg.go.dev/github.com/go-playground/validator/v10) v10.30.6 | 29 Oct 2026, active               | MIT          | 8 of 18 | 1.26     |
| [protobuf](https://pkg.go.dev/google.golang.org/protobuf) v1.36.12              | 10 Aug 2026, active               | BSD-3-Clause | 1 of 3  | 1.23     |
| [google/uuid](https://pkg.go.dev/github.com/google/uuid) v1.6.0                 | 23 Jan 2024, last commit Nov 2024 | BSD-3-Clause | 1 of 1  | not said |
| [bluemonday](https://pkg.go.dev/github.com/microcosm-cc/bluemonday) v1.0.27     | 4 Jul 2024, last commit Apr 2025  | BSD-3-Clause | 4 of 8  | 1.19     |
| [bojanz/currency](https://pkg.go.dev/github.com/bojanz/currency) v1.5.1         | 14 Nov 2026, active               | MIT          | 2 of 3  | 1.24     |
| [go-money](https://pkg.go.dev/github.com/Rhymond/go-money) v1.0.15              | 30 Apr 2025, last commit Apr 2025 | MIT          | 1 of 1  | 1.13     |
| [shopspring/decimal](https://pkg.go.dev/github.com/shopspring/decimal) v1.6.0   | 18 Oct 2026, active               | MIT          | 1 of 1  | 1.10     |
| [uniseg](https://pkg.go.dev/github.com/rivo/uniseg) v0.4.7                      | 8 Feb 2024, active                | MIT          | 1 of 1  | 1.18     |

Moving an old program from `encoding/json` to v2 has a helper of its own,
`jsonsplit`. It has no tagged version, so we name it and don't recommend it.
[Chapter 16](./json-and-encodings.md) does the move without it.

## Databases

This is the group where the standard library gives up first. `database/sql` has
a pool and an interface, and no driver.

| You need              | Start with                                   | It's enough until                                                  | Then take                                                        | Chapter                                  |
| --------------------- | -------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- | ---------------------------------------- |
| Postgres              | `database/sql`, with the driver from pgx     | You know that it will only ever be Postgres                        | **pgx** directly, with its own pool                              | [18](./databases.md)                     |
| Less typing per query | Your own SQL, and a scan function            | The scan functions bore you                                        | **sqlc**, and give it a database to check against                | [18](./databases.md)                     |
| Migrations            | Numbered scripts in the binary, and 56 lines | You need `CREATE INDEX CONCURRENTLY`, or somebody edits an old one | **goose**, with its lock switched on. tern if it's only Postgres | [18](./databases.md)                     |
| SQLite                | Nothing. There's no driver in the box        | The first day                                                      | **modernc.org/sqlite**. go-sqlite3 needs cgo                     | [28](./reflection-codegen-unsafe-cgo.md) |

The others in the list have a place too. sqlx is a small step if you like
`database/sql` and want to stay there. GORM is fine for an admin tool with forty
plain tables, and we wouldn't let it near a payout. ent is for programs that
walk through relations all day. On Go 1.27.5 its generator stops until you
[raise `golang.org/x/tools`](./databases.md) in your own `go.mod`.

| Library and version                                                               | Released, upkeep                  | License      | Modules  | Go      |
| --------------------------------------------------------------------------------- | --------------------------------- | ------------ | -------- | ------- |
| [pgx](https://pkg.go.dev/github.com/jackc/pgx/v5) v5.14.1                         | 26 Dec 2026, active               | MIT          | 6 of 15  | 1.25    |
| [sqlc](https://pkg.go.dev/github.com/sqlc-dev/sqlc) v1.32.0                       | 23 Dec 2026, active               | MIT          | a tool   | 1.27    |
| [sqlx](https://pkg.go.dev/github.com/jmoiron/sqlx) v1.4.0                         | 15 Apr 2024, last commit May 2024 | MIT          | 1 of 5   | 1.10    |
| [GORM](https://pkg.go.dev/gorm.io/gorm) v1.31.2                                   | 22 Jun 2026, active               | MIT          | 4 of 9   | 1.18    |
| [ent](https://pkg.go.dev/entgo.io/ent) v0.14.6                                    | 17 Mar 2026, active               | Apache-2.0   | 2 of 50  | 1.24    |
| [goose](https://pkg.go.dev/github.com/pressly/goose/v3) v3.30.2                   | 25 Nov 2026, active               | MIT          | 4 of 93  | 1.26    |
| [tern](https://pkg.go.dev/github.com/jackc/tern/v2) v2.4.3                        | 23 Aug 2026, active               | MIT          | 16 of 41 | 1.25    |
| [golang-migrate](https://pkg.go.dev/github.com/golang-migrate/migrate/v4) v4.20.1 | 9 Sep 2026, active                | MIT          | 8 of 211 | 1.25.11 |
| [modernc.org/sqlite](https://pkg.go.dev/modernc.org/sqlite) v1.64.0               | 1 Dec 2026, active                | BSD-3-Clause | 10 of 25 | 1.26    |
| [go-sqlite3](https://pkg.go.dev/github.com/mattn/go-sqlite3) v1.14.55             | 13 Dec 2026, active               | MIT          | 1 of 1   | 1.21    |

sqlc runs on your machine and leaves nothing of itself behind. What it writes
still needs pgx or `database/sql`. We counted golang-migrate together with its
pgx driver, and ent with its SQL packages. GORM needs a driver on top.

## Commands and settings

| You need                     | Start with                                           | It's enough until                                             | Then take                                                                      | Chapter                            |
| ---------------------------- | ---------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------- |
| A command line               | `flag`, and a table of commands                      | The commands outgrow the table, or somebody wants the tab key | **cobra**. kong if you like a struct, urfave/cli if most is in the environment | [19](./command-line-and-config.md) |
| To know if a person is there | Nothing. The usual recipe is wrong about `/dev/null` | You print colors or ask "are you sure?"                       | **x/term**                                                                     | [19](./command-line-and-config.md) |
| Settings                     | `os.Getenv`, and about 75 lines                      | It bores you. At thirty settings it will                      | **caarlos0/env**, with a `Validate` of your own                                | [19](./command-line-and-config.md) |
| Settings from many places    | A flag beats the environment, which beats a file     | You really have files and layers                              | **koanf**. Not viper in a new program                                          | [19](./command-line-and-config.md) |
| A settings file              | JSON, with unknown names refused                     | People write it by hand and want comments                     | **BurntSushi/toml**. go.yaml.in/yaml if they live in YAML                      | [19](./command-line-and-config.md) |

| Library and version                                                     | Released, upkeep                  | License      | Modules  | Go   |
| ----------------------------------------------------------------------- | --------------------------------- | ------------ | -------- | ---- |
| [cobra](https://pkg.go.dev/github.com/spf13/cobra) v1.10.2              | 3 Dec 2025, active                | Apache-2.0   | 2 of 7   | 1.15 |
| [kong](https://pkg.go.dev/github.com/alecthomas/kong) v1.17.0           | 30 Oct 2026, active               | MIT          | 1 of 4   | 1.20 |
| [urfave/cli](https://pkg.go.dev/github.com/urfave/cli/v3) v3.17.1       | 27 Dec 2026, active               | MIT          | 1 of 3   | 1.26 |
| [x/term](https://pkg.go.dev/golang.org/x/term) v0.49.0                  | 9 Dec 2026, active                | BSD-3-Clause | 2 of 2   | 1.26 |
| [caarlos0/env](https://pkg.go.dev/github.com/caarlos0/env/v11) v11.4.2  | 2 Nov 2026, active                | MIT          | 1 of 1   | 1.26 |
| [koanf](https://pkg.go.dev/github.com/knadh/koanf/v2) v2.4.1            | 18 Oct 2026, active               | MIT          | 5 of 5   | 1.23 |
| [viper](https://pkg.go.dev/github.com/spf13/viper) v1.21.0              | 8 Sep 2025, active                | MIT          | 13 of 26 | 1.23 |
| [BurntSushi/toml](https://pkg.go.dev/github.com/BurntSushi/toml) v1.6.0 | 18 Dec 2025, last commit Aug 2026 | MIT          | 1 of 1   | 1.18 |
| [go.yaml.in/yaml](https://pkg.go.dev/go.yaml.in/yaml/v4) v4.0.0         | 4 Nov 2026, active                | Apache-2.0   | 1 of 1   | 1.18 |

koanf comes with one more module for each kind of source that you load. And
viper is only just "active". December brought a new README and an update of one
dependency. The commit before those is from October 2025.

## Settings that fit the container

| You need                    | Start with                                      | It's enough until                                   | Then take                                                    | Chapter                              |
| --------------------------- | ----------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------ |
| Threads for the CPU limit   | A `go` line of 1.25 or higher, on Linux         | It stays enough                                     | Nothing. Raise the line and take **automaxprocs** out        | [27](./profiling-and-performance.md) |
| A heap for the memory limit | `GOMEMLIMIT`, set next to the container's limit | Others run your program, with limits you don't know | **automemlimit**, which works it out when the program starts | [27](./profiling-and-performance.md) |

The two look like twins, and only one of them has been replaced. Go reads the
CPU limit by itself,[^gomaxprocs] and it doesn't read the memory limit.
automemlimit does, and sets 90 percent of it unless you say
otherwise.[^automemlimit] If you write the deployment yourself, one more line in
it does the same.

| Library and version                                                             | Released, upkeep                  | License | Modules | Go   |
| ------------------------------------------------------------------------------- | --------------------------------- | ------- | ------- | ---- |
| [automaxprocs](https://pkg.go.dev/go.uber.org/automaxprocs) v1.6.0              | 23 Sep 2024, last commit Sep 2024 | MIT     | 1 of 8  | 1.20 |
| [automemlimit](https://pkg.go.dev/github.com/KimMachineGun/automemlimit) v1.0.2 | 4 Nov 2026, active                | MIT     | 2 of 2  | 1.21 |

## Concurrency, retries, and limits

| You need                           | Start with                      | It's enough until                                   | Then take                                                                  | Chapter                              |
| ---------------------------------- | ------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------ |
| Several things at once             | `wg.Go`                         | They can fail, or there are too many of them        | **x/sync/errgroup**, with `SetLimit`                                       | [10](./context-and-patterns.md)      |
| At most eight at a time            | A buffered channel              | The jobs differ in size                             | **x/sync/semaphore**                                                       | [10](./context-and-patterns.md)      |
| One answer for 300 equal questions | A mutex and a map               | They all arrive while the map is still empty        | **x/sync/singleflight**                                                    | [9](./sync-and-memory-model.md)      |
| At most ten a second               | `time.Tick`, for a job at night | The work comes in bursts                            | **x/time/rate**                                                            | [10](./context-and-patterns.md)      |
| A counter                          | `sync/atomic`                   | A profile shows two counters fighting over one line | **x/sys/cpu**, for its `CacheLinePad`                                      | [9](./sync-and-memory-model.md)      |
| Another try                        | Twenty lines of your own        | You'd rather not own them                           | **backoff** or **retry-go**, with a limit. go-retryablehttp for plain HTTP | [23](./patterns-and-antipatterns.md) |
| To leave a broken service alone    | Nothing. Don't write this one   | The first time you need it                          | **gobreaker**. failsafe-go to combine three policies or more               | [23](./patterns-and-antipatterns.md) |
| To remember answers                | A mutex and a map               | New keys keep coming, and the map only grows        | **golang-lru**, which throws out what nobody asked for lately \*           | [9](./sync-and-memory-model.md)      |

| Library and version                                                                 | Released, upkeep                  | License      | Modules | Go   |
| ----------------------------------------------------------------------------------- | --------------------------------- | ------------ | ------- | ---- |
| [x/sync](https://pkg.go.dev/golang.org/x/sync) v0.25.0                              | 15 Oct 2026, active               | BSD-3-Clause | 1 of 1  | 1.26 |
| [golang-lru](https://pkg.go.dev/github.com/hashicorp/golang-lru/v2) v2.0.7          | 21 Sep 2023, active               | MPL-2.0      | 1 of 1  | 1.18 |
| [x/time](https://pkg.go.dev/golang.org/x/time) v0.16.0                              | 19 Aug 2026, last commit Aug 2026 | BSD-3-Clause | 1 of 1  | 1.26 |
| [x/sys](https://pkg.go.dev/golang.org/x/sys) v0.51.0                                | 2 Dec 2026, active                | BSD-3-Clause | 1 of 1  | 1.26 |
| [backoff](https://pkg.go.dev/github.com/cenkalti/backoff/v7) v7.1.5                 | 27 Dec 2026, active               | MIT          | 1 of 1  | 1.23 |
| [retry-go](https://pkg.go.dev/github.com/avast/retry-go/v5) v5.1.1                  | 4 Nov 2026, active                | MIT          | 1 of 3  | 1.20 |
| [go-retryablehttp](https://pkg.go.dev/github.com/hashicorp/go-retryablehttp) v0.7.8 | 18 Jun 2025, active               | MPL-2.0      | 2 of 7  | 1.23 |
| [gobreaker](https://pkg.go.dev/github.com/sony/gobreaker/v2) v2.4.0                 | 1 Jan 2026, last commit Feb 2026  | MIT          | 1 of 5  | 1.22 |
| [failsafe-go](https://pkg.go.dev/github.com/failsafe-go/failsafe-go) v0.9.9         | 21 Dec 2026, active               | MIT          | 1 of 16 | 1.22 |

backoff released v6 and v7 within two weeks of each other in June 2026, so check
which one an example is for. [Chapter 23](./patterns-and-antipatterns.md) looked
at v7.

## Logs, metrics, and traces

| You need                  | Start with                                | It's enough until                              | Then take                                                         | Chapter                        |
| ------------------------- | ----------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------- | ------------------------------ |
| Logs                      | `log/slog`                                | A profile says that formatting them hurts      | **zerolog**, behind slog. If you already have zap, keep it        | [20](./logs-metrics-traces.md) |
| Metrics                   | `expvar`, for a look at one program       | You want a label or a histogram                | **OpenTelemetry**. client_golang if Prometheus is all you'll need | [20](./logs-metrics-traces.md) |
| Traces                    | Nothing. The box has none across programs | You ask where the three seconds went           | **OpenTelemetry**, with **otelhttp** around the server            | [20](./logs-metrics-traces.md) |
| Queries inside the traces | A pgx tracer, in fifty lines              | You want batches, copies, and the pool as well | **otelpgx**                                                       | [20](./logs-metrics-traces.md) |

Read the changelog of otelhttp before each upgrade. It is still v0, and it has
renamed things that alerts depend on.

| Library and version                                                                                  | Released, upkeep                  | License    | Modules  | Go   |
| ---------------------------------------------------------------------------------------------------- | --------------------------------- | ---------- | -------- | ---- |
| [zerolog](https://pkg.go.dev/github.com/rs/zerolog) v1.35.1                                          | 20 Apr 2026, active               | MIT        | 4 of 7   | 1.23 |
| [zap](https://pkg.go.dev/go.uber.org/zap) v1.28.0                                                    | 28 Apr 2026, last commit Sep 2026 | MIT        | 2 of 9   | 1.19 |
| [OpenTelemetry, traces](https://pkg.go.dev/go.opentelemetry.io/otel/sdk) v1.48.0                     | 3 Dec 2026, active                | Apache-2.0 | 11 of 17 | 1.26 |
| [OpenTelemetry, metrics](https://pkg.go.dev/go.opentelemetry.io/otel/sdk/metric) v1.48.0             | 3 Dec 2026, active                | Apache-2.0 | 12 of 18 | 1.26 |
| [otelhttp](https://pkg.go.dev/go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp) v0.73.0 | 5 Dec 2026, active                | Apache-2.0 | 10 of 18 | 1.26 |
| [otelpgx](https://pkg.go.dev/github.com/exaring/otelpgx) v0.14.0                                     | 3 Dec 2026, active                | Apache-2.0 | 14 of 30 | 1.25 |
| [client_golang](https://pkg.go.dev/github.com/prometheus/client_golang) v1.25.0                      | 8 Oct 2026, active                | Apache-2.0 | 8 of 32  | 1.26 |

To send traces to a collector you add an exporter,
[otlptracehttp](https://pkg.go.dev/go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp)
v1.48.0, which counts 22 of 54. No other library here puts as many into the
program you ship, and we'd still pay for it.

## Testing

| You need                           | Start with                   | It's enough until                                   | Then take                                                                  | Chapter                         |
| ---------------------------------- | ---------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------- |
| To compare two values              | `==`, and an `if`            | They have fields, and you want to see which differs | **go-cmp**. If the project has testify, keep testify                       | [21](./testing.md)              |
| Something in place of the real one | A fake by hand               | The team already has mocks everywhere               | **moq**, the closest to a fake. We use neither it, nor mockery, nor gomock | [21](./testing.md)              |
| A real Postgres                    | `docker compose up`          | People forget it, or the tests need five servers    | **testcontainers-go**                                                      | [21](./testing.md)              |
| To find forgotten goroutines       | `testing/synctest` (Go 1.25) | A test can't run in it                              | **goleak**                                                                 | [10](./context-and-patterns.md) |

| Library and version                                                                         | Released, upkeep                  | License      | Modules  | Go   |
| ------------------------------------------------------------------------------------------- | --------------------------------- | ------------ | -------- | ---- |
| [go-cmp](https://pkg.go.dev/github.com/google/go-cmp) v0.7.0                                | 14 Jan 2025, active               | BSD-3-Clause | 1 of 1   | 1.21 |
| [testify](https://pkg.go.dev/github.com/stretchr/testify) v1.12.1                           | 17 Aug 2026, last commit Sep 2026 | MIT          | 2 of 3   | 1.17 |
| [moq](https://pkg.go.dev/github.com/matryer/moq) v0.8.1                                     | 14 Oct 2026, active               | MIT          | a tool   | 1.26 |
| [mockery](https://pkg.go.dev/github.com/vektra/mockery/v3) v3.10.0                          | 29 Dec 2026, active               | BSD-3-Clause | a tool   | 1.26 |
| [gomock](https://pkg.go.dev/go.uber.org/mock) v0.6.0                                        | 18 Aug 2025, last commit Aug 2026 | Apache-2.0   | 1 of 9   | 1.23 |
| [testcontainers-go](https://pkg.go.dev/github.com/testcontainers/testcontainers-go) v0.45.0 | 5 Nov 2026, active                | MIT          | 41 of 80 | 1.26 |
| [goleak](https://pkg.go.dev/go.uber.org/goleak) v1.3.0                                      | 24 Oct 2023, last commit Sep 2026 | MIT          | 1 of 7   | 1.20 |

testcontainers-go brings the longest list of all into a build, 41 modules. They
end up in your tests and not in your program, but they are in your `go.mod`.

## Security

| You need                                    | Start with                                  | It's enough until                                        | Then take                                                                                    | Chapter             |
| ------------------------------------------- | ------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------- |
| To store a password or a PIN                | Nothing. The box has PBKDF2 and no Argon2id | The first password                                       | **x/crypto/argon2**                                                                          | [25](./security.md) |
| To know who is calling                      | `rand.Text`, and a table of sessions        | Many services must recognize somebody that one signed in | **golang-jwt**, told which methods, issuer, and audience to accept, and to require an expiry | [25](./security.md) |
| Certificates that renew                     | The proxy in front of you                   | Your server faces the internet by itself                 | **x/crypto/acme/autocert**                                                                   | [25](./security.md) |
| To let people sign in through somebody else | Accounts of your own                        | The company already has one place to sign in             | **go-oidc**, together with **x/oauth2** \*                                                   | [25](./security.md) |

| Library and version                                                    | Released, upkeep    | License      | Modules | Go   |
| ---------------------------------------------------------------------- | ------------------- | ------------ | ------- | ---- |
| [x/crypto, `argon2`](https://pkg.go.dev/golang.org/x/crypto) v0.62.0   | 15 Dec 2026, active | BSD-3-Clause | 1 of 5  | 1.26 |
| [x/crypto, `autocert`](https://pkg.go.dev/golang.org/x/crypto) v0.62.0 | 15 Dec 2026, active | BSD-3-Clause | 3 of 8  | 1.26 |
| [golang-jwt](https://pkg.go.dev/github.com/golang-jwt/jwt/v5) v5.4.0   | 30 Nov 2026, active | MIT          | 1 of 1  | 1.21 |
| [go-oidc](https://pkg.go.dev/github.com/coreos/go-oidc/v3) v3.22.0     | 3 Dec 2026, active  | Apache-2.0   | 3 of 4  | 1.25 |
| [x/oauth2](https://pkg.go.dev/golang.org/x/oauth2) v0.38.0             | 6 Nov 2026, active  | BSD-3-Clause | 1 of 2  | 1.26 |

## Wiring, and code in C

| You need                  | Start with                                  | It's enough until                            | Then take                                                    | Chapter                                  |
| ------------------------- | ------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------- |
| To put the parts together | Constructors, called by hand in one file    | You maintain ten such files for ten services | **Fx**. goforj/wire only if you already have Wire            | [24](./architecture.md)                  |
| A piece of somebody's C   | A port to Go, or the C program in `os/exec` | Nobody has written a port                    | **wazero**, if the C compiles to WebAssembly. purego is beta | [28](./reflection-codegen-unsafe-cgo.md) |

If the C library is large, the calls are few and long, and you build on the
system that you ship to, take cgo.

| Library and version                                                | Released, upkeep                  | License    | Modules | Go   |
| ------------------------------------------------------------------ | --------------------------------- | ---------- | ------- | ---- |
| [Fx](https://pkg.go.dev/go.uber.org/fx) v1.24.0                    | 13 May 2025, last commit Dec 2025 | MIT        | 5 of 11 | 1.22 |
| [goforj/wire](https://pkg.go.dev/github.com/goforj/wire) v1.5.0    | 26 Dec 2026, active               | Apache-2.0 | a tool  | 1.25 |
| [wazero](https://pkg.go.dev/github.com/tetratelabs/wazero) v1.12.0 | 28 May 2026, active               | Apache-2.0 | 2 of 2  | 1.25 |
| [purego](https://pkg.go.dev/github.com/ebitengine/purego) v0.11.3  | 1 Nov 2026, active                | Apache-2.0 | 1 of 1  | 1.25 |

goforj/wire writes code and then gets out of the way, so it's a tool here.

## Libraries you can take out

These were good advice once, and old projects are full of them. Nothing is on
fire. Take them out when you're in that code anyway.

| If you find                | Use                              | Since         | Chapter                              |
| -------------------------- | -------------------------------- | ------------- | ------------------------------------ |
| `github.com/pkg/errors`    | `fmt.Errorf` with `%w`           | Go 1.13       | [4](./errors.md)                     |
| `go.uber.org/multierr`     | `errors.Join`                    | Go 1.20       | [4](./errors.md)                     |
| `go.uber.org/atomic`       | `atomic.Int64` and its relatives | Go 1.19       | [9](./sync-and-memory-model.md)      |
| `go.uber.org/automaxprocs` | Nothing                          | Go 1.25       | [27](./profiling-and-performance.md) |
| `github.com/google/uuid`   | `uuid`                           | Go 1.27       | [12](./living-with-dependencies.md)  |
| `github.com/golang/mock`   | A fake, or `go.uber.org/mock`    | 2023          | [21](./testing.md)                   |
| `github.com/google/wire`   | Constructors by hand             | Archived      | [24](./architecture.md)              |
| `gopkg.in/yaml.v3`         | `go.yaml.in/yaml/v4`             | November 2026 | [19](./command-line-and-config.md)   |

`go mod tidy` may keep a line for `google/uuid` even then, because OpenTelemetry
still uses it. It's in Dispatch's `go.mod` for that reason.

## Tools

A tool costs less than a library. It runs on your machine or in CI, and if it
disappears, your program still builds. So the question here is only whether it
finds or does something that you wouldn't.

| You want to                        | Take                                  | What to know first                                                           | Chapter                                  |
| ---------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------- |
| Edit with completion and renaming  | **gopls**                             | Your editor may have installed it already                                    | [0](./premise-and-setup.md)              |
| Stop a program and look inside     | **Delve**                             | The command is called `dlv`                                                  | [0](./premise-and-setup.md)              |
| Find likely bugs                   | `go vet`, then **golangci-lint**      | Install the released binary, not with `go install` or `go tool`              | [7](./packages-and-layout.md)            |
| Find them with one light tool      | **staticcheck**                       | It won't tell you about an ignored error. `errcheck`, in golangci-lint, will | [7](./packages-and-layout.md)            |
| Know which holes your code reaches | **govulncheck**                       | Run it on a schedule too. New holes appear in old code                       | [12](./living-with-dependencies.md)      |
| Hear about new versions            | **Dependabot** or **Renovate**        | One of them, not both. Let it wait 14 days, and include indirect modules     | [12](./living-with-dependencies.md)      |
| Name the values of an enum         | **stringer**                          | Nobody runs it for you after a change                                        | [28](./reflection-codegen-unsafe-cgo.md) |
| Choose the number of a release     | **gorelease**, and its engine apidiff | It compares signatures, and can't see changed behavior                       | [13](./publishing-a-library.md)          |
| Compare two benchmarks             | **benchstat**                         | Give it ten runs of each                                                     | [22](./fuzzing-benchmarks-synctest.md)   |
| Release for several systems        | **GoReleaser**, which calls syft      | For one system, `go build` and `scp` will do                                 | [14](./releasing-programs.md)            |
| Sign what strangers download       | **cosign**                            | It writes to a public log                                                    | [14](./releasing-programs.md)            |

| Tool and version                                                                     | Released, upkeep    | License      | Go     |
| ------------------------------------------------------------------------------------ | ------------------- | ------------ | ------ |
| [gopls](https://pkg.go.dev/golang.org/x/tools/gopls) v0.25.0                         | 4 Dec 2026, active  | BSD-3-Clause | 1.27   |
| [Delve](https://pkg.go.dev/github.com/go-delve/delve) v1.28.0                        | 18 Dec 2026, active | MIT          | 1.26   |
| [golangci-lint](https://pkg.go.dev/github.com/golangci/golangci-lint/v2) v2.16.0     | 9 Dec 2026, active  | GPL-3.0      | 1.26   |
| [staticcheck](https://pkg.go.dev/honnef.co/go/tools) v0.8.2                          | 12 Oct 2026, active | MIT          | 1.26   |
| [govulncheck](https://pkg.go.dev/golang.org/x/vuln) v1.11.0                          | 10 Dec 2026, active | BSD-3-Clause | 1.26   |
| [stringer and goimports](https://pkg.go.dev/golang.org/x/tools) v0.54.0              | 9 Dec 2026, active  | BSD-3-Clause | 1.26   |
| [gorelease and apidiff](https://pkg.go.dev/golang.org/x/exp) no tags, `b60be12c2001` | 21 Dec 2026, active | BSD-3-Clause | 1.26   |
| [benchstat](https://pkg.go.dev/golang.org/x/perf) no tags, `331cfee220ce`            | 9 Dec 2026, active  | BSD-3-Clause | 1.26   |
| [GoReleaser](https://pkg.go.dev/github.com/goreleaser/goreleaser/v2) v2.20.7         | 22 Dec 2026, active | MIT          | 1.27.5 |
| [syft](https://pkg.go.dev/github.com/anchore/syft) v1.58.0                           | 16 Dec 2026, active | Apache-2.0   | 1.26.8 |
| [cosign](https://pkg.go.dev/github.com/sigstore/cosign/v3) v3.1.7                    | 17 Dec 2026, active | Apache-2.0   | 1.27.3 |

staticcheck calls the same release 2026.2.2. In this table, Go is what you need
to build the tool from source. The binaries of golangci-lint, GoReleaser, syft,
and cosign don't ask. The two bots aren't written in Go, and GitHub runs
Dependabot for you.

golangci-lint already contains the linters that the chapters recommend. You
don't install these, but a newer version of one reaches you only with the next
golangci-lint:

| Tool and version                                                         | Released, upkeep    | License      | Go     |
| ------------------------------------------------------------------------ | ------------------- | ------------ | ------ |
| [gofumpt](https://pkg.go.dev/mvdan.cc/gofumpt) v0.12.0                   | 7 Sep 2026, active  | BSD-3-Clause | 1.26   |
| [exhaustive](https://pkg.go.dev/github.com/nishanths/exhaustive) v0.18.0 | 29 Nov 2026, active | BSD-2-Clause | 1.26   |
| [revive](https://pkg.go.dev/github.com/mgechev/revive) v1.18.0           | 22 Dec 2026, active | MIT          | 1.26   |
| [depguard](https://pkg.go.dev/github.com/OpenPeeDeeP/depguard/v2) v2.3.0 | 27 Oct 2026, active | GPL-3.0      | 1.26   |
| [gosec](https://pkg.go.dev/github.com/securego/gosec/v2) v2.31.0         | 21 Dec 2026, active | Apache-2.0   | 1.26.7 |

Version 2.16.0 has revive 1.17.1 and gosec 2.30.0 inside, one release behind
each.[^golangci] That explains a finding that you get from the one and not from
the other.

## What Dispatch uses

After all these tables, this is what we took. These are the direct requirements
and the tools in [`go.mod`](./code/dispatch/go.mod):

| Module                                | Version | Hired for                                     |
| ------------------------------------- | ------- | --------------------------------------------- |
| `github.com/jackc/pgx/v5`             | v5.14.1 | Postgres                                      |
| `go.opentelemetry.io/otel`, 7 modules | v1.48.0 | Metrics and traces, printed to stdout         |
| `.../net/http/otelhttp`               | v0.73.0 | A span and a duration for each request        |
| `golang.org/x/crypto`                 | v0.62.0 | Argon2id, for the couriers' PINs              |
| `github.com/google/go-cmp`            | v0.7.0  | A readable difference, in tests               |
| `example.com/money/v2`                | v2.0.0  | Money. It's ours, so nobody else can break it |
| `honnef.co/go/tools`                  | v0.8.2  | staticcheck, as a `tool` line                 |
| `golang.org/x/vuln`                   | v1.11.0 | govulncheck, as a `tool` line                 |

That's twelve direct requirements and two tools. Another 18 modules came along
with them. golangci-lint isn't in the file, because we install its binary.

There's no router in the list, no logger, no library for flags or settings, and
nothing for mocks or wiring. Kofi asked in his first week what to install. This
is the answer, four months later.

## Sources

[^proxy]:
    The Go module proxy, [_proxy.golang.org_](https://proxy.golang.org/), the
    answers to `@latest` and the `go.mod` files, read on 30 December 2026.

[^repos]:
    The commit lists and licenses of the projects on
    [GitHub](https://github.com/), and of modernc.org/sqlite on
    [GitLab](https://gitlab.com/cznic/sqlite/-/commits/master), read on 30
    December 2026. Each name in the tables links to the package's page, which
    links to its repository.

[^toolchain]:
    The Go Authors, [_Go Toolchains_](https://go.dev/doc/toolchain), go.dev,
    read on 30 December 2026.

[^gomaxprocs]:
    Michael Pratt and Carlos Amedee,
    [_Container-aware GOMAXPROCS_](https://go.dev/blog/container-aware-gomaxprocs),
    The Go Blog, 2025.

[^automemlimit]:
    Geon Kim,
    [_automemlimit_](https://github.com/KimMachineGun/automemlimit/tree/v1.0.2),
    README of v1.0.2, 2026.

[^golangci]:
    golangci-lint,
    [`go.mod`](https://github.com/golangci/golangci-lint/blob/v2.16.0/go.mod) of
    v2.16.0, 2026.
