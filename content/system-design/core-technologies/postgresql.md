---
title: PostgreSQL
summary:
  A relational database with full transactions on one writable node. It is the
  default home for a system's records until writes outgrow a single machine.
type: technology
status: reviewed
tags: [databases, transactions, storage-engines, sql]
last-verified: 2026-12-30
covers: PostgreSQL 18
aliases: [Postgres]
terms:
  Shared buffers: "#processes-and-shared-buffers"
  Heap page: "#heap-pages-and-tuple-versions"
  VACUUM: "#vacuum"
  Autovacuum: "#vacuum"
  Table bloat: "#limits-and-failure-modes"
  Transaction ID wraparound: "#limits-and-failure-modes"
  Connection pooling: "#limits-and-failure-modes"
  GIN index: "#index-types"
  GiST index: "#index-types"
  BRIN index: "#index-types"
requires:
  - ../core-concepts/transactions.md
  - ../core-concepts/database-indexing.md
---

# PostgreSQL

## TL;DR

- PostgreSQL is an open-source relational database: SQL, joins, constraints, and
  ACID transactions, with every write going through one primary server.
- An update never overwrites a row. It adds a new _version_ and marks the old
  one, so a reader is never in a writer's way. The old versions then pile up
  until **VACUUM** removes them.
- Its hardest limit is the single writer. You can spread reads over replicas,
  but writes need a bigger machine or sharding. Connections are processes, so
  use a pool.
- Make it the default for a system's records. Look elsewhere when writes outgrow
  one node, or when the job is caching, search, or analytics.

## What it is

Most systems have data that must be right: who owns what, what was paid, what is
in stock. It has relationships and rules, and the questions asked of it keep
changing. PostgreSQL fits that job. It is an open-source relational database,
ACID-compliant since 2001[^pg-about].

