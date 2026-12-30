---
title: Databases
summary:
  How Go borrows database connections and forgets to return them, what pgx adds,
  and how Dispatch keeps its orders, money, and schema in Postgres.
type: open
status: reviewed
tags: [go, databases, postgresql]
last-verified: 2026-12-30
chapter: 18
terms:
  database/sql: "#sqldb-is-a-pool"
  connection pool: "#sqldb-is-a-pool"
  Rows.Err: "#reading-rows-to-the-end"
  "NULL": "#null-is-not-a-zero"
  transaction: "#both-or-neither"
  prepared statement: "#prepared-statements-mostly-by-someone-else"
  pgx: "#why-we-moved-to-pgx"
  SQLSTATE: "#errors-come-with-a-code"
  N+1 queries: "#thirteen-questions-for-one-list"
  sqlc: "#who-writes-the-sql"
  migration: "#the-schema-travels-in-the-binary"
---

# Databases

## TL;DR

- `*sql.DB` is a pool of connections. Open one per program, set its limits, and
  give every call a context that ends.
- Rows hold a connection until they are closed. Write `defer rows.Close()` right
  after the query, and check `rows.Err()` after the loop.
- Inside a transaction, use the transaction for everything. When Postgres asks
  for a retry, run the whole function again.
- For a service that only talks to Postgres, use pgx directly. `CollectRows`
  closes the rows for you, and errors come with a code.
- Write the SQL yourself, let sqlc write the Go around it when that gets boring,
  and test against a real Postgres.

## The worker that stopped asking

On Monday 14 December, Dispatch's offers moved from memory into Postgres. The
day went well. At 18:41 Tomasz called from the dispatch desk. Eight orders were
waiting on restaurant counters, and twelve couriers were waiting on their bikes.
Since half past six nobody had introduced them to each other.

Ines had the pager. She looked at `dispatch-worker`, and it was running. Its
last log line was from 18:29, a normal one, and there was no error after it.
Postgres had nothing to do. She restarted the worker, and all eight orders went
out at once. Half an hour later it stopped again.

The new code was hers. For each order it walks through the couriers on duty and
stops when it has three who are close enough:

```go
rows, err := db.QueryContext(ctx, `
	SELECT s.courier_id, p.lat, p.lng
	FROM shifts s
	...`)
if err != nil {
	return nil, err
}
var found []int64
for rows.Next() {
	var courier int64
	var seen point
	if err := rows.Scan(&courier, &seen.lat, &seen.lng); err != nil {
		return nil, err
	}
	if meters(seen, at) > 2000 {
		continue
	}
	found = append(found, courier)
	if len(found) == 3 {
		return found, nil
	}
}
return found, nil
```

The couriers it finds are the right ones. That's what the test checked, and what
the review checked too. [`leak`](./code/libs/database/leak/main.go) calls this
function again and again, on a pool that may open five connections:

```text
order 1: couriers [204 228 252], connections in use: 1 of 5
order 2: couriers [204 228 252], connections in use: 2 of 5
order 3: couriers [204 228 252], connections in use: 3 of 5
order 4: couriers [204 228 252], connections in use: 4 of 5
order 5: couriers [204 228 252], connections in use: 5 of 5
fatal error: all goroutines are asleep - deadlock!

goroutine 1 [select]:
database/sql.(*DB).conn(...)
...
```

The count is taken after each call has returned, and it only goes up. A result
that hasn't been read to its end keeps its connection. When the loop runs out of
rows, `Next` closes the result and the connection goes back.[^sql] When the
function leaves early, nobody does.

```mermaid
flowchart LR
  accTitle: Two ways out of a loop over rows
  accDescr: If the loop reads all rows, Next closes them and the connection returns to the pool. If the function returns at the third courier, the rows stay open and the connection stays taken.
  Q[Query takes a connection] --> L{Three found?}
  L -->|no, rows run out| N[Next closes the rows]
  N --> P[Connection is free]
  L -->|yes, return| O[Rows stay open]
  O --> T[Connection stays taken]
```

_Figure: The function gives its connection back only when it fails to find what
it was looking for._

That explains the clock. All day there were rarely three couriers near the same
restaurant, so the loop ran to its end and cleaned up by accident. The evening
shift changed that. The worker's pool had 25 connections, and the 25th
well-served order came at 18:29.

It also explains the silence. Our small program has only one goroutine that
matters, so the runtime sees that nothing can ever happen again. The worker had
others, waiting for signals and timers. It just waited for a free connection,
with a context that lasts as long as the program. If you suspect this in a live
process, look for `database/sql.(*DB).conn` in a goroutine dump.

The repair is one line, directly under the error check:

```go
defer rows.Close()
```

Changing the `return` to a `break` would not have helped. The loop would still
end before `Next` had said that there was nothing left.

## A database on your desk

From here on you need Docker, with its Compose plugin. The Go programs still run
on your machine. Only Postgres lives in a container, so you don't have to
install it, and you can throw it away. This is
[`compose.yaml`](./code/compose.yaml), in the `code` directory:

```yaml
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

The three variables create a user and a database, and they count only while the
data directory is empty.[^image] Changing the password here later changes
nothing.

The `127.0.0.1` in front of the port matters. Without it the port is open to the
outside world by default,[^ports] and the password is printed in a book. If 5432
is taken, set `PG_PORT`. The data is in a volume, `pgdata`, which outlives the
container.

Start it, and wait until the health check passes:

```sh
export PG_PORT=55433
export DATABASE_URL="postgres://dispatch:dispatch@127.0.0.1:$PG_PORT/dispatch"
docker compose up -d --wait
```

The database is empty. `dispatchd` creates the tables when it starts, so run it
once from `dispatch-flat/`, and press Ctrl+C when it says `listening`:

```sh
DISPATCH_TELEMETRY=none GOWORK=off go run ./cmd/dispatchd
```

Back in `code/`, load our Tuesday evening, once:

```sh
docker compose exec -T postgres \
  psql -q -U dispatch -v ON_ERROR_STOP=1 -1 -f - < seed.sql
```

`-1` puts the whole file into one transaction, and `ON_ERROR_STOP` makes the
first error end it.[^psql] You get the complete evening or none of it. The small
table that it prints is the last shift number. To begin again,
`docker compose down -v` deletes the container and the volume with it.

The other programs of this chapter are in `libs/database`, and the commands
below run in `libs/`. Timings come from an Apple M4 Pro with Go 1.27.5 and
Postgres in a container on the same machine.

## sql.DB is a pool

`database/sql` is the standard library's interface to SQL databases. It contains
no database code. For that you import a _driver_, and ours comes from pgx:

```go
import _ "github.com/jackc/pgx/v5/stdlib"

