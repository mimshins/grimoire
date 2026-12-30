---
title: The premise and the setup
summary:
  Why a backend grows seven data systems, which of them Postgres can stand in
  for, and a delivery platform on your own machine to try it on.
type: open
status: reviewed
tags: [postgresql, architecture, docker]
last-verified: 2026-12-30
chapter: 0
terms:
  dual write: "#one-order-seven-systems"
  search_path: "#start-the-database"
  psql: "#six-commands-for-psql"
  seed script: "#a-year-of-orders"
---

# The premise and the setup

## One order, seven systems

It is Friday, a few minutes before seven in the evening. Bram Visser orders a
cheese pide, a doner plate, and a kunefe from a restaurant called Quiet
Table 1644. He pays 34.50 and puts his phone down.

On the server, a good deal has to happen before he picks it up again. The order
goes into Postgres. A message goes to RabbitMQ, so that a worker finds a
courier. An event goes to Kafka, because the notification service and the
analytics team both want to know. The restaurant's page is dropped from Redis,
since one dish just sold out. Elasticsearch gets the new popularity count.
Somewhere a cron job is waiting to add the order to tonight's payout, and
Temporal is tracking the payment in case it has to be refunded.

Each of these was a sensible choice on the day somebody made it. Nobody sat down
and decided to run seven systems for one plate of food.

```mermaid
flowchart LR
  accTitle: The platform before the book
  accDescr: The order service writes to Postgres, RabbitMQ, Kafka, Redis, Elasticsearch, and Temporal, and a cron server reads from Postgres.
  S[Order service] --> P[(Postgres)]
  S --> R[RabbitMQ]
  S --> K[Kafka]
  S --> C[Redis]
  S --> E[Elasticsearch]
  S --> T[Temporal]
  P --> J[Cron server]
```

_Figure: The order service has to keep six stores in agreement, and it is the
only one that knows they should agree._

The obvious cost is the operating. Seven systems need seven sets of backups,
upgrades, dashboards, and passwords, and someone who knows what to do when each
one misbehaves at night. You can put that cost in a spreadsheet, which is why it
gets discussed.

The other cost is harder to see, because it sits between the systems. Look at
what the order service does when Bram pays:

```go
if err := orders.Insert(ctx, order); err != nil {
	return err
}
if err := rabbit.Publish(ctx, "assign-courier", order.ID); err != nil {
	return err
}
```

Suppose the process is killed after the first call and before the second. The
order exists, the money is taken, and no courier is ever told. Swapping the two
calls does not help. Then a crash in the same place sends a courier to collect
an order that was never saved.

This is the
[_dual write_ problem](../../system-design/concurrency-and-transactions/transactional-outbox.md):
one change has to land in two systems, and no transaction covers both. Two-phase
commit is the textbook answer. In practice the broker or the database may not
support it, and coupling a service to both is often undesirable even when they
do.[^outbox] So the gap stays open, and teams fill it with retries,
reconciliation jobs, and a wiki page about what to do when the numbers disagree.

Now put the job in a table next to the order:

```sql
BEGIN;
INSERT INTO orders (...) VALUES (...);
INSERT INTO jobs (kind, order_id) VALUES ('assign_courier', 999963);
COMMIT;
```

Either both rows exist or neither does. There is no moment in between for a
crash to land in, and nothing left to reconcile. The transaction promises only
that the job is written down. Finding a courier happens later, and that step can
still fail, but now a row says that it has to be done.

One transaction for both is most of the argument of this book. The rest is about
whether a table can really do the work of a queue, a log, a cache, or a search
index, and about the point where it no longer can.

## What replaces what

The idea is not new, and it is not only ours. Michael Stonebraker, who started
Postgres, and Andrew Pavlo reviewed two decades of databases that set out to
replace the relational model. Their finding is that SQL kept absorbing the good
ideas of its challengers, and they expect that to go on.[^goes-around] JSON
documents and vector indexes are the recent examples. Text search gets a mixed
review. Its features are generally on par with the specialists, they find, and
they still wish it had a better story. We will see that for ourselves in
[chapter 13](./full-text-search.md).