It makes a simple promise. You declare the data as tables with types and
constraints, ask any question in SQL, and make every change inside a
[transaction](../core-concepts/transactions.md#acid-letter-by-letter). The
promise holds on one writable server, the _primary_, and other servers follow it
as read-only copies[^pg-ha]. In a design it is the source of truth, and caches,
search indexes, and analytics stores hold copies derived from it.

## How it works

### Processes and shared buffers

A PostgreSQL server is a set of cooperating processes, not one threaded program.
A supervisor, the _postmaster_, starts a new _backend_ process for each
connection, and that backend parses, plans, and runs every query its client
sends. The processes share state through shared memory[^pg-internals]. In it sit
the _shared buffers_, the server's own cache of table and index pages.
PostgreSQL also relies on the operating system's file cache[^pg-config].

### Heap pages and tuple versions

PostgreSQL stores a table as a
[heap](../core-concepts/database-indexing.md#where-the-row-lives). A heap is an
array of fixed-size pages, 8 kB by default, and a row may sit on any page. A
page has a 24-byte header and an array of 4-byte item identifiers, and the rows
fill it from the other end. An index entry points at a page number and an item
identifier[^pg-storage].

A stored row is a _tuple_: one _version_ of a row. Its 23-byte header carries
two transaction IDs: `xmin`, the transaction that inserted this version, and
`xmax`, the transaction that deleted it[^pg-storage]. This is how PostgreSQL
implements [MVCC](../core-concepts/transactions.md#how-isolation-is-enforced):

- `INSERT` writes a tuple with its own ID in `xmin`.
- `DELETE` puts its ID in the tuple's `xmax` and removes nothing[^pg-vacuum].
- `UPDATE` does both: it marks the old version and adds a new one[^pg-storage].

A reader compares those IDs with its snapshot: a version inserted by a
transaction in the reader's future does not exist for it[^pg-vacuum]. So it
keeps reading the old version while a writer adds the new one.

```figure
name: heap-page-vacuum
alt:
  One heap page drawn as twelve tuple slots holding four rows. Updating a row
  adds a new version in a free slot and marks the old one dead. Vacuum frees
  dead versions, except those that died after an open snapshot began.
guide:
  - "**Each box** is a tuple slot on one page. It shows the row and its version,
    the `xmin` that created it, the `xmax` that deleted it, and its status."
  - "**live** (solid outline) is a row's current version. **dead** (dashed) was
    updated or deleted, and vacuum may remove it. **free** slots are empty."
  - "**held** (amber outline) is dead, but its `xmax` is not older than the open
    snapshot, so vacuum must keep it. **seen** marks what the snapshot reads."
  - "Update row A four times and run vacuum: four slots come back. Reset, open a
    snapshot, and repeat: vacuum removes nothing until the snapshot closes."
```

_Figure: An update costs a slot, and only vacuum gives it back — unless one open
snapshot is older than the dead versions._

The figure is a model: each action is its own committed transaction, on one page
with no index. It leaves out a shortcut. When an update changes no indexed
column and the page has room, PostgreSQL clears a row's intermediate versions
without vacuum, even during a `SELECT`[^pg-storage].

### VACUUM

A deleted or replaced version is _dead_. Once no transaction can see it, its
space has to be reclaimed, or the table grows without bound. `VACUUM` does that
job[^pg-vacuum]. It applies one cutoff, which the oldest open transaction sets.
A dead version may go only if the transaction in its `xmax` is older than the
cutoff. `VACUUM` keeps anything deleted later, because an open transaction might
still see it[^pg-src]. Those are the **held** slots in the figure.

Try it there: open a snapshot, then update row A four times. The snapshot reads
version 1, and new readers get version 5. Nobody needs versions 2 to 4, yet
vacuum keeps them too. The cutoff is a single number, and all four old versions
died after it. That is why one session left idle inside a transaction can bloat
a busy table.

For old rows that expire by age, it is cheaper to
[drop a partition](../data-and-storage/table-partitioning.md#dropping-old-data).

A standard `VACUUM` runs alongside reads and writes. It makes the space reusable
by the same table. It returns space to the operating system only when pages at
the very end of the table become empty. `VACUUM FULL` rewrites the table
compactly but holds an `ACCESS EXCLUSIVE`
[lock](../concurrency-and-transactions/locks-and-deadlocks.md) while it does.

Routine vacuuming also does three other jobs[^pg-vacuum]:

- It refreshes the planner's statistics with `ANALYZE`.
- It maintains a _visibility map_ of pages whose tuples every transaction can
  see.
- It _freezes_ old tuples so that transaction IDs can be reused.

_Autovacuum_ is the daemon that runs vacuum, and it is on by default. It vacuums
a table when the tuples made dead since the last vacuum exceed a limit. The
limit is `autovacuum_vacuum_threshold` plus `autovacuum_vacuum_scale_factor`
times the table's row count, up to a cap[^pg-vacuum].

### The write path

1. The backend changes the page in shared buffers and writes a record of the
   change to the
   [write-ahead log](../core-concepts/transactions.md#durability-and-the-log),
   the WAL. A changed page may reach the data file only after its WAL record is
   on disk[^pg-wal].
2. At `COMMIT` the backend waits until the server flushes its WAL records to
   disk, then answers the client. `synchronous_commit` controls that
   wait[^pg-config].
3. Later, a _checkpoint_ writes every changed page to the data files. One starts
   every 5 minutes (`checkpoint_timeout`) or when the WAL is about to exceed 1
   GB (`max_wal_size`), whichever comes first. After a crash, recovery replays
   the WAL from the latest
   [checkpoint](../data-and-storage/storage-engines.md#crash-recovery)[^pg-wal].

Follow an update that lowers a product's stock from 40 to 39. If the power fails
after step 2, the data file may still say 40. The record of 39 is in the WAL on
disk, so recovery applies it, and the client's answer was true. If the power
fails before the flush, the change can be lost, but nobody was told that it
committed.

### The read path

1. **Plan.** The backend parses the query and expands views. The planner lists
   the ways to run it, such as a sequential scan or each usable index. It
   estimates their costs and hands the cheapest to the executor[^pg-internals].
   The estimates rest on table statistics, which autovacuum keeps
   current[^pg-vacuum].
2. **Check visibility.** Indexes hold no `xmin` or `xmax`, so an index scan
   fetches the heap tuple of every match to learn whether this transaction may
   see it. An index-only scan skips the fetch on pages the visibility map marks
   visible to all[^pg-vacuum]. Dead versions therefore slow reads too.

### Index types

The default is a [B-tree](../core-concepts/database-indexing.md#the-b-tree), and
`USING` in `CREATE INDEX` selects another kind[^pg-indexes]. Choosing among them
is [index design](../core-concepts/database-indexing.md#specialized-indexes).

| Index | What it stores                                                                                          | Use it for                                                 |
| ----- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Hash  | A 32-bit hash code of the value                                                                         | Equality only                                              |
| GIN   | An entry per component value ([an inverted index](./elasticsearch.md#the-inverted-index-and-relevance)) | Values made of many parts, such as arrays: "contains X"    |
| GiST  | A framework for many strategies                                                                         | Geometric types: overlap, containment, nearest neighbor    |
| BRIN  | A summary, such as min and max, per range of pages                                                      | Columns whose values follow the physical order of the rows |

### Replication

In _streaming replication_ the primary streams its WAL as it generates it, and a
standby replays it. It is asynchronous by default, typically under a second
behind. A synchronous standby makes each commit wait until the standby has the
WAL on disk. A _hot standby_ also answers read-only queries. Having the WAL on
disk is not the same as having replayed it. So a synchronous standby protects
the commit, but a read there can still miss it for a moment. _Logical
replication_ instead turns the WAL into a stream of row changes, table by
table[^pg-ha]. The trade-offs are in
[Replication](../core-concepts/replication.md) and
[Failover](../distributed-coordination/failover.md).

## What it is good at

- **Records with rules.** The database checks primary keys, foreign keys,
  `UNIQUE`, `NOT NULL`, and exclusion constraints on every write[^pg-about],
  whatever the application forgot.
- **Questions nobody planned for.** You can ask for any join in SQL, and the
  planner chooses how to run it[^pg-internals]. So a new feature needs a query,
  not a new table layout.
- **Changes that must be all-or-nothing.** Transactions span any rows and
  tables, at every SQL-standard
  [isolation level](../core-concepts/transactions.md#isolation-levels) up to
  [serializable](../concurrency-and-transactions/serializability.md#serializable-snapshot-isolation)[^pg-about].
- **More than rows.** JSONB documents and full-text search are built in.
  Extensions add more, such as
  [PostGIS](../data-and-storage/geospatial-indexing.md#r-trees) for geospatial
  data[^pg-about] and pgvector for
  [vector similarity search](../data-and-storage/vector-search.md)[^pgvector].
  So a small system can put off a second store.

## Limits and failure modes

- **One writer.** Only the primary accepts writes, and connections to a standby
  are strictly read-only[^pg-ha]. Past one machine's write capacity the options
  are [sharding](../core-concepts/sharding.md) or a store that partitions by
  design.
- **Connections are processes.** `max_connections` caps them, and the server
  sizes shared memory from it[^pg-config]. The answer is _connection pooling_.
  In transaction mode, a pooler such as PgBouncer lends a server connection to a
  client for one transaction, which breaks session state such as `SET` and
  `LISTEN`[^pgbouncer]. A client that sends `SET` may get another connection for
  its next transaction, and its setting is not there.
- **Table bloat.** _Bloat_ is space held by dead versions or freed and not yet
  reused. After a burst of updates, only a rewrite such as `VACUUM FULL`, under
  an exclusive lock, gives the space back[^pg-vacuum]. PostgreSQL 19 adds
  `REPACK` with a `CONCURRENTLY` option. It holds that lock only while it swaps
  the files at the end[^pg19-vacuum].
- **Long transactions hold back vacuum.** An open transaction stops vacuum from
  removing versions it might still see. So a session left idle inside one bloats
  tables for as long as it sits there[^pg-config]. Forgotten prepared
  transactions and unused replication slots do the same[^pg-vacuum], and so does
  a standby that sets `hot_standby_feedback`[^pg-ha].
- **Transaction ID wraparound.** IDs are 32 bits, compared on a circle, so each
  has two billion IDs behind it. A tuple left unfrozen for longer would appear
  to be in the future and vanish. At 100 transactions a second, two billion IDs
  last 20 million seconds, or about 231 days. Autovacuum forces a freezing
  vacuum on any table older than `autovacuum_freeze_max_age`, even when it is
  switched off. If that keeps failing, the server warns at 40 million IDs from
  the limit, or at 100 million from PostgreSQL 19[^pg19-vacuum]. At 3 million it
  refuses to assign new ones, so reads continue and writes stop. The remedy
  starts with the previous bullet: end old transactions[^pg-vacuum].
- **Replication lag.** An asynchronous standby returns
  [stale reads](../core-concepts/replication.md#replication-lag), and a
  [failover](../distributed-coordination/failover.md#rto-and-rpo) to it loses
  the commits it had not received, although the clients were told that they
  succeeded. A long query on a standby conflicts with replaying vacuum's
  cleanup. Then replay waits, or the standby cancels the query[^pg-ha].

## Operating it

A handful of settings decide most of the behavior, here with their
defaults[^pg-config]. You can set the autovacuum ones per table.

| Setting                               | Default     | What it decides                                                                                                                       |
| ------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `shared_buffers`                      | 128 MB      | The page cache. The manual suggests 25% of a dedicated server's memory, and doubts that over 40% helps.                               |
| `work_mem`                            | 4 MB        | Memory for one sort or hash before it spills to disk. Queries run several at once, so the total is many times this.                   |
| `max_connections`                     | 100         | The number of backend processes.                                                                                                      |
| `autovacuum_vacuum_scale_factor`      | 0.2         | The share of a table that must be dead before autovacuum acts, on top of a base of 50 tuples. Checked once a minute.                  |
| `autovacuum_freeze_max_age`           | 200 million | The age, in transactions, at which autovacuum vacuums a table to prevent wraparound.                                                  |
| `synchronous_commit`                  | `on`        | Whether a commit waits for the WAL flush. `off` can lose the last commits, up to 3 × `wal_writer_delay` (200 ms), without corruption. |
| `idle_in_transaction_session_timeout` | 0 (none)    | How long a session may sit idle inside a transaction before the server ends it.                                                       |

## Choosing it

**Reach for it when** the data is records with relationships and rules, the
queries are still changing, and the write load fits on one machine.

**Look elsewhere when** one of these is the defining requirement. PostgreSQL
often stays beside the other store as the source of truth.

| Instead of it                                                                     | When                                                                                |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [DynamoDB](./dynamodb.md)                                                         | Access is by key, and the write rate or data size is beyond one primary             |
| [Cassandra](./cassandra.md)                                                       | Writes dominate and must be accepted in several places at once                      |
| [Redis](./redis.md)                                                               | The data is a cache or short-lived state that fits in memory and can be rebuilt     |
| [Elasticsearch](./elasticsearch.md)                                               | Search is the product: ranked results over a corpus larger than one node            |
| [An analytical store](../data-and-storage/oltp-vs-olap.md#row-and-column-layouts) | Queries aggregate most of a huge table, and a heap of whole rows reads every column |
| [Amazon S3](./amazon-s3.md)                                                       | The values are large files: keep the object there and its key in a row              |

## Worked example

**The situation.** An inventory service keeps one row per product: 1,000,000
rows of about 100 bytes of column data, updated 100 times per second all day.
These are givens of the exercise, not a real system. Your job is to keep the
table from growing and to see what a forgotten transaction does. The numbers
come from `scripts/experiments/postgresql.ts`. It counts every update as one
dead version and ignores the in-page shortcut, so the numbers are a worst case.

**Step 1 — Size the packed table.** A version costs a 23-byte header, about 100
bytes of data, and a 4-byte item identifier: 127 bytes, ignoring alignment. A
page offers 8,192 − 24 = 8,168 bytes, so it holds 64 versions[^pg-storage]. A
million live rows need 15,625 pages: 122 MB.

**Step 2 — Check the default autovacuum.** The threshold is 50 + 0.2 ×
1,000,000 = 200,050 dead versions. That takes 33 minutes, and autovacuum notices
at its next one-minute check, with 204,000 dead versions in the table. By then
the file grew to 18,813 pages, 147 MB, to hold them, and a standard vacuum does
not shrink it. The table settles 20% above its packed size.

**Step 3 — Tune the one hot table.**
`ALTER TABLE inventory SET (autovacuum_vacuum_scale_factor = 0.01)` drops the
threshold to 10,050, which the table crosses every two minutes. The table now
peaks at 12,000 dead versions and 15,813 pages, 1% over packed. The price is 720
vacuums of this table a day instead of 42, and vacuum I/O competes with
queries[^pg-vacuum].

**Step 4 — Check a failure.** At 09:00 an analyst runs a query in a
repeatable-read transaction, which keeps
[one snapshot until it ends](../core-concepts/transactions.md#how-isolation-is-enforced),
and leaves the session open until 15:00. Every version that dies after 09:00 is
newer than vacuum's cutoff. Autovacuum still runs, 358 times in those six hours,
and removes nothing. By 15:00 the table holds 100 × 21,600 = 2,160,000 dead
versions in 49,375 pages. The next vacuum after the session ends frees them, but
the file stays that size until a `VACUUM FULL`.

```chart
type: bar
title: Size of the inventory table
subtitle: 1,000,000 live rows, 100 updates per second, over one day
unit: MB
labels:
  ["Packed: live rows only", "Default autovacuum", "Scale factor 0.01",
   "0.01, transaction open 6 hours", "0.01, idle timeout 5 minutes"]
series:
  - name: Table size
    values: [122, 147, 124, 386, 126]
source: Model, `scripts/experiments/postgresql.ts` (PostgreSQL 18 defaults).
```

_Figure: One forgotten transaction costs far more than any autovacuum setting
saves._

**Step 5 — Limit the damage.** Set `idle_in_transaction_session_timeout` to five
minutes. The server ends the session after 300 seconds, so the session holds at
most 30,000 versions. The table peaks at 16,094 pages: 126 MB.

**The result.** One per-table setting and one timeout keep a million-row table
within 3% of its packed size at 100 updates per second. PostgreSQL did not solve
two things. First, it does not shrink a bloated table on its own. Second, the
idle timeout does nothing about a transaction that is busy for six hours. That
one needs `transaction_timeout`[^pg-config], or an analytical copy of the data
to run on.

## In an interview

**Name it when** the core data is records that relate to each other and must be
correct, such as accounts, orders, or bookings. The write rate must also fit on
one machine.

**Say it in one breath:** "The records go in PostgreSQL: one primary for writes
with a synchronous standby for failover, read replicas for read traffic, and a
connection pooler in front. I get transactions and constraints, and at this
write rate one node is enough."

**Then name the cost you are accepting:** a single writer, replicas that can be
stale, and vacuum as a standing operational duty.

**Expect these follow-ups:**

- Writes grow tenfold. What do you try before sharding, and on which key?
- A user saves a change and reads it from a replica. What do they see?
- A table is three times the size its rows explain. What happened?

## Self-check

<details>
<summary>A table receives only updates, never inserts. Why does it still grow?</summary>

An update does not overwrite. It adds a new tuple and marks the old one with
`xmax`, and the old one stays until vacuum removes it. The file keeps the
largest size it ever needed, which is the live rows plus the dead ones between
vacuums.

</details>

<details>
<summary>Autovacuum runs every few minutes on a table, and the table keeps growing. What do you look for first?</summary>

Look for something old that holds back the cutoff:

- a session idle inside a transaction
- a long query
- a forgotten prepared transaction
- an unused replication slot
- a standby with `hot_standby_feedback`

Vacuum removes a dead version only if it died before the oldest of those began,
so it can run and remove nothing.

</details>

<details>
<summary>Two hundred application instances each open a pool of ten connections. What breaks, and what does the fix cost?</summary>

That is 2,000 connections, each a backend process, against a default limit
of 100. A pooler in transaction mode lets them share a few server connections.
The cost: a client no longer owns a session, so `SET`, `LISTEN`, and
session-level advisory locks stop working.

</details>

<details>
<summary>What can <code>synchronous_commit = off</code> lose, and what can it not?</summary>

It can lose the latest commits that the server acknowledged but did not yet
flush, a window of up to three times `wal_writer_delay`. It cannot corrupt the
database: after a crash the state is as if those transactions aborted.

</details>

## Related

- [Transactions](../core-concepts/transactions.md) — the ideas PostgreSQL
  implements: isolation levels, MVCC, and the write-ahead log.
- [Database indexing](../core-concepts/database-indexing.md) — how a B-tree
  works and how to choose the indexes this entry only lists.
- [Replication](../core-concepts/replication.md) — what a synchronous standby
  buys and what lag does to readers.
- [Sharding](../core-concepts/sharding.md) — the next step when one writer is
  not enough.

## Sources

[^pg-about]:
    PostgreSQL Global Development Group. "About PostgreSQL." 2026.
    <https://www.postgresql.org/about/>

[^pg-internals]:
    PostgreSQL Global Development Group. "Overview of PostgreSQL Internals."
    PostgreSQL 18 Documentation, chapter 51 (sections 51.1, 51.2, 51.5).
    <https://www.postgresql.org/docs/18/overview.html>

[^pg-storage]:
    PostgreSQL Global Development Group. "Database Physical Storage." PostgreSQL
    18 Documentation, chapter 66 (66.6 Database Page Layout, 66.7 Heap-Only
    Tuples). <https://www.postgresql.org/docs/18/storage.html>

[^pg-vacuum]:
    PostgreSQL Global Development Group. "Routine Vacuuming." PostgreSQL 18
    Documentation, section 24.1.
    <https://www.postgresql.org/docs/18/routine-vacuuming.html>

[^pg-src]:
    PostgreSQL Global Development Group. `heapam_visibility.c`, comment on
    `HeapTupleSatisfiesVacuum`. PostgreSQL source, branch `REL_18_STABLE`.
    <https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/heap/heapam_visibility.c>

[^pg19-vacuum]:
    PostgreSQL Global Development Group. "Routine Vacuuming." PostgreSQL 19
    Documentation, section 24.1.
    <https://www.postgresql.org/docs/19/routine-vacuuming.html>

[^pg-wal]:
    PostgreSQL Global Development Group. "Reliability and the Write-Ahead Log."
    PostgreSQL 18 Documentation, chapter 28 (sections 28.3, 28.5).
    <https://www.postgresql.org/docs/18/wal.html>

[^pg-config]:
    PostgreSQL Global Development Group. "Server Configuration." PostgreSQL 18
    Documentation, chapter 19 (sections 19.3, 19.4, 19.5, 19.10, 19.11).
    <https://www.postgresql.org/docs/18/runtime-config.html>

[^pg-indexes]:
    PostgreSQL Global Development Group. "Index Types." PostgreSQL 18
    Documentation, section 11.2.
    <https://www.postgresql.org/docs/18/indexes-types.html>

[^pg-ha]:
    PostgreSQL Global Development Group. "High Availability, Load Balancing, and
    Replication." PostgreSQL 18 Documentation, chapter 26 (sections 26.1, 26.2,
    26.4). <https://www.postgresql.org/docs/18/high-availability.html>

[^pgbouncer]:
    PgBouncer authors. "PgBouncer features." 2026.
    <https://www.pgbouncer.org/features.html>

[^pgvector]:
    pgvector contributors. "pgvector." Project README, 2026.
    <https://github.com/pgvector/pgvector>
