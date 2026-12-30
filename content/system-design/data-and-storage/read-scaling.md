---
title: Read-Scaling Architecture
summary:
  How to grow read capacity apart from write capacity. You fix queries, cache,
  add read replicas, and precompute, and each step has a cost in staleness.
type: concept
status: reviewed
tags: [databases, replication, caching, performance]
last-verified: 2026-12-30
aliases: [read scaling, scaling reads]
terms:
  Read replica: "#read-replicas-and-routing"
  Read-your-writes: "#reading-your-own-writes"
  Materialized view: "#materialized-views-and-precomputed-aggregates"
  Read/write ratio: "#sizing-it"
requires:
  - ../core-concepts/replication.md
  - ../core-concepts/caching.md
---

# Read-Scaling Architecture

## TL;DR

- Most systems read far more than they write, so you grow read capacity on its
  own. Make each read cheaper, answer it from a copy, or spread it over more
  machines.
- Climb a ladder and stop at the first rung that is enough. You fix queries,
  pool connections, cache, add **read replicas**, precompute, and push public
  content to a CDN. You shard only when writes outgrow one node.
- A log-shipping replica is a full copy that must apply **every** write.
  Replicas absorb reads until applying writes fills them. Past that point, more
  replicas buy nothing. Aurora is the exception: its replicas share the writer's
  storage.
- Every copy is behind the leader, so route each read by how fresh it must be.
  Give users **read-your-writes**: after a write, read the leader, or wait for
  the replica to reach the write's position.
- Size it with arithmetic. Reads, writes, hit rate, and the share of reads that
  must be fresh decide the replica count.

## Why it matters

Workloads lean toward reads further than intuition suggests. In a sample of 6.5
million requests to Facebook's social-graph store over 40 days, 99.8% were reads
and 0.2% writes[^tao].

One database node has a fixed budget of CPU, memory, and disk. When reads fill
it, every request slows, the writes included. A bigger machine eventually runs
out too. [Sharding](../core-concepts/sharding.md) solves the wrong problem,
because it splits the writes as well, at the price of cross-shard queries and
resharding. Reads have cheaper answers: a read changes nothing, so a copy can
serve it. The catch is that every copy is behind its source. With every
technique below, you choose how far behind is acceptable for which reads.

## How it works

### The ladder

Reach for these in order. Each rung is usually cheaper to run than the next, and
the early ones often make the later ones unnecessary.

1. **Fix the queries**, such as a missing
   [index](../core-concepts/database-indexing.md) or
   [one query per row](./n-plus-one.md). Buys a large factor for
   [profiling](../../software-engineering/runtime-and-performance/profiling.md)
   time.
