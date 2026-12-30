---
title: Capstone
summary:
  Every part of the platform in one database at the same time. One order goes
  through all of it. Then we break it on purpose and count what was lost.
type: open
status: reviewed
tags: [postgresql, architecture, reliability]
last-verified: 2026-12-30
chapter: 22
terms:
  game day: "#break-it-on-purpose"
---

# Capstone

## Assemble the platform

"Does it work?" asks Leyla. She has her coat on already, and it's a small
question on the way out.

"Every part has tests," says Kofi.

"That isn't what I asked."

It isn't. The queue has been tried with a table full of jobs, and the search
with a table full of menus. A script has killed the worker at ten moments of a
refund. But each of those chapters began by starting over, with fresh data and
an empty server. Nobody has ever searched for a dish while a courier was being
picked. Nobody knows what the push messages do while a report is running,
because the two have never been in the same room.

So Kofi stays. It's Friday, 4 December, and he puts all of it into one database
on his laptop. Then he plays last Friday again, starting a few minutes before
seven, with Bram on his sofa and hungry.

You can do the same. You need the image with the extensions from
[chapter 13](./full-text-search.md), and about 12 GB of free disk. By the end
there'll be several copies of everything. Start with empty volumes, because
[chapter 21](./from-one-instance-to-many.md) may have left a backup in one of
them. The first `docker compose` line deletes the book's databases:

```sh
export COMPOSE_FILE=compose.yaml:compose.extensions.yaml
export COMPOSE_FILE=$COMPOSE_FILE:ops/compose.backup.yaml:capstone/compose.yaml
docker compose --profile '*' down -v
docker compose up -d --build --wait
docker compose exec db psql -U delivery -f /code/schema.sql
docker compose exec db psql -U delivery -q -f /code/seed.sql

bash capstone/assemble.sh
```

[`assemble.sh`](./code/capstone/assemble.sh) turns on the archive from chapter
21 and loads every chapter's `schema.sql` in the order of the book. Then it
takes a base backup and starts a standby. It took 41 seconds here. The order
matters more than you'd expect from files that were written to stand alone:

| Loaded     | Brings                                                   | Needs                                                      |
| ---------- | -------------------------------------------------------- | ---------------------------------------------------------- |
| 3, 4, 6    | constraints, price history, indexes, the dishes' options | the seed, and nothing in it that breaks a rule             |
| 7, 8       | `jobs`, `events`                                         | nothing, and nearly everything below needs them            |
| 9 to 12    | cache, leases and limits, schedules, workflows           | `jobs`, which is where a run or a workflow starts          |
| 13 to 17   | search, embeddings, maps, partitions, daily sales        | `jobs` for the embeddings, `events` for the sales          |
| 18, 19, 20 | the audit log, sessions and policies, the schema `api`   | finished tables, since they put triggers and rules on them |
| 21         | a key for every job that leaves the server               | `jobs` again                                               |

That makes 37 tables and three materialized views. The database has grown from
928 MB to 1,139 MB, and the largest newcomer is
[chapter 14](./vector-search.md)'s embeddings, with 79 MB.

Two things were missing. [Chapter 19](./auth-and-multi-tenancy.md) signs in
restaurants, [chapter 20](./api-layer.md) wants to know which customer is
asking, and nothing in between made a session for a customer. That's a table
with three columns now.

The other one we've met before, in [chapter 17](./analytics.md).
[Chapter 12](./durable-workflows.md) books a refund and publishes nothing, so
the daily sales would never hear of it. The trigger that chapter 17 wrote for
this has to be there from the first order on. Both are at the end of
[`capstone/schema.sql`](./code/capstone/schema.sql), and they're the kind of
thing you find on any such evening. Every part had passed its tests.

The code is one program, [`cmd/platform`](./code/cmd/platform/main.go). It has
the API, a worker for all kinds of jobs, two readers of the event log, and the
scheduler. Nearly all of it is wiring. This is how the worker gets its handlers:

```go
func Handlers(
	pool *pgxpool.Pool, outside refund.Outside,
) map[string]queue.Handler {
	handlers := flow.Handlers(pool, outside.Flow())
	maps.Copy(handlers, timeseries.Handlers)
	handlers[vectors.JobKind] = vectors.Handler(pool,
		vectors.Recorded(pool, model))
	handlers["assign_courier"] = assign
	handlers["send_push"] = push(outside)
	handlers["sweep"] = scheduled(sweep)
	handlers["refresh_views"] = scheduled(refreshViews)
	return handlers
}
```

```mermaid
flowchart LR
  accTitle: The assembled platform
  accDescr: Phones and restaurants talk to the API. The API and a background program both use the main Postgres instance. The background program also calls the other companies. The main instance streams its log to a standby and copies it to an archive.
  A[Phones, kitchens] --> B[API]
  B --> M[(Postgres)]
  W[Worker, readers, clock] <--> M
  W --> O[Bank, kitchen, push]
  M -->|"log, streamed"| S[(Standby)]
  M -->|"log, in files"| X[(Archive)]
```