| Part of the stack                 | Often this             | In this book                            | Chapter |
| --------------------------------- | ---------------------- | --------------------------------------- | ------- |
| Document store                    | MongoDB                | `jsonb` with a GIN index                | 6       |
| Message queue                     | RabbitMQ, SQS          | `FOR UPDATE SKIP LOCKED`                | 7       |
| Event bus                         | Kafka, NATS            | An outbox and an append-only log        | 8       |
| Cache                             | Redis                  | Materialized views and unlogged tables  | 9       |
| Locks and rate limits             | Redis, ZooKeeper       | Advisory locks, leases, a token bucket  | 10      |
| Scheduler                         | A cron server          | A schedule table and a small worker     | 11      |
| Workflows that survive a crash    | Temporal               | A log of finished steps                 | 12      |
| Search                            | Elasticsearch          | `tsvector`, `pg_trgm`, a BM25 extension | 13      |
| Search by meaning                 | Pinecone, Qdrant       | `pgvector`                              | 14      |
| Maps                              | A geo service          | PostGIS                                 | 15      |
| Time-series                       | InfluxDB               | Partitions, BRIN, rollups               | 16      |
| Reports                           | A small warehouse      | Rollup tables, a replica, DuckDB inside | 17      |
| Audit log and change feed         | A Debezium pipeline    | Triggers and logical decoding           | 18      |
| Sign-in and separation of tenants | Parts of Auth0         | Sessions and row-level security         | 19      |
| The API layer                     | Hand-written CRUD code | JSON built in SQL                       | 20      |

Every one of those chapters compares three ways of doing the job. The first is
as small as it can be, the second is one you could run in production, and the
third uses an extension, a library, or a Postgres instance of its own. Each
chapter ends by saying when you should stop and buy the dedicated tool.

Read Parts I and II in order. They teach the SQL and the internals that
everything afterwards leans on, and a queue table makes a lot more sense once
you know what vacuum does to it. Part III you can read by need. Part IV shows
when one instance should become several, because "all you need is Postgres" was
never a promise that you need only one. Then it puts the pieces back together.

## When this advice does not apply

Some platforms should not do this, and it is better to find out here than in
[chapter 17](./analytics.md).

**You have outgrown one writer.** Read replicas are easy to add, but a standby
answers read-only queries.[^standby] Every write in this book goes through one
primary per dataset. If a single workload writes more than your largest machine
can take, you need partitioned storage.
[Chapter 21](./from-one-instance-to-many.md) shows how to measure how far away
that is. For most teams it is further than they fear.

**The dedicated tool is already there and nobody complains.** Replacing a Kafka
cluster that three teams depend on, and that somebody runs well, buys you a
migration. The argument here is strongest before you add a system, and weakest
after you have learned to operate it.

**The tool's hard part is the part you need.** Maybe somebody's whole job is
tuning relevance in
[Elasticsearch](../../system-design/core-technologies/elasticsearch.md), or
dozens of teams read the same months of events from
[Kafka](../../system-design/core-technologies/kafka.md). If you were going to
use a tenth of the feature list, Postgres will probably do. If you need the
other nine tenths, it won't.

Sometimes one failure must not touch the other. With everything in one database,
a runaway report can slow down checkout. Several instances fix that at the price
of the shared transaction, and that trade is the subject of chapter 21.

One more signal is about people. This approach assumes that somebody on the team
will learn Postgres well enough to be woken up by it. You are reading a long
book about it, so perhaps that is you.

## The setup

You need Docker with Compose, and Go 1.26 or later for the application code. The
files are in the book's `code` directory. Start with these four:

- [`compose.yaml`](./code/compose.yaml) runs Postgres.
- [`schema.sql`](./code/schema.sql) creates the tables.
- [`seed.sql`](./code/seed.sql) fills them.
- [`check.sql`](./code/check.sql) proves that your copy matches ours.

### Start the database

These are the lines of `compose.yaml` that matter here. The file also names the
project, declares the volume, and has a health check.

```yaml
services:
  db:
    image: postgres:18
    environment:
      POSTGRES_USER: delivery
      POSTGRES_PASSWORD: delivery
      POSTGRES_DB: delivery
    ports:
      - "127.0.0.1:${PG_PORT:-5432}:5432"
    volumes:
      - data:/var/lib/postgresql
      - .:/code:ro
    shm_size: 256mb
```

Three of these lines are there because the default would bite you.

The volume is mounted at `/var/lib/postgresql`. Until version 17 the right path
was `/var/lib/postgresql/data`, and most tutorials still say so. The image
changed it in 18, so that data from two major versions can sit side by side
during an upgrade.[^image]