db, err := sql.Open("pgx", os.Getenv("DATABASE_URL"))
```

If the variable is empty, pgx falls back to defaults and may find another
Postgres on your machine.[^pgconn] So our programs check it first, and stop with
a message.

The import registers a driver under the name `pgx`. Everything after `Open` is
the standard library, although the SQL itself is still Postgres's dialect. A
query with `$1` in it won't run on MySQL, which writes `?`.

The name `Open` promises too much, and so does `DB`. What you get is a
_connection pool_, a set of connections that your goroutines take turns with. It
may start with none. `Open` can succeed with a wrong password, because it need
not connect at all.[^sql] Call `db.PingContext(ctx)` if you want to find out at
startup.

Open one, keep it, and pass it around. It is safe for concurrent use. Opening a
`DB` in every request gives you a pool per request, which is the one thing a
pool was meant to prevent.

Four settings control it:

| Method               | Limits                                   | Default   |
| -------------------- | ---------------------------------------- | --------- |
| `SetMaxOpenConns`    | All connections, in use or not           | unlimited |
| `SetMaxIdleConns`    | Connections kept while nobody needs them | 2         |
| `SetConnMaxIdleTime` | How long one may wait unused             | unlimited |
| `SetConnMaxLifetime` | How old one may get                      | unlimited |

### Two is a small number

The Go documentation says that most programs need not touch these.[^pool] For a
server I disagree, because of the first two defaults. Under load the pool opens
as many connections as there are callers, and when they finish it keeps two and
throws the rest away. A moment later it opens them again.

[`idle`](./code/libs/database/idle/main.go) sends 4,000 small queries from 20
goroutines, with room for 20 connections. The only thing that changes is how
many may stay:

```text
 2 idle:  5.62 s, 1121 connections thrown away