_Figure: The six stores from chapter 0 are tables in one box. Everything to its
right exists so that we can lose the box._

Chapter 21 moved the push messages to an instance of their own. We leave them in
here, because a laptop has only one disk anyway, and because today we want
everything to get in each other's way.

## One order, end to end

There's a problem with playing last Friday again. In the seed, Bram has already
ordered. So [`evening.sql`](./code/capstone/evening.sql) takes order 999963 out,
sets the counter so that the next order gets that number, and signs Bram in:

```sh
docker compose exec db psql -U delivery -f /code/capstone/evening.sql

go build -o /tmp/book/ ./cmd/platform ./cmd/customers ./cmd/fake-provider \
  ./cmd/deliver-order ./cmd/add-staff
/tmp/book/fake-provider     # in a second terminal
/tmp/book/platform          # in a third
```

The platform uses the real clock. (The dates in the output are from the day we
ran it.) So the program also plays the phones of the couriers who were at work
when the seed ended. Without that, [chapter 15](./geospatial.md) would think
they had all gone home a month ago.

Bram has had one thing on his mind since lunch:

```sh
api=http://127.0.0.1:8022
bram='__Host-customer=customer-14571'
curl -s "$api/search?q=kunefe" | jq -c '.cuisines, .hits[0]'
curl -s $api/restaurants/1644/page | jq -c '{orders, rating, typical_minutes}'
```

```text
{"turkish":400}
{"id":7178,"name":"[[Kunefe]]","price":4.00,"restaurant":"Old Town ...
{"orders":300,"rating":4.4,"typical_minutes":30}
```

Four hundred restaurants would make him one, and one of them would do it for
4.00. He goes to Quiet Table 1644 anyway, where it costs 11.50, because he knows
theirs. A kunefe, then, and a cheese pide and a doner plate, so that it counts
as dinner:

```sh
curl -s -b $bram $api/orders -H 'Idempotency-Key: 5d1c' \
  -d '{"restaurant_id": 1644, "dishes": [32878, 32865, 32872]}'
```

```text
{"order_id":999963,"total":"34.50"}
```

The Wi-Fi hardly reaches his sofa, so the phone sends that twice. It gets the
same answer twice, and there is one order. What happened behind that answer is
the reason for this book, so here it is as code. `once` is
[chapter 12](./durable-workflows.md)'s, and everything inside it is one
transaction:

```go
return once(r, s.Pool, user, b,
	func(ctx context.Context, tx pgx.Tx) (Placed, error) {
		return place(ctx, tx, user, b)
	})
```

`place` writes the order, its three lines, and the payment. It queues a job for
the courier and publishes two events. In [chapter 0](./premise-and-setup.md)
this was where the process could die between Postgres and RabbitMQ. There isn't
a between anymore.

Seven minutes later Bram looks at the total and gets sensible. He takes the
kunefe off:

```sh
curl -s -b $bram -X POST $api/orders/999963/lines/1/refund \
  -H 'Idempotency-Key: 77aa'
```

You may remember how that went the first time. A deployment stopped the server
between the bank and the kitchen, and he found a dessert in the bag that he
hadn't paid for. Tonight it's a workflow with a log, and the kitchen hears about
it first.

Selma hears about it too, and she'd just put the syrup on. She signs in and does
what any owner does with one kunefe too many:

```sh
echo 'extra syrup on the kunefe' |
  /tmp/book/add-staff 1644 selma@quiet-table.example
curl -s -c /tmp/jar $api/login -d email=selma@quiet-table.example \
  --data-urlencode 'password=extra syrup on the kunefe'
curl -s -b /tmp/jar -X PUT "$api/dishes/32878/price?price=8.00"
```

```text
{"id":32878,"name":"Kunefe","price":8.00}
```

For Selma it's one click. Look at who had a hand in it:

```sql
SELECT a.actor, a.op, a.old_row ->> 'price' AS was, a.new_values, p.price,
       upper(p.valid_during) AS until
FROM audit_log AS a
JOIN menu_prices AS p ON p.menu_item_id = a.row_id;
```

```text
      actor      |   op   |  was  |   new_values    | price |    until
-----------------+--------+-------+-----------------+-------+--------------
 restaurant:1644 | UPDATE | 11.50 | {"price": 8.00} |  8.00 |
 restaurant:1644 | UPDATE | 11.50 | {"price": 8.00} | 11.50 | 2026-12-28...
```

The session said which restaurant she is
([chapter 19](./auth-and-multi-tenancy.md)). The policy hid everybody else's
dishes, so when she tries dish 1, the answer is `not found`. One trigger wrote
the audit log and another closed the old price and opened the new one. The
cached page was deleted, and the next visitor got 8.00. All of that was one
commit. If any of it had failed, the kunefe would still cost 11.50 everywhere.

