---
title: Event bus
summary:
  How to tell many readers about one fact from a Postgres table, why a reader
  that remembers the last id loses events, and what to do about it.
type: role
status: reviewed
tags: [postgresql, events, replication]
last-verified: 2026-12-30
chapter: 8
terms:
  event log: "#how-it-works"
  offset: "#how-it-works"
  transactional outbox: "#1-an-outbox-and-one-relay"
  xid8: "#2-a-log-that-readers-can-trust"
  pg_snapshot_xmin: "#where-its-safe-to-read"
  LISTEN and NOTIFY: "#a-doorbell"
  logical decoding: "#3-logical-decoding"
  replication slot: "#3-logical-decoding"
---

# Event bus

## TL;DR

- An event is a row, written in the transaction that makes it true. Readers
  don't take it away. Each one keeps its own place in the log.
- A reader that remembers the last `id` will lose events, because ids become
  visible out of order. In our test it lost 496 of 20,000.
- Read only what lies below `pg_snapshot_xmin(pg_current_snapshot())`, in the
  order `(xid, id)`. The price is that one long write transaction holds up every
  reader.
- Save a reader's place in the same transaction as its results, and a crash
  repeats nothing in your database.
- `NOTIFY` is a doorbell. It carries no history, and inside a busy transaction
  it's an expensive one.
- Logical decoding reads the write-ahead log instead of a table. Set a limit on
  its slots before you create one, or a forgotten reader fills the disk.

## The problem

Freya Berg is standing in a doorway in the rain, pressing a button. She has
handed over the food, and the app wants her to confirm it. She taps _Delivered_.
A little wheel starts to turn.

Behind the wheel, the order service has updated the order. Now it's phoning
around. It tells the notification service, which sends the customer a message.
It tells payouts, so that Freya gets paid. Then it calls restaurant statistics,
and Ruben's support screen after that. Four teams wanted to know when an order
is delivered, and each of them asked for a call.

Restaurant statistics is being deployed. The call hangs for ten seconds and
fails, so the order service reports an error, and the app says _Try again_.
Freya does. The customer gets a second message about the same dinner, and
payouts books the same delivery twice. That's how Nadia in finance will spend
part of next month.

Nothing here needed the statistics team to be awake. A courier waited in the
rain for a dashboard. And next month a fifth team will ask for a call, because
calling is how you find things out around here.

