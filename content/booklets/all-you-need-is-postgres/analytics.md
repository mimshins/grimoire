---
title: Analytics
summary:
  How to run big reports beside small transactions, with a replica, rollup
  tables that stay right, and DuckDB inside Postgres.
type: role
status: reviewed
tags: [postgresql, analytics, replication]
last-verified: 2026-12-30
chapter: 17
terms:
  row store: "#rows-and-columns"
  column store: "#rows-and-columns"
  parallel query: "#more-hands-same-kitchen"
  streaming replica: "#1-the-same-query-on-a-replica"
  recovery conflict: "#the-report-that-was-in-the-way"
  hot_standby_feedback: "#the-report-that-was-in-the-way"
  rollup: "#2-a-rollup-fed-by-the-log"
  pg_duckdb: "#3-duckdb-inside-postgres"
  Parquet: "#a-file-made-of-columns"
---

# Analytics

## TL;DR

- A report and a checkout want opposite things from the same server. Decide
  where each report runs before you tune it.
- A streaming replica takes the reading off the primary without a change to the
  query. Long reports there can be cancelled, and `hot_standby_feedback`
  prevents most of that at the primary's expense.
- For questions you ask every day, keep a rollup table and update it from the
  event log. Let the event say _which day_ changed, and compute that day again
  from the orders. Repeats, late events, and refunds then need no special care.
- Compare the rollup with the orders every night. It's one query.
- pg_duckdb runs the big query faster on the same tables. It still reads every
  row, and it's most at home with columns in Parquet files.

## The problem

Checkout has a bump in it. Ines has the latency graph for the last half year on
her screen. It's as flat as you could wish, except for one evening a month, when
it looks like a hat. The hats are all on the last Friday, and they all begin at
seven.

It takes her a while to think of asking Leyla. Yes, says Leyla, that's the
monthly report: sales by month and cuisine, for the whole year. She scheduled it
herself. Somebody had once told her not to run anything heavy during office
hours, so she picked a time when everyone has gone home. What they do when they
get there is order dinner.

The report is a perfectly reasonable query. You can find it in
[`report.sql`](./code/analytics/report.sql):

```sql
SELECT date_trunc('month', o.placed_at AT TIME ZONE 'UTC')::date AS month,
       r.cuisine,
       count(*) FILTER (WHERE p.kind = 'charge') AS orders,
       sum(p.amount) FILTER (WHERE p.kind = 'charge') AS gross,
       coalesce(sum(p.amount) FILTER (WHERE p.kind = 'refund'), 0) AS refunds
FROM orders AS o
JOIN payments AS p ON p.order_id = o.id AND p.status = 'succeeded'
JOIN restaurants AS r ON r.id = o.restaurant_id
WHERE o.placed_at < '2026-12-01 00:00+00'
GROUP BY month, r.cuisine
ORDER BY month, r.cuisine;
```

It returns 65 rows, and to get them it reads every order and every payment we
have. Checkout, meanwhile, wants to touch a handful of rows and be done in a few
milliseconds. They share the processor, the memory, and the disk, and the report
has no manners.

A laptop with many idle cores hides the hat, so hold the database to one. Load
the tables of [chapter 8](./event-bus.md) and of this one, too. Then let
[`rush-hour.sh`](./code/analytics/rush-hour.sh) place 50 orders a second for
nine seconds. If you give it a port, two sessions also run the report there,
over and over:

```sh
docker update --cpus 1 $(docker compose ps -q db)
docker compose exec db psql -U delivery -f /code/bus/schema.sql
docker compose exec db psql -U delivery -f /code/analytics/schema.sql
docker compose exec db bash /code/analytics/rush-hour.sh
docker compose exec db bash /code/analytics/rush-hour.sh 5432
```

```text
439 checkouts, median 7.6 ms, p95 13.6 ms

460 checkouts, median 98.2 ms, p95 590.4 ms
reports: 6
```

The median checkout became thirteen times slower, and one in twenty took more
than half a second. Those are the middle runs of three. Every time in this
chapter comes from Postgres 18.7 in Docker on an Apple M4 Pro, held to one
processor core and 1.5 GB of memory. With more cores, the hat gets smaller.

A warehouse would end the hats. You copy the orders to BigQuery or Snowflake
every night and point Leyla there. It works, and it's also a pipeline to look
after, a second place that defines what a sale is, and a report that ends
yesterday.

```mermaid
flowchart LR
  accTitle: Reports before and after this chapter
  accDescr: Before, a nightly export copies orders from Postgres to a warehouse, where the reports run. After, the event log keeps summary tables current inside Postgres, and a replica answers the unusual questions.
  subgraph Before
    O1[(Orders)] --> X[Nightly export]
    X --> W[(Warehouse)]
    W --> R1[Reports]
  end
  subgraph After
    O2[(Orders and events)] --> S[(Daily sales)]
    O2 --> C[(Replica)]
    S --> R2[Known reports]
    C --> R3[New questions]
  end
```

_Figure: The questions we already know get a small table, and the others get a
server of their own._

## Requirements

- Checkout doesn't notice a report, whatever the hour.
- Selma opens her dashboard and sees her own sales, at most a minute old.
- Leyla's report covers the whole city and may be an hour old.
- The numbers agree with the payments to the cent. That has to hold when an
  event is handled twice, when it arrives late, and when an order is refunded
  weeks afterwards.

We also need to agree on what we're counting. A sale belongs to the UTC day on
which the order was _placed_, and a refund lowers that same day, however late it
comes. So October can still change in November. That's right for Leyla, who
wants to know how good October was. It's wrong for Nadia, whose books need the
day on which the money left. Hers is a different question with its own query,
and exercise 4 writes it.

## How it works

### Rows and columns

Postgres is a _row store_. All the columns of an order sit next to each other on
the page. That's ideal for checkout, which writes one whole order and later
reads one whole order. Bram's row takes 88 bytes. Leyla's report needs three of
its nine columns, 24 bytes, and gets the other 64 as well:

```text The report needs three columns of nine, marked with blocks
 row store: one order after another
┌────┬──────┬────────────┬─────────┬────────┬─────┬───────┬───────────┬──────┐
│▓▓▓▓│ user │▓restaurant▓│ courier │ status │ fee │ total │▓placed_at▓│ ...  │
├────┼──────┼────────────┼─────────┼────────┼─────┼───────┼───────────┼──────┤
│▓▓▓▓│ user │▓restaurant▓│ courier │ status │ fee │ total │▓placed_at▓│ ...  │
└────┴──────┴────────────┴─────────┴────────┴─────┴───────┴───────────┴──────┘
 column store: one column after another
┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐ ┌────────────────┐
│▓id▓id▓id▓id▓id▓▓│ │ user user user  │ │▓restaurant▓▓▓▓▓▓│ │ courier ...    │
└─────────────────┘ └─────────────────┘ └─────────────────┘ └────────────────┘
```

_Figure: Stored by column, the six that nobody asked for would stay on disk._

A _column store_ keeps each column by itself. A query reads only the columns it
names, and similar values side by side compress well. That's one part of its
advantage. Another is in the processor. Such engines pass a block of values from
one step to the next, where a classic row store handles one row at a time. When
a well-known study took a column store apart, storing columns without such
techniques didn't gain much over a well-tuned row store.[^abadi]

An index won't rescue the report. Indexes help you skip rows, and it wants all
of them.

### More hands, same kitchen

What Postgres does have for a query like this is _parallel query_. The planner
splits a large scan among several processes, and each adds up or sorts its
share. The process that serves your session collects the results at a `Gather`
node.[^parallel]

```sql
EXPLAIN (ANALYZE, COSTS OFF)
SELECT date_trunc('month', o.placed_at AT TIME ZONE 'UTC')::date AS month,
       ...  -- the report from above
```

```text
   ->  Gather Merge (actual time=798.592..913.153 rows=1059473.00 loops=1)
         Workers Planned: 2
         Workers Launched: 2
         ->  Sort (actual time=790.913..810.859 rows=353157.67 loops=3)
               Sort Method: external merge  Disk: 12128kB
               ...
```