2. **Pool connections**, so many clients share a few server connections (see
   [PostgreSQL](../core-technologies/postgresql.md#limits-and-failure-modes)).
   Buys headroom, not throughput. Costs per-session state.
3. **Cache** in front of the database, which then sees only the misses (see
   [Caching](../core-concepts/caching.md)). Buys the most capacity for skewed
   reads. Costs
   [invalidation](../interview-problems/cache-database-consistency.md), and a
   [cliff when the cache empties](../reliability/thundering-herd.md#cold-starts).
4. **Add read replicas.** Buys capacity for any query, the long tail included.
   Costs staleness, routing, and, with log shipping, every write paid again on
   every copy.
5. **Precompute** expensive answers. Buys cheap reads of costly questions. Costs
   a refresh pipeline and its delay.
6. **Serve public content from a [CDN](../networking-and-security/cdn.md).**
   Buys requests that never arrive. Costs purging.
7. **Shard** when _writes_ outgrow one node, because no read technique helps
   then. See [Sharding](../core-concepts/sharding.md).

### Read replicas and routing

A _read replica_ is a follower in
[single-leader replication](../core-concepts/replication.md#single-leader-replication)
that serves queries. The leader takes every write and ships its log, and each
replica replays the log and answers read-only queries. PostgreSQL calls such a
server a _hot standby_[^pg-hot]. Aurora replicas differ, because they read the
writer's storage volume instead of keeping a copy (see below). Aurora spreads
read-only connections over its replicas behind one reader endpoint[^aurora].

Something must send each query to the leader or a replica. There are three
places for that decision:

- **In the application**, which holds two connection pools. Once you turn on its
  automatic switching, Rails sends `POST`, `PUT`, `DELETE`, and `PATCH` requests
  to the writer. Others go to a replica, unless the user wrote recently[^rails].
  Only the application knows which reads must be fresh. The cost is that every
  code path must choose correctly.
- **In a proxy**, which keeps the topology. ProxySQL sorts servers into writer
  and reader groups by polling each one's `read_only` flag[^proxysql], so a
  promoted replica changes group without a deploy. However, the proxy cannot
  tell by itself which reads must be fresh. You configure that: ProxySQL can
  track a client's last write and send its next read to a server that has
  it[^proxysql-gtid].
- **In the driver**, by a _read preference_. MongoDB's drivers read the primary
  by default. `secondaryPreferred` sends reads to secondaries, which may return
  stale data[^mongo-readpref].

### Reading your own writes

Replicas are behind by their
[replication lag](../core-concepts/replication.md#replication-lag). The person
who notices is the one who just wrote. Omar, a seller, lowers a price from 40
to 35. The leader stores it, but the next page reads a replica that is 3 seconds
behind, and it says 40. He thinks that the save failed.

He expects _read-your-writes_, which means that a session's reads reflect its
own earlier writes. It says nothing about other sessions, so a buyer may still
see 40 for a moment. It is one of the
[session guarantees](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually).
You can provide it in two ways, listed cheapest first:

- **Read the leader for a window after a write.** Remember when this user last
  wrote, and for a fixed time afterwards send their reads to the leader. Rails
  does exactly this, with a default window of 2 seconds, and promises nothing to
  other users[^rails]. It costs leader capacity for every recent writer, and a
  replica lagging past the window breaks it. With Omar's 3-second lag, a reload
  after 2.5 seconds is outside the window and shows 40 again.
- **Track the replication position and wait for it.** After a write, record the
  leader's log position and send it with the next read. The replica answers once
  it replayed that far. In PostgreSQL the leader reports `pg_current_wal_lsn()`
  and a standby reports `pg_last_wal_replay_lsn()`, the last position it
  replayed[^pg-admin]. It is exact, but the position has to travel with the
  user, in a cookie or a session.

Pinning the session to one replica is easy to confuse with these. A user who
always reads one replica never sees time go backwards, but can still miss a
write that replica has not applied. Stickiness gives monotonic reads, not
read-your-writes, and it ends when that replica leaves.

```mermaid
sequenceDiagram
    accTitle: Read-your-writes by waiting for the write's position
    accDescr: The client writes to the leader and receives log position 120. Its next read carries position 120 to a replica that has replayed only to 117. The replica waits until it reaches 120, then answers with the new value.
    participant C as Client
    participant L as Leader
    participant R as Replica
    C->>L: write x = 5
    L-->>C: ok, position 120
    C->>R: read x, at least 120
    Note over R: replayed to 117, waits
    L-)R: log up to 120
    R-->>C: x = 5
```

_Figure: The read carries the write's position, so the replica knows whether it
is fresh enough and does not have to guess._

Without the 120 on the read, the replica at 117 would answer at once with the
old `x`, and nothing would mark that answer as stale. The wait costs time only
for a client that carries a position the replica has not reached.

Start with the window if your lag normally stays well below it. Use positions
when lag has a long tail, or when an old value costs more than a short wait.

### How many replicas a leader can feed

A log-shipping replica is a full copy, and it applies every write the leader
takes. PostgreSQL's documentation says so directly. A heavy data load on the
primary generates a similar stream of log records on the standby, whose queries
may then contend for I/O[^pg-hot]. So every replica spends part of its capacity
on writes before it serves a read, and that part is about the same on each one.
Adding replicas divides the read work, never the write work. Once applying
writes fills a replica, more replicas add nothing.

The leader also pays for each replica with a connection and a stream. PostgreSQL
lets a standby relay the log to other standbys, which is called _cascading
replication_. It cuts the connections to the primary and the traffic between
sites[^pg-standby]. Managed services set a cap: an Aurora cluster holds up to 15
replicas[^aurora].

Aurora is also an exception to the full copy. Its replicas read the same storage
volume as the writer, so replicating a write to each one takes minimal extra
work[^aurora].

```figure
name: replica-load
alt:
  A leader and up to four replicas, each with a load bar against a fixed
  capacity. Writes fill the same share of every bar. Reads that miss the cache
  are split between the leader and the replicas. A readout names the busiest
  node and the share of reads that may be stale at the chosen lag.
reads: 60000
writes: 1500
replicas: 2
hit: 85
lag: 1
guide:
  - "**Each bar** is one node's work per second, counted in reads. The **tick**
    is its capacity, 10,000 reads/s. A bar past it is outlined and marked
    _over_, and a dashed bar is a replica not in rotation."
  - "**Amber** is applying writes, 2 reads' worth each, on every node. **Green**
    is reads: 10% of database reads stay on the leader, and the replicas split
    the rest. **Replica lag** sets how many may be stale (writes spread over
    1,000,000 items)."
  - "Try this: set replicas to 4, then raise writes/s. The amber part grows on
    every bar at once, and at 5,000 writes/s it fills them all."
```

_Figure: Replicas split the reads but each one repeats all the writes, so write
volume, not replica count, sets the ceiling._

The figure opens with two replicas at 7,050 each: 3,000 for applying writes and
4,050 for reads. Set replicas to 4. The reads halve to 2,025 each, but the 3,000
stays, so the total falls only to 5,025. Twice the replicas removed less than a
third of the load on each.

### Materialized views and precomputed aggregates

Some reads are expensive because of what they compute, for example a leaderboard
or a dashboard that sums a year of orders. A replica only runs the same query on
another machine, but storing the answer makes the read cheap.

A _materialized view_ stores the result of a query as a table. Reading it is
often much faster than running the query. However, the data is only as current
as the last `REFRESH MATERIALIZED VIEW`, which reruns the query. PostgreSQL's
own example refreshes a sales summary nightly[^pg-matview]. With that schedule,
cancel last week's order at 09:00, and the summary still counts it until the
night.

The application or [a stream of changes](./change-data-capture.md) can keep the
result current instead. Then the same idea is called a precomputed aggregate,
such as a counter updated on each write or a per-user summary row. Each write
does a little more work so that each read does far less, which is the trade in
[denormalization](../core-concepts/data-modeling.md#denormalization). A separate
store of such read models is the read side of
[CQRS](./cqrs-and-event-sourcing.md#cqrs-separate-models-for-writes-and-reads).

### Sizing it

Start from the _read/write ratio_, which is reads per second over writes per
second at peak. Then price both in units of one node's capacity. Use these
symbols:

- _R_ reads and _W_ writes per second
- hit rate _h_ and write cost _c_
- a fresh share _f_ of database reads that must go to the leader
- _n_ replicas

The load on each node is then:

- the **leader** carries _W_·_c_ + _R_(1 − _h_)·_f_
- **each replica** carries _W_·_c_ + _R_(1 − _h_)(1 − _f_) / _n_.

Solve for the _n_ that keeps each node under a target. Then add one, so that the
nodes stay under it when you lose a replica. Two terms dominate. Each point of
hit rate is 1% of all reads, so a cache sliding from 95% to 90% doubles the
database's read load. At 60,000 reads/s, that is 6,000 misses instead of 3,000.
And _W_·_c_ sits on every node, so it decides how far replicas can go.

## Trade-offs

The copies trade freshness for capacity. A cache or a CDN is stale until its
entry expires or you purge it. A replica is stale by its lag, and a view is
stale until its next refresh.

- **Cache or replicas first?** A cache wins when reads concentrate on a small
  set of keys. Replicas win when they do not, as with search filters, reports,
  and the long tail, because a replica answers any query.
- **[Synchronous replicas](../core-concepts/replication.md#synchronous-and-asynchronous-followers)**
  remove staleness only if every commit waits until they have applied it. In
  PostgreSQL that is `synchronous_commit = remote_apply`. The default setting,
  `on`, waits only until the log is on the standby's disk[^pg-standby]. For read
  scaling, routing the few reads that need freshness is cheaper.
- **Analytics on a replica** keeps reports off the leader, but a long query on a
  PostgreSQL standby can conflict with replay. Replay waits up to
  `max_standby_streaming_delay`, and then PostgreSQL cancels the query[^pg-hot].
  Heavy analytics belong in another store (see
  [OLTP vs OLAP](./oltp-vs-olap.md)).

## Failure modes

- **Staleness that looks like data loss.** A user saves, reloads, and the save
  is gone. Nothing was lost, because the reload only hit a replica. Apply a
  [read-your-writes](#reading-your-own-writes) fix before anyone restores a
  backup.
- **A replica far behind, still in rotation.** Facebook measured TAO's replica
  databases under 1 second behind 85% of the time and under 10 seconds 99.8% of
  the time[^tao]. So the tail is real, and a router that ignores lag keeps
  sending reads into it. Once you set `max_replication_lag`, ProxySQL shuns a
  server whose reported lag exceeds it until the server catches up[^proxysql].
  MongoDB's drivers ignore lag by default. Set `maxStalenessSeconds`, and they
  skip a secondary past it. It must be at least 90 seconds because their
  estimate is coarse[^mongo-staleness].
- **A cache or replicas hiding a bad query.** An unindexed query behind a warm
  cache, or spread over four replicas, looks fine on every dashboard. When the
  cache restarts empty or a replica dies, its full cost lands at once (see
  [cold starts](../reliability/thundering-herd.md#cold-starts)). Rank queries by
  cost per call, not by the load they cause today.
- **Failover promotes a replica that was serving reads.** Aurora promotes a
  reader automatically when the writer fails[^aurora]. The new leader now takes
  every write, and the remaining replicas absorb its reads. A fleet sized with
  no spare then overloads on both sides, so size for one replica fewer. See
  [Failover](../distributed-coordination/failover.md).

## In practice

- **Aurora** replicas read the writer's shared storage volume, which keeps lag
  usually well under 100 ms, though it can grow during heavy writes[^aurora].
- **MongoDB** lets each operation choose a read preference. It can also filter
  secondaries by estimated staleness[^mongo-readpref][^mongo-staleness].

## Worked example

**The situation.** A marketplace's listing service peaks at 60,000 reads/s and
1,500 writes/s on one PostgreSQL leader. These numbers are givens of the
exercise, and so is the cost model:

- a node serves 10,000 reads/s of the read mix
- a write costs as much as 2 reads, on the leader and again on every replica
- 10% of database reads must be fresh
- writes land evenly on 1,000,000 listings.

The goal is every node under 75% at peak, and under 100% with one node lost.

**Step 1 — Read the ratio, then fix queries.** 60,000 ÷ 1,500 is 40 reads per
write, so this is a read problem. Suppose an unindexed search query holds a node
to 4,000 reads/s of the mix, which means 60,000 ÷ 4,000 = 15 machines' worth.
Indexing it brings a node to the 10,000 reads/s above. One node would still
carry 60,000 + 1,500 × 2 = 63,000, or 630% of its capacity.

**Step 2 — Cache the listing pages.** At an 85% hit rate, 9,000 reads/s reach
the database. The leader alone would carry 9,000 + 3,000 = 12,000: 120%.

**Step 3 — Add replicas.** 10% of the 9,000, which is 900 reads/s, stay on the
leader. It now carries 3,900: 39%. The other 8,100 split over the replicas, and
each replica also applies 3,000 of writes. With 2 replicas, each carries 7,050
(70.5%), but losing one puts the survivor at 111%. With 3, each carries 5,700
(57%), and 70.5% with one lost. Choose three.

```chart
type: line
title: Busiest node's load by number of replicas
subtitle: 60,000 reads/s, 85% cache hit rate, at two write rates
unit: "%"
labels: [0, 1, 2, 3, 4, 6, 8]
xLabel: Read replicas (steps are not evenly spaced)
yLabel: Share of one node's capacity
series:
  - name: 1,500 writes/s
    values: [120, 111, 70.5, 57, 50.3, 43.5, 40.1]
  - name: 3,500 writes/s
    values: [160, 151, 110.5, 97, 90.3, 83.5, 80.1]
source: Model, `scripts/experiments/read-scaling.ts`.
```

_Figure: After the second, each replica helps less than the one before, and the
curve flattens at the share writes take — 30% at 1,500 writes/s, 70% at 3,500._

**Step 4 — Check the failures.**

- **The cache restarts empty.** All 60,000 reads reach the database, so the
  leader carries 9,000 (90%) and each replica 21,000 (210%). Before the cache
  takes traffic, you must warm it, or refill it with one request per key.
- **The replicas fall behind.** If all three are 1 second behind, about 0.02% of
  all reads may return a listing older than its last edit. At 5 minutes, it is
  4.89%. A replica more than a few seconds behind leaves rotation.
- **A seller edits a listing and reloads.** That read is in the fresh 10%: it
  carries the edit's log position, or goes to the leader for 2 seconds.

**Step 5 — Find the ceiling.** At 3,000 writes/s, each replica carries 2,700 +
6,000 = 8,700 (87%), and the chart's 3,500 line shows how little more replicas
help. Past 7,500 ÷ 2 = 3,750 writes/s, writes alone exceed the 75% target.

**The result.** You have an index, an 85% cache, and three replicas, with fresh
reads routed to the leader. Every node stays at or under 57% at peak and 70.5%
with a replica lost. Two problems are not solved. A cold cache still overloads
the replicas, and writes past 3,750/s need
[sharding](../core-concepts/sharding.md).

## In an interview

**Bring it up when** reads dominate, as in a feed, a catalog, or a profile page.
Bring it up too when the interviewer asks what happens at ten times the traffic.

**Say it in one breath:** "Reads outnumber writes, so I'll scale them
separately: cache the hot pages, put read replicas behind the cache for the
rest, and send reads that must be fresh, like a user's own edits, to the
leader."

**Then name the cost:** some reads are stale, and every replica applies every
write, so replicas do not help when writes grow.

**Expect these follow-ups:**

- A user updates their profile and sees the old one. Why, and how do you fix it
  without sending every read to the leader?
- How many replicas, and what happens when one fails or is promoted?
- A replica falls ten minutes behind. Who notices, and what does the router do?
- Writes grow tenfold. Do more replicas help?

## Self-check

<details>
<summary>Why do read replicas stop helping as writes grow, even with room to add more?</summary>

Every replica applies every write, so the write cost is the same on each one.
Adding replicas does not shrink it and only shrinks the read share. Once
applying writes fills a node, no replica count leaves room for reads.

</details>

<details>
<summary>A cache's hit rate drops from 95% to 90%. What happens to the database?</summary>

Its read load doubles: misses go from 5% to 10% of all reads. Size the database
for the miss rate, and treat each point of hit rate as 1% of total reads.

</details>

<details>
<summary>Why does pinning a user to one replica not give read-your-writes?</summary>

The write went to the leader. The pinned replica gets it only after its lag, so
a read in between misses it. Pinning stops time from going backwards, which is
monotonic reads. It does not stop you from missing your own write.

</details>

<details>
<summary>When does a materialized view beat a read replica?</summary>

When a read is expensive because of what it computes, such as an aggregate over
a year of rows. A replica runs the same query on another machine. A view stores
the answer, at the cost of being only as current as its last refresh.

</details>

## Related

- [Replication](../core-concepts/replication.md) — how followers get the log,
  why they lag, and what failover loses.
- [Caching](../core-concepts/caching.md) — the rung before replicas.
- [CAP and Consistency](../core-concepts/cap-and-consistency.md) — the models
  behind read-your-writes and monotonic reads.
- [PostgreSQL](../core-technologies/postgresql.md) — hot standbys, pooling, and
  replay conflicts in one product.
- [Redis](../core-technologies/redis.md) — the usual cache in front.
- [The N+1 Problem](./n-plus-one.md) — the query fix to try first.
- [CQRS and Event Sourcing](./cqrs-and-event-sourcing.md) — read models in a
  store of their own.
- [OLTP vs OLAP](./oltp-vs-olap.md) — where heavy analytical reads belong.

## Sources

[^tao]:
    Bronson et al. "TAO: Facebook's Distributed Data Store for the Social
    Graph." USENIX ATC 2013.
    <https://www.usenix.org/system/files/conference/atc13/atc13-bronson.pdf>

[^rails]:
    Rails Core Team. "Multiple Databases with Active Record." Ruby on Rails
    Guides.
    <https://guides.rubyonrails.org/active_record_multiple_databases.html>

[^pg-admin]:
    PostgreSQL Global Development Group. "System Administration Functions."
    PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/functions-admin.html>

[^pg-standby]:
    PostgreSQL Global Development Group. "Log-Shipping Standby Servers."
    PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/warm-standby.html>

[^pg-hot]:
    PostgreSQL Global Development Group. "Hot Standby." PostgreSQL 18
    Documentation. <https://www.postgresql.org/docs/18/hot-standby.html>

[^pg-matview]:
    PostgreSQL Global Development Group. "Materialized Views." PostgreSQL 18
    Documentation.
    <https://www.postgresql.org/docs/18/rules-materializedviews.html>

[^aurora]:
    Amazon Web Services. "Replication with Amazon Aurora." Amazon Aurora User
    Guide.
    <https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Replication.html>

[^proxysql]:
    ProxySQL. "MySQL Monitor Module." ProxySQL Documentation.
    <https://proxysql.com/documentation/backend-monitoring/>

[^proxysql-gtid]:
    Nick Vyzas. "GTID consistent reads." ProxySQL Blog, March 2018.
    <https://proxysql.com/blog/proxysql-gtid-causal-reads/>

[^mongo-readpref]:
    MongoDB. "Read Preference." MongoDB Manual.
    <https://www.mongodb.com/docs/manual/core/read-preference/>

[^mongo-staleness]:
    MongoDB. "Read Preference maxStalenessSeconds." MongoDB Manual.
    <https://www.mongodb.com/docs/manual/core/read-preference-staleness/>