Then a courier rings at the restaurant, and ten seconds later at Bram's door.
(It's a small city tonight.) The pickup is a statement by hand, since our
couriers have no app:

```sql
WITH o AS (
  UPDATE orders SET status = 'picked_up'
  WHERE id = 999963 AND courier_id IS NOT NULL AND status = 'placed'
  RETURNING id, user_id, status
)
INSERT INTO events (topic, key, payload)
SELECT 'order.status_changed', id::text, jsonb_build_object(
  'order_id', id, 'user_id', user_id, 'status', status)
FROM o;
```

```sh
/tmp/book/deliver-order 999963
curl -s -b $bram $api/orders/999963/review \
  -d '{"rating": 5, "body": "Nothing extra in the bag this time."}'
```

Now ask the database what it remembers. [`trace.sql`](./code/capstone/trace.sql)
collects every row with this order's number on it and sorts them by time:

```sh
docker compose exec db psql -U delivery -v order=999963 \
  -f /code/capstone/trace.sql
```

```text
   after   |     table      |               what
-----------+----------------+-----------------------------------
 00:00.000 | orders         | placed, 34.50
 00:00.000 | payments       | charge 34.50
 00:00.000 | events         | order.placed
 00:00.000 | events         | payment.succeeded
 00:00.035 | events         | order.status_changed, courier 540
 00:08.110 | workflow_steps | strike the dish
 00:08.113 | workflow_steps | return the money
 00:08.116 | payments       | refund 11.50
 00:08.116 | events         | payment.succeeded
 00:08.116 | workflow_steps | book the refund
 00:08.120 | workflow_steps | wait for the bank
 00:25.843 | events         | order.status_changed
 00:28.144 | workflow_steps | send the receipt
 00:35.317 | events         | order.delivered
 00:35.317 | orders         | delivered
 00:39.352 | reviews        | 5 stars
```

The whole evening took 39 seconds, since nobody had to cook. The first four
lines have the same time because they are one transaction. And 35 milliseconds
later there's a courier. Number 540 is Bas, who had been sitting on a wall on
the right side of the river. The job that found him isn't in the list. It was
deleted in the transaction that wrote his name, so a finished job leaves nothing
behind but its result.

The refund is four steps and a wait. The bank and the kitchen are other
companies, so each of those steps is logged when it's done. If we'd crashed
before the log, the step would have been repeated. "Wait for the bank" is twenty
seconds here and three days in chapter 12, and no program holds its breath for
it.

```mermaid
sequenceDiagram
  accTitle: Bram's order through the platform
  accDescr: Bram's order commits the order, payment, job, and events at once. The worker takes the job and writes the courier. Later the delivery commits an event, a reader turns it into a push job, and the worker sends it to the push service.
  participant B as Bram
  participant A as API
  participant P as Postgres
  participant W as Worker
  participant R as Reader
  B->>A: order, with a key
  A->>P: order, payment, job, events
  A-->>B: 999963
  W->>P: take the job
  W->>P: courier, and delete the job
  R->>P: read "delivered", queue a push
  W->>B: "Your food is here."
```

_Figure: The parts never call each other. Each one reads a row that another one
has committed._

The last line in the picture went over the network, and it left its trace on the
other side:

```text
/kitchen/strike  done      key=refund-999963-1/strike the dish
/refunds         done      key=refund-999963-1/return the money
/push            done      key=event-5
/mail            done      key=refund-999963-1/send the receipt
/push            done      key=event-6
```

Nobody told the sales report anything either. It read the two payment events:

```sql
SELECT day, orders, gross, refunds, net FROM daily_sales
WHERE restaurant_id = 1644 AND day > '2026-11-27';
```

```text
    day     | orders | gross | refunds |  net
------------+--------+-------+---------+-------
 2026-12-28 |      1 | 34.50 |   11.50 | 23.00
```

So Selma sees what Bram paid, to the cent, including the refund that used to
tell nobody. [`check.sql`](./code/analytics/check.sql) adds up the whole year
the slow way and finds no difference.

## Load test it

One customer is a demo. What about dinner?

`pgbench` can run several scripts at once and pick between them by
weight.[^pgbench] Ours has three. For every
[checkout](./code/capstone/checkout.sql) there are about five
[searches](./code/capstone/search.sql) and twenty looks at an
[order screen](./code/capstone/screen.sql), because that's what people do while
they wait. The weights are a guess. Take yours from `pg_stat_statements`. Leave
the platform running while you do it, or you'll test an empty kitchen:

```sh
docker compose exec db psql -U delivery \
  -c "SELECT pg_stat_statements_reset()"
docker compose exec db pgbench -U delivery -n -c 4 -T 10 \
  -f /code/capstone/screen.sql@20 -f /code/capstone/search.sql@5 \
  -f /code/capstone/checkout.sql@1 delivery
```

```text
number of clients: 4
duration: 10 s
number of transactions actually processed: 21963
number of failed transactions: 0 (0.000%)
latency average = 1.829 ms
tps = 2187.549365 (without initial connection time)
SQL script 1: /code/capstone/screen.sql
 - 16994 transactions (77.4% of total)
 - latency average = 0.972 ms
 - latency stddev = 6.669 ms
SQL script 2: /code/capstone/search.sql
 - 4124 transactions (18.8% of total)
 - latency average = 3.744 ms
 - latency stddev = 13.330 ms
SQL script 3: /code/capstone/checkout.sql
 - 845 transactions (3.8% of total)
 - latency average = 9.576 ms
 - latency stddev = 19.182 ms
```

The small print first. This was ten seconds with four clients, on an Apple M4
Pro where the database was held to one core. The load generator sat in the same
container and took its share of that core. The manual for `pgbench` says never
to believe a test that runs for only a few seconds, and wants at least a few
minutes.[^pgbench] We kept it short because the book was written on a laptop
that had other things to do. Run it with `-T 600`, more clients, and your own
hardware, and from another machine, before you put a number on a slide. Log
every transaction with `-l`, too, and look at the slowest five percent.

With that said, the number is 845 checkouts in ten seconds. The busiest minute
in our whole year had 25 orders. Even if we're wrong by a factor of ten, nobody
needs a second database for this.

The transactions per second are the least interesting result, though. The better
question is what the rest of the platform did meanwhile:

```sql
SELECT c.consumer, count(e.id) AS behind
FROM consumer_offsets AS c
LEFT JOIN events AS e ON (e.xid, e.id) > (c.xid, c.id)
GROUP BY c.consumer;

SELECT count(*) AS orders, count(courier_id) AS with_courier,
       (SELECT count(*) FROM jobs WHERE kind = 'assign_courier') AS jobs_left
FROM orders WHERE id > 1000000;
```

```text
   consumer    | behind
---------------+--------
 daily-sales   |     98
 notifications |     68

 orders | with_courier | jobs_left
--------+--------------+-----------
    845 |          278 |       567
```

Each reader of the event log was fewer than a hundred events behind at the end.
Ten seconds later both were at zero. The 567 orders without a courier were still
567, though, and they'd be the same in an hour. The log of the platform says
why, more than a thousand times:

```text
WARN failed job=... kind=assign_courier attempt=4
  error="geo: no free courier in reach"
```

We have run out of couriers. In ten seconds we found 278 free ones within reach
of a restaurant and gave each of them a dinner. The database would have gone on,
and there was nobody left to carry the food. If Marit hired a hundred more, it
would help more than any index in this book.

Here's what the database was doing with its time:

```sql
SELECT left(regexp_replace(query, '\s+', ' ', 'g'), 46) AS query, calls,
       round(total_exec_time) AS total_ms,
       round(mean_exec_time::numeric, 2) AS mean_ms
FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 5;
```

```text
                     query                      | calls | total_ms | mean_ms
------------------------------------------------+-------+----------+---------
 SELECT m.id, m.name, m.price, ts_rank(m.search |  4124 |     8176 |    1.98
 SELECT pg_advisory_xact_lock(hashtextextended( |  1344 |     6598 |    4.91
 WITH pickup AS ( SELECT p.location, z.area FRO |  1344 |     1491 |    1.11
 SELECT screen FROM api.order_screens WHERE id  | 16994 |      960 |    0.06
 INSERT INTO daily_sales AS d (restaurant_id, d |    10 |      138 |   13.82
```

Search is at the top, and it's fine there, because it does real work. The second
line is only waiting. Four workers stood in line for
[chapter 15](./geospatial.md)'s dispatch lock 1,344 times, mostly to be told
that there are no couriers. No index will help with that. The retries are what's
wrong, because an order that found nobody needn't ask again until a courier has
become free.

Then let everyone eat, and send the leftover jobs home with them:

```sql
UPDATE orders SET status = 'delivered', delivered_at = now()
WHERE id > 1000000 AND status = 'placed';
UPDATE jobs SET run_at = now() WHERE kind = 'assign_courier';
```

## Break it on purpose

By eight, Ines has come over to see why the light is still on. She looks at the
trace for a while and says it's very nice. Then she asks for the keyboard.

A planned failure, on a day when everybody is awake, is often called a _game
day_. Google's SRE book tells of one where the plan was to block access to a
single database out of a hundred. Within minutes, people couldn't reach key
systems, and the way back hadn't been tested either, so it didn't
work.[^sre-emergency] I'd still call it a good test, since they found out on a
day of their own choosing.

Before each of the four, write down what you think will happen. It's no fun
otherwise.

### Kill everything that isn't the database

[Chapter 7](./message-queue.md) killed a worker. Here the worker, the API, the
readers, and the scheduler are one process, so we kill them all, every two
seconds, with `kill -9`. Meanwhile [`customers`](./code/cmd/customers/main.go)
orders dinner as a hundred different people. If it gets no answer, it asks again
with the same key. Stop your platform first, because the script brings its own:

```sh
bash capstone/kill-platform.sh
```

```text
296 confirmed, 12 requests repeated, longest wait 0.2 s
orders confirmed:       296
orders in the table:    296
paid exactly once:      296
with a courier:         229
waiting for a courier:  67
couriers with two:      0
```

The platform died nine times in twenty seconds, and twelve requests got no
answer. The phones asked again, and nobody waited longer than a fifth of a
second. Every order that a customer was told about is there and was paid once.
The 67 without a courier have met the same shortage as in the load test, and
their jobs are still in the queue.

Chapters 7, 8, and 12 did this, and they all rely on the same idea. What matters
is in a table, so what's in memory can go.

### Hold a transaction

Start the platform again. Let everyone eat once more, with the two `UPDATE`s
from the load test, or there won't be a free courier for this one. Then be
Ruben's support tool, which corrects one name and forgets to commit. In `psql`:

```sql
SET application_name = 'support-tool';
BEGIN;
UPDATE users SET full_name = full_name WHERE id = 7;
```

Leave it like that and let people order for twenty seconds:

```sh
/tmp/book/customers -for 20s -pause 500ms >/dev/null
```

```sql
SELECT count(*) AS unread, max(now() - e.created_at) AS oldest
FROM events AS e
JOIN consumer_offsets AS c ON (e.xid, e.id) > (c.xid, c.id)
WHERE c.consumer = 'notifications';
```

```text
 unread |     oldest
--------+-----------------
    453 | 00:00:20.121233
```

All 156 orders went through, and 141 of them have a courier already. Every
dashboard about orders is green. And no customer in the city has received a
message since Ruben's tool touched user 7, who isn't even having dinner.
[Chapter 8](./event-bus.md) told us to expect it. The readers stop below the
oldest open transaction, whatever that transaction is about. It's still odd to
watch.

Finding the culprit takes one query, if every program sets its
`application_name`:

```sql
SELECT pid, application_name, state,
       date_trunc('second', now() - xact_start) AS open_for, backend_xid
FROM pg_stat_activity
WHERE backend_xid IS NOT NULL
ORDER BY xact_start LIMIT 1;
```

```text
 pid  | application_name |        state        | open_for | backend_xid
------+------------------+---------------------+----------+-------------
 1162 | support-tool     | idle in transaction | 00:00:21 |       11729
```

Ruben's transaction is number 11729, and every order placed since then has a
higher one. The readers can't know whether 11729 is going to publish something
too. If they read past it and it did, that event would be skipped for good. So
they wait, and here they wait for a tool that has nothing to say.

Roll it back, and a few seconds later there's nothing unread. Our
`idle_in_transaction_session_timeout` would have done it after ten minutes. That
protects the disk and the vacuum. For a message that says "your food is here",
ten minutes is the whole ride, so the tool's own role should have thirty
seconds.

Then Kofi says something that Ines writes down. If any long transaction that
writes will do this, don't we have some of our own? We do. Refreshing
`restaurant_summary` is a single statement that reads the year and writes the
result. It ran for 1.6 seconds, and by the end of it an event had gone unread
for 2.2. That's nothing today. With ten times the orders it may well be a city
without messages for a quarter of a minute, every time.

So the schedule in `capstone/schema.sql` does it once a day, at four in the
morning. [Chapter 9](./cache.md) told you once a minute. (The front page that
will read the view isn't built yet, so nobody has complained.) You can't find
that in chapter 8 or in chapter 9. It takes both.

### Abandon a slot

The standby reads the log through a replication slot, and the slot promises to
keep whatever the standby hasn't read. So stop the standby, as if someone had
unplugged it to vacuum behind the rack. Then write a lot, twice:

```sh
docker compose stop standby
```

```sql
CREATE TABLE copy_1 AS SELECT * FROM order_items;
CREATE TABLE copy_2 AS SELECT * FROM order_items;
CHECKPOINT;

SELECT active, wal_status, pg_size_pretty(safe_wal_size) AS safe
FROM pg_replication_slots WHERE slot_name = 'standby';
```

This is the last query at the start, after each copy, and after the checkpoint:

```text
 active | wal_status |  safe
--------+------------+---------
 t      | reserved   | 265 MB
 f      | reserved   | 54 MB
 f      | unreserved | -156 MB
 f      | lost       |
```

`safe_wal_size` is how much can still be written before the slot is in
danger.[^slots] Each copy used up about 210 MB of it. The first one fitted into
the 265 MB, and the second went 156 MB over. The slot was still `unreserved`
then, and only the checkpoint made it `lost`. We set `max_slot_wal_keep_size` to
256 MB, which is small on purpose. Without that setting the slot would keep
everything, and you'd learn about the unplugged standby when the primary ran out
of disk. With it, Postgres gives up on the standby and saves the primary, which
is the one taking orders.

Is the standby lost, then? Start it again and read its log:

```text
FATAL:  could not start WAL streaming: ERROR:  can no longer access
        replication slot "standby"
DETAIL:  This replication slot has been invalidated due to "wal_removed".
LOG:  waiting for WAL to become available at 0/FC000018
```

It can't have its slot back, and it complains about that every five seconds. But
its data was only 14 seconds old when we looked. It got the missing files from
the archive, because [`settings.sql`](./code/capstone/settings.sql) has a
`restore_command`. A standby that can reach the archive can always catch up from
there, for as long as the archive keeps the files.[^warm-standby] It will now
stay up to a minute behind, since it only gets whole files. A new slot of the
same name puts it back on the live stream:

```sql
SELECT pg_drop_replication_slot('standby');
SELECT pg_create_physical_replication_slot('standby', true);
DROP TABLE copy_1, copy_2;
```

`pg_stat_replication` agrees a few seconds later:

```text
   state   | behind
-----------+---------
 streaming | 0 bytes
```

We'd written "rebuild the standby" on our list of guesses. This was better.

### Lose the primary

Now the one that everybody asks about. The platform is running and people are
ordering. The connection string has a list of servers in it, and pgx tries them
in order until it finds one that accepts writes:[^pgx-hosts]

```sh
export DATABASE_URL="postgres://delivery:delivery@127.0.0.1:5432,\
127.0.0.1:5433,127.0.0.1:5434/delivery?target_session_attrs=read-write"
```

(The third is for later.) Restart the platform with it. Then place orders, and
eight seconds in, pull the plug. We gave ourselves five seconds to notice, which
is generous to us, and promoted the standby by hand:

```sh
/tmp/book/customers -for 25s >/tmp/confirmed.txt &
sleep 8
docker compose kill db
sleep 5
docker compose exec standby psql -U delivery -c "SELECT pg_promote()"
wait
```

```text
304 confirmed, 97 requests repeated, longest wait 5.4 s
```

`/tmp/confirmed.txt` has the key of every order that a customer was told is
fine. Those keys are also in `idempotency_keys`, in the transaction that wrote
the order. So [`lost.sql`](./code/capstone/lost.sql) can ask the new primary
which of them it has never heard of:

```sh
docker compose exec -T standby psql -U delivery \
  -f /code/capstone/lost.sql </tmp/confirmed.txt
```

```text
 confirmed | lost
-----------+------
       304 |    0
```

The platform wasn't restarted and nobody edited a file. The longest anyone
waited was 5.4 seconds, and five of those were us, pretending to be asleep.

Don't read too much into the zero. The standby sits on the same laptop, and
replication is asynchronous, so the zero only means that nothing was on its way
in that moment. [Chapter 21](./from-one-instance-to-many.md) held up the stream
for a second and lost an order. On a real network you'll get a small number, and
now you have a way to count it.

Two things did disappear. The cache came up empty, and so did the token buckets,
because unlogged tables aren't copied to a standby.[^unlogged] The new primary
also has no slots, and no standby of its own.

> [!WARNING]
>
> The old primary must not come back. It's the first name in our connection
> string, and it would accept orders with pleasure, beside the new one.

So remove it before somebody helpful restarts it. Then take a new base backup
from the server that's in charge now:

```sh
docker compose rm -f db
docker compose exec standby bash -c 'mv /backup/base /backup/base-old &&
  pg_basebackup -U delivery -D /backup/base -c fast'
```

## Recovery drill

It's nine. There's one server left, and nothing behind it. This is the state in
which people go home, because the incident is over.

"And if that one goes too?" says Ines.

Then there's the archive. It holds the backup from a minute ago and every piece
of the log since then. A piece is copied when it's full or a minute old. Let
people order at an easy pace, and take away the last database in the building:

```sh
/tmp/book/customers -for 100s -pause 1s >/tmp/confirmed.txt &
sleep 80
docker compose kill standby
time docker compose --profile restore up -d --wait --no-deps restored
wait
```

`TARGET` isn't set this time, so the server reads to the end of the archive and
opens. Its log shows how far it got:

```text
LOG:  restored log file "0000000200000000000000FE" from archive
LOG:  restored log file "0000000200000000000000FF" from archive
LOG:  last completed transaction was at log time 2026-12-28 18:16:17.898279+00
LOG:  selected new timeline ID: 3
LOG:  database system is ready to accept connections
```

It took 2.7 seconds, and the platform found the third name in its list by
itself. That time says very little about yours. Our database is 1.2 GB, the
backup was a minute old, and it was on the same disk. For a large one, nearly
all of the time goes into copying, so that's what you should measure.

Then ask for the damage:

```sh
docker compose exec -T restored psql -U delivery \
  -f /code/capstone/lost.sql </tmp/confirmed.txt
```

```text
 confirmed | lost
-----------+------
       392 |   80
```

Eighty people have paid. They have a confirmation on their phone, and they're
waiting for food that no kitchen knows about. They ordered after the last piece
of log was copied and before the lights went out. We set `archive_timeout` to a
minute, and we were lucky, because the last piece was only 20 seconds old. In
100 seconds we had 392 confirmations, or almost four a second. That makes about
80 in 20 seconds, and more than two hundred dinners in a full minute.

The orders that did come back are in good shape. No job, event, or workflow step
points at an order that's gone, because they were lost with it, in the same
transactions. With seven systems you'd now be comparing seven backups from seven
different moments. Here there's one moment, and everything agrees on it.

What's outside doesn't agree. In real life, the bank would now have 80 charges
that we don't. (Ours never charged anybody, so you'll have to imagine them.)
Send the order's key along with each charge, as
[chapter 12](./durable-workflows.md) does with refunds. Then you can ask the
bank for its list and match it line by line. Ruben can work through what's left,
or you could let the phones send their orders again with the keys they had.
Exercise 6 does that.

This is what the evening came to:

| We broke                 | What customers noticed                 | Lost                | What saved it                       |
| ------------------------ | -------------------------------------- | ------------------- | ----------------------------------- |
| The platform, nine times | an answer 0.2 seconds late             | nothing             | leases, offsets, idempotency keys   |
| A transaction left open  | no messages for as long as it was open | nothing             | one query, and a timeout            |
| A slot without a reader  | nothing                                | the slot            | a limit, and the archive            |
| The primary              | no ordering for 5.4 seconds            | nothing, this time  | a standby, and two names in the URL |
| The last server as well  | food that doesn't come                 | 80 confirmed orders | the archive, up to its last file    |

Only the last row lost what a customer had been promised. If a minute is too
much for you, stream the log to the archive instead of copying finished files.
`pg_receivewal` does that.[^receivewal] A second standby in another building
helps as well. If zero is the only number you can accept, turn on synchronous
replication and pay for it with every order
([chapter 21](./from-one-instance-to-many.md)).

## Final scorecard

Kofi gets out the old list of tools and draws a line through all fifteen. Ines
asks what he paid for them, and that takes longer.

It was about 3,000 lines of Go and 1,300 of SQL, without the tests. We own those
now. If the lease in the queue has a bug, there's no vendor to write to. There
are 211 MB more in the database, which is nothing, and more work for one
autovacuum, which isn't.

And all our eggs are in one basket now. For the five seconds without a database,
nobody could order. Nobody could read a menu, search, or sign in either. Seven
systems would have kept some of those alive. I doubt that anyone would have got
dinner out of it.

On the other side there's one thing to back up and one thing to be good at. Dan
McKinley suggests that a company gets about three innovation tokens to spend on
technology that isn't boring.[^boring] He'd let us have the cron server for
free. That still leaves more than three.

| Part              | What it costs us                           | We'd move it when                                 |
| ----------------- | ------------------------------------------ | ------------------------------------------------- |
| Documents (6)     | a change rewrites the whole document       | large documents change a little, all day          |
| Queue (7)         | vacuum, and our own lease code             | the oldest job ages while workers are idle        |
| Event log (8)     | readers wait for the slowest writer        | many teams want to read, or replays slow checkout |
| Cache (9)         | a query on the primary for every look      | vacuum never finishes with the cache table        |
| Limits (10)       | a write for every request                  | someone attacks us                                |
| Schedules (11)    | intervals only, no holidays                | customers make schedules of their own             |
| Workflows (12)    | an engine without branches or signals      | we add to the engine more than to the flows       |
| Search (13)       | simple ranking                             | somebody tunes relevance full time                |
| Vectors (14)      | an index that has to fit in memory         | it doesn't                                        |
| Maps (15)         | straight lines, no streets                 | couriers are near on the map and late at the door |
| Time-series (16)  | no compression, one server for all writes  | raw rows must stay for years                      |
| Reports (17)      | a rollup for every question                | analysts arrive, with other data to join          |
| Audit, feeds (18) | every feed is a slot, and you've met those | a third reader wants one                          |
| Sign-in (19)      | no single sign-on, no second factor        | a customer's auditor sends a list                 |
| API (20)          | JSON is built on the primary's core        | answers need another system                       |

Some of it should go sooner, whatever our numbers are. I'd start with our own
code around the edges, and leave the data where it is.

The backup scripts go first. An archive made with `cp` on the same disk is good
enough to learn from. For real orders, use pgBackRest or a managed Postgres, and
let Patroni or the provider do the failover. Nobody at this company should be
writing their own version of that.

The queue is next. River does the same work with a table of its own, and now we
know what to ask of it. Moving means changing the few places that insert a job.
Our workflow engine can go the same way, to DBOS, once there are more than three
or four flows.

Attacks belong at the edge. Our limiter is fair to customers who tap too fast.
Against a botnet, it's a database that does a write for each of their requests.
A CDN or nginx should turn those away before they get to us.

Sign-in goes with the first big customer. A chain with forty restaurants will
ask for single sign-on. Then Keycloak or Auth0 does the login, and the sessions
and policies stay as they are. And Nadia's heavy questions should run on the
standby, which had little to do until nine o'clock tonight.

We also owe a few things that a laptop forgives. Checkout, search, and the
worker still connect as the superuser `delivery`. The bank is a program we wrote
ourselves, and it's far too polite. Nobody gets a call when a slot goes
inactive, because [chapter 21](./from-one-instance-to-many.md)'s alerts aren't
connected to anything. I'd do those three before the first real order.

I'd start this way again, for a company of this size. Dinner would have to be a
hundred times busier before the database complained, and by then we could afford
somebody who knows Kafka. If you have five teams who all deploy on their own, or
a million events a second, you need a different book.

It's half past nine. Kofi writes to Leyla: "It works. We broke it five ways and
lost 80 orders, all of them made up." He looks at that for a while and leaves
it. Ines has closed the lid of his laptop, which counts as losing the primary
again.

Neither of them has eaten. Kofi opens the app, the real one, and there's a place
in the west that does a good kunefe. He orders two. He knows what happens now.
An order, a payment, two events, and a job go into one transaction, and some
milliseconds later a courier has a name. For a moment he thinks about opening a
terminal to watch.

Then he puts his phone down.

## Exercises

Solutions are in [appendix A](./solutions.md). Exercise 6 wants the restored
server as the last drill left it, so do that one first. For the others, start
over with the commands from the beginning of the chapter. Load `evening.sql` as
well, since it signs the customers in, and start `fake-provider` and the
platform. When you're done, `docker compose --profile '*' down -v` gives you
your disk back.

1. **Easy.** Start a second copy of the platform with `-addr 127.0.0.1:8023` and
   send half of the customers there. Which parts share the work, and which one
   now happens twice? Find it in the data.
2. **Easy.** Repair this one. Somebody has run
   `ALTER TABLE payments DISABLE TRIGGER publish_refund` "for a quick import"
   and gone home. Place an order, wait five seconds, and refund a dish. Find the
   missing amount with `check.sql`. Then put it right, for today and for the
   next refund. Why did we have to wait?
3. **Medium.** Write the query for the most useful alert of the evening: paid
   orders in `placed` or `preparing` that have no courier, and no job that would
   find one. It isn't empty. Explain what you find, and fix it with one
   `INSERT`.
4. **Medium.** The audit log says `restaurant:1644`. Selma's nephew has a login
   as well, and one of the two sold a kunefe for 0.80. Make the log say who it
   was. The role `app` isn't allowed to read `sessions`, and it should stay so.
5. **Medium.** Repair this one. Run the statement below, order a few dinners,
   and watch the messages with the first query from the load test. Bring them
   back without losing any, and then change the code so that the next event of
   this kind can't stop them.
6. **Hard.** Eighty orders were lost (you'll have a number of your own), and
   `/tmp/confirmed.txt` has every key with its basket. Write a loop that gives
   those people their dinner, without knowing which of them are missing and
   without a second dinner for anybody. What could still be wrong with an order
   that you've brought back this way?

The event for exercise 5:

```sql
INSERT INTO events (topic, key, payload) VALUES ('order.delivered', '7',
  '{"order_id": 7, "user_id": "seven", "status": "delivered"}');
```

## Sources

[^pgbench]:
    PostgreSQL Global Development Group,
    [_pgbench_](https://www.postgresql.org/docs/18/pgbench.html), PostgreSQL 18
    Documentation, 2025.

[^sre-emergency]:
    Corey Adam Baye,
    [_Emergency Response_](https://sre.google/sre-book/emergency-response/), in
    _Site Reliability Engineering_, O'Reilly, 2016.

[^slots]:
    PostgreSQL Global Development Group,
    [_pg_replication_slots_](https://www.postgresql.org/docs/18/view-pg-replication-slots.html),
    PostgreSQL 18 Documentation, 2025.

[^warm-standby]:
    PostgreSQL Global Development Group,
    [_Log-Shipping Standby Servers_](https://www.postgresql.org/docs/18/warm-standby.html),
    PostgreSQL 18 Documentation, 2025.

[^pgx-hosts]:
    Jack Christensen,
    [_pgconn_](https://pkg.go.dev/github.com/jackc/pgx/v5/pgconn), package
    documentation of pgx, version 5.14.1, 2026.

[^unlogged]:
    PostgreSQL Global Development Group,
    [_CREATE TABLE_](https://www.postgresql.org/docs/18/sql-createtable.html),
    PostgreSQL 18 Documentation, 2025.

[^receivewal]:
    PostgreSQL Global Development Group,
    [_pg_receivewal_](https://www.postgresql.org/docs/18/app-pgreceivewal.html),
    PostgreSQL 18 Documentation, 2025.

[^boring]:
    Dan McKinley,
    [_Choose Boring Technology_](https://mcfunley.com/choose-boring-technology), 2015.

## Further reading

- Dan McKinley's essay, cited above, is the one to send to a colleague who wants
  a sixteenth system. It's short, and it's kinder than its title.
- Corey Adam Baye's chapter, also above, has three emergencies: one that they
  planned, one from a change, and one from a process. The planned one is the
  worst advertisement for untested ways back that I know.
- The handbook's entry on
  [backups and disaster recovery](../../system-design/reliability/backups.md),
  for how to decide what a minute of orders is worth before you lose one.