The usual answer is Kafka, or NATS with JetStream. The order service publishes
one event, the broker keeps it, and every team reads it at its own
pace.[^kafka][^nats] That is the right shape. But it's also a second system to
write to, so the gap from
[chapter 0](./premise-and-setup.md#one-order-seven-systems) is back: the order
is saved, the process dies, and the event was never sent.

```mermaid
flowchart LR
  accTitle: Telling four teams, before and after this chapter
  accDescr: Before, the order service writes the order and calls four services one after another. After, it writes the order and one event to Postgres, and the four services read the event by themselves.
  subgraph Before
    A1[Order service] --> P1[(Orders)]
    A1 --> N1[Notifications]
    A1 --> Y1[Payouts]
    A1 --> S1[Statistics, support]
  end
  subgraph After
    A2[Order service] --> P2[(Orders and events)]
    P2 --> R2[Four readers]
  end
```

_Figure: The order service writes once. Who reads it, and when, is no longer its
business._

## Requirements

- An event exists if, and only if, the change it describes was committed.
- Every reader gets every event, however many readers there are, and whether or
  not they were running at the time.
- A reader that was down for an hour carries on from where it stopped. A reader
  that had a bug can go back and read last week again.
- Events come in one order, the same for everyone. For a single delivery, a
  reader can tell which event is the later one.
- A new team can start reading without a change to the order service.

A second or two of delay is fine. Nobody in this story needs the event within a
millisecond, and Freya no longer waits for it.

## How it works

[Chapter 7](./message-queue.md) built a queue, and the first idea is to use it:
one job per team. But then the order service has to know the teams again, and
the fifth one still needs a deployment.

The trouble is that a
[queue](../../system-design/core-concepts/message-queues.md) is used up as it's
read. A job belongs to whoever takes it, and finishing it means deleting it. An
event is a statement about the past. Reading "order 999915 was delivered"
doesn't make it any less true for the next reader. So we want an _event log_: a
table that rows are only ever added to, in a fixed order, and that nobody
empties by reading it.

If the rows stay, each reader has to remember how far it got. That place is its
_offset_. It's one small row per reader, and Kafka works the same
way.[^kafka-design] A slow reader has an older offset and bothers nobody. To
read everything again, set the offset back to zero.

Postgres seems to hand us the rest for free. An identity column numbers the
events, so the offset can be the last `id` we saw:

```sql
SELECT id, topic, key, payload FROM events WHERE id > $1 ORDER BY id LIMIT 100;
```

Kofi wrote exactly this, and it passed review. It ran for eleven days.

### The event nobody saw

On the twelfth day Selma, who owns Quiet Table 1644, says her dashboard is one
order short. The order is Bram's. It's in `orders`, and it's in `events` too.
The statistics reader has been up the whole time, has logged no errors, and
claims to have read everything.

You can do this to yourself in a minute. Load the chapter's tables with
[`bus/schema.sql`](./code/bus/schema.sql), and open two `psql` sessions:

```sh
docker compose exec db psql -U delivery -f /code/bus/schema.sql
```

Session A places Bram's order. Its transaction has more to do, so it isn't
committed yet:

```sql
BEGIN;
INSERT INTO events (topic, key, payload)
VALUES ('order.placed', '999963', '{"order_id": 999963}')
RETURNING id;
```

```text
 id
----
  1
(1 row)
```

Session B places somebody else's order, and is done at once:

```sql
INSERT INTO events (topic, key, payload)
VALUES ('order.placed', '999964', '{"order_id": 999964}')
RETURNING id;
```

```text
 id
----
  2
(1 row)
```

Now the reader comes by. Stay in session B and play its part. It has seen
nothing so far, so it asks for everything after 0:

```sql
SELECT id, key FROM events WHERE id > 0 ORDER BY id;
```

```text
 id |  key
----+--------
  2 | 999964
(1 row)
```

One event, and its `id` is 2. The reader handles it and saves 2 as its offset.
Then session A gets around to its `COMMIT`:

```sql
COMMIT;
```

And the reader asks for what's new:

```sql
SELECT id, key FROM events WHERE id > 2 ORDER BY id;
```

```text
 id | key
----+-----
(0 rows)
```

Bram's event has `id` 1. It's committed, anyone can select it, and this reader
will never look there again.

```mermaid
sequenceDiagram
  accTitle: The skipped event
  accDescr: Transaction A takes id 1 and stays open. Transaction B takes id 2 and commits. The reader sees only id 2 and saves it as its offset. A commits, and the reader asks for ids above 2, so it never sees id 1.
  participant A as Transaction A
  participant E as events
  participant B as Transaction B
  participant R as Reader
  A->>E: insert, gets id 1
  B->>E: insert, gets id 2
  B->>E: commit
  R->>E: ids above 0?
  E-->>R: 2
  A->>E: commit
  R->>E: ids above 2?
  E-->>R: nothing
```

_Figure: Id 1 becomes visible after id 2, and by then the reader has moved on._

A sequence hands out its numbers without waiting for anyone's transaction, so
that inserts don't queue up behind each other.[^sequence] The numbers follow the
order of the inserts. What a reader sees follows the order of the commits, since
a query sees only what was committed before it began.[^isolation] Those are two
different orders, and most days they agree.

"Most days" can be measured.
[`cmd/skipped-events`](./code/cmd/skipped-events/main.go) publishes 20,000 tiny
events over eight connections. One reader uses Kofi's query, and the other is
the one we're about to build. We ran it three times with
`go run ./cmd/skipped-events`, and this is the middle run:

```text
published         20000
id > last_seen    19504
bus.Consumer      20000
```

Kofi's reader lost 496 events, and logged nothing. Your number will differ, and
it changes with every run. Your traffic is also calmer than eight connections in
a tight loop, which only means it takes longer before a Selma calls.

The repairs that come to mind first don't hold up:

- **Wait for the missing number.** A rollback leaves a gap that never fills, and
  those are normal.[^sequence] The reader would wait forever for an order that
  was never placed.
- **Use `created_at`.** `now()` is the start of the transaction,[^now] so a slow
  transaction appears even further in the past.
- **Stay five seconds behind.** This works until a transaction takes six. You've
  made the bug rare, and a rare bug is harder to find.

What the reader needs to know is whether anything below a certain point can
still appear. Postgres knows the answer. It has to, or it couldn't decide which
rows to show you.

## Three solutions

### 1. An outbox and one relay

Before we fix the reader, consider not having one. If the company already runs
Kafka and the teams already read from it, the only missing piece is getting
events there safely. That's where [chapter 7](./message-queue.md) left off.

Write the event to a table, in the transaction of the business change. A small
program, the relay, moves rows from the table to the broker. The table is called
a _transactional outbox_.[^outbox] The handbook has
[an entry on it](../../system-design/concurrency-and-transactions/transactional-outbox.md).

```sql
CREATE TABLE outbox (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic   text NOT NULL,
  key     text NOT NULL,
  payload jsonb NOT NULL
);

BEGIN;
UPDATE orders
SET status = 'delivered', delivered_at = timestamptz '2026-11-27 19:00+00'
WHERE id = 999913;
INSERT INTO outbox (topic, key, payload)
VALUES ('order.delivered', '999913', '{"order_id": 999913}');
COMMIT;
```

The relay is a loop with two statements. It reads the oldest rows, publishes
them, waits until the broker has confirmed them, and then deletes what it sent:

```sql
SELECT id, topic, key, payload FROM outbox ORDER BY id LIMIT 100;
```

```text
 id |      topic      |  key   |       payload
----+-----------------+--------+----------------------
  1 | order.delivered | 999913 | {"order_id": 999913}
(1 row)
```

```sql
DELETE FROM outbox WHERE id = ANY ('{1}');
```

Notice that there's no offset, and so there's nothing to skip. The relay always
takes whatever is left. An event that commits late is still there the next time
around.

If the relay dies between publishing and deleting, it publishes again after the
restart. So the readers on the other side must cope with a repeat, and the
outbox `id` in the message helps them recognize it.[^outbox] Never swap the two
steps. Delete first, and a crash loses the event for good.

Run one relay. Two of them would send the same rows twice, and mix up the order.
A rolling deployment starts a second one for a while, and the lease in
[chapter 10](./locks-and-rate-limiting.md) keeps it waiting. Now drop the table
again, since the rest of the chapter does without a broker:

```sql
DROP TABLE outbox;
```

### 2. A log that readers can trust

Now the version without a broker. This is what `bus/schema.sql` created:

```sql
CREATE TABLE events (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic      text NOT NULL,
  key        text NOT NULL,
  payload    jsonb NOT NULL,
  xid        xid8 NOT NULL DEFAULT pg_current_xact_id(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX events_position_idx ON events (xid, id);

CREATE TABLE consumer_offsets (
  consumer text PRIMARY KEY,
  xid      xid8 NOT NULL DEFAULT '0',
  id       bigint NOT NULL DEFAULT 0
);
```

The column we kept quiet about is `xid`. Every transaction gets a number from
one counter when it first writes something.[^xid] The default stores that number
in each event, so an event knows which transaction it came from. The type `xid8`
is 64 bits wide and doesn't wrap around.[^xid]

#### Where it's safe to read

Every query runs with a snapshot, which records the transactions that were still
going when it began. The function `pg_snapshot_xmin` returns the lowest number
among them. Every transaction below it is over, one way or the other.[^snapshot]

That's the line we were looking for. Below it, every event that will ever exist
is already visible. Above it, something may still turn up. So a reader takes the
events below the line, sorted by `xid` and then by `id`, and leaves the rest for
later.

Load `schema.sql` once more to start from an empty table, and repeat the
experiment. Session A inserts Bram's event and stays open. Session B inserts the
other one and commits. Then ask, in session B:

```sql
SELECT xid, id, key FROM events;
SELECT pg_current_snapshot();
```

```text
  xid   | id |  key
--------+----+--------
 565723 |  2 | 999964
(1 row)

 pg_current_snapshot
----------------------
 565722:565724:565722
(1 row)
```

The snapshot reads as the lowest running transaction, one past the highest
finished one, and a list of those still running.[^snapshot] Your numbers will
differ. Here 565722 is still running, and that's session A. The event we can see
belongs to 565723. It's above the lowest running number, so it's too early to
read it:

```sql
SELECT id, key FROM events
WHERE xid < pg_snapshot_xmin(pg_current_snapshot())
ORDER BY xid, id;
```

```text
 id | key
----+-----
(0 rows)
```

Nothing, although event 2 is committed. The reader is told to wait. Commit in
session A and ask again:

```text
 id |  key
----+--------
  1 | 999963
  2 | 999964
(2 rows)
```

```text The log while Bram's transaction is still open
  565721    565722    565723    565724
┌─────────┬─────────┬─────────┬─────────┐
│ over    │ open    │ over    │ not     │
│         │ id 1,   │ id 2,   │ given   │
│         │ Bram    │ visible │ out yet │
└─────────┴─────────┴─────────┴─────────┘
          ↑
          pg_snapshot_xmin: readers stop here
```

_Figure: Event 2 can be seen, but reading it now would mean stepping over
event 1._

An offset is now a pair, `(xid, id)`, and the index on those two columns takes
the reader straight to its place. Reading by `id` alone and only adding the
condition on `xid` isn't enough. A transaction can take a low `xid` early and a
high `id` late, and the skipped event is back. The third self-check question is
about that.

#### Publish and consume

The Go package is [`bus`](./code/bus/bus.go). Publishing looks like `Enqueue`
did, and takes a transaction for the same reason. This is from
[`cmd/deliver-order`](./code/cmd/deliver-order/main.go), after the `UPDATE` that
sets the status:

```go
order, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[Delivered])
if errors.Is(err, pgx.ErrNoRows) {
	return checkDelivered(ctx, tx, id)
}
if err != nil {
	return fmt.Errorf("deliver order %d: %w", id, err)
}
return bus.Publish(ctx, tx, "order.delivered", strconv.FormatInt(id, 10), order)
```

The `UPDATE` only matches an order that is `picked_up`. When Freya taps twice,
the second tap changes no row and publishes no event. `checkDelivered` then
reads the status. A second tap is fine, but an order that is still being cooked,
or doesn't exist, gives an error. Otherwise the courier would see a tick for a
delivery that nobody recorded.

The payload carries the restaurant, the customer, and the total along with the
order's id. A reader could look those up, but it would find what's true now. The
event should say what was true then, and next week's replay should give the same
answer as today's.

Now for a consumer. This one is the notification service, from
[`cmd/notifications`](./code/cmd/notifications/main.go):

```go
c := bus.Consumer{
	Pool:   pool,
	Name:   "notifications",
	Topics: []string{"order.delivered"},
	Batch:  100,
	Poll:   time.Second,
	Handle: notify,
}
```

`Run` looks once a second whether there's anything to read. If there is, it
opens a transaction and locks the consumer's offset, so that a second copy of
the program waits its turn:

```sql
SELECT xid, id FROM consumer_offsets WHERE consumer = $1 FOR UPDATE;
```

Then it reads the next batch, up to the line:

```sql
SELECT xid, id, topic, key, payload, created_at
FROM events
WHERE (xid, id) > ($1, $2)
  AND xid < pg_snapshot_xmin(pg_current_snapshot())
ORDER BY xid, id
LIMIT $3;
```

It calls `Handle` with the events, moves the offset to the last one it read, and
commits. What the handler wrote and the new offset are saved together, or
neither is. If the process dies halfway, Postgres rolls back and the batch comes
round again as if nothing had happened. This is chapter 7's idempotent consumer,
and here you get it without having to think about it.

That only covers this database, though. `notify` therefore doesn't send
anything. It puts a job in the queue:

```go
err := queue.Enqueue(ctx, tx, "send_push", map[string]any{
	"event_id": e.ID,
	"user_id":  order.UserID,
	"text":     "Your food is here.",
})
```

The log says what happened, once, to everyone. The queue says what to do about
it, to one worker, with retries. Most consumers that touch the outside world end
up with this pair.

Load `queue/schema.sql` if you haven't, and set `DATABASE_URL` if your port
isn't 5432. Start the consumer, and deliver order 999915 from another terminal.
Then deliver it again, as Freya did:

```text
$ go run ./cmd/deliver-order 999915
$ go run ./cmd/deliver-order 999915

$ go run ./cmd/notifications
2026/12/28 18:07:12 INFO queued event=3 order=999915
```

Two taps, one event, one job. The offset has moved to it:

```sql
SELECT consumer, xid, id FROM consumer_offsets;
```

```text
   consumer    |  xid   | id
---------------+--------+----
 notifications | 565726 |  3
(1 row)
```

The consumer went past the two `order.placed` events without handling them. It
has to. If the offset only moved on its own topic, a reader of something rare
would scan the same uninteresting rows on every poll. For the same reason, a
topic that you add to the list later comes without its old events.

A batch that fails is logged and tried again, and nothing behind it is read
until it succeeds. That's the opposite of what the queue does, and it's on
purpose, because skipping an event breaks the order for everything after it. It
also means that a bug in your handler stops your consumer, while the others read
on.

#### What the order means

Readers see events in the order in which transactions took their numbers. That
sequence is fixed and the same for everyone. Now and then, though, it disagrees
with what really happened to a single delivery.

Say the delivery app sends the courier's position in the same transaction as the
delivery. Session A starts with the position, and that first write gives it a
transaction number:

```sql
BEGIN;
INSERT INTO courier_positions (courier_id, recorded_at, latitude, longitude)
VALUES (26, '2026-11-27 19:20+00', 52.51, 13.39);
```

Before it gets any further, a delayed update arrives in session B. Order 999962
has been picked up:

```sql
BEGIN;
UPDATE orders SET status = 'picked_up', courier_id = 26 WHERE id = 999962;
INSERT INTO events (topic, key, payload)
VALUES ('order.status_changed', '999962', '{"status": "picked_up"}');
COMMIT;
```

Then session A finishes the delivery:

```sql
UPDATE orders SET status = 'delivered', delivered_at = '2026-11-27 19:20+00'
WHERE id = 999962;
INSERT INTO events (topic, key, payload)
VALUES ('order.delivered', '999962', '{"status": "delivered"}');
COMMIT;
```

Now read the log as a consumer would:

```sql
SELECT xid, id, topic FROM events WHERE key = '999962' ORDER BY xid, id;
```

```text
  xid   | id |        topic
--------+----+----------------------
 565730 |  5 | order.delivered
 565731 |  4 | order.status_changed
(2 rows)
```

Delivered first, picked up second. A support screen that believes this shows
Ruben an order that's on its way, forever.

But look at the `id` column, which has it right. Only one transaction at a time
can hold the order's row, so whoever comes second publishes after the first has
committed. For events that are published under the same row lock, a higher `id`
is always the later one.

So a consumer that keeps the latest state of something should store the `id` of
the event it came from, and ignore an older one:

```sql
CREATE TABLE order_board (
  order_id bigint PRIMARY KEY,
  status   text NOT NULL,
  event_id bigint NOT NULL
);

INSERT INTO order_board (order_id, status, event_id)
VALUES (999962, 'delivered', 5)
ON CONFLICT (order_id) DO UPDATE
SET status = EXCLUDED.status, event_id = EXCLUDED.event_id
WHERE order_board.event_id < EXCLUDED.event_id;
```

Run the same `INSERT` for the late event, with `'picked_up'` and 4, and it
answers `INSERT 0 0`. The board still says `delivered`, and you can drop it. A
consumer that counts or adds up doesn't need this, since a sum comes out the
same in any order.

#### A doorbell

`bus.Consumer` only polls. Once a second it looks at the index, and it doesn't
lock its offset until there's something to read. That's nearly free, and for
most readers I'd stop here. If a second is too long, Postgres can wake the
reader up. Try it in the two sessions:

```sql
LISTEN events;   -- in session B
NOTIFY events;   -- in session A
```

The next time session B talks to the server, `psql` prints:

```text
Asynchronous notification "events" received from server process with PID 268.
```

People see this and decide that they've found their event bus. They haven't.

`NOTIFY` isn't stored for anyone who is away. It reaches the sessions that are
listening at that moment, and a reader that is restarting gets nothing.[^notify]
The payload also has to stay under 8,000 bytes in the default
configuration.[^notify] And `LISTEN` belongs to a session, so it doesn't work
through PgBouncer in transaction mode, where your next transaction may run on
another connection.[^pgbouncer] A listener needs a direct connection of its own.

So use it as a doorbell. When it rings, go and read the table. Keep the poll as
well, because a bell can be missed. It can also ring too early: the event that
rang may lie above the line, held back by some other transaction that will never
ring at all.

Adding a bell to `bus.go` is a small change. One connection of its own listens,
and `Run` waits for the bell or the timer, whichever comes first.

One more trap is easy to miss. Where do you put the `NOTIFY`? Inside the
transaction is the obvious place, since then it's sent only if the transaction
commits. But to keep notifications in commit order, Postgres takes a lock that
covers the whole server, just before the commit, and holds it until the commit
is done.[^async] Normally, transactions that commit at the same moment share one
flush of the write-ahead log. With the lock they commit one at a time, and every
one of them waits for a flush of its own:

```chart
type: bar
title: WAL flushes for 2,000 published events
subtitle: Four connections, one event per transaction, the middle of three runs
labels: ["No NOTIFY", "NOTIFY after the commit", "NOTIFY in the transaction"]
series:
  - name: Flushes
    values: [999, 1000, 2001]
source: Our run of the three `publish` scripts in `code/bus` with pgbench, counted in `pg_stat_io`, PostgreSQL 18.7 in Docker.
```

_Figure: A `NOTIFY` inside the transaction ends the sharing, and each commit
pays for its own flush._

Without a `NOTIFY`, 2,000 commits needed 999 flushes, so about two of them
shared each one. Ringing the bell after the commit leaves that as it was.

To count them yourself, run each of the three scripts, and ask for the flushes
before and after. The difference is the bar in the chart:

```sh
docker compose exec db pgbench -U delivery -d delivery -n -c 4 -t 500 \
  -f /code/bus/publish-notify-inside.sql
```

```sql
SELECT sum(fsyncs) AS flushes FROM pg_stat_io WHERE object = 'wal';
```

The scripts leave their events in the log, so clear them out afterwards with
`DELETE FROM events WHERE topic = 'bench'`.

Checkout is the last place where you want commits to stand in line. Send the
`NOTIFY` as a statement of its own, after the commit. If the process dies in
between, nobody hears the bell, and the poll finds the event a second later.

> [!NOTE]
> PG 19: `NOTIFY` wakes only the sessions that listen on its channel. Before, it
> woke most of them.[^pg19] The lock around the commit is still there.[^async19]

#### Going back, and cleaning up

The log needs some history first. This publishes every delivery of the past
year:

```sql
INSERT INTO events (topic, key, payload, created_at)
SELECT 'order.delivered', id::text,
       jsonb_build_object('order_id', id, 'restaurant_id', restaurant_id,
         'user_id', user_id, 'total', total::text, 'status', status),
       delivered_at
FROM orders WHERE status = 'delivered' ORDER BY delivered_at;

VACUUM ANALYZE events;
```

> [!WARNING]
> Don't start `notifications` now. It would queue a message to every customer
> about every dinner of the past year.

A replay is wonderful for a consumer that computes something and embarrassing
for one that tells people things. A new consumer starts at the beginning of the
log, so decide which of the two it is before its first run. To start it at the
end instead, put its offset at the line:

```sql
INSERT INTO consumer_offsets (consumer, xid)
VALUES ('notifications', pg_snapshot_xmin(pg_current_snapshot()))
ON CONFLICT (consumer) DO UPDATE SET xid = EXCLUDED.xid, id = 0;
```

Everything below the line now counts as read. Whatever is still open will come
after it. It has to be an `INSERT`, because a consumer that has never run has no
row yet.

With 959,581 events in the table, reading a batch is still a short walk along
the index. Put the reader in the middle, at event 500,000, and look at the plan:

```sql
SELECT xid, id FROM events WHERE id = 500000 \gset

EXPLAIN (ANALYZE, COSTS OFF)
SELECT xid, id, topic, key, payload, created_at
FROM events
WHERE (xid, id) > (:'xid', :id)
  AND xid < pg_snapshot_xmin(pg_current_snapshot())
ORDER BY xid, id
LIMIT 100;
```

```text
 Limit (actual time=0.015..0.043 rows=100.00 loops=1)
   Buffers: shared hit=2 read=6 written=6
   ->  Index Scan using events_position_idx on events (actual ...)
         Index Cond: ((ROW(xid, id) > ROW('565738'::xid8, 500000))
                 AND (xid < pg_snapshot_xmin(pg_current_snapshot())))
         Index Searches: 1
```

The two conditions are both in the `Index Cond`, so the scan starts at the
offset and stops at the line. It read 8 pages.

A log that nobody empties does have to be emptied by you at some point. Do some
arithmetic first. The year of deliveries takes 247 MB, indexes included. Five
events per order instead of one makes that five times as much, which is still a
small table. Keep as much as a replay might need. A month is a reasonable start.

Delete in small batches, from the old end, and never past the slowest consumer:

```sql
WITH slowest AS (
  SELECT xid, id FROM consumer_offsets ORDER BY xid, id LIMIT 1
), oldest AS (
  SELECT e.id, e.created_at
  FROM events AS e, slowest AS s
  WHERE (e.xid, e.id) <= (s.xid, s.id)
  ORDER BY e.xid, e.id
  LIMIT 1000
)
DELETE FROM events AS e
USING oldest AS o
WHERE e.id = o.id AND o.created_at < now() - interval '30 days';
```

Here it answers `DELETE 995`, because we published the history after today's
five events. In a real log the oldest rows do come first, so repeat it until it
answers `DELETE 0`, and let [chapter 11](./scheduler.md)'s scheduler run it at
night. A consumer that was retired without deleting its offset will block this
forever, so removing the row is part of removing the consumer.

If you publish millions of events a day, the deleting becomes work in itself,
and vacuum has to follow it. Then partition the log by day. Dropping a partition
gets rid of a day without touching its rows.[^partition] Before you drop one,
check that every offset is past its last event. And create tomorrow's partition
before tomorrow, or the insert fails and takes the order with it.
[Chapter 16](./time-series.md) makes and drops partitions for the courier
positions, one for each week. In this book the log stays a plain table.

### 3. Logical decoding

So far we've been rebuilding a sequence that Postgres already keeps. Each change
goes into the write-ahead log, the WAL, and so does each commit. _Logical
decoding_ reads the WAL and turns it back into changes to rows. It delivers
whole transactions, in the order in which they committed, and leaves out the
ones that rolled back.[^plugin]

It needs more detail in the WAL than the default setting writes, and changing
that takes a restart:[^wal-level]

```sql
ALTER SYSTEM SET wal_level = logical;
```

```sh
docker compose restart db
```

> [!NOTE]
> PG 19: with `wal_level = replica`, the server switches this on by itself when
> it's first needed, without a restart.[^pg19]

A reader of the WAL has an offset too, and Postgres keeps it. It's called a
_replication slot_.[^slots] We'll create one with `test_decoding`, a plugin that
comes with Postgres and prints changes as text:[^test-decoding]

```sql
SELECT slot_name
FROM pg_create_logical_replication_slot('lab', 'test_decoding');
```

If that hangs, some transaction is still writing. A new slot waits for the ones
that are already open.[^snapbuild]

Now do the experiment a third time. Session A inserts Bram's event and waits,
session B inserts the other and commits, and session A commits. Then look at
what came through:

```sql
SELECT left(data, 72) AS change
FROM pg_logical_slot_peek_changes('lab', NULL, NULL);
```

```text
 BEGIN 571825
 table delivery.events: INSERT: id[bigint]:959583 topic[text]:'order.plac
 COMMIT 571825
 BEGIN 571824
 table delivery.events: INSERT: id[bigint]:959582 topic[text]:'order.plac
 COMMIT 571824
```

The later `id` comes first, since it was committed first. Once the slot exists,
no open transaction holds back the others, and nothing is skipped. The surprise
from [What the order means](#what-the-order-means) can't happen here either,
because the second change to an order commits after the first.

In production you'd use `pgoutput`, the plugin that Postgres's own subscriptions
use,[^repl-security] and the reader keeps a replication connection open. It
tells Postgres how far it has got, and does so only after the events are safe on
the other side. [Chapter 18](./audit-and-change-capture.md) uses the same
machinery on ordinary tables. For events, point it at an outbox or at `events`
rather than at `orders`, though. Otherwise every other team depends on your
column names.

After a crash a slot can go back a little and send the latest changes again, so
readers must handle a repeat here as well.[^slots]

#### The slot that ate the disk

Now do nothing with your slot, which is what happens when somebody turns off a
consumer in March and forgets to mention it. Meanwhile, the platform carries on.
We write a copy of a big table, and throw it away again:

```sql
CREATE TABLE scratch AS SELECT * FROM order_items;
DROP TABLE scratch;
CHECKPOINT;

SELECT slot_name, active, wal_status,
       pg_size_pretty(
         pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS kept
FROM pg_replication_slots;
```

```text
 slot_name | active | wal_status |  kept
-----------+--------+------------+--------
 lab       | f      | reserved   | 211 MB
(1 row)
```

That's 211 MB of WAL about a table that no longer exists. A slot is a position
in the log of the whole server, so Postgres keeps everything after it, whatever
it's about. By default there is no limit.[^repl-config] The disk fills, and then
nobody can place an order, because a dashboard that no longer exists hasn't
finished reading. An idle slot also keeps vacuum from cleaning the system
catalogs.[^slots]

So set the limit before you create the first slot:

```sql
ALTER SYSTEM SET max_slot_wal_keep_size = '64MB';
SELECT pg_reload_conf();
```

Give the server a second to read its new configuration, and then:

```sql
CHECKPOINT;
SELECT slot_name, wal_status, invalidation_reason FROM pg_replication_slots;
```

```text
 slot_name | wal_status | invalidation_reason
-----------+------------+---------------------
 lab       | lost       | wal_removed
(1 row)
```

The slot is `lost`. Whoever comes back to read from it gets an error:

```text
ERROR:  can no longer access replication slot "lab"
DETAIL:  This replication slot has been invalidated due to "wal_removed".
```

That's harsh for the reader, who has to start over from the table. But you've
chosen which of the two systems breaks. The 64 MB was for the demonstration. In
real life, take the longest outage you want to survive, multiply it by the WAL
you write in an hour, and check that the disk has room for it. At 2 GB an hour,
a weekend of 60 hours takes 120 GB. If only 80 are free, plan for a shorter
outage or buy a larger disk. Version 18 adds a second limit,
`idle_replication_slot_timeout`, which gives up on a slot that nobody has used
for a while.[^repl-config]

Put everything back, and restart once more:

```sql
SELECT pg_drop_replication_slot('lab');
ALTER SYSTEM RESET max_slot_wal_keep_size;
ALTER SYSTEM RESET wal_level;
```

## Comparison

|                          | Outbox and relay       | Log with offsets                  | Logical decoding                   |
| ------------------------ | ---------------------- | --------------------------------- | ---------------------------------- |
| Readers                  | the broker's           | as many as you like               | one slot for each                  |
| Delivery                 | at least once          | once for effects in this database | at least once                      |
| Order                    | as the relay finds it  | by transaction number, then `id`  | by commit                          |
| Going back               | if the broker keeps it | as far as you keep rows           | no, only onward from the slot      |
| A long write transaction | delays its own events  | delays every reader               | delays its own events              |
| A dead reader costs      | a growing outbox       | a log that can't be trimmed       | WAL, until the limit or the disk   |
| What you run             | a relay and a broker   | about 160 lines of Go             | a decoder, and an eye on the slots |
| Where it runs            | anywhere               | anywhere                          | where the host allows `logical`    |

## Recommendation

Use the log with offsets, for as long as the readers can reach the database. It
needs no new system. A crash can't separate a result from its offset, and going
back is an `UPDATE`. Poll once a second, and add the doorbell when somebody can
name the feature that needs it.

Choose the outbox when there's a broker already and the readers live there. You
can also start with the log and add a relay later. It would be one more
consumer, and the order service wouldn't notice.

Take logical decoding when the reader isn't your own code, such as a warehouse
or a search cluster with a connector for it. It's also the way out when long
transactions hold the line in solution 2 for too long. Give each slot an owner
and a limit. If you can't say who gets the alert, you aren't ready for a slot.

## Failure modes

### One slow transaction, and everyone waits

This is the price of solution 2. Any transaction that has written something and
is still open holds the line where it is. While a backfill updates `orders` for
forty minutes, no consumer sees a new event. Nothing is lost, and they all catch
up at the end. But for forty minutes the messages say nothing and the dashboards
stand still.

The transaction doesn't need to have anything to do with events. The counter is
shared by all databases of a server,[^xid] so a migration in a completely
different one has the same effect. We tried it. A transaction that only reads
takes no number.[^xid] A report that runs for an hour can hurt
[chapter 7](./message-queue.md)'s queue, but your consumers won't notice it.

Split backfills into batches that commit. Set
`idle_in_transaction_session_timeout` for the application's role, so that a
session which wrote a row and then forgot about it gets disconnected.[^idle]

### A payload that always fails

A payload that makes the handler fail comes back every second, and the consumer
never gets past it. The other consumers don't notice. Yours shows up as lag,
along with a log line that repeats.

Usually the fix is a new version of the handler. If the event itself is broken,
record it somewhere a person will look, and return no error. That's a decision
about one event, made in the open. A `catch` around the whole handler makes the
same decision about every event, in secret.

One thing can spoil the note. If the error came from Postgres, the transaction
is already lost, and your note with it. So handle each event in a savepoint,
which in pgx is a `Begin` on the transaction, and roll back only that.

### HTTP inside a handler

A handler that sends the message itself, over HTTP, works in every test. Then a
commit fails, the batch runs again, and up to a hundred people are told twice.
It's worse when the provider is slow. Locking the offset has already given the
consumer's transaction a number. While it waits for an HTTP response, it's the
slow transaction from the top of this section. Every other consumer waits too.
Queue a job instead.

### The log that moved house

Transaction numbers belong to one server. Restore a dump on a new one, and its
counter starts low again, while the rows and offsets carry the old, high
numbers. The copied events are above the line and invisible. New events get low
numbers, below every offset, and are skipped.

On the old server `notifications` stopped at `(565726, 3)`, and the new one has
only got to transaction 900. Freya delivers an order, and its event is stored
with `xid` 900. That sorts before 565726, so the consumer takes it as read, and
the customer never gets the message. It's the bug from the start of the chapter,
for everyone at once.

When you move `events` this way, let all consumers finish first. On the new
server, before anyone publishes, set `xid` to 0 in every event. Set every offset
to `xid` 0 and the highest `id` in the log. Exercise 8 goes through it.

## Observe it

How far behind is each consumer? Ask for the age of the first event it hasn't
read:

```sql
SELECT c.consumer, next.id AS next_event,
       now() - next.created_at AS behind,
       next.xid >= pg_snapshot_xmin(pg_current_snapshot()) AS held
FROM consumer_offsets AS c
LEFT JOIN LATERAL (
  SELECT xid, id, created_at FROM events
  WHERE (xid, id) > (c.xid, c.id)
  ORDER BY xid, id
  LIMIT 1
) AS next ON true;
```

An empty `behind` means that it's caught up. If `held` is true, the consumer
can't help it, because the event is above the line. This finds out who holds the
line, by naming the transactions that have a number and are still open, oldest
first:

```sql
SELECT pid, datname, state, now() - xact_start AS open_for,
       left(query, 40) AS query
FROM pg_stat_activity
WHERE backend_xid IS NOT NULL AND pid <> pg_backend_pid()
ORDER BY age(backend_xid) DESC
LIMIT 5;
```

If you've turned on prepared transactions, look in `pg_prepared_xacts` as well.
They have no session, so this query can't see them.

Alert on `behind` for each consumer, with its own threshold, and on `open_for`
above a minute. One consumer that is late has a problem. If all of them are late
and `held`, run the second query.

How far back can you still go?

```sql
SELECT created_at AS oldest_kept FROM events ORDER BY xid, id LIMIT 1;
```

And if you have slots, even one:

```sql
SELECT slot_name, active, inactive_since, wal_status, safe_wal_size
FROM pg_replication_slots;
```

`safe_wal_size` is how many more bytes can be written before the slot is in
danger. It's empty when there's no limit, and also when the slot is already
lost.[^slot-view] Neither is good news.

## When to leave Postgres

A consumer here is one program at a time, reading in one line. That's plenty for
a platform with a few thousand orders a day. Kafka splits a topic into
partitions, so that many copies of a reader can share the work while each key
stays in order.[^kafka][^kafka-design] You can imitate that with one offset per
slice of the keys. By the third time you've had to change the number of slices,
you're writing a broker.

It's time to go when one of these is true:

- A consumer can't keep up although its handler is fast, and one reader per name
  is what limits it.
- You want to keep so much history that the log is larger than the rest of the
  database.
- There are dozens of consumers, and their polling and replays show up in the
  latency of checkout.
- The readers belong to another company, or to teams that shouldn't have a
  password for your primary.

The move is gentle, because the producers don't change. They go on writing to
`events` in their own transactions. Write a consumer that publishes each event
to the broker and waits for the confirmation. Then let the readers change over,
one at a time. Include the event's `id`, so that they can recognize the few
they'll see twice.

## Cheat sheet

| You want to                     | Do this                                                                   |
| ------------------------------- | ------------------------------------------------------------------------- |
| Publish safely                  | `INSERT INTO events` in the transaction of the change                     |
| Read without skipping           | `WHERE (xid, id) > (…) AND xid < pg_snapshot_xmin(pg_current_snapshot())` |
| Get the order right             | `ORDER BY xid, id`, and compare `id` when you keep the latest state       |
| Survive a crash                 | Save the offset with the results, in one transaction                      |
| Send an email about an event    | Queue a job from the handler                                              |
| Read everything again           | Set the offset to `('0', 0)`, or use a new name                           |
| Start a new consumer at the end | Insert its offset at the line, before its first run                       |
| React faster than the poll      | `NOTIFY` after the commit, `LISTEN` on a direct connection                |
| Trim the log                    | Delete in batches, never past the slowest offset                          |
| Use a replication slot          | Set `max_slot_wal_keep_size` first                                        |
| Alert                           | On the age of the next event, and of the oldest writing transaction       |

## Self-check

Answers are in [appendix A](./solutions.md).

1. Event 1 is committed after event 2. Which order does each reader see them in:
   the one with `id > last_seen`, the one with `(xid, id)`, and the one with a
   slot?
2. A transaction inserts an event and rolls back. Why doesn't a reader of the
   log get stuck on the missing `id`?
3. A colleague keeps the condition on `xid`, but goes back to `id` as the
   offset, because one number is simpler. Find the two transactions that make it
   skip an event.
4. A report has been reading `orders` for an hour, and a migration has been
   writing to another database for a minute. Which one do your consumers feel?
5. Why isn't it enough to save the offset right after the handler returns, in a
   transaction of its own?

## Exercises

1. **Easy.** Register a consumer named `lab` that has read nothing, and find out
   how many events are waiting for it. Then move it to the end of the log.
2. **Easy.** Send a `NOTIFY` while nobody listens. Then listen, and see what you
   get. Where would you find the event?
3. **Medium.** Show that a transaction in another database holds the line. Then
   write one query that lists the events being held back, and the session that
   is responsible.
4. **Medium.** Kofi's statistics handler gets `tx` as an argument and writes
   with `pool` instead. Restaurant totals are too high by a little, and only
   after deployments. Explain it, and repair it.
5. **Medium.** Repair the reader from self-check question 3. Show the skipped
   event in two `psql` sessions first, then show that your version reads it.
6. **Medium.** Create a slot, set `idle_replication_slot_timeout` to one second,
   and watch what a checkpoint does. What does the reader have to do now?
7. **Hard.** Fix Kofi's reader without touching it. Make the publishers take a
   lock, so that ids become visible in order. Count the WAL flushes as we did
   for `NOTIFY`, and decide whether you'd ship it.
8. **Hard.** Pretend the log has moved to a new server: add a million to every
   `xid` in `events` and `consumer_offsets`. Publish an event, and show that no
   consumer gets it. Then apply the repair from
   [Failure modes](#the-log-that-moved-house).

## Mini-project

Write the statistics consumer that Freya had to wait for. It keeps the number of
deliveries and their total for each restaurant, in a table of its own. Run it
next to `notifications`, on the year of history.

Build it first with `go build`, because `kill -9` on `go run` leaves the program
itself alive. Then kill it while it's working, more than once, and start it
again. When it has caught up, compare its table with a `GROUP BY` over `events`.
The two must agree to the cent. Then replay it from the start into an empty
table without sending a single message to a customer, and check that you get the
same numbers.

After that, take the statistics service down for the afternoon and deliver some
orders. The couriers shouldn't be able to tell.

## Sources

[^kafka]:
    Apache Software Foundation,
    [_Introduction_](https://kafka.apache.org/43/getting-started/introduction/),
    Apache Kafka 4.3 Documentation, 2026.

[^kafka-design]:
    Apache Software Foundation,
    [_Design_](https://kafka.apache.org/43/design/design/), Apache Kafka 4.3
    Documentation, section "The Consumer", 2026.

[^nats]:
    The NATS Authors,
    [_JetStream_](https://docs.nats.io/nats-concepts/jetstream), NATS
    Documentation, version 2.15, 2026.

[^sequence]:
    PostgreSQL Global Development Group,
    [_Sequence Manipulation Functions_](https://www.postgresql.org/docs/18/functions-sequence.html),
    PostgreSQL 18 Documentation, 2025.

[^isolation]:
    PostgreSQL Global Development Group,
    [_Transaction Isolation_](https://www.postgresql.org/docs/18/transaction-iso.html),
    PostgreSQL 18 Documentation, 2025.

[^now]:
    PostgreSQL Global Development Group,
    [_Date/Time Functions and Operators_](https://www.postgresql.org/docs/18/functions-datetime.html),
    PostgreSQL 18 Documentation, 2025.

[^outbox]:
    Chris Richardson,
    [_Pattern: Transactional outbox_](https://microservices.io/patterns/data/transactional-outbox.html),
    microservices.io.

[^xid]:
    PostgreSQL Global Development Group,
    [_Transactions and Identifiers_](https://www.postgresql.org/docs/18/transaction-id.html),
    PostgreSQL 18 Documentation, 2025.

[^snapshot]:
    PostgreSQL Global Development Group,
    [_System Information Functions and Operators_](https://www.postgresql.org/docs/18/functions-info.html#FUNCTIONS-INFO-SNAPSHOT),
    PostgreSQL 18 Documentation, 2025.

[^notify]:
    PostgreSQL Global Development Group,
    [_NOTIFY_](https://www.postgresql.org/docs/18/sql-notify.html), PostgreSQL
    18 Documentation, 2025.

[^pgbouncer]:
    PgBouncer, [_Features_](https://www.pgbouncer.org/features.html), PgBouncer
    documentation, 2026.

[^async]:
    PostgreSQL Global Development Group,
    [`async.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/commands/async.c),
    PostgreSQL 18 source code, function `PreCommit_Notify`.

[^async19]:
    PostgreSQL Global Development Group,
    [`async.c`](https://github.com/postgres/postgres/blob/REL_19_STABLE/src/backend/commands/async.c),
    PostgreSQL 19 source code, function `PreCommit_Notify`.

[^pg19]:
    PostgreSQL Global Development Group,
    [_Release 19_](https://www.postgresql.org/docs/19/release-19.html),
    PostgreSQL 19 Documentation, 2026.

[^partition]:
    PostgreSQL Global Development Group,
    [_Table Partitioning_](https://www.postgresql.org/docs/18/ddl-partitioning.html),
    PostgreSQL 18 Documentation, 2025.

[^plugin]:
    PostgreSQL Global Development Group,
    [_Logical Decoding Output Plugins_](https://www.postgresql.org/docs/18/logicaldecoding-output-plugin.html),
    PostgreSQL 18 Documentation, 2025.

[^wal-level]:
    PostgreSQL Global Development Group,
    [_Write Ahead Log: Settings_](https://www.postgresql.org/docs/18/runtime-config-wal.html),
    PostgreSQL 18 Documentation, 2025.

[^slots]:
    PostgreSQL Global Development Group,
    [_Logical Decoding Concepts_](https://www.postgresql.org/docs/18/logicaldecoding-explanation.html),
    PostgreSQL 18 Documentation, 2025.

[^snapbuild]:
    PostgreSQL Global Development Group,
    [`snapbuild.c`](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/replication/logical/snapbuild.c),
    PostgreSQL 18 source code, function `SnapBuildFindSnapshot`.

[^test-decoding]:
    PostgreSQL Global Development Group,
    [_test_decoding_](https://www.postgresql.org/docs/18/test-decoding.html),
    PostgreSQL 18 Documentation, 2025.

[^repl-config]:
    PostgreSQL Global Development Group,
    [_Replication: Sending Servers_](https://www.postgresql.org/docs/18/runtime-config-replication.html),
    PostgreSQL 18 Documentation, 2025.

[^repl-security]:
    PostgreSQL Global Development Group,
    [_Logical Replication: Security_](https://www.postgresql.org/docs/18/logical-replication-security.html),
    PostgreSQL 18 Documentation, 2025.

[^slot-view]:
    PostgreSQL Global Development Group,
    [_pg_replication_slots_](https://www.postgresql.org/docs/18/view-pg-replication-slots.html),
    PostgreSQL 18 Documentation, 2025.

[^idle]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html),
    PostgreSQL 18 Documentation, 2025.

## Further reading

- Jay Kreps,
  [_The Log: What every software engineer should know about real-time data's unifying abstraction_](https://web.archive.org/web/20250105192530/https://engineering.linkedin.com/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying),
  LinkedIn Engineering, 2013. Long, and worth it. You'll see logs everywhere
  afterwards, which is only partly a benefit.
- Martin Kleppmann,
  [_Using logs to build a solid data infrastructure_](https://martin.kleppmann.com/2015/05/27/logs-for-data-infrastructure.html), 2015.
  A talk in text form, on why two writes drift apart and one log doesn't.
- Martin Kleppmann and Chris Riccomini, _Designing Data-Intensive Applications_,
  2nd edition, O'Reilly, 2026. Read the part on streams for what a broker does
  once one reader per topic is no longer enough.
