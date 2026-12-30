---
title: Cassandra
summary:
  A leaderless wide-column database built to keep taking writes across many
  nodes and data centers, in exchange for tables designed around known queries.
type: technology
status: reviewed
tags: [databases, distributed-systems, replication, storage-engines]
last-verified: 2026-12-30
covers: Apache Cassandra 5.0
aliases: [Apache Cassandra]
terms:
  Clustering column: "#the-data-model"
  Tunable consistency: "#consistency-per-query"
  Lightweight transaction: "#consistency-per-query"
  Tombstone: "#deletes-and-tombstones"
  gc_grace_seconds: "#deletes-and-tombstones"
  Wide partition: "#limits-and-failure-modes"
requires:
  - ../core-concepts/replication.md
  - ../core-concepts/consistent-hashing.md
  - ../core-concepts/database-indexing.md
---

# Cassandra

## TL;DR

- Cassandra is a wide-column database with no leader. Every replica accepts
  writes, so losing a node, or a whole data center, leaves no leader to replace.
- A write appends to a log and updates memory, and by default it reads nothing
  first. Reads pay for that by merging several files.
- You find data by partition key. Each query gets its own table, and there are
  no joins and no ad-hoc queries.
- Deletes are markers, and conflicts go to the newest timestamp. Only repair
  guarantees that replicas converge, so if you skip it, deleted rows come back.
- Reach for it when writes dominate, the queries are known, and several regions
  must accept writes. Avoid it for transactions or queries you cannot list
  today.

## What it is

