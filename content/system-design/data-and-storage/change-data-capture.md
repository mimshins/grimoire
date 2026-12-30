---
title: Change Data Capture
summary:
  Turning a database's committed changes into an ordered stream of events, so
  caches, search indexes, and other services stay in sync without dual writes.
type: concept
status: reviewed
tags: [databases, streams, replication, messaging]
last-verified: 2026-12-30
aliases: [CDC]
terms:
  Logical decoding: "#logical-decoding-and-replication-slots"
  Replication slot: "#logical-decoding-and-replication-slots"
  Initial snapshot: "#the-initial-snapshot"
  Debezium: "#the-change-event"
requires:
  - ../core-concepts/transactions.md
  - ../core-concepts/message-queues.md
---

# Change Data Capture

## TL;DR

- _Change data capture_ (CDC) reads every committed insert, update, and delete
  out of a database. It publishes them in commit order, as a stream of events.
- The application still writes only to the database. Caches, search indexes, and
  warehouses derive their data from its log. So a crash of the application
  cannot leave them holding a write the database never committed.
- Read the log, not the table, because polling an `updated_at` column misses
  deletes and collapses quick successive changes into one.
- It has costs. You run a connector and a stream, the source keeps its log until
  the consumer confirms it, and every consumer sees the table's shape.
- Reach for it when several stores must follow one source of truth and a few
  seconds of lag is acceptable.

## Why it matters

