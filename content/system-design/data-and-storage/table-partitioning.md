---
title: Table Partitioning
summary:
  Splitting one large table inside one database server into smaller physical
  tables. Queries then skip most of the data, and old data leaves in one step.
type: concept
status: reviewed
tags: [databases, partitioning, performance]
last-verified: 2026-12-30
aliases: [partitioned table]
terms:
  Partition pruning: "#partition-pruning"
  Vertical partitioning: "#vertical-partitioning"
requires:
  - ../core-concepts/database-indexing.md
---

# Table Partitioning

## TL;DR

- A partitioned table is one table to your SQL and many smaller tables on disk.
  A _partition key_ on every row decides which one holds it, by range, list, or
  hash.
- A query is fast only if its `WHERE` clause lets the database _prune_, which
  means skip the partitions that cannot match. Without the key, it visits every
  one.
- Dropping a whole partition replaces a huge `DELETE` and the vacuum work that
  follows it. This is often the best reason to partition.
- The price is threefold. Every primary key and unique constraint must include
  the partition key. Someone has to create partitions ahead of time. And
  thousands of partitions can slow planning.
- Partitioning stays on one server. It does not add write capacity or disk. For
  that, you need [sharding](../core-concepts/sharding.md).

## Why it matters

Take an `events` table that gains millions of rows a day and keeps a year of
them. Nearly every query asks about recent events, yet each
[index](../core-concepts/database-indexing.md) covers all the history. So its
size follows the whole table and not the part in use.

Then retention arrives, and once a day a job deletes the oldest day. In
PostgreSQL a `DELETE` does not remove the row version at once. The dead
versions, in the table and in its indexes, stay until `VACUUM` reclaims them.
Standard `VACUUM` mostly keeps the space for reuse instead of returning it to
the operating system[^pg-vacuum].

Partitioning makes such slices physical. PostgreSQL's documentation expects the
hot part of each index to fit in memory more often. It also expects adding or
removing whole partitions to be far faster than bulk loads and deletes. And it
warns that the gains usually appear only for very large tables. Its rule of
thumb is a table larger than the server's physical memory[^pg-part].

## How it works

The examples use PostgreSQL 18.

### Splitting one table

The table you declare is the _partitioned table_. It stores nothing itself. Its
_partitions_ are ordinary tables that hold the rows, each with _bounds_ on the
partition key. PostgreSQL routes an inserted row to the partition whose bounds
accept it[^pg-part].

```sql
CREATE TABLE events (
  id         bigint,
  tenant_id  int,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE events_2026_12 PARTITION OF events
  FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
```

```mermaid
flowchart LR
    accTitle: Routing a row to a partition
    accDescr: An insert into the events table is routed by its created_at value to the monthly partition whose range contains it, or fails if none does.
    I["INSERT, 24 Dec"] --> P["events (no storage)"]
    P -.-> A["events_2026_10"]
    P -.-> B["events_2026_11"]
    P --> C["events_2026_12"]
    P -.-> E["no match: error"]
```

_Figure: The application names one table, and the partition key picks the
physical one._

A row dated 1 January 2027 does not fit `events_2026_12`, because the upper
bound is not included. With no January partition, that insert is an error.

There are three ways to draw the bounds[^pg-part]:

| Method    | A partition holds                                          | Fits                                         |
| --------- | ---------------------------------------------------------- | -------------------------------------------- |
| **Range** | Keys from a lower bound up to, not including, an upper one | Time and ever-growing ids, dropping old data |
| **List**  | An explicit list of key values                             | A few known categories, such as regions      |
| **Hash**  | Keys whose hash leaves a given remainder for a modulus     | Cutting one big table into even pieces       |

A row that fits no partition is an error, unless the table has a `DEFAULT`
partition to catch it. Updating a row's partition key moves the row to another
partition if the old one no longer accepts it[^pg-part]. A partition can itself
be partitioned (_sub-partitioning_), which multiplies the number of tables
quickly[^pg-part].

### Partition pruning

In _partition pruning_, the database proves from the bounds that a partition
cannot contain a matching row, and leaves it out[^pg-part]. This needs no index,
because the bounds alone decide.

It happens at two moments[^pg-part]:

- **At plan time**, when the value compared with the key is a constant.
- **At run time**, when the database learns the value only during execution. It
  can be a parameter of a prepared statement, the result of a subquery, or the
  outer row of a nested loop join. In `EXPLAIN`, partitions removed as execution
  starts show up as `Subplans Removed`. They are still locked. Those skipped
  later show as `(never executed)`, or in the loop counts.