Facebook built Cassandra for Inbox Search. It had to take billions of writes per
day, grow with the user count, and replicate across data centers to keep latency
down[^lakshman]. It joins the partitioning, replication, and gossip membership
of Amazon's Dynamo[^dynamo-arch] to a log-structured storage engine. The authors
compare that engine's merge process to Bigtable's
[compaction](../data-and-storage/storage-engines.md#compaction)[^lakshman].

The promise is that every replica accepts writes for the keys it owns. So the
cluster keeps taking writes while nodes or data centers are unreachable, and
each added node adds capacity[^dynamo-arch]. The price is the query model. You
get no joins[^dml] and no transactions across partitions[^dynamo-arch], and you
choose table keys from the queries[^ddl].

## How it works

### The data model

A _keyspace_ holds tables and sets how Cassandra replicates them. A table has
typed columns and a primary key in two parts[^ddl]. The _partition key_ comes
first, and its hash decides which nodes hold the row. Rows that share it form a
_partition_, stored together on the same replicas. The _clustering columns_
follow, and they order the rows inside a partition, on disk too[^storage].

```sql
CREATE TABLE readings (
  device_id uuid,
  day date,
  ts timestamp,
  temperature double,
  PRIMARY KEY ((device_id, day), ts)
) WITH CLUSTERING ORDER BY (ts DESC);
```

Here `(device_id, day)` is the partition key and `ts` the clustering column. So
a partition holds one device's readings for one day, newest first.

A query should name the partition because the key's hash is how Cassandra finds
the data. A query matches the partition key by equality or `IN`, and its
clustering columns must select a contiguous run of rows. Cassandra rejects a
query that would scan and filter partitions, reading far more than it returns,
unless the query adds `ALLOW FILTERING`[^dml]. So you
[design tables from the queries](../core-concepts/data-modeling.md#design-from-the-access-patterns),
and you choose the partition key like a
[shard key](../core-concepts/sharding.md#choosing-a-shard-key). By default a
write does not check for an existing row, so `INSERT` and `UPDATE` are both
upserts[^dml].

### The ring and replication

Nodes own _tokens_ on a [hash ring](../core-concepts/consistent-hashing.md).
Cassandra hashes a partition key to a token and walks the ring until it has as
many distinct nodes as the _replication factor_ asks for[^dynamo-arch]. The
shipped configuration gives each node 16 tokens[^yaml], which are
[virtual nodes](../core-concepts/consistent-hashing.md#virtual-nodes). The 2009
design had one position per node[^lakshman].

The replication factor belongs to the keyspace. `NetworkTopologyStrategy` takes
one factor per data center and spreads copies across racks. `SimpleStrategy`
ignores both and is for test clusters[^dynamo-arch]. Nodes learn of each other
by [gossip](../distributed-coordination/gossip-protocols.md) and judge each
other with a
[phi accrual failure detector](../distributed-coordination/gossip-protocols.md#heartbeat-counters-and-accrual-detectors)[^dynamo-arch].

### The write path

Whichever node receives a request coordinates it. The coordinator sends a write
to every replica of the partition, always. The consistency level only sets how
many acknowledgments it waits for[^dynamo-arch]. Each replica appends the write
to its _commit log_ on disk and puts it in the _memtable_, a sorted structure in
memory. Later the replica flushes the full memtable to disk as an _SSTable_, a
sorted file that nothing modifies again[^storage].

By default, no step reads existing data[^storage][^dml], and every disk write is
sequential[^lakshman]. That is why writes are cheap. The structure is an
[LSM tree](../data-and-storage/storage-engines.md#writing-in-order).

```mermaid
sequenceDiagram
    accTitle: A write at QUORUM with one replica down
    accDescr: The coordinator sends the write to all three replicas. Two of them append it to their commit log and memtable and acknowledge, which satisfies QUORUM, so the client gets its answer. The third is down, so the coordinator keeps a hint and replays it when that replica returns.
    participant C as Client
    participant K as Coordinator
    participant R as Replicas A, B
    participant D as Replica C
    C->>K: write, QUORUM
    K->>R: log, memtable
    K-xD: C is down
    R-->>K: 2 acks
    K-->>C: ok, 2 of 3
    K->>D: hint, later
```

_Figure: The write goes to every replica, and the consistency level decides only
how many answers the client waits for._

The client hears `ok` while C still lacks the row. If C comes back and a read at
`ONE` reaches it before the hint does, the read finds nothing. A read at
`QUORUM` asks two replicas, so it includes A or B and finds the row.

### The read path and compaction

A read asks only as many replicas as its consistency level needs, plus an extra
one when a replica is slow to answer[^dynamo-arch]. On each, the partition may
be spread over the memtable and several SSTables, because every flush wrote a
new file[^storage]. Each SSTable carries a
[Bloom filter](../data-and-storage/probabilistic-data-structures.md#bloom-filters)
of its partition keys[^storage], so a read skips files that cannot hold the
partition[^lakshman]. The read merges the rest, and for each column the newest
timestamp wins[^dynamo-arch].

A device reports 17.4 degrees for 10:00, and the replica flushes that row to an
SSTable. Later the device corrects the value to 18.4, which goes to the
memtable. A read now merges both and returns 18.4, because it is newer. The old
value stays on disk until a compaction discards it. More SSTables mean slower
reads[^compaction].

Compaction merges SSTables into fewer, keeping the newest version of each column
and discarding the rest. Each table chooses a strategy[^compaction]:

| Strategy           | Fits                                                         |
| ------------------ | ------------------------------------------------------------ |
| Unified (UCS)      | Most workloads, and the one recommended for new tables       |
| Size-tiered (STCS) | The default, and a fallback when no other strategy fits      |
| Leveled (LCS)      | Read-heavy tables, or many updates and deletes               |
| Time-window (TWCS) | Time-series data, written once and expired by a time to live |

### Deletes and tombstones

Nothing can change an SSTable, so a delete removes nothing. It writes a
_tombstone_, a timestamped marker that takes the normal write path and makes
reads ignore everything older. Expired time-to-live data becomes one
too[^compaction].

A compaction cannot drop a tombstone as soon as the tombstone hides the data.
Suppose one replica was down and missed the delete. If the others discard both
the row and its tombstone, nothing records the delete. The next repair then
copies the row back from the replica that still has it, and you get a
_zombie_[^compaction]. So Cassandra keeps a tombstone for the table's
`gc_grace_seconds`, 864,000 seconds (ten days) by default[^ddl], and only then
may a compaction drop it[^compaction]. The grace period is a deadline. Every
replica must receive the tombstone before it ends, and only a repair guarantees
that[^repair].

```figure
name: tombstone-lifecycle
alt:
  Three replicas of one partition, each with a memtable and three SSTable slots.
  A delete adds a tombstone above the old value. If one replica misses it and
  the others purge the tombstone before a repair, the repair copies the deleted
  row back to every replica.
guide:
  - "**Each column** is a replica and each box a store: the memtable, then up to
    three SSTables. `a v3` is row `a` written at time 3, and a read keeps the
    highest number."
  - "**`a DEL`** is a tombstone for row `a`. `DEL exp` has outlived the grace
    period, so the next compaction may drop it."
  - "**Read sees** is what that replica alone returns after merging its stores.
    `!` marks a row that was deleted and is returned anyway."
  - "**Replica C down** makes C miss every write and delete. **+10 days** moves
    the clock one grace period forward."
  - "Try this: tick replica C down, then delete row, flush, +10 days, compact,
    untick, and repair. Row `a` is back everywhere. Reset and repair before
    +10 days instead, and the delete holds."
```

_Figure: A delete is safe only when every replica has the tombstone before any
replica may forget it. The figure simplifies: replicas flush and compact
together, and hints are taken to have expired._

In the failing run, stop after you untick C and before you repair. A and B hold
nothing for row `a`, and a read on C still sees `a v1 !`. That is now the newest
entry that repair can find, so it copies `a v1` to A and B.

### Consistency per query

_Tunable consistency_ means each read and each write names a consistency level,
which is the number of replicas that must answer. The levels include:

- `ONE`
- `QUORUM`, a majority of all replicas
- `LOCAL_QUORUM`, a majority in the coordinator's data center
- `ALL`

A `QUORUM` write and a `QUORUM` read
[overlap](../core-concepts/replication.md#leaderless-replication-and-quorums) on
at least one replica, so the read sees the write. `LOCAL_QUORUM` promises that
only within one data center[^dynamo-arch].

A replica that missed a write catches up three ways. _Hinted handoff_ replays
missed writes when the replica returns[^compaction], but by default nodes create
no hints after three hours of downtime[^yaml]. _Read repair_ fixes the replicas
a read touches. Both are best effort.
[_Anti-entropy_](../distributed-coordination/gossip-protocols.md#anti-entropy-and-rumor-mongering)
repair is the guarantee[^dynamo-arch], and Cassandra does not run it on its own.
An operator starts it with `nodetool`[^repair] or enables the opt-in auto-repair
of 5.0.8[^autorepair].

A _lightweight transaction_, such as `INSERT … IF NOT EXISTS`, is a
compare-and-set within one partition[^dynamo-arch].
[Paxos](../distributed-coordination/consensus-and-raft.md#paxos-and-its-relatives)
decides it, and the documentation says to use it sparingly because of its
cost[^dml].

## What it is good at

- **Very high write volume.** A write is an append and a memory update with no
  read in it[^storage], and each added node adds capacity[^dynamo-arch].
- **Time-series and event data with a known query.** Clustering columns keep a
  partition sorted by time, so "this device's last hour" is one slice of one
  partition[^ddl]. A time to live expires old rows, and time-window compaction
  is built for that shape[^compaction].
- **Several regions that all accept writes.** Each data center has its own
  replication factor, every replica accepts writes, and `LOCAL_QUORUM` needs
  only local replicas[^dynamo-arch]. There is no leader to promote.

## Limits and failure modes

- **No joins and no ad-hoc queries.** A question the partition key does not lead
  to needs one of three things[^dml]:
  - another table that the application also writes
  - a secondary index
  - a full scan with `ALLOW FILTERING`
- **Wide partitions.** A partition lives whole on its replicas, so a key that
  gathers too many rows is a
  [hot spot](../core-concepts/sharding.md#hot-shards-and-skew)[^ddl]. The hard
  limit is 2 billion cells, and performance suffers before that. The fix is to
  add a column, often a time bucket, to the partition key[^modeling].
- **Tombstone-heavy reads.** A read holds every tombstone it scans in memory,
  which slows it and can exhaust the heap. The shipped thresholds warn at 1,000
  tombstones in one query and fail at 100,000, and the file's comment points to
  queue-like datasets as the anti-pattern[^yaml].
- **[Last write wins](../distributed-coordination/conflict-resolution.md#last-writer-wins),
  by clock.** Every column carries a timestamp from the client or the
  coordinator, and the higher one wins. The documentation says correctness
  depends on synchronized clocks[^dynamo-arch]. Under
  [clock skew](../distributed-coordination/time-and-clocks.md#drift-skew-and-what-ntp-can-promise)
  a later write loses to an earlier one, and nothing reports it. Dana sets an
  alarm limit to 80 at 10:00:05. Pavel sets it to 75 one second later, but his
  clock is two seconds slow and stamps 10:00:04. Everyone reads 80.
- **Repair is a job someone must schedule.** It is heavy on disk and network, so
  Cassandra does not run it by default[^repair]. The 5.0.8 auto-repair scheduler
  is off until you enable it[^autorepair]. A node left unrepaired for longer
  than `gc_grace_seconds` can bring deleted data back[^repair].
- **Reading before writing is slow.** A lightweight transaction pays for
  Paxos[^dml], and check-then-write adds a read to every write[^storage].

## Operating it

| Setting                          | Default                     | What it decides                                                                                                                              |
| -------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Replication strategy             | Set per keyspace            | The documentation recommends `NetworkTopologyStrategy` for production, even with one data center[^dynamo-arch]                               |
| `gc_grace_seconds`               | 864,000 s                   | How long a tombstone lives, and so the longest a node may go unrepaired[^ddl]                                                                |
| Repair schedule                  | None unless configured      | Suggested: incremental every 1–3 days, full every 1–3 weeks. At least every 7 days under the default grace[^repair]                          |
| `only_purge_repaired_tombstones` | `false`                     | When on, compaction drops a tombstone only after a repair covered its data[^compaction]                                                      |
| `commitlog_sync`                 | `periodic`, every 10,000 ms | The node acknowledges a write before it syncs the log, so a crash can lose that window on the node, or more if the sync is delayed[^storage] |

## Choosing it

**Reach for it when** writes dominate, every query is known and keyed by
partition, several data centers must accept writes, and someone will run repair.

**Look elsewhere when** you need joins, transactions across partitions, or
answers to questions that are not listed yet. Look elsewhere too when no one
will operate the cluster.

| Instead of it                 | When                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [DynamoDB](./dynamodb.md)     | You want writes accepted in several regions and nobody running nodes, repair, or compaction: it is fully managed, and its global tables are multi-active[^dynamodb] |
| [PostgreSQL](./postgresql.md) | You need foreign keys and transactions[^postgres], or queries that are not listed yet, more than you need every replica to accept writes                            |

## Worked example

**The situation.** A fleet of 50,000 machines each sends one reading per second:
a 16-byte device id, an 8-byte timestamp, and four 8-byte measurements. The one
query is "one device, a time range, newest first", mostly the last 15 minutes.
The system keeps readings for 30 days. Each of two regions must keep accepting
them when the other is unreachable, and the operators want no partition above
100 MB. These are givens of the exercise, not a real system.

**Step 1 — Model and size the partition.** The query puts the device in the
partition key and the timestamp in the clustering column. The documentation
estimates a partition as its key, plus the columns of every row, plus 8 bytes of
metadata per cell[^modeling]. A device writes 86,400 rows a day. Keyed by device
alone, a partition holds 30 days: 2,592,000 rows and 186.6 MB, over the cap from
day 17. Keyed by device and day, like [the table above](#the-data-model), it
stays at 6.2 MB, and the usual query touches one partition, two around midnight.

```chart
type: line
title: Size of one device's partition as its data accumulates
unit: MB
labels: [5, 10, 15, 20, 25, 30]
xLabel: Days of data kept
series:
  - name: Keyed by device
    values: [31.1, 62.2, 93.3, 124.4, 155.5, 186.6]
  - name: Keyed by device and day
    values: [6.2, 6.2, 6.2, 6.2, 6.2, 6.2]
source: The documented size estimate, `scripts/experiments/cassandra.ts`.
```

_Figure: Keyed by device alone, a partition passes the 100 MB cap on day 17. A
day in the key fixes its size._

**Step 2 — Place the replicas and pick the levels.** The fleet keeps 1.5 million
partitions, 9.33 TB per copy. `NetworkTopologyStrategy` with three replicas per
region makes six copies, 56 TB before compression. Write and read at
`LOCAL_QUORUM`, which waits for 2 of the 3 local replicas. One node down changes
nothing, and a region cut off from the other still has its own three. `QUORUM`
would wait for 4 of all 6, more than one region holds, so it would refuse writes
exactly when the regions are cut off.

**Step 3 — Check a failure.** A customer leaves and the service deletes that
device's 30 partitions while one replica is down five hours for a disk swap.
Hints cover only the first three, so a delete issued in the last two never
reaches it by hint. Repaired within ten days, it receives the tombstones. If
not, the others purge them and a later repair copies the readings back. So
repair every node at least every seven days[^repair].

**The result.** The design is one table keyed by device and day, with three
replicas per region and `LOCAL_QUORUM` both ways. Partitions stay at 6.2 MB,
each region writes on its own, and a weekly repair keeps deletes deleted. Two
things are not solved: "which devices ran hot yesterday?" needs a second table
written at ingest, and a reader in one region may not yet see what the other
just wrote.

## In an interview

**Name it when** the design has a write-heavy stream of keyed records with a
fixed set of lookups. It must also stay writable through node or region
failures.

**Say it in one breath:** "I'd put this in Cassandra: partition by device and
day, cluster by timestamp, three replicas per region at `LOCAL_QUORUM`. Writes
are appends, there's no leader to fail over, and I accept eventual consistency
across regions, one table per query, and repair as a standing duty."

**Expect these follow-ups:**

- What is your partition key, and how large does one partition get?
- A new query arrives that the key does not serve. What do you do?
- How do deletes work, and what if a node is down for two weeks?

## Self-check

<details>
<summary>A node was down for twelve days and rejoins a table with the default <code>gc_grace_seconds</code>. What can go wrong?</summary>

After ten days a compaction may drop the tombstones of deletes it missed. The
returning node still holds those rows, nothing marks them as deleted, and a
repair spreads them back. Repairing within the grace period prevents it.

</details>

<details>
<summary>Three replicas in each of two regions: why <code>LOCAL_QUORUM</code> rather than <code>QUORUM</code>, and what do you give up?</summary>

`QUORUM` needs 4 of the 6 replicas, so a region cut off from the other, holding
3, cannot write. `LOCAL_QUORUM` needs 2 of the local 3 and keeps working, but a
read in one region may miss a write just acknowledged in the other.

</details>

<details>
<summary>Why is <code>SELECT * FROM readings WHERE temperature > 90</code> rejected, and what would you do instead?</summary>

It names no partition, so answering means scanning and filtering all of them.
Cassandra refuses unless the query adds `ALLOW FILTERING`. Write a second table
keyed for the question as readings arrive, or use a system built for scans.

</details>

<details>
<summary>Two clients update the same column a millisecond apart, and the second client's clock is two seconds behind. Which value survives?</summary>

The first client's. Each write carries a timestamp from the client or the
coordinator, and the higher one wins whatever the arrival order. The second
write is later in real time but stamped earlier, so it is silently discarded.

</details>

## Related

- [Replication](../core-concepts/replication.md#leaderless-replication-and-quorums)
  — the leaderless model and quorum arithmetic behind consistency levels.
- [Time and Clocks](../distributed-coordination/time-and-clocks.md) — why last
  write wins is only as good as the clocks.
- [DynamoDB](./dynamodb.md) — the managed alternative when nobody will operate a
  cluster.
- [PostgreSQL](./postgresql.md) — the choice when transactions and foreign keys
  matter more than writes that never stop.
- [Design a Chat System](../interview-problems/chat-system.md) — a message store
  partitioned by conversation and month.

## Sources

[^lakshman]:
    Lakshman, Malik. "Cassandra - A Decentralized Structured Storage System."
    LADIS 2009.
    <https://www.cs.cornell.edu/projects/ladis2009/papers/lakshman-ladis2009.pdf>

[^dynamo-arch]:
    Apache Cassandra 5.0 documentation. "Dynamo."
    <https://cassandra.apache.org/doc/5.0/cassandra/architecture/dynamo.html>

[^storage]:
    Apache Cassandra 5.0 documentation. "Storage Engine."
    <https://cassandra.apache.org/doc/5.0/cassandra/architecture/storage-engine.html>

[^compaction]:
    Apache Cassandra 5.0 documentation. "Compaction overview."
    <https://cassandra.apache.org/doc/5.0/cassandra/managing/operating/compaction/overview.html>

[^repair]:
    Apache Cassandra 5.0 documentation. "Repair."
    <https://cassandra.apache.org/doc/5.0/cassandra/managing/operating/repair.html>

[^autorepair]:
    Apache Cassandra 5.0 documentation. "Auto Repair."
    <https://cassandra.apache.org/doc/5.0/cassandra/managing/operating/auto_repair.html>

[^ddl]:
    Apache Cassandra 5.0 documentation. "Data Definition."
    <https://cassandra.apache.org/doc/5.0/cassandra/developing/cql/ddl.html>

[^dml]:
    Apache Cassandra 5.0 documentation. "Data Manipulation."
    <https://cassandra.apache.org/doc/5.0/cassandra/developing/cql/dml.html>

[^yaml]:
    Apache Cassandra 5.0 documentation. "cassandra.yaml file configuration."
    <https://cassandra.apache.org/doc/5.0/cassandra/managing/configuration/cass_yaml_file.html>

[^modeling]:
    Apache Cassandra 5.0 documentation. "Evaluating and refining data models."
    <https://cassandra.apache.org/doc/5.0/cassandra/developing/data-modeling/data-modeling_refining.html>

[^dynamodb]:
    Amazon Web Services. "What is Amazon DynamoDB?" DynamoDB Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Introduction.html>

[^postgres]:
    PostgreSQL Global Development Group. "About PostgreSQL."
    <https://www.postgresql.org/about/>