The port is bound to `127.0.0.1`. Without the address, Docker publishes a port
to the outside world as well as to your machine.[^publish] A database whose
password is `delivery` should not be on the café's Wi-Fi.

`shm_size` gives the container more shared memory than Docker's 64 MB default. A
parallel query can need more than that, and then it fails with "could not resize
shared memory segment".[^image] It is a confusing message to meet for the first
time in the middle of [chapter 4](./indexes-explain-optimization.md).

Start the container, create the tables, and load the data:

```sh
docker compose up -d --wait
docker compose exec db psql -U delivery -f /code/schema.sql
docker compose exec db psql -U delivery -q -f /code/seed.sql
```

If something else already uses port 5432, set another one first, with
`export PG_PORT=5433`. The Go programs look for the database in `DATABASE_URL`,
so set that too:
`export DATABASE_URL=postgres://delivery:delivery@127.0.0.1:5433/delivery`.

The seed took 45 seconds on an Apple M4 Pro and leaves you with a database of
928 MB. If that is too much, add `-v scale=0.1` after `-q` for a tenth of the
orders. The queries still work at that size, but the ids, the numbers, and some
of the query plans will differ from the printed ones.

The tables live in a schema named `delivery`, and the user has the same name.
That is on purpose. When you write a bare `orders`, Postgres looks for it in
each schema on the `search_path`, which starts out as `"$user", public`. The
first entry means the schema named after the current user.[^search-path] So
`orders` finds `delivery.orders`, and we never have to type the prefix.

### Six commands for psql

You can use any client you like. The book uses `psql`, because it is already in
the container and because it can show things that most graphical clients hide.
Open a session with `docker compose exec db psql -U delivery`.

| Command              | What it does                                                   |
| -------------------- | -------------------------------------------------------------- |
| `\d orders`          | Shows a table with its columns, indexes, and constraints       |
| `\dt+`               | Lists the tables with their sizes                              |
| `\x auto`            | Turns a row on its side when it is too wide for the screen     |
| `\timing`            | Prints how long each statement took                            |
| `\i /code/check.sql` | Runs a file. The book's `code` directory is mounted at `/code` |
| `\h CREATE INDEX`    | Shows the syntax of a statement, without a trip to the manual  |

`\d` is the one you will use fifty times a day. Try it on `orders` now. Near the
bottom of its output is a list of every table that refers to this one, and that
is often the quickest way to learn your way around a strange database.

Two habits are worth starting today. In scripts, put `\set ON_ERROR_STOP on` at
the top. Without it, `psql` reports a failed statement and carries on with the
next one. And when you are about to change data by hand, type `BEGIN` first.
Then a bad `WHERE` clause costs you a `ROLLBACK` and nothing else.

### Connect from Go