```figure
name: table-partitions
alt:
  Twelve monthly partitions of an events table. Choosing a WHERE clause marks
  which partitions are scanned and which are pruned. Buttons remove January by
  DELETE, DETACH or DROP. They list the rows visited, dead rows left, lock taken
  and what happened to the data.
guide:
  - "**Each box** is one monthly partition with a given 10 million rows."
  - "**A solid thick border and SCAN** mean the query reads that partition. The
    query pruned a dashed box."
  - "**WHERE** picks the clause shown above the boxes. The sentence below says
    how many partitions were scanned and when the others were ruled out."
  - "**DELETE, DETACH, DROP** are three ways to retire January. The four rows at
    the bottom compare what each one costs. Reset restores January."
  - "Try _function on the key_ against _one month_: the same rows come back, but
    all twelve partitions are scanned."
```

_Figure: Pruning depends on how the query is written, and removing a partition
skips the row-by-row work that a delete pays for._

With _one month_, the query reads the December box, so 10 million rows are
candidates. With _function on the key_, it asks for the same month and reads all
twelve boxes, or 120 million. The result is identical, so only the time or the
plan gives the mistake away. Then retire January with `DELETE`, press reset, and
use `DROP`. `DELETE` visits 10 million rows and leaves them dead on disk, and
`DROP` visits none.

The queries that defeat pruning share one trait: the planner cannot turn them
into a range or list of key values.

- **No condition on the key.** `WHERE tenant_id = 7` on a table partitioned by
  date visits every partition.
- **The key inside an expression.** Pruning works with clauses that match the
  partition bounds[^pg-part]. `date_trunc('month', created_at) = …` does not, so
  write it as `created_at >= … AND created_at < …`.
- **An `OR` with another column**, because rows anywhere can match the other
  side.
- **A range on a hash key.** Hashing scatters neighboring values, so only
  equality can name a partition.

### Indexes and unique constraints

An index created on the partitioned table becomes one index on every partition,
including partitions added later[^pg-part]. Each is a separate, smaller tree. A
lookup that prunes to one partition descends one shallow tree. A lookup that
cannot prune descends one tree per partition, so a query by `id` alone costs
more after partitioning than before.

The same locality limits uniqueness. Each partition's index can reject
duplicates only within its own partition. So a primary key or unique constraint
on the partitioned table must include all the partition key columns. A table
with such a constraint also may not use expressions in its partition
key[^pg-part]. MySQL has the same rule about columns: every unique key, the
primary key included, must use every column of the partitioning
expression[^mysql-keys]. MySQL also cannot combine partitioning with InnoDB
foreign keys, in either direction[^mysql-engines].

This changes what the database guarantees. `PRIMARY KEY (id, created_at)` allows
the same `id` twice with different timestamps. Insert id 5012 with a date in
November and again with one in December. Each row goes to its own partition,
each index sees one 5012, and both inserts succeed. If `id` must be unique, you
have to make it unique by construction, such as from a
[sequence or a generated identifier](./unique-id-generation.md). "One account
per email" cannot be a constraint on a table partitioned by signup date at all.

You cannot use `CREATE INDEX CONCURRENTLY` on a partitioned table. Instead,
create the parent index with `ON ONLY`, build each partition's index
concurrently, and attach them one by one[^pg-part].

### Dropping old data

If each partition holds one period, retention is a change to the table's
structure instead of a change to millions of rows. `DROP TABLE` on a partition,
or detaching it, is far faster than a bulk `DELETE` and avoids its `VACUUM`
overhead entirely[^pg-part].

| Way to retire a month   | Work                      | Lock on the parent table                     |
| ----------------------- | ------------------------- | -------------------------------------------- |
| `DELETE`                | Every row, then `VACUUM`  | `ROW EXCLUSIVE`, like other writes[^pg-lock] |
| `DROP TABLE`            | No row visited            | `ACCESS EXCLUSIVE`[^pg-part]                 |
| `DETACH … CONCURRENTLY` | No row visited, data kept | `SHARE UPDATE EXCLUSIVE`[^pg-alter]          |