20 idle:  0.31 s,    0 connections thrown away
```

Other runs took anywhere from one to nine seconds for the first line, and never
more than 0.4 for the second. Opening a connection means a network handshake, a
login, and a new process on the Postgres side. We did that more than a thousand
times, to ask for the same name.

Set both limits to the same number, and let `SetConnMaxIdleTime` shrink the pool
at night. Set `SetConnMaxLifetime` too if a load balancer or a failover can move
the database. Otherwise old connections stay with the old server.

```go
db.SetMaxOpenConns(20)
db.SetMaxIdleConns(20)
db.SetConnMaxIdleTime(5 * time.Minute)
```

### How many is enough

Postgres accepts about 100 connections by default,[^maxconn] shared by everyone.
Count them for the worst moment, which is a deploy, when old and new processes
run side by side. Three `dispatchd` with 20 each make 60, and 120 during the
deploy. Somebody gets an error at login.

So start small, with 10 or 20 per process, and look before you raise it.
`db.Stats()` has the numbers. A `WaitCount` that climbs says that callers queue
for a connection. That can mean too few connections. More often it means that
somebody holds one for too long, and a bigger pool only postpones the call from
Tomasz.

### Every wait needs an end

Each method comes in two versions, `Query` and `QueryContext`. The short one
uses `context.Background()`, which never ends. Use the long one, always, with a
context that has a deadline ([chapter 10](./context-and-patterns.md)). It covers
the wait for a connection as well as the query.

What does a deadline do to a query that Postgres is already working on?
[`cancel`](./code/libs/database/cancel/main.go) asks Postgres to sleep for a
minute and gives it 200 milliseconds:

```text
took: 200ms
error: timeout: context deadline exceeded
deadline exceeded: true
same connection: false
still sleeping: 0
```

Go stopped waiting on time. The last line is the better news: Postgres stopped
too, because pgx sends it a request to cancel. The price is in the line above.
pgx closed the connection, and the next query got a new one. (There is a setting
that tries to keep it, `CancelRequestContextWatcherHandler` in
`pgconn`.)[^pgconn] Timeouts are therefore not free, and a deadline that half of
your queries miss will keep the pool busy with logins.

The context would also have saved the worker. When it ends, `database/sql`
closes the rows that belong to it.[^sqlsource] In an HTTP handler that uses
`r.Context()`, the same bug heals itself after every request. Close the rows
anyway.

## Reading rows to the end

Here is the loop as it should be, from the
[first version of the shift store](./code/libs/database/shifts/shifts.go):

```go
// OnDuty lists the open shifts, oldest first.
func (s *Store) OnDuty(ctx context.Context) ([]Shift, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT s.id, c.name, s.started_at
		FROM shifts s JOIN couriers c ON c.id = s.courier_id
		WHERE s.ended_at IS NULL
		ORDER BY s.started_at, s.id`)
	if err != nil {
		return nil, fmt.Errorf("list shifts: %w", err)
	}
	defer rows.Close()

	var open []Shift
	for rows.Next() {
		var shift Shift
		err := rows.Scan(&shift.ID, &shift.Courier, &shift.StartedAt)
		if err != nil {
			return nil, fmt.Errorf("list shifts: %w", err)
		}
		open = append(open, shift)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list shifts: %w", err)
	}
	return open, nil
}
```

`Scan` copies the columns into your variables by position. Swap two columns of
the same type in the `SELECT`, and it will compile, run, and be wrong. List the
columns by name, close to the `Scan`, and never write `SELECT *` here.

The third check is the one people leave out. `Next` returns false at the end of
the rows, and it also returns false when something broke. Nadia Rahman from
finance wanted the average tip per delivery for each courier. One of the four
had delivered nothing that week. This is
[`report`](./code/libs/database/report/main.go) without the check, and then with
it:

```sh
$ go run -tags broken ./database/report
courier 211: 300 cents per delivery
courier 212: 250 cents per delivery
error: <nil>
$ go run ./database/report
error: average tips: ERROR: division by zero (SQLSTATE 22012)
```

The query had already sent two rows when it reached the third and divided by
zero. The first version reports two couriers of four, and no error. A lost
connection or a timeout looks exactly the same. A crash would have cost Nadia
five minutes. This costs her an argument with courier 214.

Linters help with half of it. In golangci-lint 2.16.0, `rowserrcheck` reported
the missing `rows.Err()` in both of our broken programs. `sqlclosecheck`, which
looks for rows that are never closed, had nothing to say about the worker's
leak.

> [!NOTE]
> Go 1.28: `go vet` is expected to get this check too, under the name
> `sqlrowserr`.[^go128] The release candidate says about our report:
> `sql.Rows "rows" is used in Next loop at line 18 without final check of rows.Err()`.

### One row, or none

For a single row there is `QueryRowContext`. It returns no error, because it
saves it for `Scan`, which also closes the result:

```go
err := s.db.QueryRowContext(ctx, `
	SELECT c.name, s.started_at, s.ended_at
	FROM shifts s JOIN couriers c ON c.id = s.courier_id
	WHERE s.id = $1`, id).Scan(&shift.Courier, &shift.StartedAt, &ended)
if errors.Is(err, sql.ErrNoRows) {
	return Shift{}, fmt.Errorf("shift %d: %w", id, ErrNotFound)
}
if err != nil {
	return Shift{}, fmt.Errorf("find shift %d: %w", id, err)
}
```

`sql.ErrNoRows` stops here. In [chapter 4](./errors.md) the couriers' reports
were files. A map that asked for `os.ErrNotExist` would have broken once they
moved to a database. The callers of this store ask for `ErrNotFound`, and they
won't notice where the shifts live. If more than one row matches, `Scan` takes
the first and says nothing.[^sql] When there must be only one, let a unique
index say so.

### NULL is not a zero

`ended` in that query is no `time.Time`. The courier Wim is still on duty, so
the column is `NULL`, and `NULL` doesn't fit. A query for that column alone
shows it:

```text
sql: Scan error on column index 0, name "ended_at": unsupported Scan,
storing driver.Value type <nil> into type *time.Time
```

This one waits for you. The code works for every shift in the test data, all of
them finished, and fails on the first live courier. `sql.Null[T]` (Go 1.22) has
room for both cases. Its field `V` holds the value, and `Valid` says whether
there was one:

```go
var ended sql.Null[time.Time]
// Scan(&ended)
shift.EndedAt = ended.V // the zero time if there is none
```

A pointer works as well, `var ended *time.Time`, and stays nil for `NULL`. Our
service scans into pointers and gives the rest of the program a zero value. Do
that only where zero can't be mistaken for data. A shift that ended in the year
1 is safe. A tip of 0.00 and a tip that nobody has told us about are two
different things.

The best cure is in the schema. Declare columns `NOT NULL` unless you can say
what their absence means.

### An update that hits nothing

On Tuesday Femi ended her shift, pressed the button again to be sure, and got a
second "thank you". She'd have got one for a shift that never existed. An
`UPDATE` that matches no row is a success as far as SQL is concerned. A
statement without rows to return goes through `ExecContext`, and its result
knows how many it hit:

```go
result, err := s.db.ExecContext(ctx,
	"UPDATE shifts SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL", id, at)
if err != nil {
	return fmt.Errorf("end shift %d: %w", id, err)
}
n, err := result.RowsAffected()
if err != nil {
	return fmt.Errorf("end shift %d: %w", id, err)
}
if n == 0 {
	return fmt.Errorf("open shift %d: %w", id, ErrNotFound)
}
```

The result also has a `LastInsertId`, which pgx answers with an error. In
Postgres you add `RETURNING id` to the `INSERT` and read it with
`QueryRowContext`.

The values travel next to the SQL and never inside it, so nobody can close a
quote and add a `DROP TABLE`. Build a query with `Sprintf` and you've given that
up.[^injection] An argument can only replace a value. For a column to sort by,
choose from strings that you wrote yourself.

For a list of values, people reach for `IN` and a string of generated
placeholders. Postgres takes a whole array as one argument, and pgx makes one
from a slice:

```go
var names []string
err := db.QueryRowContext(ctx,
	"SELECT array_agg(name ORDER BY id) FROM couriers WHERE id = ANY($1)",
	[]int64{211, 212, 213}).Scan(&names)
// ["Daan Bakker" "Wim Dekker" "Femi Diallo"]
```

Reading an array into a slice, as the `Scan` does, needs Go 1.27. Since then a
driver may convert columns itself.[^go127][^stdlib]

## Both or neither

A courier called Daan snaps his chain in the middle of a shift, and Femi takes
over. One shift ends and another begins. If only the first half happens, the
city is a courier short. If only the second does, we pay two people for one
bike.

A _transaction_ makes several statements succeed or fail as one. The handbook
explains
[what the database promises](../../system-design/core-concepts/transactions.md).
In Go it looks like this:

```go
tx, err := s.db.BeginTx(ctx, nil)
if err != nil {
	return fmt.Errorf("take over shift %d: %w", id, err)
}
defer func() { _ = tx.Rollback() }() // does nothing after Commit

// ... tx.ExecContext, twice ...

if err := tx.Commit(); err != nil {
	return fmt.Errorf("take over shift %d: %w", id, err)
}
return nil
```

The deferred `Rollback` covers every early return, including those that somebody
adds next year. After a `Commit` it finds the transaction finished and returns
an error that we ignore. The error of `Commit` counts. Until it returns nil, you
can't say that the take-over happened. If the connection broke, you can't say
that it didn't. We'll come back to that one.

The usual mistake is one word long. Write `s.db.ExecContext` instead of
`tx.ExecContext`, and the statement goes to another connection, outside the
transaction. It compiles, and it works, until a rollback takes back one half and
leaves the other. It can also hang. The transaction holds one connection while
the stray statement waits for a second. On a busy evening every caller may be
doing that at once.

There's a cheap way to catch this one and the leak from the beginning. The
[tests of this store](./code/libs/database/shifts/shifts_test.go) run on a pool
of one:

```go
db.SetMaxOpenConns(1)
...
ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
```

Whoever forgets to give the connection back, or asks for a second one, fails
five seconds later. The function in the worker had a test too, with a pool of
the default size and three calls. It passed.

## Prepared statements, mostly by someone else

A _prepared statement_ is one that the database has parsed and kept, to be run
again with other values. pgx prepares each query on first use and remembers it
per connection, without being asked.[^pgx] So you'll rarely need
`db.PrepareContext` here.

With another driver, use it when a statement runs often and a measurement says
that it helps. The `*sql.Stmt` you get is safe to share, prepares itself again
on each connection it meets, and has to be closed.[^sql] Inside a transaction,
go through `tx.StmtContext`. Preparing around a single execution only adds a
trip to the database.

One warning belongs to the operations side. A proxy such as PgBouncer may give
you a different server connection for each transaction, and the statement you
prepared stayed on the last one. PgBouncer has handled this since version 1.21,
and does so by default since 1.24.[^pgbouncer] For older ones pgx has a setting,
`QueryExecModeExec`.[^pgx]

## Why we moved to pgx

Every query of the store had the same loop around it, with the same three
checks. The interface that fits all databases also hides what only one of them
can do. Ines had a list: bulk loading, error codes, arrays, batches. Dispatch
will never run on anything but Postgres, so we took the driver's own interface.

[pgx](https://github.com/jackc/pgx) is both. Its `stdlib` package is what we
used until now, and `pgxpool` is the native one. We use version 5.14.1. Here is
`OnDuty` again, from the
[service](./code/dispatch-flat/internal/dispatch/store.go):

```go
func (s *Store) OnDuty(ctx context.Context) ([]Shift, error) {
	rows, err := s.db.Query(ctx, `
		SELECT `+shiftColumns+`
		FROM shifts s JOIN couriers c ON c.id = s.courier_id
		WHERE s.ended_at IS NULL
		ORDER BY s.courier_id`)
	if err != nil {
		return nil, fmt.Errorf("list shifts: %w", err)
	}
	return pgx.CollectRows(rows, scanShift)
}
```

`pgx.CollectRows` runs the loop, calls `scanShift` for each row, checks the
error at the end, and closes the rows whatever happens. The Monday bug can't be
written this way, because there is no loop to leave. `CollectExactlyOneRow` does
the same for one row, and complains about a second.

If you do write the loop yourself, pgx is stricter than `database/sql`. We tried
canceling the context of an abandoned result, and `pgxpool` kept waiting for
somebody to close it. Transactions differ too: a canceled context doesn't roll
back a transaction that you began with it.[^pgxpool] The helpers take care of
both, so use the helpers.

The pool has limits like the other one, with other defaults. The maximum is 4 or
`runtime.NumCPU()`, whichever is greater.[^pgxpool] If you limit a container to
two cores on a machine with 64, `NumCPU` still says 64. An idle connection isn't
thrown away for want of a place. It is closed after 30 minutes without work, and
every connection is replaced after an hour.[^poolsrc]

Keep the two times and set the maximum yourself. `Open` in our service takes it
as an argument, so nobody can forget it:

```go
config.MaxConns = maxConns
```

Dispatch allows 10 unless `DISPATCH_DB_MAX_CONNS` says otherwise. With two
`dispatchd` and one worker that makes 30, and 60 if a deploy doubles them all.
Postgres has room for that. You can also write `?pool_max_conns=20` into the
URL. Only `pgxpool` understands that. When we gave the same URL to
`database/sql`, it was passed on to Postgres, which refused the login:

```text
server error: FATAL: unrecognized configuration parameter
"pool_max_conns" (SQLSTATE 42704)
```

Stay with `database/sql` if your program must run on several databases, or if
you write a library. When one package insists on a `*sql.DB`,
`stdlib.OpenDBFromPool(pool)` makes one that shares your pgx pool.

### Columns by name

pgx can fill a struct by matching columns to fields:

```go
rows, err := db.Query(ctx, `
	SELECT c.id, c.name, c.zone, p.lat, p.lng, p.at
	...
	WHERE s.ended_at IS NULL AND c.zone = @zone
	ORDER BY c.id`, pgx.StrictNamedArgs{"zone": zone})
...
couriers, err := pgx.CollectRows(rows, pgx.RowToStructByName[Courier])
```

A column without a field, or a field without a column, is an error the first
time the query runs. We use this for structs that look like their rows. For
`Order`, where two columns become one `money.Amount`, a scan function of 18
lines is clearer than teaching a mapper about money.

Arguments can have names as well, and here you should take the longer type name.
We asked for `@courier` and passed `id` by mistake, first with `pgx.NamedArgs`
and then with `pgx.StrictNamedArgs`:

```text
no rows in result set
rewrite query failed: argument courier found in sql query but not present in
StrictNamedArgs
```

The first one sends `NULL` for a name it doesn't know, and then truthfully
reports that nobody has that id.

### Errors come with a code

Postgres gives each kind of error a code of five characters, the
_SQLSTATE_.[^codes] The text next to it is for people, and may be translated.
The code is for you:

```go
func isViolation(err error, code string) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == code
}
```

`errors.AsType` (Go 1.26) would save the declaration. `StartShift` uses the
function to turn two failures, 23505 and 23503, into answers that a person can
act on:

```go
switch {
case isViolation(err, uniqueViolation):
	return Shift{}, ErrOnDuty
case isViolation(err, foreignKeyViolation):
	return Shift{}, ErrUnknownCourier
case err != nil:
	return Shift{}, fmt.Errorf("start shift: %w", err)
}
```

Notice what the code doesn't do. It doesn't first ask whether the courier is on
duty. Between that question and the `INSERT`, another request could have started
the shift. The unique index decides, and Go translates the decision. If a table
has two unique indexes, look at `pgErr.ConstraintName` too. One of the exercises
is about a place where our own code doesn't.

### First to accept wins

[Chapter 9](./sync-and-memory-model.md) gave an order to exactly one courier
with a mutex, and warned that a mutex knows nothing about a second server. Now
the decision moves to where both servers can see it. This is the middle of
`Accept`:

```go
err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
	...
	// Everyone who wants this order queues on its row. Locking it before
	// touching any offer keeps two acceptances from deadlocking.
	current, err := queryOrder(ctx, tx,
		"SELECT "+orderColumns+" FROM orders WHERE id = $1 FOR UPDATE", orderID)
	if err != nil {
		return err
	}
	if current.Status != Ready {
		return ErrTaken
	}
	...
})
```

`pgx.BeginFunc` commits when the function returns nil and rolls back when it
returns an error, so there's no `defer` to forget. `FOR UPDATE` locks the row
until the transaction ends. The second courier's request stops at that line, and
when it goes on, it reads the order as the first one left it.[^lock]

```mermaid
sequenceDiagram
  accTitle: Two couriers accept the same order
  accDescr: Wim's request locks the order row, assigns it, and commits. The other request waits for the lock, then reads that the order is assigned and returns ErrTaken.
  participant A as Request of Wim
  participant P as Order row
  participant B as Request of another
  A->>P: SELECT FOR UPDATE
  B->>P: SELECT FOR UPDATE
  Note over B: waits
  A->>P: UPDATE, COMMIT
  P-->>B: status is assigned
  Note over B: ErrTaken
```

_Figure: The loser waits a moment, and then reads the truth._

A partial unique index, one that covers only the rows that match a condition,
allows one accepted offer per order. It has never been needed. It's there for
the day when somebody writes a second way to accept an offer and forgets the
lock.

In [chapter 5](./generics.md) it took a sorted index to find the offers that ran
out. Now it's a single `UPDATE`, and it survives a restart. Its first version
was one line long, and it could meet `Accept` coming the other way. `Accept`
marks its own offer and then closes the others, while the sweep took them as it
found them. Here Wim and Femi have offers for the same order, and both offers
run out as Wim taps:

```mermaid
sequenceDiagram
  accTitle: Accept and the first sweep block each other
  accDescr: Accept locks Wim's offer and the sweep locks Femi's offer. Then the sweep asks for Wim's offer and waits, and Accept asks for Femi's offer and waits. Neither can go on.
  participant A as Accept
  participant W as Wim's offer
  participant F as Femi's offer
  participant S as Sweep
  A->>W: mark accepted, row locked
  S->>F: mark expired, row locked
  S->>W: mark expired
  Note over S: waits for Accept
  A->>F: mark closed
  Note over A: waits for the sweep
```

_Figure: `Accept` and the sweep each hold the row that the other one wants, and
keep it until their transaction ends._

If the sweep had come to Wim's offer first, it would have waited there without
holding Femi's, and `Accept` would have finished.

That is a _deadlock_. Postgres notices, and ends one of the two with the code
40P01. If that was `Accept`, a courier got an error for a perfectly good tap. It
takes an offer that runs out in the very moment somebody accepts it, so no test
had seen it. To make it happen on purpose, we had to stop `Accept` halfway with
a trigger.

The cure is to lock in the same order everywhere. The sweep now takes the
order's row first, as `Accept` does, and leaves out the orders that somebody is
working on:

```sql
WITH idle AS (
	SELECT o.id FROM orders o
	WHERE EXISTS (SELECT 1 FROM offers f
		WHERE f.order_id = o.id AND f.status = 'open' AND f.expires_at <= $1)
	FOR UPDATE SKIP LOCKED
)
UPDATE offers SET status = 'expired' FROM idle
WHERE offers.order_id = idle.id AND offers.status = 'open'
  AND offers.expires_at <= $1
```

Locks last as long as the transaction. So don't call another service between
`Begin` and `Commit`. While you wait for its answer, your session sits "idle in
transaction", and everybody who wants the row waits with you.

### When Postgres says "again"

Marit, the couriers' boss, may hand out 200 euros in bonuses on a rainy evening.
The [code](./code/libs/database/pot/pot.go) adds up what has been paid, and
inserts a row if there's enough left. Two such transactions at once can both
read the old sum. The isolation level `Serializable` catches that, and aborts
one of them with the code 40001.[^isolation] Our Postgres booklet shows
[how it notices](../all-you-need-is-postgres/writing-data-and-schemas.md#a-rule-about-many-rows).
What's left for Go is to run the transaction again, all of it, with the part
that read the sum:[^retry]

```go
func InTx(ctx context.Context, db *pgxpool.Pool, fn func(pgx.Tx) error) error {
	const attempts = 10
	options := pgx.TxOptions{IsoLevel: pgx.Serializable}
	for attempt := 1; ; attempt++ {
		err := pgx.BeginTxFunc(ctx, db, options, fn)
		if !retryable(err) {
			return err
		}
		if attempt == attempts {
			return fmt.Errorf("gave up after %d attempts: %w", attempts, err)
		}
		// A random pause, so that the losers don't collide again.
		select {
		case <-ctx.Done():
			return errors.Join(ctx.Err(), err)
		case <-time.After(rand.N(time.Duration(attempt) * 10 * time.Millisecond)):
		}
	}
}

func retryable(err error) bool {
	pgErr, ok := errors.AsType[*pgconn.PgError](err)
	return ok && (pgErr.Code == serializationFailure || pgErr.Code == deadlock)
}
```

`rand.N` comes from `math/rand/v2` (Go 1.22). Eight goroutines asking for 50
euros each gave this in one run:

```text
4 granted, 4 refused, in 15 runs, 20000 cents paid
```

Fifteen runs for eight requests, so `fn` must be fit to run more than once. It
may not send a message, charge a card, or append to a slice from outside,
because a rollback undoes none of that. It also has to wrap its errors with
`%w`. With `%v` the code is lost, and `InTx` gives up after the first run.

The helper protects the pot only from others who use the helper. We gave out 150
euros, then 50 through `InTx`, and at the same time 50 through a plain
`pgx.BeginFunc`:

```text
error: <nil>, runs: 1, paid: 25000 cents
```

That's 250 euros out of 200, and nobody got an error. Serializable is a promise
among transactions that all ask for it.[^consistency] Every writer to this table
has to come through the same door, including the script that somebody runs by
hand. If you can't be sure of that, keep the evening's remaining money in a row
of its own, and lock that. For a decision about one row, as in `Accept`, a lock
is simpler anyway, and a retry is rare.

### The commit that may have happened

`retryable` says no to a broken connection. It has to.
[`uncertain`](./code/libs/database/uncertain/main.go) pays a bonus through a
small proxy. When Postgres answers the `COMMIT`, the proxy hangs up instead of
passing the answer on:

```text
first try:  unexpected EOF
paid:       5000 cents
second try: <nil>
paid:       5000 cents
```

The first try returned an error, and the money was gone. `Commit` had three
possible outcomes here: done, refused, and nobody knows. An error with a
SQLSTATE comes from Postgres, so there you know. After a lost connection or a
deadline, the only way to find out is to look.

It's easier when a second try can do no harm. Give each operation a key that the
caller chooses once, before the first attempt, and keeps for all the others:

```go
_, err := tx.Exec(ctx, `
	INSERT INTO uncertain_bonuses (key, courier_id, minor)
	VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING`, key, courier, minor)
```

The second try above used the same key, and still only 50 euros were paid.
Without one, a retry pays twice. Dispatch's payouts have such a key without
trying, because courier and week are the primary key. For `TakeOver`, look
first. If Femi has a shift that started at that very time, it worked.

## Three thousand round trips

A payout week has about 3,000 lines. The obvious loop sends an `INSERT`, waits
for the answer, and sends the next. [`bulk`](./code/libs/database/bulk/main.go)
compares it with three other ways to write the same rows, each in one
transaction:

```chart
type: bar
title: Writing 3,000 payout lines
subtitle: Median of five rounds, Postgres 18 on the same machine
unit: " ms"
labels: ["One INSERT at a time", "Batch", "Arrays with unnest", "COPY"]
series:
  - name: Time
    values: [246.1, 6.3, 2.1, 2.3]
source: Measured with `code/libs/database/bulk`.
```

_Figure: Nearly all of the first bar is waiting for answers, one row at a time._

And this database is next door. Suppose an answer takes half a millisecond to
cross a data center. Then 3,000 of them take a second and a half before anybody
does any work.

A batch sends many statements together and reads the answers afterward:

```go
var b pgx.Batch
for _, l := range lines {
	b.Queue(insert, l.courier, l.order, l.tip)
}
return tx.SendBatch(ctx, &b).Close()
```

`Close` is where the errors come out, so its result matters. A batch may mix
different statements, which makes it the general answer to "I have several
things to say".

For many rows into one table, use Postgres's own bulk load, `COPY`. The payouts
do:

```go
_, err := tx.CopyFrom(ctx, pgx.Identifier{"payout_lines"},
	[]string{"courier_id", "week", "order_id", "fee_minor", "tip_minor"},
	pgx.CopyFromRows(fresh))
```

`COPY` can't skip rows that already exist, and it returns only a count. When you
need `ON CONFLICT` or `RETURNING`, send one slice per column and let `unnest`
make rows of them. That's the third bar, and it is as fast.

## Thirteen questions for one list

The dispatch desk shows who is on duty in a part of the city, and where. The
code first asked for the list, and then for each courier's last position:

```go
for i := range couriers {
	c := &couriers[i]
	err := db.QueryRow(ctx, `
		SELECT lat, lng, at FROM positions
		WHERE courier_id = $1 ORDER BY id DESC LIMIT 1`, c.ID).
		Scan(&c.Lat, &c.Lng, &c.SeenAt)
```

Each query is fast, so the slow query log shows nothing. This is the _N+1
problem_, one query for a list and one more for each of its N members. It is
easy to miss in review, because the query usually hides in a method with a
harmless name.

Let the database do the joining. This is the middle of
[`List`](./code/libs/database/onduty/onduty.go):

```sql
FROM shifts s
JOIN couriers c ON c.id = s.courier_id
LEFT JOIN LATERAL (
	SELECT lat, lng, at FROM positions
	WHERE courier_id = c.id ORDER BY id DESC LIMIT 1
) p ON true
```

`LATERAL` lets the inner query use the courier of the outer one, so it runs once
per courier, inside Postgres. For 12 couriers `List` took 0.13 ms, against 1.17
ms for the 13 queries. Nobody would notice that millisecond. But put the half
millisecond of the data center on every trip, and 13 of them add 6.5 ms where
`List` adds 0.5.

The `LEFT` is there for the courier who has just started and hasn't sent a
position. Our first version had a `CROSS JOIN` in its place. It was as fast, its
test passed, and it left that courier off the list without a word. Now their
three columns are `NULL`, so the fields in Go are pointers.

When a join would repeat the parent too often, two queries do as well. Fetch the
parents, then all children with `= ANY($1)`, and put them together with a map.

You can keep it that way with a test. A pgx connection accepts a tracer, which
it calls around each query. Ours only counts:

```go
func (c *Counter) TraceQueryStart(
	ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData,
) context.Context {
	c.n.Add(1)
	return ctx
}
```

The test runs `List` and insists on 1. [Chapter 20](./logs-metrics-traces.md)
uses the same hook to put queries into traces, where thirteen little bars in a
row are hard to overlook.

## Money, time, and other things that get rounded

Bram is a customer, and the food in his order costs 38.50 euros. In Postgres it
is a `bigint` with 3850 in it, and a `text` column that says `EUR`. That is
`money.Amount` from [chapter 13](./publishing-a-library.md), taken apart. With a
number in its own column, SQL can still add up a week. `scanOrder` puts the two
together again:

```go
o.Food, o.Tip = money.New(food, currency), money.New(tip, currency)
```

Never use a floating-point column for money. Postgres has a type called `money`,
whose decimals depend on a setting of the database.[^money] Leave it alone.
`numeric` is exact, and a fair choice if other programs read your tables. In Go
you'd then need a decimal type to hold it.

For moments, use `timestamptz`. Despite the name it stores no time
zone,[^datetime] so if the zone matters, keep it in another column. pgx returns
such a value in the machine's local zone, unless told otherwise. `Open` tells
it, for every new connection:

```go
config.AfterConnect = func(_ context.Context, c *pgx.Conn) error {
	c.TypeMap().RegisterType(&pgtype.Type{
		Name: "timestamptz", OID: pgtype.TimestamptzOID,
		Codec: &pgtype.TimestamptzCodec{ScanLocation: time.UTC},
	})
	return nil
}
```

A payout week is no moment. It's a Monday, so its column has the type `date`.

Then there is the bug that [chapter 3](./structs-methods-interfaces.md) promised
you. Store a time, read it back, and compare:

```text
2027-01-12T18:40:00.123456789Z
2027-01-12T18:40:00.123456Z
false true
```

Go counts nanoseconds and Postgres microseconds, so the last three digits are
gone. The `false` is `got.Equal(sent)`. It typically shows up as a test that
passes on a Mac and fails on the Linux server in CI. On our Mac, a thousand
calls of `time.Now` gave a thousand whole microseconds. Cut the time off before
you store it, and the program and the database agree. pgx cuts too, so
`Truncate` is right here and `Round` isn't:

```go
now := time.Now().Truncate(time.Microsecond)
```

With that, `Equal` returns the `true` at the end of the output.

## Who writes the SQL?

So far, we do. Our store is one file, and one can read all of its SQL before
lunch. The libraries offer to take over a part of the work, and they differ in
which part. Versions are those of 30 December 2026:

| Library | Version, released     | It writes                           | You write          |
| ------- | --------------------- | ----------------------------------- | ------------------ |
| pgx     | 5.14.1, December 2026 | The loop                            | SQL, Go types      |
| sqlx    | 1.4.0, April 2024     | The loop, on `database/sql`         | SQL, Go types      |
| sqlc    | 1.32.0, December 2026 | Go types and methods, from your SQL | SQL                |
| GORM    | 1.31.2, June 2026     | SQL, from your Go types             | Models, conditions |
| ent     | 0.14.6, March 2026    | SQL and a typed API, from a schema  | The schema, in Go  |

**sqlc** is where we'd go next. You write a query and give it a name:

```sql
-- name: OnDutyInZone :many
SELECT c.id, c.name, s.started_at
FROM shifts s JOIN couriers c ON c.id = s.courier_id
WHERE s.ended_at IS NULL AND c.zone = @zone
ORDER BY c.id;
```

`sqlc generate` reads this and our migrations, and writes
[a method](./code/libs/database/sqlcgen/db/queries.sql.go) that takes a `zone`
and returns typed rows. The result is the loop you saw above, with `Close` and
`Err` in their places, 99 lines for two queries.[^sqlc] A misspelled column in
the `SELECT` stops the build:

```text
queries.sql:2:14: column "nmae" does not exist
```

It isn't watertight. It caught a typo in `zone`, which is compared with a
parameter. When we misspelled `ended_at` in the `WHERE`, or a column in the
join, sqlc generated the code without a word. It caught those two only after we
had given it the address of a migrated database to ask. Do that in CI.

Two things will meet you early. `StartedAt` comes out as a `pgtype.Timestamptz`,
until an override in `sqlc.yaml` asks for `time.Time`.[^sqlcover] And there is
one fixed query per name. A list with five optional filters has to be forced
into SQL, or written by hand next to the generated code.

**sqlx** adds struct scanning and named parameters to `database/sql`.[^sqlx] It
is pleasant, and its last release is from April 2024. If you're on
`database/sql` and like it there, it's a small step. With pgx you already have
what it offers.

**GORM** is the best known, and the closest to what Python and TypeScript
developers call an ORM. Creating, reading, and changing records takes one line
each. It also has opinions about zero. Suppose a kitchen has run out of fries.
What it sends instead costs more, and the customer takes back the tip:

```go
db.Model(&Order{ID: 1048197}).Updates(Order{FoodMinor: 3600, TipMinor: 0})
```

```sql
UPDATE "orders" SET "food_minor"=3600 WHERE "id" = 1048197
```

The tip stays. With a struct, `Updates` skips fields that are zero, and the
documentation says so.[^gorm] It also has the cure, which is to name the columns
with `Select("FoodMinor", "TipMinor")`, or to pass a map. You have to know that
you need it, because nothing fails when you don't. I'd accept that for an admin
tool with forty plain tables. For payouts I wouldn't.

**ent** generates its API from a schema that you describe in Go, so a wrong
field name doesn't compile. It is made for data with many relations.[^ent] For
our two tables, couriers and shifts, it generated about 6,400 lines.

Its generator also reads your Go code, through `golang.org/x/tools`, and an old
version of that can fail on a new Go. ent 0.14.6 asks for one from early 2025,
and on Go 1.27.5 it stopped with an internal error. You needn't wait for ent to
fix that. `go get golang.org/x/tools@latest` raises the version in your own
`go.mod`, and then it worked. sqlc reads only SQL and doesn't care. All this may
be a fair price if walking through relations is what your program does all day.

My advice is to begin with pgx and your own SQL, and to add sqlc when the scan
functions bore you. The SQL carries over unchanged. Whatever you choose,
somebody has to read the queries that reach the database.

## The schema travels in the binary

A _migration_ is a script that takes the schema from one version to the next.
The scripts are numbered, they run in order, and once one has run anywhere that
matters, nobody edits it. A mistake in number 7 is corrected by number 8.

Dispatch carries its scripts inside the program:

```go
//go:embed migrations/*.sql
var migrations embed.FS
```

[`migrate.go`](./code/dispatch-flat/internal/dispatch/migrate.go) runs those
that the database hasn't seen. It has 56 lines, and this is the core:

```go
func apply(ctx context.Context, tx pgx.Tx, name string) error {
	tag, err := tx.Exec(ctx, `
		INSERT INTO schema_migrations (name) VALUES ($1)
		ON CONFLICT DO NOTHING`, name)
	if err != nil || tag.RowsAffected() == 0 {
		return err
	}
	script, err := migrations.ReadFile(name)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, string(script))
	return err
}
```

If the name is already in the table, there's nothing to do. Otherwise the script
and the note that it ran are committed together, because Postgres can roll back
a `CREATE TABLE` like any other change. Before any of that, `Migrate` takes an
advisory lock, a lock on a number that we made up. When three servers start at
once, one migrates and the others wait for it.

Ours can't do everything. `CREATE INDEX CONCURRENTLY`, which builds an index
without blocking writes, isn't allowed in a transaction.[^cic] Nor does it
notice that somebody edited an old script. When you need the first, take a tool:

| Tool           | Version, released      | Files                     | Worth knowing                            |
| -------------- | ---------------------- | ------------------------- | ---------------------------------------- |
| goose          | 3.30.2, November 2026  | One per step, or Go code  | Locking is off until you switch it on    |
| golang-migrate | 4.20.1, September 2026 | Two per step, up and down | A failed step marks the database "dirty" |
| tern           | 2.4.3, August 2026     | One per step, or Go code  | Postgres only, from the author of pgx    |

All three have a command and a Go package. For Postgres alone, goose and tern
can do the same. Both read embedded files, and both run a step outside a
transaction when a comment asks for it.[^goose][^tern] I'd take **goose**,
because it also knows other databases, so you learn one tool. Its lock is off
until you ask for it, so ask.

We tried [all of that together](./code/libs/database/goosed/goosed.go):

```text
OK    up 001_vehicles.sql (1.8ms)
OK    up 002_vehicles_index.sql (5.03ms)
```

golang-migrate supports a long list of databases. After a failure it waits until
you have repaired the schema and told it which version that is.[^migrate] tern
locks without being asked, and it's a good choice if you'll never need anything
but Postgres.

They also offer "down" scripts. Write them for your own machine. In production,
a script that puts back a dropped column can't put back what was in it.

And a schema change meets the old program, still running, for a minute or a
week. [Chapter 29](./building-shipping-running.md) does it in steps that both
versions survive.

## Let Postgres be the judge

You could test the store without a database, with a mock that expects certain
strings of SQL. Such a test proves that the code sends the SQL that you copied
into the test. It passes with a typo in it, as long as you make the typo twice.

Everything interesting in this chapter was decided by Postgres: who gets the
order, whether a courier is on duty twice, what a `NULL` does. So the
[tests of the store](./code/dispatch-flat/internal/dispatch/integration_test.go)
use a real one. Each creates a schema with a random name, runs the real
migrations in it, and drops it at the end:

```go
schema := "test_" + strings.ToLower(rand.Text())
if _, err := admin.Exec(t.Context(), "CREATE SCHEMA "+schema); err != nil {
	t.Fatal(err)
}
...
db, err := Open(t.Context(), url+separator+"search_path="+schema, 10)
```

`rand.Text` and `t.Context` need Go 1.24. All this takes a few hundredths of a
second, and tests don't see each other's rows. A build tag keeps them out of a
plain `go test`, for people without a database at hand. In `dispatch-flat/`:

```sh
$ GOWORK=off go test -race -tags integration -v \
    -run TestExactlyOneCourierWins ./internal/dispatch
=== RUN   TestExactlyOneCourierWins
--- PASS: TestExactlyOneCourierWins (0.11s)
PASS
ok  	example.com/dispatch/internal/dispatch	1.278s
```

Eight couriers accept the same order at the same time. One wins, and the other
seven get `ErrTaken`. No fake could have told us that. The race detector
couldn't either, since it watches memory, and this race is between rows.

[Chapter 21](./testing.md) says where these tests belong next to the fast ones.
As for the worker, it has been asking couriers without a break since 14
December. Tomasz still calls at half past six now and then. He says it's to hear
how we are.

## Cheat sheet

| Situation                        | Do this                                                        |
| -------------------------------- | -------------------------------------------------------------- |
| Set up a pool                    | One per program, max open = max idle, 10 to 20                 |
| Loop over rows                   | `defer rows.Close()`, check `Scan`, check `rows.Err()`         |
| The same with pgx                | `pgx.CollectRows(rows, scan)`                                  |
| Read one row                     | `QueryRowContext(…).Scan(…)`, then `sql.ErrNoRows`             |
| Read a column that may be `NULL` | `sql.Null[T]` or a pointer                                     |
| Know whether an `UPDATE` hit     | `RowsAffected()`                                               |
| Get the id of a new row          | `INSERT … RETURNING id`                                        |
| Match a list                     | `WHERE id = ANY($1)` with a slice                              |
| Change two things together       | `BeginTx`, `defer Rollback`, `Commit`, or `pgx.BeginFunc`      |
| Tell database errors apart       | `*pgconn.PgError`: `Code`, `ConstraintName`                    |
| Give one row to one caller       | `SELECT … FOR UPDATE`, and a unique index                      |
| Guard a rule across many rows    | `Serializable` in every writer, and retry 40001 from the start |
| Survive a lost `Commit`          | A key per operation, `ON CONFLICT DO NOTHING`                  |
| Write many rows                  | `CopyFrom`, or a `pgx.Batch`                                   |
| Store money, store a moment      | `bigint` and a currency, `timestamptz` cut to microseconds     |
| Catch leaks in tests             | `SetMaxOpenConns(1)` and a deadline                            |

## Self-check

1. The worker leaked a connection when it found three couriers and none when it
   found two. Why?
2. The same function, called from an HTTP handler with `r.Context()`, would
   probably never have been noticed. What is different there, and would it be
   different with pgx's own pool?
3. `WaitCount` of your pool climbs every evening. Which two explanations would
   you check before you raise `SetMaxOpenConns`, and how?
4. `StartShift` doesn't check whether the courier is already on duty. Why is
   that better than checking first?
5. What may the function that you pass to `InTx` not do? And why is a lost
   connection during `Commit` a different matter from the code 40001?
6. Your sqlc build is green, and a query fails in production because a column
   doesn't exist. Name two ways that can happen.

## Exercises

Solutions are in [appendix A](./solutions.md). Run them against the seeded
database.

1. **Easy.** Repair [`leak`](./code/libs/database/leak/main.go) without giving
   up the early return, and let it handle ten orders. What does the program
   print for the connections in use, and why?
2. **Easy.** Write `lastSeen(ctx, db, courier)`, which returns when a courier
   last sent a position. "No such courier" and "no position yet" have to be
   different errors.
3. **Medium.** This take-over passes a test of the happy path. Three things are
   wrong with it. Say what happens when the `Commit` fails, on a pool with one
   connection, and when the shift had already ended. Then repair it.

   ```go
   tx, err := s.db.BeginTx(ctx, nil)
   if err != nil {
   	return err
   }
   defer tx.Rollback()
   if _, err := tx.ExecContext(ctx, endShift, id, at); err != nil {
   	return err
   }
   if _, err := s.db.ExecContext(ctx, startShift, courier, at); err != nil {
   	return err
   }
   return tx.Commit()
   ```

4. **Medium.** `AddOrder` in the
   [service](./code/dispatch-flat/internal/dispatch/store.go) turns every unique
   violation into `ErrExists`. The table has two unique keys that an insert can
   hit. Find the case where the answer is wrong, and write a check that tells
   them apart.
5. **Medium.** Write the list of couriers in a zone with exactly two queries,
   one for the couriers and one for all their positions. Prove the number with
   `Counter`.
6. **Medium.** The caller of `InTx` wants to know who got a bonus. Now and then
   a name is in the list twice, although the table is right. Explain and repair.

   ```go
   var paid []int64
   err := InTx(ctx, db, func(tx pgx.Tx) error {
   	for _, courier := range couriers {
   		if err := grant(ctx, tx, courier, 10_00); err != nil {
   			return err
   		}
   		paid = append(paid, courier)
   	}
   	return nil
   })
   ```

7. **Hard.** Somebody edits `001_init.sql` after it has run in production.
   Extend our migration code so that it notices, and refuses to start. Decide
   what it stores and what it compares, and test it with an `fstest.MapFS`.

## Sources

[^sql]:
    The Go Authors, [_database/sql_](https://pkg.go.dev/database/sql), Go 1.27
    documentation.

[^ports]:
    Docker,
    [_Port publishing and mapping_](https://docs.docker.com/engine/network/port-publishing/),
    Docker documentation.

[^image]:
    Docker Library,
    [_postgres_](https://github.com/docker-library/docs/blob/master/postgres/README.md),
    description of the official image, read on 30 December 2026.

[^psql]:
    PostgreSQL Global Development Group,
    [_psql_](https://www.postgresql.org/docs/18/app-psql.html), PostgreSQL 18
    documentation.

[^pool]:
    The Go Authors,
    [_Managing connections_](https://go.dev/doc/database/manage-connections),
    go.dev.

[^maxconn]:
    PostgreSQL Global Development Group,
    [_Connections and Authentication_](https://www.postgresql.org/docs/18/runtime-config-connection.html),
    entry `max_connections`, PostgreSQL 18 documentation.

[^sqlsource]:
    The Go Authors,
    [_sql.go_](https://github.com/golang/go/blob/go1.27.5/src/database/sql/sql.go),
    `Rows.awaitDone`, Go 1.27.5.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28), read
    on 30 December 2026.

[^pgconn]:
    Jack Christensen and contributors,
    [_pgconn_](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1/pgconn), pgx
    5.14.1 documentation, 2026.

[^injection]:
    The Go Authors,
    [_Avoiding SQL injection risk_](https://go.dev/doc/database/sql-injection),
    go.dev.

[^go127]:
    The Go Authors, [_Go 1.27 Release Notes_](https://go.dev/doc/go1.27),
    section on `database/sql/driver`, 2026.

[^stdlib]:
    Jack Christensen and contributors,
    [_stdlib_](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1/stdlib), pgx
    5.14.1 documentation, 2026.

[^pgx]:
    Jack Christensen and contributors,
    [_pgx_](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1), sections
    "Prepared Statements" and "PgBouncer", version 5.14.1, 2026.

[^pgxpool]:
    Jack Christensen and contributors,
    [_pgxpool_](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1/pgxpool), pgx
    5.14.1 documentation, 2026.

[^pgbouncer]:
    The PgBouncer project,
    [_Changelog_](https://www.pgbouncer.org/changelog.html), entries for 1.21.0
    and 1.24.0.

[^poolsrc]:
    Jack Christensen and contributors,
    [_pool.go_](https://github.com/jackc/pgx/blob/v5.14.1/pgxpool/pool.go), the
    default values, pgx 5.14.1.

[^codes]:
    PostgreSQL Global Development Group,
    [_PostgreSQL Error Codes_](https://www.postgresql.org/docs/18/errcodes-appendix.html),
    PostgreSQL 18 documentation.

[^lock]:
    PostgreSQL Global Development Group,
    [_Explicit Locking_](https://www.postgresql.org/docs/18/explicit-locking.html),
    PostgreSQL 18 documentation.

[^isolation]:
    PostgreSQL Global Development Group,
    [_Transaction Isolation_](https://www.postgresql.org/docs/18/transaction-iso.html),
    PostgreSQL 18 documentation.

[^retry]:
    PostgreSQL Global Development Group,
    [_Serialization Failure Handling_](https://www.postgresql.org/docs/18/mvcc-serialization-failure-handling.html),
    PostgreSQL 18 documentation.

[^consistency]:
    PostgreSQL Global Development Group,
    [_Data Consistency Checks at the Application Level_](https://www.postgresql.org/docs/18/applevel-consistency.html),
    PostgreSQL 18 documentation.

[^money]:
    PostgreSQL Global Development Group,
    [_Monetary Types_](https://www.postgresql.org/docs/18/datatype-money.html),
    PostgreSQL 18 documentation.

[^datetime]:
    PostgreSQL Global Development Group,
    [_Date/Time Types_](https://www.postgresql.org/docs/18/datatype-datetime.html),
    PostgreSQL 18 documentation.

[^sqlc]:
    sqlc contributors,
    [_Generating code_](https://github.com/sqlc-dev/sqlc/blob/v1.32.0/docs/howto/generate.md),
    sqlc 1.32.0 documentation, 2026.

[^sqlcover]:
    sqlc contributors,
    [_Overriding types_](https://github.com/sqlc-dev/sqlc/blob/v1.32.0/docs/howto/overrides.md),
    sqlc 1.32.0 documentation, 2026.

[^sqlx]:
    Jason Moiron, [_sqlx_](https://github.com/jmoiron/sqlx/tree/v1.4.0), version
    1.4.0, 2024.

[^gorm]:
    Jinzhu and contributors, [_Update_](https://gorm.io/docs/update.html), GORM
    documentation, read on 30 December 2026.

[^ent]:
    The ent authors,
    [_Quick Introduction_](https://entgo.io/docs/getting-started/), ent
    documentation, read on 30 December 2026.

[^cic]:
    PostgreSQL Global Development Group,
    [_CREATE INDEX_](https://www.postgresql.org/docs/18/sql-createindex.html),
    PostgreSQL 18 documentation.

[^goose]:
    Pressly and contributors,
    [_goose_](https://github.com/pressly/goose/tree/v3.30.2), version 3.30.2,
    2026, README and `provider_options.go`.

[^migrate]:
    golang-migrate contributors,
    [_FAQ_](https://github.com/golang-migrate/migrate/blob/v4.20.1/FAQ.md),
    migrate 4.20.1, 2026.

[^tern]:
    Jack Christensen and contributors,
    [_Tern_](https://github.com/jackc/tern/blob/v2.4.3/README.markdown), version
    2.4.3, 2026.

## Further reading

- The Go team's
  [_Accessing relational databases_](https://go.dev/doc/database/), a short set
  of pages on `database/sql`, if you work with another database.
- The documentation of
  [`pgxpool.Config`](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1/pgxpool#Config).
  It explains the limits of the pool and the hooks around a connection.
- PostgreSQL's chapter on
  [concurrency control](https://www.postgresql.org/docs/18/mvcc.html). It
  explains the locks and levels that this chapter only used.
- _All You Need Is Postgres_, on
  [transactions and what they protect](../all-you-need-is-postgres/writing-data-and-schemas.md).
  It has the theory behind the retry loop.
- The handbook's
  [zero-downtime migration](../../system-design/interview-problems/zero-downtime-migration.md),
  before you rename a column that somebody is reading.
