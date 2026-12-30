---
title: ClickHouse
summary:
  A column database for analytics that writes sorted, immutable parts, merges
  them later, and skips most data through a small index on the sort order.
type: technology
status: reviewed
tags: [database, analytics, columnar, storage-engine]
last-verified: 2026-12-30
covers: ClickHouse 26.8 LTS
terms:
  MergeTree: "#tables-parts-and-granules"
  Sparse primary index: "#tables-parts-and-granules"
  Background merge: "#writing-and-merging"
  Distributed table: "#replicas-and-shards"
requires:
  - ../data-and-storage/oltp-vs-olap.md
---

# ClickHouse

## TL;DR

- ClickHouse is an open-source
  [column store](../data-and-storage/oltp-vs-olap.md#row-and-column-layouts)
  with SQL, built for analytics over very large tables.
- A batch of inserted rows becomes a sorted, immutable **part**, and background
  merges combine parts. A **sparse index** on the sort order lets a query skip
  most of the data.
- The sort order is your most important decision, because only queries that
  match it can skip much.
- Its hard limits are small writes and row changes. Too many parts make inserts
  fail, and updates and duplicate removal cost extra work.
- Reach for it for event, log, and metric analytics. Keep the system of record,
  meaning the one trusted copy that the application updates, elsewhere.

## What it is

Imagine a table that gains hundreds of millions of request logs a day. An
engineer asks how many requests failed for one customer in the last hour. A row
database with a [B-tree](../core-concepts/database-indexing.md#the-b-tree) per
column struggles here, because the indexes grow with every row and the query
still fetches whole rows.

ClickHouse is a database for this kind of _analytical_ work: aggregations over
many rows and few columns. Its developers started it in 2009 to filter and
aggregate web logs, and released it as open source in 2016[^paper]. It stores
each column separately and processes values in batches, which is called
[vectorized execution](../data-and-storage/oltp-vs-olap.md#encoding-vectors-and-skipping)[^paper].

This entry describes version 26.8, a long-term support (LTS) release from August
2026\. Newer monthly releases exist, such as 26.11 from November
2026[^changelog]. ClickHouse Cloud, the vendor's managed service, replicates and
stores data with its own engine, so the replication details here describe the
open-source server[^settings].

## How it works

### Tables, parts, and granules

Most tables use an engine from the **MergeTree** family. An _engine_ is the part
of the database that decides how a table is stored and merged. A MergeTree table
is a set of immutable _parts_. Each part holds some of the rows, sorted by the
table's _sorting key_ (`ORDER BY`), with each column compressed on its
own[^paper].

Inside a part, rows form _granules_ of 8,192 rows by default. A granule is the
smallest unit that ClickHouse reads[^paper]. Wide rows make granules smaller,
because a size limit also applies (10 MiB by default)[^mergetree][^mtsettings].

The **sparse primary index** keeps the key values of the first row of each
granule, rather than one entry per row. About 1,000 entries cover 8.1 million
rows, so the index usually stays in memory[^paper]. The primary key is the
sorting key, or a prefix of it, and it does not have to be unique[^mergetree].

A table can also be split into _partitions_, for example one per month. Parts of
different partitions never merge. Partitioning mainly helps you manage data,
such as dropping an old month, and the documentation advises nothing finer than
a month in most cases[^mergetree].

### Writing and merging

The server sorts a batch of rows, builds the index, and writes a new part.
ClickHouse does not use a write-ahead log for this[^paper]. A **background
merge** later reads several parts and writes one larger sorted part. The old
parts are removed once no query reads them[^paper]. The design follows
[LSM trees](../data-and-storage/storage-engines.md), except that parts are not
arranged in levels[^paper]. Merging stops growing a part at about 150 GiB by
default[^mtsettings].

```mermaid
flowchart TD
    accTitle: The life of an inserted batch
    accDescr: A batch of rows is sorted into a new part, and a background merge combines it with other parts into a larger one.
    I[Batch of rows] --> P[New sorted part]
    P --> M[Background merge]
    O[Older parts] --> M --> B[Larger sorted part]
```

_Figure: An insert never edits an existing part, so merges do the tidying
later._

Because each insert creates a part, thousands of tiny inserts create thousands
of parts. Queries must then open all of them, and merges fall behind. ClickHouse
protects itself per partition, as long as the average part there is at most 1
GiB[^mtsettings]:

- Above 1,000 active parts, it slows inserts down.
- Above 3,000, inserts fail with a `Too many parts` error.

The fix is bigger writes. The documentation advises at least 1,000 rows per
insert, ideally 10,000 to 100,000, at about one insert query per
second[^insert].

When clients cannot batch, **asynchronous inserts** let the server do it. The
server collects rows from many inserts in a memory buffer and writes them
together[^insert]. This mode is on by default in 26.8[^settings]. By default the
client's insert returns only after the flush, so an error reaches the
client[^insert][^settings]. A flush happens when the buffer reaches 10 MiB or
450 inserts, or after a timeout. That timeout adapts between 50 and 200 ms on a
self-managed server[^insert].

If you set `wait_for_async_insert = 0`, the server answers as soon as the data
is buffered. A crash can then lose data that the client believes is
saved[^insert].

A client that times out cannot know whether its insert arrived. ClickHouse
remembers a _hash_, a short fingerprint, of each recent insert and drops a
repeat[^paper][^dedup]. So you can resend the identical batch, within limits. A
replicated table is only sure to remember the last 10,000 inserted blocks of the
past hour[^mtsettings][^dedup]. Each asynchronous insert query counts
separately[^dedup], so a busy table can forget a batch within seconds. A plain
`MergeTree` table remembers nothing until you set
`non_replicated_deduplication_window`[^mtsettings].

#### Engines that change rows during merges

Some engines do extra work while merging:

- **ReplacingMergeTree** removes rows with the same sorting key and keeps the
  newest insert, or the one with the highest version column[^replacing].
- **AggregatingMergeTree** combines rows with equal keys into one row of
  _partial aggregation states_. A state is an unfinished result, such as a sum
  and a count for an average[^paper].

Both act only when a merge happens to include the rows, and you cannot plan
when[^replacing]. In a ReplacingMergeTree table, order 812 arrives as `pending`
with an amount of 40. Five minutes later it arrives again as `paid`, with the
same amount. Until a merge brings the two rows together, a query that sums the
amounts counts 80. Parts in different partitions never merge[^mergetree], and
two parts near the size limit may never meet either. So the engine does not
guarantee that duplicates are ever gone[^replacing], and a query can see them,
or several partial rows for one key. `SELECT … FINAL` applies the merge rules
while the query runs[^paper][^replacing]. It gives the right answer and makes
the query do the merge work. For aggregates, you group again and merge the
states[^paper].

A
[materialized view](../data-and-storage/read-scaling.md#materialized-views-and-precomputed-aggregates)
in ClickHouse is a trigger on inserts. It runs its query over each newly
inserted block and writes the result to a target table[^mv]. It does not rescan
the source. In a view with a join, only inserts into the leftmost table fire it.
A later change to the joined table does not fix old results[^mv]. By the same
logic, later deletes do not reach the target. If the view counted 100 requests
for a minute and you delete 40 of them from the source, the target still
says 100. Rows that existed before the view do not reach the target either.

### Reading

A query first discards data that cannot match:

1. **Partitions** whose range does not fit the filter[^paper].
2. **Granules** that the primary index rules out[^sparse].
3. Blocks that a _skipping index_ rules out. It stores a small summary, such as
   the minimum and maximum, for a group of granules[^skip].

Then it reads the surviving columns and filters the rows. A filter on the first
column of the sorting key uses binary search over the index. A filter on a later
column works well only when the columns before it have few distinct
values[^sparse].

To see why, take a table sorted by `(tenant, day)` and ask for `day = 3`. The
index holds only the first key of each granule. A granule can hold any key from
its own entry up to the next one, both included:

| Granule | Its entry to the next entry       | Can `day = 3` be inside?  |
| ------- | --------------------------------- | ------------------------- |
| 0       | tenant 1, day 1 → tenant 1, day 4 | Yes, days 1 to 4          |
| 1       | tenant 1, day 4 → tenant 1, day 7 | No, only days 4 to 7      |
| 2       | tenant 1, day 7 → tenant 2, day 5 | Yes, tenant 2 up to day 5 |
| 3       | tenant 2, day 5 → tenant 4, day 2 | Yes, any day of tenant 3  |

Only a granule that stays inside one tenant narrows the days much. With millions
of tenants, almost every granule crosses from one tenant to another, so almost
nothing can be skipped.

In the documentation's example of 1,083 granules, a filter on the second key
column still selected 1,076, although only 39 held matches. The first column had
too many distinct values[^sparse].

A skipping index is different from a secondary index in a row database. It
cannot point to rows. It only says "this block has no match", so it helps when
the column's values cluster along the sort order[^skip]. If a value appears in
almost every block, you pay for the index and skip nothing[^skip].

A second sort order costs storage. A _projection_ is a hidden copy of the table
in another order, and the query planner picks it when it reads less. Writes and
merges pay for it, and existing parts get it only when you build it[^paper].

#### Joins

A join usually builds a _hash table_, a lookup structure in memory, from one
side, and the planner can choose which side. By default in 26.8, a join spills
to disk when that table passes half of the available memory. That is slower and
needs a temporary disk path[^settings][^joins]. When both tables are sorted by
the join key, you can ask for a _merge join_, which reads them in step to save
memory[^joins]. Since 25.12 the optimizer can reorder joins by default[^joins].
The documentation still strongly recommends _denormalizing_, which means storing
the joined columns on each row, for latency-sensitive queries[^joins].

#### Updates and deletes

Parts never change in place, so every change writes something new:

| Method                       | What it does                                       | In 26.8           |
| ---------------------------- | -------------------------------------------------- | ----------------- |
| `ALTER TABLE … UPDATE`       | A _mutation_: rewrites parts in the background     | Heavy             |
| `DELETE FROM`                | Marks rows as deleted, and a merge removes them    | Lightweight       |
| `UPDATE … SET`               | Writes a small _patch part_ with the changed cells | Beta              |
| `ReplacingMergeTree` inserts | Insert a new version of the row                    | Needs care, above |

A mutation is not atomic, so a concurrent query can see some parts changed and
others not[^paper]. A _lightweight_ `DELETE` is a smaller mutation that writes
only the marks in large parts and rewrites small parts whole. It leaves the rows
on disk until a merge at an unknown time[^delete]. For an erasure deadline, use
`ALTER TABLE … DELETE` or force merges[^delete]. By default `DELETE` also fails
on a table that has projections[^delete].

Lightweight `UPDATE` makes new values visible at once, but queries pay to apply
the patches until merges absorb them[^update]. It was beta in 26.8[^settings]
and became generally available in 26.10[^changelog]. It needs two table
settings, `enable_block_number_column` and `enable_block_offset_column`, which
you can set only when you create the table[^update][^mtsettings]. The
documentation says it is meant for up to about 10% of a table[^update]. A
lightweight `UPDATE` cannot change a sorting or partition key column[^update].

### Replicas and shards

A _replica_ is a full copy of a table on another server, for failures and read
load. A `ReplicatedMergeTree` table records its inserts and merges in a shared
log held by **Keeper**[^paper]. Keeper is a coordination service that can stand
in for [ZooKeeper](./zookeeper.md), and it uses
[Raft](../distributed-coordination/consensus-and-raft.md) to agree[^paper].

[Replication](../core-concepts/replication.md) is asynchronous and multi-leader:
any replica accepts inserts, and the others fetch the new part[^replication]. By
default an insert is confirmed once one replica has it, so losing that server
can lose the data. `insert_quorum` waits for more replicas[^replication].
Without Keeper, inserts into replicated tables fail, while reads keep
working[^replication].

```mermaid
sequenceDiagram
    accTitle: An insert into a replicated table
    accDescr: One replica stores the part, records it in Keeper, and answers the client, and the second replica then fetches the part.
    participant C as Client
    participant A as Replica A
    participant K as Keeper
    participant B as Replica B
    C->>A: insert batch
    A->>K: add log entry
    A-->>C: confirmed
    B->>K: read the log
    B->>A: fetch the part
```

_Figure: The client can get its answer before the second copy exists._

Look at the gap between `confirmed` and `fetch the part`. If replica A dies
there, B can read in the log that a part exists, but the only copy is on A. With
`insert_quorum = 2`, the confirmation would wait until B has the part. The price
is a slower insert, and with only these two replicas, no insert succeeds while B
is down.

A _shard_ holds a different slice of the rows. A **Distributed table** stores no
data. It sends a query to every shard, lets each one aggregate its share, and
combines the partial results[^distributed]. You choose a
[sharding key](../core-concepts/sharding.md#choosing-a-shard-key) for inserts.
Joins on that key can then stay local to each shard[^distributed].

An insert through a Distributed table is first saved on the receiving server and
sent on in the background. If that server dies hard, the data can be
lost[^distributed]. Writing straight to the shards avoids this step, and it is
the option the documentation calls most optimal[^distributed].

## What it is good at

- **Large aggregations over few columns.** Column files, compression, vectorized
  execution, and all the cores of a server work together[^paper].
- **Steady bulk ingestion.** Inserts only write new sorted parts, and the
  sorting work is spread over later merges[^paper].
- **Time and tenant filters.** A matching sort key skips most granules[^sparse].
- **Precomputed rollups.** A materialized view fills an aggregating table while
  data arrives[^mv][^paper].

The developers publish benchmarks in which ClickHouse does very well[^paper].
They are the vendor's own measurements, so test with your data and queries.

## Limits and failure modes

- **Point lookups and row-by-row updates.** A lookup reads at least a granule of
  every column it returns[^paper], which is a poor trade for an application. To
  return one row from a full granule, the server reads 8,192 values per column.
- **No uniqueness constraint in normal use.** Two inserts with the same key both
  stay[^mergetree]. A `UNIQUE KEY` option exists in 26.8, but it is experimental
  and off by default[^settings]. Deduplication is eventual, or done at query
  time[^replacing].
- **Limited transactions.** A query sees a snapshot of the parts, but the paper
  says statements are generally not ACID. Only writes that each touch one part
  are the exception[^paper].
- **Durability.** By default new parts are not forced to disk with `fsync`, so a
  power cut can lose recent inserts[^paper]. Replicas and a quorum limit the
  damage[^replication].
- **Too many parts.** Small inserts, or a very fine partition key, pile up
  parts[^insert][^mtsettings]. You notice this one, because inserts return an
  error. After a lost insert or an unmerged duplicate, a query still answers,
  and the number is wrong.

## Choosing it

**Reach for it when** you append events and then aggregate them: logs, metrics,
clickstreams, and product analytics. It also fits when users need answers within
seconds of the data arriving.

**Look elsewhere when** the workload updates single rows, needs constraints or
multi-row transactions, or reads one object by key.

| Instead of it                                          | When                                                   |
| ------------------------------------------------------ | ------------------------------------------------------ |
| [PostgreSQL](./postgresql.md)                          | You need transactions, constraints, and row updates    |
| [Cassandra](./cassandra.md), [DynamoDB](./dynamodb.md) | You read and write by key at high rates                |
| [Elasticsearch](./elasticsearch.md)                    | Ranked text search is the main job                     |
| [Flink](./flink.md)                                    | You need event-time windows and state on a live stream |
| [A lakehouse](../data-and-storage/data-lakes.md)       | Several engines must share one copy in open files      |

Other column databases target similar work, such as Apache Druid, Apache Pinot,
Snowflake, and DuckDB[^paper]. Compare them on your own queries.

## Worked example

**The situation.** A platform collects request logs for 1,000 customers. 500
application processes each send 10 rows every second. Rows are kept for 30 days.
Dashboards show requests and errors per minute for one customer, and engineers
search one customer's last day. These are givens of the exercise. The numbers
come from `scripts/experiments/clickhouse.ts`, which assumes customers send
equal traffic.

That is 5,000 rows a second, 432 million a day, and about 13 billion rows kept.

**Step 1 — Choose the sort key.** Both queries name a customer and a time range.
Put the customer first, then time.

```sql
CREATE TABLE requests (
  tenant_id UInt32,
  ts DateTime,
  status UInt16,
  path String,
  duration_ms UInt32
)
ENGINE = ReplicatedMergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (tenant_id, ts)
TTL ts + INTERVAL 30 DAY;
```

One customer's day is 432,000 rows, or about 53 granules, plus a few extra at
the edges of each part[^mergetree]. A key that starts with `ts` would read every
granule of that day, about 52,735, because each second holds many customers. The
index for 30 days needs about 12.7 MB for its key values. If most queries asked
about all customers for the last five minutes, time first would win.

```figure
name: sort-key-granules
alt: A table of 128 rows in 16 granules of 8 rows. The reader picks one of four sort keys and one of four filters, and each granule is marked read or skip.
guide:
  - "**Each box** is a granule, in disk order. Its first line is the key of its first row, which is what the sparse index stores."
  - "**Small squares** are rows. A filled one matches the filter."
  - "**A solid box marked read** could hold a match, so the server loads it. **A dashed box marked skip** cannot."
  - "This is a model. It knows every value a column can take, so it may skip a little more than a real server."
  - "Try `(id, tenant, day)` with any filter and watch every granule get read, because a unique first column scatters the rest. Then compare `status = err` under the other keys."
```

_Figure: The same rows and filter cost very different reads under different sort
keys._

Under `(tenant, day)`, the filter `tenant = B` reads 5 of the 16 granules, and
`day = 3` reads 8. Under `(day, tenant)` the two trade places: `tenant = B`
reads 8, and `day = 3` reads 3. Neither order is best for both filters, so start
with the column that most queries name. `status = err` reads all 16 under both,
although only 11 of the 128 rows match.

**Step 2 — Make the inserts survivable.** The fleet sends 500 inserts a second.
If each made its own part and nothing merged, the partition would pass 1,000
parts in 2 seconds. Asynchronous inserts are already on, and each replica
buffers on its own[^insert][^settings]. With the 200 ms ceiling a busy replica
can still create about 5 parts a second. Raising
`async_insert_busy_timeout_max_ms` to 1,000 brings that near 1 a second. The
price is that an insert can wait up to about a second for its
confirmation[^insert].

**Step 3 — Precompute the dashboard.** A materialized view counts requests per
customer and minute as rows arrive.

```sql
CREATE TABLE requests_by_minute (
  tenant_id UInt32,
  minute DateTime,
  requests AggregateFunction(count),
  errors AggregateFunction(countIf, UInt8)
)
ENGINE = ReplicatedAggregatingMergeTree
ORDER BY (tenant_id, minute);

CREATE MATERIALIZED VIEW requests_mv TO requests_by_minute AS
SELECT tenant_id, toStartOfMinute(ts) AS minute,
       countState() AS requests,
       countIfState(status >= 500) AS errors
FROM requests
GROUP BY tenant_id, minute;
```

The target holds at most 1.44 million rows a day once merged, 300 times fewer
than the raw table. Parts that are not merged yet still hold several rows per
minute, so the dashboard query must group:

```sql
SELECT minute, countMerge(requests), countIfMerge(errors)
FROM requests_by_minute
WHERE tenant_id = 42 AND minute >= now() - INTERVAL 1 DAY
GROUP BY minute
ORDER BY minute;
```

**Step 4 — Check the failures.** A network timeout makes a process resend. The
identical insert is recognized and dropped, and the view does not count it
twice[^dedup]. The window is short here: 500 inserts a second fill 10,000 places
in 20 seconds. So retry quickly, or raise
`replicated_deduplication_window`[^mtsettings]. A replica dies right after
confirming, before the other one fetched the part. Those rows are then gone, or
stuck until the server returns. If that is unacceptable, run three replicas and
set `insert_quorum = 2`[^replication].

**The result.** One table answers the searches by reading about 53 granules, and
a second table serves the dashboard. ClickHouse did not make delivery from the
application exactly-once, or make one log line cheap to edit. It also has no
good answer yet to "find this request ID across all customers". That last query
needs a projection, a skipping index that fits the data, or a full scan.

## In an interview

**Name it when** the design must aggregate large volumes of events quickly, such
as analytics, logging, or an
[ad click aggregator](../interview-problems/ad-click-aggregator.md).

**Say it in one breath:** "I'd store events in ClickHouse, sorted by customer
and time, so queries skip most data. Writers batch their inserts, a materialized
view keeps rollups, and the transactional data stays in an application
database."

**Then name the cost.** Changing rows is awkward, duplicates can show until a
merge, and a bad sort key is expensive to change.

**Expect these follow-ups:**

- Why is the index "sparse", and what does that cost a single-row lookup?
- What happens with one insert per event?
- How do you handle a corrected or deleted event?
- What is lost if a server dies right after it confirms an insert?

## Self-check

<details>
<summary>A table is sorted by <code>(user_id, ts)</code> with millions of users. Why is a filter on <code>ts</code> alone slow?</summary>

Time is sorted only inside each user's rows. With millions of users, neighboring
index entries belong to different users, so almost every granule could hold the
wanted time. The index cannot rule granules out, so the query reads nearly all
of them. A time-first key, a projection, or partitions by time would help.

</details>

<details>
<summary>A ReplacingMergeTree table returns two versions of one order. Is that a bug?</summary>

No. Replacement happens only when a merge includes both rows, at a time you do
not control, and never across partitions. Query with `FINAL`, or group by the
key and pick the latest version.

</details>

<details>
<summary>You add a materialized view to a table with a year of data. What does it contain?</summary>

Only results from blocks inserted after you created it, because the view runs on
inserts. You must load the history into the target table yourself.

</details>

## Related

- [OLTP vs OLAP](../data-and-storage/oltp-vs-olap.md) — why column layouts suit
  analytics, and what they give up.
- [Storage Engines](../data-and-storage/storage-engines.md) — LSM trees and the
  amplification that merging trades between.
- [Replication](../core-concepts/replication.md) — what asynchronous copies and
  quorums promise.
- [Sharding](../core-concepts/sharding.md) — how to pick the key that splits
  rows.
- [PostgreSQL](./postgresql.md) — the row store that often holds the system of
  record.

## Sources

[^paper]:
    Schulze, Schreiber, Yatsishin, Dahimene, Milovidov. "ClickHouse - Lightning
    Fast Analytics for Everyone." PVLDB 17(12), 2024.
    <https://www.vldb.org/pvldb/vol17/p3731-schulze.pdf>

[^sparse]:
    ClickHouse. "A practical introduction to primary indexes in ClickHouse."
    Documentation. Accessed December 2026.
    <https://clickhouse.com/docs/guides/clickhouse/data-modelling/sparse-primary-indexes>

[^mergetree]:
    ClickHouse. "MergeTree table engine." Documentation. Accessed December 2026.
    <https://clickhouse.com/docs/reference/engines/table-engines/mergetree-family/mergetree>

[^skip]:
    ClickHouse. "Understanding ClickHouse data skipping indexes." Documentation.
    Accessed December 2026.
    <https://clickhouse.com/docs/concepts/features/performance/skip-indexes/skipping-indexes>

[^insert]:
    ClickHouse. "Selecting an insert strategy." Documentation. Accessed
    December 2026.
    <https://clickhouse.com/docs/concepts/best-practices/selecting-an-insert-strategy>

[^settings]:
    ClickHouse. "Settings.cpp", source code, release v26.8.75.5-lts, 2026.
    <https://github.com/ClickHouse/ClickHouse/blob/v26.8.75.5-lts/src/Core/Settings.cpp>

[^mtsettings]:
    ClickHouse. "MergeTreeSettings.cpp", source code, release v26.8.75.5-lts,
    2026\.
    <https://github.com/ClickHouse/ClickHouse/blob/v26.8.75.5-lts/src/Storages/MergeTree/MergeTreeSettings.cpp>

[^replacing]:
    ClickHouse. "ReplacingMergeTree table engine." Documentation. Accessed
    December 2026.
    <https://clickhouse.com/docs/reference/engines/table-engines/mergetree-family/replacingmergetree>

[^mv]:
    ClickHouse. "Incremental materialized view." Documentation. Accessed
    December 2026.
    <https://clickhouse.com/docs/concepts/features/materialized-views/incremental-materialized-view>

[^replication]:
    ClickHouse. "Replicated\* table engines." Documentation. Accessed
    December 2026.
    <https://clickhouse.com/docs/reference/engines/table-engines/mergetree-family/replication>

[^distributed]:
    ClickHouse. "Distributed table engine." Documentation. Accessed
    December 2026.
    <https://clickhouse.com/docs/reference/engines/table-engines/special/distributed>

[^update]:
    ClickHouse. "UPDATE" (lightweight updates). Documentation. Accessed
    December 2026. <https://clickhouse.com/docs/reference/statements/update>

[^joins]:
    ClickHouse. "Minimize and optimize JOINs." Documentation. Accessed
    December 2026.
    <https://clickhouse.com/docs/concepts/best-practices/minimize-optimize-joins>

[^dedup]:
    ClickHouse. "Deduplicating inserts on retries." Documentation. Accessed
    December 2026.
    <https://clickhouse.com/docs/concepts/features/operations/insert/deduplicating-inserts-on-retries>

[^delete]:
    ClickHouse. "DELETE" (lightweight delete). Documentation. Accessed
    December 2026. <https://clickhouse.com/docs/reference/statements/delete>

[^changelog]:
    ClickHouse. "Changelog 2026." Documentation, 2026.
    <https://clickhouse.com/docs/resources/changelogs/oss/2026>