`ACCESS EXCLUSIVE` conflicts with every other table lock, plain reads
included[^pg-lock]. The drop itself is quick, but it has to wait for running
queries, and a long report can hold it up. See
[locks](../concurrency-and-transactions/locks-and-deadlocks.md#lock-waits-and-timeouts)
for bounding that wait.

`DETACH PARTITION … CONCURRENTLY` avoids the heavy lock on the parent. It marks
the partition, waits for transactions using the table to finish, then completes.
It has these limits[^pg-alter]:

- It cannot run inside a transaction block.
- It is not allowed when the table has a default partition.
- If something interrupts it, you must complete it with
  `DETACH PARTITION … FINALIZE`.

You can then export and drop the detached table at leisure.

### Vertical partitioning

Everything so far splits a table by rows. _Vertical partitioning_ splits by
columns, or moves whole tables apart.

**Splitting columns** puts wide or rarely read columns into a second table with
the same primary key. Scans of the main table then read narrower rows, so more
rows fit in memory. Frequent updates to small columns also stop rewriting the
large ones. The price is a join to get the whole row and a transaction to write
both.

PostgreSQL already does this for very large values. When a row exceeds about 2
kB, its _TOAST_ mechanism compresses values or moves them to a side table. It
reads them back only when a query selects them, and it leaves an unchanged
out-of-line value alone on `UPDATE`[^pg-toast]. A manual split pays off for
columns that are bulky but below that size, or that you want under separate
storage or permissions.

**Splitting by table group** moves related tables to their own database. Figma
did this with PostgreSQL when its single database ran at more than 65% CPU at
peak. It chose groups that carried a large share of the load and had few ties to
other tables. The reason is that joins, transactions, and foreign keys do not
reach across databases. It moved them with logical replication. Its last
operation moved 50 tables with about 30 seconds of partial
unavailability[^figma].

Figma's own post states the limit. Tables with billions of rows would each hit
disk, CPU, and I/O ceilings by themselves, and moving tables apart cannot split
one table[^figma].

### Partitioning or sharding

Both cut a table by a key. They differ in what the pieces share. Ask whether one
server can still take all the writes and hold all the data. If it can, and the
pain is large indexes or slow deletes, partition. If it cannot, move table
groups apart, and shard once a single table is too much.

| Ceiling                                | Table partitioning           | Vertical split by table group | [Sharding](../core-concepts/sharding.md) |
| -------------------------------------- | ---------------------------- | ----------------------------- | ---------------------------------------- |
| Hot indexes larger than memory         | Yes, if queries prune        | Partly                        | Yes                                      |
| Cost of deleting old data              | Yes                          | No                            | No, by itself                            |
| Write throughput of one server         | No                           | Yes, until one table fills it | Yes                                      |
| Disk of one server                     | No                           | Yes, until one table fills it | Yes                                      |
| Read throughput                        | Only by making reads cheaper | Yes                           | Yes                                      |
| Joins and transactions across the data | Kept                         | Lost across databases         | Lost across shards                       |

They compose: each shard can partition its own tables by time. If reads are the
only pressure, look at [read scaling](./read-scaling.md) first.

## Trade-offs

**How many partitions.** With too few, indexes stay large. With too many,
planning takes longer and uses more memory, most visibly when many partitions
survive pruning. Each session also keeps metadata for every partition it
touches. The planner handles up to a few thousand partitions fairly well if
typical queries prune to a few[^pg-part]. Locks add up too. PostgreSQL sizes its
shared lock table from `max_locks_per_transaction`. A query on a parent with
many children is the documented reason to raise it from its default of
64[^pg-locks-config]. PostgreSQL 19 doubles that default to 128[^pg19-locks].

**Which interval.** For time ranges, the interval sets four things at once:

- **Retention precision.** You keep up to one interval more than required.
- **Partitions per query.** A seven-day query touches one or two weekly
  partitions, or about eight daily ones.
- **Size of the newest index**, the one taking the inserts.
- **Total partition count**, and with it the costs above.

**Which key.** Retention and queries should filter on the same column. If you
partition by date, tenant queries visit everything. If you partition by tenant,
you have to delete old data row by row. If you expire data, choose the date. An
index on the tenant can still serve tenant queries, at one lookup per partition.
Changing your mind means moving the data, which can be painfully slow[^pg-part].

**Who creates partitions.** PostgreSQL does not create the next one for
you[^pg-part]. Run a scheduled job that stays well ahead, or use the
`pg_partman` extension, which automates creating partitions and removing ones
past a retention policy[^partman].

## Failure modes

- **The missing partition.** Nobody created January, and at midnight every
  insert fails. Alert on the number of future partitions, not on the error.
- **The default partition trap.** The job stops and rows pile into `DEFAULT`. No
  insert fails, so the growing repair can go unnoticed. Creating the right
  partition now requires that the default hold none of its rows, so you must
  move them out first. PostgreSQL scans the default partition to check, under an
  `ACCESS EXCLUSIVE` lock on it[^pg-alter]. A default also rules out
  `DETACH CONCURRENTLY`[^pg-alter].
- **Stale parent statistics.** Autovacuum processes partitions but never runs
  `ANALYZE` on the partitioned table itself, so plans that depend on parent
  statistics can be poor[^pg-vacuum]. Hatchet, a task queue built on PostgreSQL,
  saw queries running up to ten times slower and traced them to this. It fixed
  the problem with a manual `ANALYZE` on the parent[^hatchet]. Schedule one.

## In practice

- **Hatchet** partitions its task tables by day, creates partitions two days
  ahead from the application, and retires old ones with
  `DETACH PARTITION … CONCURRENTLY` followed by `DROP TABLE`. Before
  partitioning, a chunked delete ran almost around the clock and could not
  always keep up[^hatchet].
- **Figma** split its database vertically, by table group, and expected to shard
  its largest tables horizontally later[^figma].

## Worked example

**The situation.** An audit log in one PostgreSQL server gains 5 million rows a
day, at 1 kB each with indexes. You must keep it for 90 days. The server has 128
GB of memory. Most queries ask for one tenant's last 7 days, and a support tool
fetches single entries by id. A nightly `DELETE` no longer finishes comfortably.
These are the givens of the exercise, not a real system. Your job is to
partition the log.

**Step 1 — Is it worth it?** 5 GB a day × 90 days is 450 GB, three and a half
times memory. That is past the documentation's rule of thumb[^pg-part], and the
delete is a second reason.

**Step 2 — Pick the key.** Retention and the main query both use `created_at`,
so range partition on it. Hashing by tenant would make tenant queries touch one
partition but leave the delete as it is.

**Step 3 — Pick the interval.**

| Interval | Partitions holding data | Extra data kept, at most | Partitions a 7-day query reads |
| -------- | ----------------------- | ------------------------ | ------------------------------ |
| Daily    | about 91                | 1 day, 5 GB              | about 8                        |
| Weekly   | about 14                | 1 week, 35 GB            | 1 or 2                         |
| Monthly  | about 4                 | 31 days, 155 GB          | 1 or 2                         |

Take **weekly**. It overshoots retention by under 8%, keeps the newest partition
at 35 GB or less, and leaves few partitions for queries that cannot prune. Daily
would be the choice if the retention limit were strict to the day.

**Step 4 — Fix the keys and indexes.** The primary key becomes
`(id, created_at)`. The ids come from a sequence, which keeps them unique in
practice. Add an index on `(tenant_id, created_at)`, the
[composite index](../core-concepts/database-indexing.md#composite-indexes-and-the-leftmost-prefix)
the main query wants.

**Step 5 — Rescue the lookup by id.** `WHERE id = 5012` would probe all 14
indexes, plus those of the empty future partitions. Have the support tool carry
the entry's `created_at` with its id, in the link it opens, and query both. Then
the lookup prunes to one.

**Step 6 — Automate the two ends.** A daily job keeps four future weeks created
and alerts when fewer than two exist. The same job detaches, concurrently, any
week whose newest row is older than 90 days, then drops it. Do not add a default
partition. The job also runs `ANALYZE` on the parent.

**What this did not solve.** All 5 million daily rows still go through one
server's CPU, log, and disk. If writes outgrow it, partitioning has nothing more
to give. The next step is then [sharding](../core-concepts/sharding.md), most
likely by tenant, with these weekly partitions inside each shard.

**The result.** Weekly range partitions turn a nightly delete of 5 million rows
into a weekly metadata change. The main query reads at most two partitions that
hold data.

## In an interview

**Bring it up when** a single table grows without bound and is mostly queried or
expired by time. Examples are logs, events, metrics, messages, and orders.

**Say it in one breath:** "I'll range-partition the table by time on the same
server, and I'll pick weeks or months from the data volume. Recent queries then
prune to the newest partition, and retention is a partition drop, not a mass
delete. It won't raise write capacity."

**Then name the cost:** the key joins every unique constraint, other queries
visit every partition, and a job must create partitions ahead.

**Expect these follow-ups:**

- How does this differ from sharding?
- What does a query without the date do?
- How do you enforce a unique email?
- What breaks when the partition job stops?

## Self-check

<details>
<summary>A table is range-partitioned by <code>created_at</code>. Why does <code>WHERE created_at::date = '2026-12-24'</code> read every partition?</summary>

The bounds describe `created_at`, and the condition is on an expression derived
from it. Write it as `created_at >= '2026-12-24' AND created_at < '2026-12-25'`,
which compares the key itself and prunes.

</details>

<details>
<summary>Why must a unique constraint include the partition key?</summary>

Each partition has its own index, which sees only its own rows. Including the
key guarantees that two equal values land in the same partition, where one index
can reject the second.

</details>

<details>
<summary>What does dropping a partition save over deleting its rows, and what does it cost?</summary>

It visits no rows and leaves no dead versions for `VACUUM`. It costs a short
`ACCESS EXCLUSIVE` lock on the parent. Detaching concurrently first takes a
weaker one.

</details>

<details>
<summary>Why can a default partition make a missed partition job worse?</summary>

Inserts keep succeeding, so nobody notices. The rows then block creation of the
partition they belong in until you move them, and each attempt scans the default
under an exclusive lock.

</details>

<details>
<summary>Writes have saturated the server. Will partitioning help?</summary>

Not beyond what smaller indexes save. All partitions share the server's CPU,
log, and disk. Move unrelated tables to another database, or shard the busy one.

</details>

## Related

- [Sharding](../core-concepts/sharding.md) — the same cut made across machines,
  with shard keys and resharding.
- [Database Indexing](../core-concepts/database-indexing.md) — the trees that
  each partition keeps its own copy of.
- [PostgreSQL](../core-technologies/postgresql.md#vacuum) — how vacuum reclaims
  the dead rows that a partition drop avoids.

## Sources

[^pg-part]:
    PostgreSQL Global Development Group. "Table Partitioning." PostgreSQL 18
    documentation, 2026.
    <https://www.postgresql.org/docs/18/ddl-partitioning.html>

[^pg-alter]:
    PostgreSQL Global Development Group. "ALTER TABLE." PostgreSQL 18
    documentation, 2026.
    <https://www.postgresql.org/docs/18/sql-altertable.html>

[^pg-vacuum]:
    PostgreSQL Global Development Group. "Routine Vacuuming." PostgreSQL 18
    documentation, 2026.
    <https://www.postgresql.org/docs/18/routine-vacuuming.html>

[^pg-lock]:
    PostgreSQL Global Development Group. "Explicit Locking." PostgreSQL 18
    documentation, 2026.
    <https://www.postgresql.org/docs/18/explicit-locking.html>

[^pg-locks-config]:
    PostgreSQL Global Development Group. "Lock Management." PostgreSQL 18
    documentation, 2026.
    <https://www.postgresql.org/docs/18/runtime-config-locks.html>

[^pg19-locks]:
    PostgreSQL Global Development Group. "Lock Management." PostgreSQL 19
    documentation, 2026.
    <https://www.postgresql.org/docs/19/runtime-config-locks.html>

[^pg-toast]:
    PostgreSQL Global Development Group. "TOAST." PostgreSQL 18
    documentation, 2026. <https://www.postgresql.org/docs/18/storage-toast.html>

[^mysql-keys]:
    Oracle. "Partitioning Keys, Primary Keys, and Unique Keys." MySQL 8.4
    Reference Manual, 2026.
    <https://dev.mysql.com/doc/refman/8.4/en/partitioning-limitations-partitioning-keys-unique-keys.html>

[^mysql-engines]:
    Oracle. "Partitioning Limitations Relating to Storage Engines." MySQL 8.4
    Reference Manual, 2026.
    <https://dev.mysql.com/doc/refman/8.4/en/partitioning-limitations-storage-engines.html>

[^partman]:
    pg_partman contributors. "PostgreSQL Partition Manager." README.
    <https://github.com/pgpartman/pg_partman>

[^hatchet]:
    Alexander Belanger. "The pitfalls of partitioning Postgres yourself."
    Hatchet blog, 2025. <https://hatchet.run/blog/postgres-partitioning>

[^figma]:
    Tim Liang. "The growing pains of database architecture." Figma blog, 2023.
    <https://www.figma.com/blog/how-figma-scaled-to-multiple-databases/>