The application code uses [pgx](https://github.com/jackc/pgx) and no ORM. One
connection serves one goroutine at a time, so a server needs a pool, and
`pgxpool` is pgx's own.[^pgx] The package [`pg`](./code/pg/pg.go) has two
functions that every later chapter uses. `Open` returns a pool. `InTx` runs a
function inside a transaction, and it is worth reading closely:

```go
func InTx(ctx context.Context, pool *pgxpool.Pool, opts pgx.TxOptions,
	fn func(pgx.Tx) error) error {
	for attempt := 1; ; attempt++ {
		err := pgx.BeginTxFunc(ctx, pool, opts, fn)
		if err == nil || !isConflict(err) || attempt == maxAttempts {
			return err
		}
		pause := time.Duration(rand.Int64N(int64(10*time.Millisecond) << attempt))
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(pause):
		}
	}
}
```

Postgres sometimes stops a transaction that did nothing wrong. Two of them got
in each other's way, and one had to go. The error code is `40001` for a
serialization failure and `40P01` for a deadlock. The manual tells applications
to be prepared to retry the first, and says that retrying the second may be
advisable.[^retry] `isConflict` checks for exactly those two.

The loop hides a trap, though. `fn` may run up to five times. If it sends an
email, Bram may get five emails. So the rule for the whole book is that a
function passed to `InTx` touches the database and nothing else. When something
outside has to happen, the function writes down that it should happen, and
[chapter 7](./message-queue.md) takes it from there.

## The delivery platform

Everything in this book happens on one invented platform. It has customers,
restaurants with menus, couriers, and the orders that connect them. Its
incidents are invented as well.

```mermaid
erDiagram
  accTitle: The base schema
  accDescr: Users place orders at restaurants. An order has items, payments, at most one review, and at most one courier. Restaurants have menu items, and couriers report positions.
  users ||--o{ orders : places
  restaurants ||--o{ orders : receives
  restaurants ||--o{ menu_items : offers
  couriers |o--o{ orders : delivers
  orders ||--|{ order_items : contains
  menu_items ||--o{ order_items : "is sold as"
  orders ||--o{ payments : "is paid by"
  orders ||--o| reviews : gets
  couriers ||--o{ courier_positions : reports
```

_Figure: Almost everything hangs off `orders`, so most queries in this book
start there._

Bram's order shows how to read the line ends. It belongs to exactly one user and
one restaurant. The circle at the courier's end means that there may be none,
because an order exists before anybody has agreed to carry it. The fork at
`payments` leaves room for a card that is refused and then accepted.

Here is the table in the middle:

```sql
CREATE TABLE delivery.orders (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       bigint NOT NULL REFERENCES delivery.users (id),
  restaurant_id bigint NOT NULL REFERENCES delivery.restaurants (id),
  courier_id    bigint REFERENCES delivery.couriers (id),
  status        text NOT NULL CHECK (status IN
                  ('placed', 'preparing', 'picked_up', 'delivered', 'cancelled')),
  delivery_fee  numeric(10, 2) NOT NULL CHECK (delivery_fee >= 0),
  total         numeric(10, 2) NOT NULL CHECK (total >= 0),
  placed_at     timestamptz NOT NULL,
  delivered_at  timestamptz
);
```

A few things are left out of this schema, and you should know which, because you
might otherwise take them for good advice:

- There are no indexes beyond the ones that primary keys and unique constraints
  bring along. Postgres does not create one for a foreign key.[^fk-index] So
  finding all of Bram's orders reads the whole table.
  [Chapter 4](./indexes-explain-optimization.md) begins there.
- Nothing stops an order from being delivered before it was placed. The rules
  that belong in the database arrive in
  [chapter 3](./writing-data-and-schemas.md).
- `total` can be computed from the items and the fee, yet it is stored. Whether
  that is a mistake is also a question for chapter 3.

### A year of orders

The seed script writes a year of history. It ends at one fixed moment: Friday 27
November 2026, 19:00 UTC. That is "now" for the whole book. When a query needs
the current time, we write that moment out instead of calling `now()`, so that
your results still match in a few years.

At that moment 172 orders are open. Order 999963 is one of them:

```sql
SELECT o.id, u.full_name, r.name AS restaurant, o.status, o.total, o.placed_at
FROM orders AS o
JOIN users AS u ON u.id = o.user_id
JOIN restaurants AS r ON r.id = o.restaurant_id
WHERE o.id = 999963;
```

```text
   id   |  full_name  |    restaurant    |  status   | total |       placed_at
--------+-------------+------------------+-----------+-------+------------------------
 999963 | Bram Visser | Quiet Table 1644 | preparing | 34.50 | 2026-11-27 18:53:48+00
(1 row)
```

We will meet Bram's order again. By the last chapter it will have passed through
a queue, a workflow, and an event log, all of them tables.

The rest of the data is random, but it is the same random data for everyone. The
script calls `setseed` first, and after that `random()` returns the same series
each time.[^setseed] We ran it on an ARM and on an Intel image, and both gave
the same rows. It is also lopsided on purpose, as real data is:

| Fact about the seed            | Value                                      |
| ------------------------------ | ------------------------------------------ |
| Orders                         | 1,000,000, by 99,830 of the 100,000 users  |
| Orders of the median customer  | 8                                          |
| Orders of the busiest customer | 3,122                                      |
| Order items                    | 2,499,595                                  |
| Payments                       | 1,089,776, with failed charges and refunds |
| Courier positions              | 4,382,138, one a minute for four weeks     |

User 1 is an office that orders lunch for everyone. An index that makes life
good for the median customer can be useless for user 1, and you cannot learn
that from data where everybody is average.

### Check your copy

```sh
docker compose exec db psql -U delivery -q -f /code/check.sql
```

The script counts the rows, recomputes a million totals from their items, and
ends with two fingerprints, over `orders` and `courier_positions`:

```text
 orders_with_a_wrong_total
---------------------------
                         0
(1 row)

   orders_fingerprint    |  positions_fingerprint
-------------------------+--------------------------
 13875516639479870938847 | -16914936070638887677611
(1 row)
```

If your fingerprints are the same, the seed made the same choices on your
machine as on ours. That holds until you change something, and you will change
things.

Every chapter starts from this fresh state, plus the files that it tells you to
load. Some of them assign couriers, cancel orders, or pay people, so a later
chapter may show you a different row than it shows on the page. Then start over.
It takes a minute, and it puts all the tables and rows back:

```sh
docker compose exec db psql -U delivery -q -f /code/schema.sql -f /code/seed.sql
```

So go ahead and break it.

## Exercises

Solutions are in [appendix A](./solutions.md). Use `psql`, and write the queries
before you look.

1. **Easy.** Use `\d` to find out what stops you from giving one order two
   reviews.
2. **Easy.** Which table is the largest on disk, and which one has the most
   rows? Then find the size of its index with `\di+`.
3. **Easy.** What did Bram order, at which prices, and do they add up to his
   total?
4. **Medium.** Turn on `\timing`. Fetch one order by its `id`, then all orders
   of user 14571. Explain the difference in time with what `\d orders` tells
   you.
5. **Medium.** Try to insert a payment for order 5,000,000. Read the error
   message, and say which line of the schema produced it.
6. **Medium.** Start a transaction, delete all rows from `reviews`, and count
   them. Count them in a second session as well. Then roll back.

## Mini-project

Write a `reset.sh` that takes your database from any state back to the seed, and
fails loudly if it did not get there. It should accept an optional scale. It
should compare the fingerprint with the expected one when the scale is 1, and
return a non-zero exit code on any error. You will run it before most chapters.

## Sources

[^outbox]:
    Chris Richardson,
    [_Pattern: Transactional outbox_](https://microservices.io/patterns/data/transactional-outbox.html),
    microservices.io.

[^goes-around]:
    Michael Stonebraker and Andrew Pavlo,
    [_What Goes Around Comes Around... And Around..._](https://db.cs.cmu.edu/papers/2024/whatgoesaround-sigmodrec2024.pdf),
    SIGMOD Record 53(2), 2024.

[^standby]:
    PostgreSQL Global Development Group,
    [_Hot Standby_](https://www.postgresql.org/docs/18/hot-standby.html),
    PostgreSQL 18 Documentation, 2025.

[^image]:
    Docker,
    [_postgres: Docker Official Image_](https://hub.docker.com/_/postgres),
    sections "PGDATA" and "Caveats", 2026.

[^publish]:
    Docker,
    [_Port publishing and mapping_](https://docs.docker.com/engine/network/port-publishing/),
    Docker Documentation, 2026.

[^search-path]:
    PostgreSQL Global Development Group,
    [_Schemas_](https://www.postgresql.org/docs/18/ddl-schemas.html), PostgreSQL
    18 Documentation, 2025.

[^pgx]:
    Jack Christensen,
    [_pgx package documentation_](https://pkg.go.dev/github.com/jackc/pgx/v5),
    version 5.14.1, 2026.

[^retry]:
    PostgreSQL Global Development Group,
    [_Serialization Failure Handling_](https://www.postgresql.org/docs/18/mvcc-serialization-failure-handling.html),
    PostgreSQL 18 Documentation, 2025.

[^fk-index]:
    PostgreSQL Global Development Group,
    [_Constraints_](https://www.postgresql.org/docs/18/ddl-constraints.html),
    PostgreSQL 18 Documentation, 2025.

[^setseed]:
    PostgreSQL Global Development Group,
    [_Mathematical Functions and Operators_](https://www.postgresql.org/docs/18/functions-math.html),
    PostgreSQL 18 Documentation, 2025.

## Further reading

- Denis Magda, _Just Use Postgres!_, Manning, 2025. It covers much of the same
  ground as Part III at a gentler pace, and has an appendix on when not to use
  Postgres.
- Martin Kleppmann and Chris Riccomini, _Designing Data-Intensive Applications_,
  2nd edition, O'Reilly, 2026. Read it for how the dedicated systems work, so
  that you know what you are replacing.
- Michael Stonebraker and Andrew Pavlo's paper, cited above. It is short,
  opinionated, and funnier than you expect.