`loops=3` is the two workers and the leader, with a third of the rows each.
Their sorts didn't fit into `work_mem` and went to temporary files, which come
back under [Failure modes](#failure-modes).

The workers don't make the work smaller. Each weighs about as much on the server
as another session would.[^resource] If you have idle cores, the report finishes
sooner. We have one, so we can watch what's left when the help has nowhere to
stand. The report takes 931 ms with two workers, and 749 ms with
`max_parallel_workers_per_gather = 0`.

So parallel query is for a server with time on its hands. At seven on a Friday,
ours isn't one. The default allows two workers per `Gather` and eight in
total,[^resource] and Leyla's report takes its two exactly when checkout could
have used them.

That leaves two ways out. Run the query somewhere else, or stop asking the same
million rows the same question.

## Three solutions

### 1. The same query on a replica

A _streaming replica_ is a second server that receives the primary's write-ahead
log and applies it as it comes. [Chapter 5](./internals.md) looked at the bytes.
For us, what matters is that it has all the tables and answers queries, as long
as they only read.[^hot-standby]

```sh
export COMPOSE_FILE=compose.yaml:analytics/compose.replica.yaml
docker compose up -d --wait
docker update --cpus 0.5 $(docker compose ps -q replica)
```

The [compose file](./code/analytics/compose.replica.yaml) copies the primary
with `pg_basebackup` and starts the copy on port 5433. Check from the primary
that it's following:

```sql
SELECT application_name, state, sync_state FROM pg_stat_replication;
```

```text
 application_name |   state   | sync_state
------------------+-----------+------------
 reports          | streaming | async
```

Now the rush hour again, with the report sent to the other port:

```sh
docker compose exec db bash /code/analytics/rush-hour.sh 5433
```

```chart
type: bar
title: Median checkout time while two sessions run the report
subtitle: 50 checkouts a second for nine seconds, middle of three runs
unit: " ms"
labels: ["No report", "Report on the primary", "Report on the replica"]
series:
  - name: Checkout
    values: [7.6, 98.2, 5.7]
source: Our run of `code/analytics/rush-hour.sh`, PostgreSQL 18.7 in Docker on an Apple M4 Pro, with one core for the primary and half a core for the replica.
```

_Figure: The hat moves to a server where nobody is ordering dinner._

The first and the last bar are the same within what such short runs can tell.
The report itself got slower, because we gave the replica only half a core.
Leyla won't mind. She reads it on the train.

That's one line of configuration in her reporting tool, and nobody had to touch
the query. If you have a replica for safety anyway, start here. It will do two
things to you, though, and you'd rather meet them now than on the last Friday of
the month.

#### The report that was in the way

We need a slow report. Open a session on the replica with
`docker compose exec replica psql -U delivery`. This one holds on to its result
for a minute:

```sql
-- replica
SELECT sum(total), pg_sleep(60) FROM orders;
```

While it runs, two orders are delivered on the primary, and vacuum passes by in
between. We call it by hand, and in real life autovacuum does it:

```sql
UPDATE orders SET status = 'delivered', delivered_at = '2026-11-27 19:00+00'
WHERE id = 999913;
VACUUM orders;
UPDATE orders SET status = 'delivered', delivered_at = '2026-11-27 19:00+00'
WHERE id = 999915;

SELECT id, status FROM orders WHERE id IN (999913, 999915) ORDER BY id;
```

The primary calls both of them `delivered`. Open a second session on the
replica, and ask it the same:

```text
   id   |  status
--------+-----------
 999913 | delivered
 999915 | picked_up
```

It's stuck. The first update is there, and then came the vacuum. It removed the
old version of order 999913, and that's a version the report may still need. The
replica can't tell the primary's log to come back later, so it stops applying it
and gives the report some time. Nobody who reads from the replica gets anything
new until that's settled.

After about half a minute, it is:

```text
ERROR:  canceling statement due to conflict with recovery
DETAIL:  User query might have needed to see row versions that must be
         removed.
```

This is a _recovery conflict_. On a primary, vacuum leaves alone what a running
query can still see, but the primary doesn't know what runs on the replica. The
replica waits for up to `max_standby_streaming_delay`, 30 seconds by default,
and then the report loses.[^hot-standby] Those 30 seconds aren't a budget for
each query. They're counted from the moment the log arrived, so if one report
has used them up, the next may be cancelled almost at once.

You can raise the limit, and accept a replica that falls behind by as much. Or
you can let the replica tell the primary what it's still reading:

```sql
-- replica
ALTER SYSTEM SET hot_standby_feedback = on;
SELECT pg_reload_conf();
```

Wait ten seconds or so, because the replica doesn't report more often than
that,[^repl-config] and start another slow report. Then update a row on the
primary and look at what vacuum has to say:

```sql
UPDATE orders SET status = 'delivered', delivered_at = '2026-11-27 19:00+00'
WHERE id = 999917;
VACUUM (VERBOSE) orders;
```

```text
tuples: 0 removed, 997564 remain, 1 are dead but not yet removable
```

The report finishes, and vacuum has to leave a dead row behind for it.
_hot_standby_feedback_ makes the primary keep dead rows for as long as the
replica's oldest query runs. The same would have happened with the report on the
primary.[^hot-standby] For a report of two minutes, that's nothing. For
somebody's forgotten notebook with an open cursor, it's a slow leak in your
busiest tables, caused by a machine you weren't looking at.

I'd turn it on for a replica that serves reports, together with a
`statement_timeout` there. A replica that is meant to take over when the primary
dies should rather stay current, and cancel. If you need both, have two.

Feedback doesn't cover everything. An `ALTER TABLE` on the primary takes a lock
that the replica has to repeat. A report in its way is cancelled all the same.
Exercise 2 is about that one.

#### The replica that left

When you've seen enough, remove it, and then ask the primary who is still
waiting for log:

```sh
docker compose rm -sfv replica
export COMPOSE_FILE=compose.yaml
```

```sql
SELECT slot_name, active, xmin IS NOT NULL AS holds_vacuum, wal_status
FROM pg_replication_slots;
```

```text
 slot_name | active | holds_vacuum | wal_status
-----------+--------+--------------+------------
 reports   | f      | t            | reserved
```

The replica is gone and its slot is still here. The slot keeps the log that the
replica would need, without limit unless you set `max_slot_wal_keep_size` or
`idle_replication_slot_timeout`.[^repl-config] And because feedback was on, it
also keeps an `xmin`, and vacuum may not remove any row that was deleted
since.[^slots] You'd have bloat and a filling disk, on behalf of nobody.

```sql
SELECT pg_drop_replication_slot('reports');
```

### 2. A rollup fed by the log

A replica moves the work without shrinking it. Leyla's report still reads a year
to tell her about eleven months that haven't changed since she last looked. And
Selma's dashboard, which every restaurant opens, would be the same kind of query
two thousand times over.

So let's keep the answer. A _rollup_ is a table with one row for many, here one
row for each restaurant and day:

```sql
CREATE TABLE daily_sales (
  restaurant_id bigint NOT NULL REFERENCES restaurants (id),
  day           date NOT NULL,
  orders        integer NOT NULL,
  gross         numeric(12, 2) NOT NULL,
  refunds       numeric(12, 2) NOT NULL,
  net           numeric(12, 2) GENERATED ALWAYS AS (gross - refunds) VIRTUAL,
  PRIMARY KEY (restaurant_id, day)
);
```

What's harder is deciding who changes it, and when.

#### Don't add

[Chapter 8](./event-bus.md) left us with a log. Nobody writes payments into it
yet, so checkout now publishes `payment.succeeded` in the transaction that takes
the money. With that, the consumer nearly writes itself. For each event, add the
amount:

```sql
UPDATE daily_sales SET gross = gross + 34.50, orders = orders + 1
WHERE restaurant_id = 1644 AND day = '2026-11-27';
```

And it works, for longer than you'd like. `bus.Consumer` commits its position
together with the rows it writes, so even a crash doesn't count anything twice.
Then someone fixes a bug and sets the position back to replay last week, and
last week doubles. Or the payment provider calls us twice, and there are two
events for one payment. Nothing fails. The dashboard shows a very good week, and
nobody complains about one of those.

The trouble is that `+ 34.50` is only right if it happens exactly once. We could
write down the id of each event we've added, and exercise 5 does that. But we
own the orders and payments. They're in the same database and they are the
truth, so there's a simpler way out. Take from the event only the news that
something happened to order 999963. Look up its restaurant and day, and compute
that whole day again.

What a day is worth gets written down once, as a function:

```sql
CREATE FUNCTION sales_on(restaurant bigint, day date)
RETURNS TABLE (orders bigint, gross numeric, refunds numeric)
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT count(*) FILTER (WHERE p.kind = 'charge'),
         coalesce(sum(p.amount) FILTER (WHERE p.kind = 'charge'), 0),
         coalesce(sum(p.amount) FILTER (WHERE p.kind = 'refund'), 0)
  FROM orders AS o
  JOIN payments AS p ON p.order_id = o.id AND p.status = 'succeeded'
  WHERE o.restaurant_id = restaurant
    AND o.placed_at >= day::timestamp AT TIME ZONE 'UTC'
    AND o.placed_at < (day + 1)::timestamp AT TIME ZONE 'UTC';
END;
```

With [chapter 4](./indexes-explain-optimization.md)'s two indexes, on
`orders (restaurant_id, placed_at)` and `payments (order_id)`, today's sales of
Quiet Table 1644 cost 13 pages. Little Spoon 1, the busiest kitchen in town, had
59 orders yesterday, and that takes 271 pages and well under a millisecond.

The consumer's handler turns a batch of events into a set of days, and replaces
them. This is the statement in [`rollup.go`](./code/analytics/rollup.go), where
`$1` holds the order ids of the batch:

```sql
INSERT INTO daily_sales AS d (restaurant_id, day, orders, gross, refunds)
SELECT t.restaurant_id, t.day, s.orders, s.gross, s.refunds
FROM (
  SELECT DISTINCT restaurant_id, (placed_at AT TIME ZONE 'UTC')::date AS day
  FROM orders
  WHERE id = ANY ($1)
) AS t
CROSS JOIN LATERAL sales_on(t.restaurant_id, t.day) AS s
ON CONFLICT (restaurant_id, day) DO UPDATE
SET orders = EXCLUDED.orders,
    gross = EXCLUDED.gross,
    refunds = EXCLUDED.refunds
WHERE (d.orders, d.gross, d.refunds)
   IS DISTINCT FROM (EXCLUDED.orders, EXCLUDED.gross, EXCLUDED.refunds);
```

`DISTINCT` means that twenty orders at one restaurant cost one computation. The
last two lines skip the write if nothing changed, so a repeat doesn't even leave
a dead row behind. The rest is wiring:

```go
return &bus.Consumer{
	Pool:   pool,
	Name:   "daily-sales",
	Topics: []string{"payment.succeeded"},
	Batch:  500,
	Poll:   time.Second,
	Handle: refresh,
}
```

A payment can't slip past this, as long as its event is published in the
transaction that writes it. The consumer only sees events whose transactions
have committed. When it reads the day, that payment is there. If another one
commits a moment later, its event is still ahead in the log, and the day will be
computed again.

The condition matters. Suppose a refund publishes its event first, in a
transaction of its own. The consumer can read it, compute the day without the
refund, and move on. When the refund commits, its event has been used up. The
day's net stays too high until something else makes the consumer compute that
day again. In the other order, a crash between the two commits leaves a refund
that no event mentions.

```mermaid
sequenceDiagram
  accTitle: A refund reaches the rollup
  accDescr: The payment and its event commit together. The consumer reads the event, computes the whole day from the orders, and replaces the row together with its offset. The same event later gives the same row.
  participant S as Payments
  participant P as Main tables
  participant C as Consumer
  participant D as daily_sales
  S->>P: refund and event, one commit
  P-->>C: order 999963 changed
  C->>P: sum up its day
  C->>D: replace row, save offset
  Note over C,D: again gives the same row
```

_Figure: The consumer takes the order id from the event and the money from the
payments, so there is nothing to add twice._

#### Bram's kunefe, twice

The history has to come from somewhere, because the seed's million orders never
published an event. [`rebuild.sql`](./code/analytics/rebuild.sql) computes a
range of days with the same function:

```sh
docker compose exec db psql -U delivery \
  -v first=2025-11-28 -v last=2026-11-27 -f /code/analytics/rebuild.sql
go run ./cmd/daily-sales
```

Leave the consumer running in its own terminal. (If you moved Postgres to
another port, set `DATABASE_URL`, as in [chapter 0](./premise-and-setup.md).)
Quiet Table 1644 has sold two dinners today:

```sql
SELECT day, orders, gross, refunds, net FROM daily_sales
WHERE restaurant_id = 1644 AND day = '2026-11-27';
```

```text
    day     | orders | gross | refunds |  net
------------+--------+-------+---------+-------
 2026-11-27 |      2 | 87.00 |    0.00 | 87.00
```

At 19:01, Bram takes the kunefe off his order and gets 11.50 back:

```sql
BEGIN;
INSERT INTO payments (order_id, kind, status, amount, created_at)
VALUES (999963, 'refund', 'succeeded', 11.50, '2026-11-27 19:01+00');
INSERT INTO events (topic, key, payload)
VALUES ('payment.succeeded', '999963', '{"order_id": 999963}');
COMMIT;
```

Give the consumer a second or two, and ask for the day again:

```text
    day     | orders | gross | refunds |  net
------------+--------+-------+---------+-------
 2026-11-27 |      2 | 87.00 |   11.50 | 75.50
```

Now replay it. Stop the consumer with Ctrl+C, send it back to the beginning of
the log, and start it again:

```sql
UPDATE consumer_offsets SET xid = '0', id = 0 WHERE consumer = 'daily-sales';
```

The refund is still 11.50, and the row hasn't even been rewritten. A consumer
that adds would say 23.00 by now.

Being late is no harder. A customer complains today about an order from 23
October, a day that had 43.50 in refunds. Ruben gives him 10.00 back:

```sql
BEGIN;
INSERT INTO payments (order_id, kind, status, amount, created_at)
VALUES (901915, 'refund', 'succeeded', 10.00, '2026-11-27 19:02+00');
INSERT INTO events (topic, key, payload)
VALUES ('payment.succeeded', '901915', '{"order_id": 901915}');
COMMIT;
```

```text
    day     | orders | gross  | refunds |  net
------------+--------+--------+---------+-------
 2026-10-23 |      3 | 104.00 |   53.50 | 50.50
```

The same would happen if the consumer had been down for a month. It never looks
at the clock, so there's no window for a late event to miss.

#### The refund that told nobody

There is one kind of mistake this design can't survive by itself.
[Chapter 12](./durable-workflows.md) books its refunds with a plain
`INSERT INTO payments`, and publishes nothing, because when we wrote it nobody
was listening. Do the same by hand:

```sql
INSERT INTO payments (order_id, kind, status, amount, created_at)
VALUES (898789, 'refund', 'succeeded', 12.00, '2026-11-27 19:03+00');
```

The consumer will sit there forever, content. That's why a rollup needs a second
opinion. [`check.sql`](./code/analytics/check.sql) sums up the orders the slow
way and prints every day on which the two disagree:

```sh
docker compose exec db psql -U delivery \
  -v first=2026-10-01 -f /code/analytics/check.sql
```

```text
 restaurant_id |    day     | in_rollup | in_orders
---------------+------------+-----------+-----------
          1644 | 2026-10-21 |    124.50 |    112.50
```

Repair the day with `rebuild.sql`, setting both `first` and `last` to
`2026-10-21`, and the check comes back empty. Then repair the cause. We could
publish in chapter 12's step, and the next `INSERT INTO payments` that somebody
writes would forget it again. A trigger can't forget:

```sql
CREATE FUNCTION publish_refund() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO events (topic, key, payload)
  VALUES ('payment.succeeded', NEW.order_id::text,
          jsonb_build_object('order_id', NEW.order_id));
  RETURN NULL;
END;
$$;

CREATE TRIGGER publish_refund AFTER INSERT ON payments
  FOR EACH ROW WHEN (NEW.kind = 'refund' AND NEW.status = 'succeeded')
  EXECUTE FUNCTION publish_refund();
```

From here on, a refund is an `INSERT` and nothing else. If some code still
publishes by itself, the day is computed twice and comes out the same.

Schedule the check for every night, over the last few months, and send its rows
to a person. An empty result is the only thing that lets you say "to the cent"
with a straight face. If it shows a row or two that vanish on the next run, the
consumer was still working on them.

The rebuild locks the consumer's offset, so the two never write at the same
time. It is one writing transaction, and as chapter 8 warned, no consumer of the
log gets past one of those while it's open. The whole year took five seconds
here. Rebuild a real history one month at a time.

#### A view on top

From the rollup, the report takes about a ninth of the time:

| Read for Leyla's report     | Rows      | Pages  | Temporary pages | Time    |
| --------------------------- | --------- | ------ | --------------- | ------- |
| `orders` and `payments`     | 2,089,776 | 22,626 | 14,959          | 931 ms  |
| `daily_sales`               | 482,344   | 3,443  | none            | 102 ms  |
| `monthly_sales` (see below) | 65        | 1      | none            | 0.05 ms |

Look at the row counts before you celebrate. The rollup has almost half as many
rows as there are orders, since a typical restaurant here sells about one dinner
a day. A rollup pays when many rows fall into each group. For Selma, who reads
her month in seven pages, this grain is just right. For Leyla it's far too fine.

Her report can stand on top of the rollup, as a materialized view:

```sql
CREATE MATERIALIZED VIEW monthly_sales AS
SELECT date_trunc('month', d.day::timestamp)::date AS month, r.cuisine,
       sum(d.orders) AS orders, sum(d.gross) AS gross, sum(d.refunds) AS refunds
FROM daily_sales AS d
JOIN restaurants AS r ON r.id = d.restaurant_id
GROUP BY 1, 2;

CREATE UNIQUE INDEX monthly_sales_key ON monthly_sales (month, cuisine);
```

`REFRESH MATERIALIZED VIEW CONCURRENTLY monthly_sales` took 102 ms, and
[chapter 11](./scheduler.md) can run it every hour. A refresh always works out
the whole view,[^refresh] which would have meant the full report each time if we
had built it on the orders. If you have one report, a few million rows, and a
quiet hour, skip the consumer and use only a view.

#### What you can't add up

Orders and money can be summed from days to months. Customers can't. Little
Spoon 1 counted 1,636 customers in November if you add up the days, and 1,601 if
you count them. The others came back for more, and were new again each morning.

For distinct people you need the list of people, and with so few regulars it's
nearly as long as the list of orders.

### 3. DuckDB inside Postgres

There's a third kind of question, the one nobody has asked before. Leyla wants
to see sales by weekday and price range, now, once. No rollup has it. It needs a
real scan, and it would be nice if the scan were fast.

DuckDB is an analytical engine that runs inside another program. It processes
batches of values where Postgres goes row by row.[^duckdb]
[pg_duckdb](https://github.com/duckdb/pg_duckdb) puts it into a Postgres
backend.[^duck-readme] You need the image with the extensions, and this time the
library has to be loaded at the start:

```sh
export PRELOAD=pg_stat_statements,pg_duckdb
docker compose -f compose.yaml -f compose.extensions.yaml up -d --build --wait
docker update --cpus 1 $(docker compose ps -q db)
```

```sql
CREATE EXTENSION pg_duckdb;
SET duckdb.max_memory = '512MB';
SET duckdb.force_execution = on;
\timing
\i /code/analytics/report.sql
```

These are warm runs on one core, the middle of three:

| Leyla's report                          | Reads            | Time   |
| --------------------------------------- | ---------------- | ------ |
| Postgres, as in the beginning           | 176 MB of tables | 931 ms |
| pg_duckdb on the same tables            | the same 176 MB  | 392 ms |
| pg_duckdb on a Parquet file (see below) | columns of 8 MB  | 92 ms  |

So it takes less than half the time, for a query we didn't touch, and the totals
agree to the cent.

Don't expect it to skip anything, though. The tables are still Postgres tables,
so every page is still read and every row unpacked before DuckDB sees a single
value. You get a column store's engine without its columns. MotherDuck helps to
build pg_duckdb and sells a cloud service around DuckDB, and it says so itself.
It also says that the largest gains are where no index helps.[^motherduck]

Where an index does help, the gain is negative. To list Selma's 21 orders since
the first of November, Postgres needed 0.06 ms and DuckDB 3.9 ms. The setting is
off by default. Turn it on for a report, never for the whole application.

#### A file made of columns

To get the columns too, the data has to be stored differently. _Parquet_ is a
file format that keeps each column in its own chunks, with a directory at the
end. A reader can look there and fetch only the columns it wants.[^parquet]
pg_duckdb writes such files, and can read one as if it were a
table.[^duck-foreign] [`parquet.sql`](./code/analytics/parquet.sql) does both:

```sql
COPY (
  SELECT o.placed_at, r.cuisine, p.kind, p.amount
  FROM orders AS o
  JOIN payments AS p ON p.order_id = o.id AND p.status = 'succeeded'
  JOIN restaurants AS r ON r.id = o.restaurant_id
) TO '/tmp/sales.parquet';

CREATE FOREIGN TABLE sales_file ()
  SERVER duckdb OPTIONS (location '/tmp/sales.parquet');
```

The file has the 1,059,476 payments that succeeded, each with its restaurant's
cuisine, and takes 8.1 MB. The same rows in an ordinary table take 64 MB. The
report on `sales_file` needs no joins and ran in 92 ms.

What you hold then is an export. It was right when you wrote it, and it won't
hear about the next refund. That suits months that are closed. It also suits
history you'd like to get out of the database altogether, because the location
can be a bucket on S3.[^duck-readme] Exercise 6 puts closed months and the
current one into a single query.

#### Limits, and where to run it

Each connection that uses DuckDB has a DuckDB of its own, and the limits are per
connection. It may take 4 GB of memory and a thread for every processor core,
and another four per core for reading files.[^duck-settings] Our container has
1.5 GB in total, hence the `SET` above. Put `duckdb.max_memory`,
`duckdb.threads`, and `duckdb.async_threads` in the server's configuration. By
default only superusers may use the extension, and `duckdb.postgres_role` opens
it to one more role.[^duck-settings]

Beside checkout, it brings the hat back, so run it on a replica. The extension
has to be installed on the primary as well, since a replica is a
copy.[^motherduck] Our compose file starts such a replica if you set
`REPLICA_IMAGE=delivery-extensions`. On its half core, the report took 3.5
seconds in Postgres and 1.1 in DuckDB.

Before you commit to it:

- It's under the MIT license and supports Postgres 14 to 19.[^duck-readme] It
  has to be in `shared_preload_libraries`.[^duck-compile] Ask your hosting
  provider first.
- `numeric` values outside DuckDB's range of 38 digits are an error, or lose
  precision if you allow the conversion.[^duck-settings] Compare your totals
  with plain Postgres once.
- Enums aren't supported.[^duck-types] A query that reads one prints a warning,
  and Postgres answers it at its own speed.
- `CREATE TABLE ... USING duckdb` looks like the columnar table you were hoping
  for. It's stored in MotherDuck's cloud.[^duck-gotchas] When we tried it
  without an account there, only temporary tables worked.

## Comparison

|                     | Replica                       | Rollups from the log         | pg_duckdb                       |
| ------------------- | ----------------------------- | ---------------------------- | ------------------------------- |
| Answers             | any question                  | the ones you planned for     | any question                    |
| Age of the numbers  | usually under a second        | a second or two, then hourly | none on tables, old for a file  |
| Load on the primary | dead rows kept, with feedback | 13 to 271 pages per payment  | the full scan, unless elsewhere |
| What you maintain   | a server and its lag          | a consumer and a check       | an extension and its limits     |

## Recommendation

Build rollups for the reports you know, and send the rest to a replica.

If a replica exists already, do that first, this afternoon. Turn
`hot_standby_feedback` on if reports are its only job. If it's also your
failover, leave the setting off and let long reports be cancelled. Then look at
which queries keep coming back. The dashboard that every restaurant opens
deserves a rollup. So does anything that runs on a schedule. A report that a
single person reads once a month can stay a slow query on a replica for the rest
of its life.

Start with a materialized view if a refresh takes seconds and an hour's delay is
fine. Move to the consumer when people want to see today, or when the refresh
has become the heaviest query you run.

Add pg_duckdb when somebody explores the data every day and the scans keep them
waiting, and put it on the replica. I wouldn't install it for a fixed report,
which a rollup answers from a page or two.

```mermaid
flowchart LR
  accTitle: Where a report should run
  accDescr: A question that comes back goes to a rollup, with a materialized view if an hour's delay is fine and the event consumer if not. A new question goes to the replica, and gets pg_duckdb there if the scans are too slow.
  Q[A question] -->|"comes back"| K{Must it show today?}
  Q -->|"asked once"| R[Replica]
  K -->|"no"| V[Materialized view]
  K -->|"yes"| E[Rollup from events]
  R -->|"still too slow"| D[pg_duckdb there]
```

_Figure: How often you ask decides more than how much you read._

## Failure modes

**A report that takes all the memory.** `work_mem` isn't a limit for a query.
Each sort and each hash table may use that much, hash tables twice as much, and
every parallel worker gets the same allowance again.[^resource] With 128 MB, our
report stopped using temporary files. It also held a sort of 92 MB and a hash
table of 63 MB at the same time. Four people running it need more than 600 MB.
Raise `work_mem` for the one session that needs it. Better still, give reports a
role with limits of its own:

```sql
CREATE ROLE reports LOGIN CONNECTION LIMIT 2;
GRANT pg_read_all_data TO reports;
ALTER ROLE reports SET search_path = delivery;
ALTER ROLE reports SET statement_timeout = '2min';
ALTER ROLE reports SET temp_file_limit = '1GB';
ALTER ROLE reports SET max_parallel_workers_per_gather = 0;
```

The last line is for the primary. Roles and their settings are copied to the
replica with everything else, so this role gets no workers there either. If the
replica has idle cores, create a second role for it without that line.
`temp_file_limit` counts per process,[^resource] and it turns a runaway sort
into an error message before it becomes a full disk.

**A view that nobody refreshed.** A materialized view has no date on it. If the
schedule breaks, the report shows last week's numbers, so print the time of the
last refresh on it. [Chapter 11](./scheduler.md) keeps that in `schedule_runs`.

**A consumer that stopped.** The dashboard shows a quiet evening. It looks just
like one, too, so alert on the consumer's lag and never on the sales. It may
also be stuck on one event it can't read, such as a key that isn't an order id.
[Chapter 8](./event-bus.md) has the way out, under "A payload that always
fails".

**A replica that lags.** Selma changes a price, the page reads from the replica,
and the old price is back. Anything a person has just written should be read
from the primary.

**A hot day.** The consumer computes a restaurant's whole day for every batch.
At 59 orders that's free. At 50,000 orders a day, each batch reads up to 50,000
rows to add a few. Then batch for longer, or switch to adding, with the event
ids written down as in exercise 5.

## Observe it

Is the rollup keeping up? This counts the events that the consumer hasn't read
yet, and shows how old the first one is. Alert on the age:

```sql
SELECT count(*) AS waiting,
       coalesce(now() - min(e.created_at), interval '0') AS oldest
FROM events AS e
JOIN consumer_offsets AS c ON (e.xid, e.id) > (c.xid, c.id)
WHERE c.consumer = 'daily-sales' AND e.topic = 'payment.succeeded';
```

On the primary, how far behind is each replica, and what is it holding back?

```sql
SELECT application_name, state, replay_lag,
       pg_size_pretty(pg_wal_lsn_diff(sent_lsn, replay_lsn)) AS behind
FROM pg_stat_replication;

SELECT slot_name, active, age(xmin) AS vacuum_waits,
       pg_size_pretty(
         pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS log_kept
FROM pg_replication_slots;
```

`vacuum_waits` counts the transactions since the oldest one that vacuum has to
respect, and it's empty without feedback.[^slots] If it grows for an hour, find
the query on the replica. If `active` is false, find out who removed the replica
and forgot the slot.

On the replica, which conflicts have cancelled queries?[^stats]

```sql
SELECT confl_snapshot, confl_lock, confl_bufferpin
FROM pg_stat_database_conflicts WHERE datname = 'delivery';
```

`confl_snapshot` is vacuum, and feedback helps. `confl_lock` is somebody's
migration. And on either server, are reports spilling to disk, and do they get
the workers they plan for?

```sql
SELECT temp_files, pg_size_pretty(temp_bytes) AS temp,
       parallel_workers_to_launch AS wanted, parallel_workers_launched AS got
FROM pg_stat_database WHERE datname = 'delivery';
```

To find the query behind the files, sort `pg_stat_statements` by
`temp_blks_written`.

## When to leave Postgres

A million orders is a small table, and a hundred million on a decent replica is
still not a reason to panic. Buy the warehouse when you recognize yourself here:

- **The data isn't in Postgres.** Advertising costs, web analytics, and the
  support tool all have to be joined with sales. Collecting from many systems is
  what a warehouse and its connectors are good at.
- **There are many analysts, all day.** One replica has a fixed number of cores,
  and twenty people exploring will use them. Several replicas help for a while.
- **Every question reads all of history.** Scans of the full table are the
  normal case, and `temp_bytes` and read time on the replica grow every month.
  Then you want columns, compression, and more than one machine per query.

Leave in steps. Export closed months to Parquet, which BigQuery, for one, loads
directly.[^bigquery] Feed the current month from the event log, or from the
change stream of [chapter 18](./audit-and-change-capture.md). Keep `daily_sales`
where it is, because Selma's dashboard belongs to the application. The
handbook's page on
[transactions and analytics](../../system-design/data-and-storage/oltp-vs-olap.md)
goes on from there.

## Cheat sheet

| You want to                           | Do this                                                              |
| ------------------------------------- | -------------------------------------------------------------------- |
| Get a report away from checkout       | Point it at a replica                                                |
| Stop vacuum from cancelling it        | `hot_standby_feedback = on` on the replica, plus `statement_timeout` |
| Remove a replica                      | Stop it, then `pg_drop_replication_slot`                             |
| Survive repeats, late events, refunds | Recompute the day the event points to, and replace the row           |
| Skip writes that change nothing       | `ON CONFLICT … DO UPDATE … WHERE … IS DISTINCT FROM …`               |
| Fill in history, or repair a day      | `rebuild.sql`, a month at a time                                     |
| Trust the rollup                      | Compare it with the source every night                               |
| Report averages                       | Store sum and count, divide last                                     |
| Report distinct customers             | Count them for the whole period, never add up the days               |
| Keep one role from eating the server  | `CONNECTION LIMIT`, `statement_timeout`, `temp_file_limit`           |
| Run one large scan faster             | `SET duckdb.force_execution = on`, after `duckdb.max_memory`         |

## Self-check

Answers are in [appendix A](./solutions.md).

1. The report runs on a server with eight idle cores, and then on one that is
   fully busy. What do parallel workers do for it in each case?
2. A report on the replica was cancelled after 4 seconds, although
   `max_standby_streaming_delay` is 30 seconds. How can that be?
3. The consumer of `daily_sales` handles the refund event before the event of
   the original charge. Is the row wrong, and for how long?
4. Why does `check.sql` find a refund that the consumer has missed, and why
   isn't it enough to run only the check, without a consumer?
5. pg_duckdb made the report faster, and it read as many pages as before. Where
   did the time go?

## Exercises

1. **Easy.** Which weekday brings Quiet Table 1644 the most money? Use the last
   13 weeks of `daily_sales`.
2. **Medium.** Someone turned on `hot_standby_feedback`, and the report on the
   replica was cancelled anyway, with "User was holding a relation lock for too
   long". Reproduce it, say what happened on the primary, and suggest how to
   avoid it.
3. **Easy.** This dashboard query is supposed to show the average order of Quiet
   Table 1644 in November. It says 39.29, and that's wrong. Repair it.

   ```sql
   SELECT round(avg(gross / nullif(orders, 0)), 2)
   FROM daily_sales
   WHERE restaurant_id = 1644 AND day >= '2026-11-01';
   ```

4. **Medium.** Write Nadia's query: refunds by the month in which the money
   left. Compare it with the refunds in `monthly_sales`, and explain the
   difference to Leyla in one sentence.
5. **Medium.** Suppose the orders lived in another company's database, and all
   you got were events. Then you'd have to add, as below, and every replay would
   double the day. Repair the statement so that `$1`, the event's id, counts
   only once.

   ```sql
   CREATE TABLE sales_added (day date PRIMARY KEY, gross numeric NOT NULL);

   PREPARE add_sale (bigint, date, numeric) AS
   INSERT INTO sales_added AS s (day, gross) VALUES ($2, $3)
   ON CONFLICT (day) DO UPDATE SET gross = s.gross + EXCLUDED.gross;
   ```

6. **Hard.** Write everything before November from `daily_sales` to a Parquet
   file, and answer "sales by month" with one query over that file and the
   table. What has to happen when an October order is refunded?

## Mini-project

Give Selma her dashboard. It shows the last 30 days, one line per day, including
the days on which she sold nothing. Each line also has the total of the last
seven days. Put an HTTP endpoint in front of it, and run the consumer behind it.

Then make trouble. Write a script that pays for and refunds a few hundred orders
at random, some of them from last month. Meanwhile it kills the consumer with
`kill -9` every few seconds and starts it again. Every so often it should set
the consumer's offset back to zero.

You're done when all of this is true:

- Two seconds after the script ends, `check.sql` returns no rows for the whole
  period.
- The endpoint never reads `orders` or `payments`. Prove it with
  `EXPLAIN (ANALYZE)`, and read fewer than ten pages of `daily_sales`.
- With the consumer stopped, the dashboard says how old its numbers are.

## Sources

[^abadi]:
    Daniel J. Abadi, Samuel R. Madden, and Nabil Hachem,
    [_Column-Stores vs. Row-Stores: How Different Are They Really?_](https://www.cs.umd.edu/~abadi/papers/abadi-sigmod08.pdf),
    SIGMOD, 2008.

[^parallel]:
    PostgreSQL Global Development Group,
    [_How Parallel Query Works_](https://www.postgresql.org/docs/18/how-parallel-query-works.html),
    PostgreSQL 18 Documentation, 2025.

[^resource]:
    PostgreSQL Global Development Group,
    [_Resource Consumption_](https://www.postgresql.org/docs/18/runtime-config-resource.html),
    PostgreSQL 18 Documentation, 2025.

[^hot-standby]:
    PostgreSQL Global Development Group,
    [_Hot Standby_](https://www.postgresql.org/docs/18/hot-standby.html),
    PostgreSQL 18 Documentation, 2025.

[^repl-config]:
    PostgreSQL Global Development Group,
    [_Replication_](https://www.postgresql.org/docs/18/runtime-config-replication.html),
    server configuration, PostgreSQL 18 Documentation, 2025.

[^slots]:
    PostgreSQL Global Development Group,
    [_pg_replication_slots_](https://www.postgresql.org/docs/18/view-pg-replication-slots.html),
    PostgreSQL 18 Documentation, 2025.

[^refresh]:
    PostgreSQL Global Development Group,
    [_REFRESH MATERIALIZED VIEW_](https://www.postgresql.org/docs/18/sql-refreshmaterializedview.html),
    PostgreSQL 18 Documentation, 2025.

[^stats]:
    PostgreSQL Global Development Group,
    [_The Cumulative Statistics System_](https://www.postgresql.org/docs/18/monitoring-stats.html),
    PostgreSQL 18 Documentation, 2025.

[^duckdb]:
    DuckDB Foundation, [_Why DuckDB_](https://duckdb.org/why_duckdb), 2026.

[^duck-readme]:
    pg_duckdb contributors,
    [_pg_duckdb_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/README.md),
    README, version 1.2.3, 2026.

[^duck-compile]:
    pg_duckdb contributors,
    [_Compilation_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/compilation.md),
    version 1.2.3, 2026.

[^duck-settings]:
    pg_duckdb contributors,
    [_Settings_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/settings.md),
    version 1.2.3, 2026.

[^duck-types]:
    pg_duckdb contributors,
    [_Types_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/types.md),
    version 1.2.3, 2026.

[^duck-foreign]:
    pg_duckdb contributors,
    [_Foreign tables_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/foreign_tables.md),
    version 1.2.3, 2026.

[^duck-gotchas]:
    pg_duckdb contributors,
    [_Syntax Guide & Gotchas_](https://github.com/duckdb/pg_duckdb/blob/v1.2.3/docs/gotchas_and_syntax.md),
    version 1.2.3, 2026.

[^motherduck]:
    Jacob Matson and Jelte Fennema-Nio,
    [_Announcing Pg_duckdb Version 1.0_](https://motherduck.com/blog/pg-duckdb-release/),
    MotherDuck, 2025. Written for version 1.0 by a company that sells a service
    around DuckDB.

[^bigquery]:
    Google Cloud,
    [_Loading Parquet data from Cloud Storage_](https://docs.cloud.google.com/bigquery/docs/loading-data-cloud-storage-parquet),
    BigQuery documentation, 2026.

[^parquet]:
    Apache Software Foundation,
    [_File Format_](https://parquet.apache.org/docs/file-format/), Apache
    Parquet documentation, 2026.

## Further reading

- Abadi, Madden, and Hachem's paper, cited above. They try to build a column
  store out of a row store's own parts, fail in instructive ways, and explain
  each failure.
- Henrietta Dombrovskaya, Boris Novikov, and Anna Bailliekova, _PostgreSQL Query
  Optimization_, 2nd edition, Apress. Read the chapters on long queries for what
  to do when a full scan is the right plan.
- Martin Kleppmann and Chris Riccomini, _Designing Data-Intensive Applications_,
  2nd edition, O'Reilly, 2026, for the longer story of why analytical systems
  became separate systems.