An order service writes an order to its database and then to a search index.
This is a
[_dual write_](../concurrency-and-transactions/transactional-outbox.md#why-it-matters).
A failure between the two leaves one system without the order[^outbox-blog].

Two requests can also race. One marks order 42 `paid`, and another marks it
`shipped` a moment later. The database applies them in that order, but the two
index writes arrive the other way round. The index now says `paid`, the older
value. Both requests succeeded, so nobody repairs it.

The fix is to write once. The database already records every committed change,
in order, in its
[write-ahead log](../core-concepts/transactions.md#durability-and-the-log). CDC
turns that record into a stream that every other system reads at its own pace.
Netflix built its DBLog framework for exactly this, after it found dual writes
and distributed transactions limited in feasibility, robustness, and
maintenance[^dblog].

```mermaid
flowchart TD
    accTitle: Change data capture pipeline
    accDescr: The application writes only to the database. A connector reads the database's log and publishes change events to a stream. A search index, a cache, and a warehouse each update themselves from that stream.
    App[Application] -->|one write| DB[(Database)]
    DB -->|commit log| C[CDC connector]
    C --> S[Change stream]
    S --> I[Search index]
    S --> K[Cache]
    S --> W[Warehouse]
```

_Figure: The application writes to one place. Every other copy comes from that
database's log, so all of them see the same changes in the same order._

## How it works

### Three ways to capture changes

**Polling** repeatedly asks for rows changed since the last run:
`SELECT … WHERE updated_at > :last_seen`. It has these limits:

- Every table needs a correctly maintained change column.
- A deleted row is gone, so no poll finds it.
- A poll sees only the latest state, so a row inserted and deleted between two
  polls never appears[^log-advantages].

Polling more often loads the source, and polling less often adds
delay[^log-advantages]. There is also a subtler gap. PostgreSQL's `now()` is the
start time of the current transaction[^pg-datetime]. So a long transaction that
commits after a poll can carry an `updated_at` below the poll's high-water mark,
the newest timestamp it has seen.

A transaction starts at 12:00:00, marks order 42 `shipped`, and commits at
12:00:06. Its `updated_at` is 12:00:00. In between, a poll at 12:00:05 cannot
see the uncommitted change, but it finds a row stamped 12:00:04. The next poll
asks only for rows after 12:00:04, so it skips order 42 for good.

**Triggers** write the old and new row into a change table. A trigger runs
inside the transaction of the statement that fired it[^pg-trigger]. It therefore
sees deletes and every version, and it commits or rolls back with the change.
The price is a second insert on every write, and a change table that you still
have to drain.

**Reading the log** gets every change in the exact order the database applied
it, including deletes and, depending on the database, the row's old state. It
works in near real time and without polling queries[^log-advantages].

| Method   | Sees deletes | Sees every version | Cost to the source       | Order                   |
| -------- | ------------ | ------------------ | ------------------------ | ----------------------- |
| Polling  | No           | No, latest only    | A query per table, a run | By timestamp, with gaps |
| Triggers | Yes          | Yes                | An extra write per write | Per change table        |
| Log      | Yes          | Yes                | Log retention            | Commit order            |

```figure
name: change-capture
alt:
  A source table, its change stream, and a consumer's copy. Reading the log
  emits one event per change. Polling every three ticks leaves deleted rows in
  the copy and merges quick updates. A paused consumer's unread changes pile up
  on the source.
guide:
  - "**The table** gives each row's version in the source and in the copy. It
    also says whether they agree: in sync, stale, missing from the copy, or a
    ghost. A ghost is deleted at the source and still in the copy."
  - "**The change stream** shows the last eight events. An unread event has
    been emitted but not yet applied by the consumer."
  - "**The method** switches capture and restarts the scenario. Every action
    advances the clock one tick."
  - "**The squares** count changes the source's log holds for a paused
    consumer."
  - "Try polling: delete newest, then update oldest twice. The poll at t = 3
    leaves row 2 a ghost and sends row 1 once. Repeat under the log, then pause
    and keep writing."
```

_Figure: Polling sees states, not changes, so deletes and intermediate versions
never reach the copy. The log emits every change, and a paused consumer makes
the source hold them._

Delete row 2 and update row 1 twice under polling, and two things go missing.
The lost v2 of row 1 matters only to a consumer that needs every version. The
ghost of row 2 is wrong for any consumer, because no later poll can find that
row either.

### The change event

**Debezium** is the open-source reference implementation. It is a set of
connectors that read the logs of PostgreSQL, MySQL, and other databases. They
publish change events to [Kafka](../core-technologies/kafka.md), by default one
topic per table[^debezium-pg]. Its event is a fair model of any CDC event. Here
is an update, trimmed, as it looks with full before images:

```json
{
  "op": "u",
  "before": { "id": 42, "status": "paid" },
  "after": { "id": 42, "status": "shipped" },
  "source": { "table": "orders", "txId": 1187, "lsn": 24023128 }
}
```

`op` is `c`, `u`, or `d` for a row change, or `r` for a row read during a
snapshot. Two rarer codes mark a truncate and a logical message. `before` and
`after` are the row's images, and a delete has a `null` after. `source` names
the table, the transaction id, and the position in the log. In PostgreSQL that
position is the _log sequence number_ (LSN), which is also the connector's
resume point. The event's key is the row's primary key[^debezium-pg].

The source chooses how much of `before` exists. Under PostgreSQL's default
`REPLICA IDENTITY`, a delete carries only the old primary key. `FULL` carries
every old column[^debezium-pg].

### Logical decoding and replication slots

PostgreSQL's mechanism is _logical decoding_. The write-ahead log describes
changes at the storage level. Logical decoding turns it into rows that a client
can read without knowing the server's internals[^pg-logical]. It requires
`wal_level=logical`. From PostgreSQL 19, `replica` is enough once a logical slot
exists[^pg19-logical]. Since PostgreSQL 10, a built-in output plugin,
`pgoutput`, formats the changes[^debezium-pg].

A client reads through a _replication slot_, a named, crash-safe cursor into the
change stream that outlives the connection. The server keeps every WAL file a
slot still needs, even with no client connected. That makes CDC lossless, and it
is also its main operational risk. A slot serves one reader at a time, so each
consumer usually needs its own. The server saves the slot's position only at
checkpoints, so after a crash it can resend recent changes[^pg-logical].
PostgreSQL's own
[logical replication](../core-technologies/postgresql.md#replication) runs on
the same machinery.

### MySQL's row-based binlog

MySQL needs no decoding step, because its _binary log_ (binlog) already records
every operation in commit order, data and schema changes alike[^debezium-mysql].
For CDC the binlog must log rows rather than statements, with
`binlog_format=ROW`. It must also log the full row image, with
`binlog_row_image=FULL`[^debezium-mysql]. The resume point is a binlog file and
position, or a set of global transaction ids (GTIDs). GTIDs let the connector
find its place on another server of the cluster after a
failover[^debezium-mysql].

### The initial snapshot

A log holds recent history, not the whole database. So a new consumer must first
copy the existing rows and then switch to the stream without a
gap[^debezium-pg]. Debezium does it in these steps:

- Open a transaction and read the current log position.
- Scan every table, emitting one `r` event per row.
- Commit, and then stream from the position it read, so that it misses no
  update[^debezium-pg].

PostgreSQL makes the handoff exact, because creating a slot can export a
snapshot of the state after which all changes appear in the slot[^pg-logical].

An interrupted snapshot starts over from the beginning[^debezium-pg], which
hurts on a large table. DBLog's alternative uses watermarks to interleave chunks
of selected rows with live log events. The stream keeps flowing and no table is
locked[^dblog]. Debezium's incremental snapshots use the same watermark idea, in
chunks ordered by primary key[^debezium-pg].

### Ordering and idempotent consumers

Debezium writes events in the order the log produced them and keys each by
primary key[^debezium-pg]. On a stream that
[partitions by key](../core-concepts/message-queues.md#ordering-and-partitions),
every change to one row lands in one partition, in order. Rows in different
partitions have no order between them. Delivery is exactly once while all goes
well and at least once after a fault[^debezium-pg]. A restarted connector
resumes from its last recorded offset, and a PostgreSQL slot can resend changes
after a crash[^pg-logical].

So every consumer must be
[idempotent](../core-concepts/message-queues.md#delivery-guarantees). Apply an
event as an upsert or delete by key. Also keep the source position of the last
applied event, so that you skip an older or repeated event.

The key alone does not prevent a step backward. Order 42 became `paid` at
position 100 and `shipped` at position 110, and the index applied both. Then the
connector restarts and sends both again. Without a stored position, the index
says `paid` until the second event arrives. With 110 stored, it skips both.

### Schema changes in the stream

MySQL writes schema changes (DDL) into the binlog. Debezium parses them and, by
default, keeps a schema history so it can interpret old events after a
restart[^debezium-mysql]. PostgreSQL's logical decoding carries no DDL, so the
connector notices a changed table and refreshes its metadata[^debezium-pg].
Either way the event shape changes under the consumers. They should ignore
attributes they do not know, and producers should change the shape with
compatibility in mind[^outbox-blog].

## Trade-offs

- **Against dual writes.** Dual writes need no infrastructure and are wrong
  under failure. CDC is right under failure, but every copy lags the source, so
  a user may write and not yet find it in search.
- **Against polling.** Polling needs only read access. It suits append-only
  tables or a nightly export, where deletes and intermediate states do not
  matter.
- **Against an outbox.** CDC on business tables publishes their internal shape.
  A
  [transactional outbox](../concurrency-and-transactions/transactional-outbox.md)
  publishes events the service designed, in the same transaction as the change,
  and CDC can itself relay it[^outbox-blog]. Use raw table CDC for copies you
  own, and use an outbox for events other teams depend on.
- **Against event sourcing.** In
  [event sourcing](./cqrs-and-event-sourcing.md#event-sourcing-state-as-a-fold-over-events)
  the events are the truth. CDC keeps the table as the truth and derives events
  without changing how the application writes. Computing over those events is
  [stream processing](./stream-processing.md).

## Failure modes

- **A stalled consumer fills the source's disk.** A slot keeps every WAL file
  its consumer did not confirm, connected or not[^pg-logical]. So a crashed or
  forgotten connector grows WAL until the volume is full, which threatens the
  source database itself. `max_slot_wal_keep_size` caps it (unlimited by
  default)[^pg-config]. `pg_replication_slots` shows each slot's `wal_status`
  and `safe_wal_size`[^pg-slots]. A quiet captured database on a busy server
  retains WAL too, and Debezium's heartbeats let its slot advance[^debezium-pg].
- **A lost position forces a re-snapshot.** Past the cap, the server removes the
  WAL anyway and the slot becomes `lost`, no longer usable[^pg-slots]. A MySQL
  binlog purged before the connector read it has the same
  effect[^debezium-mysql]. So does dropping a slot by hand, which loses
  data[^debezium-pg].
- **A schema change breaks a consumer.** A dropped or retyped column reaches
  every consumer at once, and one that validates strictly stops on the first new
  event.
- **The table becomes a public contract.** Once other teams consume
  `orders.status`, renaming it is a breaking API change. An outbox decouples the
  published event from the internal table[^outbox-blog].
- **Deletes and expired rows vanish under polling.** A hard delete, or a row a
  TTL job removes, leaves nothing for a poll to find, so the copy keeps a ghost
  forever[^log-advantages].

## In practice

- **Debezium** can run inside Kafka Connect. There it records its offset (for
  PostgreSQL, the LSN) in a Kafka topic, and resumes from it on restart. It
  follows a delete with a tombstone so a
  [compacted topic](../core-technologies/kafka.md#retention-and-compaction) can
  drop the key entirely[^debezium-pg].
- **Netflix's DBLog** captures changes from transaction logs and was in use by
  tens of microservices when it was published[^dblog].

## Worked example

**The situation.** An order service on PostgreSQL keeps a search index and a
cache in step with dual writes, and both drift from the database. These are the
givens of this exercise:

- the database writes WAL at 5 MB/s on average
- the WAL volume has 250 GB free
- an order goes `placed`, `paid`, `shipped`, often within seconds
- cancelled orders are deleted.

The goal is CDC that survives a connector outage without endangering the
database.

**Step 1 — Rule out polling.** A poller would leave every cancelled order in
search as a ghost. It would also collapse `placed → paid → shipped` into one
event, and it could skip a long transaction under its high-water mark. So you
use log-based capture.

**Step 2 — Set up the capture.** Set `wal_level=logical` and create one slot for
the connector. Then run an initial snapshot that hands off to streaming at the
recorded LSN. Keep `REPLICA IDENTITY DEFAULT`, because a delete event then
carries the order's primary key, which is all the index needs to remove the
document[^debezium-pg].

**Step 3 — Make the consumers idempotent.** Key events by order id, so each
order's changes stay in order on one partition. The indexer upserts by id and
stores each document's last applied LSN. A connector restart can resend events.
Every repeated event then has an LSN at or below the stored one, so the indexer
skips it. The indexer also keeps the LSN of a deleted order. Otherwise a replay
could bring the order back until its delete arrives again.

**Step 4 — Bound the stall.** A stalled slot retains 5 MB/s × 3,600 s = 18 GB
per hour. Without a cap, 250 GB fills in 250 ÷ 18 ≈ 13.9 hours, which is one
unattended night. With `max_slot_wal_keep_size` at 100 GB, a stall past 100 ÷ 18
≈ 5.6 hours costs the slot instead. An alert at 20 GB fires 67 minutes in.

```chart
type: bar
title: Hours of connector stall until each threshold
subtitle: A stalled slot retains 18 GB of WAL per hour
unit: "h"
labels: ["Alert at 20 GB", "Slot cap at 100 GB", "250 GB volume full"]
series:
  - name: Hours of stall
    values: [1.1, 5.6, 13.9]
source: Givens of the exercise, `scripts/experiments/change-data-capture.ts`.
```

_Figure: The alert fires hours before the cap, and the cap trips hours before
the disk would fill. So a stall costs a re-snapshot, never the database._

**Step 5 — Decide what others may consume.** The shipping team wants to hear
when an order is paid. If you give them the raw `orders` topic, the table's
columns become their API. Instead, the service writes an `OrderPaid` event to an
outbox table in the same transaction, and the connector relays it[^outbox-blog].

**The result.** Each request now makes one write, and every copy derives from
the WAL in order. Consumers shrug off replays, and a stall can cost a
re-snapshot but never the database. CDC did not solve read-your-own-writes.
Search still lags the database by the pipeline's delay, so the order page must
read from the database right after a write.

## In an interview

**Bring it up when** someone is about to write the same data to a database and
to a search index, cache, or warehouse.

**Say it in one breath:** "I'd write only to the database and stream its changes
from the write-ahead log with a CDC connector like Debezium, keyed by primary
key, so every derived store applies them in order and idempotently."

**Then name the cost you are accepting:** derived stores lag, and a stalled
consumer makes the source retain log. The schema also leaks unless you use an
outbox.

**Expect these follow-ups:**

- How does a new consumer get the rows that existed before the stream began?
- The connector is down for a day. What happens to the database's disk?
- How does the index avoid applying an older version over a newer one?
- Why not just poll an `updated_at` column?

## Self-check

<details>
<summary>A row is inserted and deleted between two polls. What does each capture method emit?</summary>

Polling emits nothing: at the second poll the row is gone, so no query can find
it. Triggers and log-based capture each emit an insert and then a delete,
because both record changes rather than reading current state.

</details>

<details>
<summary>Why does an abandoned replication slot threaten the source database rather than the consumer?</summary>

The slot does not know whether anyone is reading. It guarantees the WAL its
position needs, so the server cannot recycle anything after it. WAL piles up on
the source until a cap invalidates the slot or the disk fills.

</details>

<details>
<summary>The connector restarts and resends ten events the indexer already applied. How does the indexer stay correct?</summary>

It applies each event as an upsert or delete by key and stores, per key, the LSN
of the last event applied. Resent events carry positions at or below it, so the
indexer skips them. Without that check, a document could go back to an older
value until the indexer had reapplied all ten in order.

</details>

<details>
<summary>Why take the log position before reading the snapshot rather than after?</summary>

A change that commits during the read may or may not be in the rows read. If you
stream from a position taken before the read, you replay it. At worst that is a
duplicate, which an idempotent consumer absorbs. A later position could skip it.

</details>

## Related

- [Transactional Outbox](../concurrency-and-transactions/transactional-outbox.md)
  — designed events, written in the same transaction and relayed by CDC.
- [Kafka](../core-technologies/kafka.md) — where Debezium publishes, and
  compaction.
- [PostgreSQL](../core-technologies/postgresql.md) — WAL, and why an unused slot
  also holds back vacuum.
- [Elasticsearch](../core-technologies/elasticsearch.md) — a typical target.
- [Polyglot Persistence](./polyglot-persistence.md) — why stores multiply.
- [Stream Processing](./stream-processing.md) — computing over the change
  stream.
- [CQRS and Event Sourcing](./cqrs-and-event-sourcing.md) — when the events, not
  the table, are the source of truth.
- [Replication](../core-concepts/replication.md) — the same log, shipped to a
  copy of the whole database.
- [Cache and Database Consistency](../interview-problems/cache-database-consistency.md)
  — CDC as a second source of cache deletes when a writer dies.
- [Zero-Downtime Migration](../interview-problems/zero-downtime-migration.md) —
  CDC to fill a new database while the old one serves writes.

## Sources

[^pg-logical]:
    PostgreSQL Global Development Group. "Logical Decoding Concepts." PostgreSQL
    18 Documentation, 2025.
    <https://www.postgresql.org/docs/18/logicaldecoding-explanation.html>

[^pg19-logical]:
    PostgreSQL Global Development Group. "Logical Decoding Concepts." PostgreSQL
    19 Documentation, 2026.
    <https://www.postgresql.org/docs/19/logicaldecoding-explanation.html>

[^pg-config]:
    PostgreSQL Global Development Group. "Replication: Sending Servers
    (max_slot_wal_keep_size)." PostgreSQL 18 Documentation, 2025.
    <https://www.postgresql.org/docs/18/runtime-config-replication.html>

[^pg-slots]:
    PostgreSQL Global Development Group. "pg_replication_slots." PostgreSQL 18
    Documentation, 2025.
    <https://www.postgresql.org/docs/18/view-pg-replication-slots.html>

[^pg-trigger]:
    PostgreSQL Global Development Group. "Overview of Trigger Behavior."
    PostgreSQL 18 Documentation, 2025.
    <https://www.postgresql.org/docs/18/trigger-definition.html>

[^pg-datetime]:
    PostgreSQL Global Development Group. "Date/Time Functions and Operators:
    Current Date/Time." PostgreSQL 18 Documentation, 2025.
    <https://www.postgresql.org/docs/18/functions-datetime.html>

[^debezium-pg]:
    The Debezium Authors. "Debezium connector for PostgreSQL." Debezium 3.8
    Documentation, 2026.
    <https://debezium.io/documentation/reference/stable/connectors/postgresql.html>

[^debezium-mysql]:
    The Debezium Authors. "Debezium connector for MySQL." Debezium 3.8
    Documentation, 2026.
    <https://debezium.io/documentation/reference/stable/connectors/mysql.html>

[^log-advantages]:
    Morling, Gunnar. "Five Advantages of Log-Based Change Data Capture."
    Debezium Blog, 2018.
    <https://debezium.io/blog/2018/07/19/advantages-of-log-based-change-data-capture/>

[^outbox-blog]:
    Morling, Gunnar. "Reliable Microservices Data Exchange With the Outbox
    Pattern." Debezium Blog, 2019.
    <https://debezium.io/blog/2019/02/19/reliable-microservices-data-exchange-with-the-outbox-pattern/>

[^dblog]:
    Andreakis, Andreas, and Ioannis Papapanagiotou. "DBLog: A Watermark Based
    Change-Data-Capture Framework." arXiv:2010.12597, 2020.
    <https://arxiv.org/abs/2010.12597>
