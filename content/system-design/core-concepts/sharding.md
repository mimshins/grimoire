---
title: Sharding
summary:
  Splitting one dataset across machines by a key, so writes and storage grow
  past one node — at the cost of everything that used to span the whole dataset.
type: concept
status: draft
tags: [partitioning, sharding, databases, distributed-systems]
last-verified: 2026-11-19
aliases: [partitioning, horizontal partitioning]
terms:
  Shard key: "#choosing-a-shard-key"
  Hot shard: "#hot-shards-and-skew"
  Resharding: "#rebalancing-and-resharding"
---

# Sharding

## TL;DR

- Sharding splits one dataset into pieces — _shards_ — that live on different
  machines. A _shard key_ carried by every row decides which shard holds it.
- It is the answer to a write or storage ceiling, and the last one to reach for:
  joins, transactions, unique constraints, and secondary indexes all stop at the
  edge of a shard.
- The shard key decides almost everything. A good one is carried by most
  queries, so they touch one shard, and spreads load evenly. Those two goals
  pull against each other.
- Range keeps keys in order and follows their skew. Hash spreads keys and loses
  order. A directory can place any key anywhere and must be consulted to find
  it.
- Data has to move later. Hash to many small logical shards and map those to
  machines; never compute `hash % machines`.

## Why it matters

One database node has three ceilings: how much it can store, how many writes it
can apply, and how long its housekeeping takes — backups, restores, schema
changes, [vacuums](../core-technologies/postgresql.md#vacuum). Reads can be
spread over
[replicas](../data-and-storage/read-scaling.md#read-replicas-and-routing) and
absorbed by a [cache](./caching.md). Writes and storage cannot: every replica
still applies every write and stores every row.

A bigger machine raises the ceilings until the largest machine on offer is the
one you already run[^mongo-sharding]. Figma reached that point on the largest
instance its cloud provider offered; Notion reached it when routine vacuums
began to stall[^figma][^notion].

Sharding removes the ceiling by removing the assumption behind it — that all the
data is in one place. That assumption is also what made joins, transactions, and
constraints cheap, which is why sharding comes last: after better
[indexes](./database-indexing.md), a cache, read replicas, a bigger machine, and
_vertical partitioning_ — moving unrelated tables to their own databases. Figma
ran a dozen such databases before it sharded any table[^figma].

The delay has a limit of its own. Notion's team names the costs of sharding too
early — more to maintain, new constraints on application code, a design that is
hard to leave — and then lists "shard earlier" among its lessons: by the time it
started, the database was too strained to carry the extra load of a gentle
migration[^notion].

## How it works

### Shards and the shard key

A _shard_ is an independent database that holds a subset of the rows, with the
same schema as every other shard. The _shard key_ (also called the partition
key) is a column, or a few columns, present in every row. A fixed rule turns a
key value into a shard, so anything that knows the rule can find the row.

The rule and its current state — which shard is on which machine — form the
_shard map_. A query that carries the shard key needs one shard; a query without
it needs all of them.

Each shard is usually a small replicated group rather than one machine;
[replication](./replication.md) covers the copies. This entry is about the
split.

### Three ways to map a key to a shard

**Range.** Each shard owns a contiguous range of key values. Rows stay in key
order, so a scan over a short range reads from one or two shards. Bigtable works
this way: rows are sorted by key, the row space is cut into ranges called
tablets, and applications choose row keys so that data read together sits
together[^bigtable]. The weakness is that load follows the keys. A key that only
grows — a timestamp, an auto-increment id — sends every insert to the last
range[^mongo-key].

**Hash.** Hash the key and let the hash pick the shard. Neighboring keys land
far apart, so even a key that only grows spreads evenly. The order is gone: a
range query on the key can rarely be aimed at one shard and usually goes to all
of them[^mongo-sharding]. Figma hashes its shard keys for exactly this reason —
the ids it had were sequential or timestamp-prefixed and would have piled most
data onto one shard — and accepted slower range scans in exchange[^figma].

**Directory.** Keep a lookup table from key to shard. Nothing is computed, so
any placement is possible: move one customer, or give the largest one a shard to
itself — a need common enough that Citus ships tenant isolation as an
operation[^citus-tenant]. The price is the table. It sits on the path of every
request, so it must be small enough to cache, always available, and never wrong.

| Scheme    | Finds the shard by            | Range scans on the key | Balance depends on                    | State to keep     |
| --------- | ----------------------------- | ---------------------- | ------------------------------------- | ----------------- |
| Range     | Comparing against boundaries  | One or a few shards    | Where keys cluster; moving boundaries | The boundaries    |
| Hash      | Computing a hash              | Every shard            | No key value being too big            | Almost none       |
| Directory | Looking the key up in a table | Every shard            | Whoever maintains the table           | One entry per key |

The schemes combine. A common hybrid hashes the key to one of many logical
shards and keeps a small directory from logical shard to machine; see
[rebalancing](#rebalancing-and-resharding).

### Choosing a shard key

The key is chosen once and is expensive to change, because changing it moves
every row. Five tests, in the order they usually eliminate candidates:

1. **Most queries carry it.** A query that includes the shard key goes to one
   shard. A query that does not is sent to every shard and the answers are
   merged — a
   [scatter-gather](../reliability/fan-out-and-fan-in.md#scatter-gather)
   query[^mongo-router]. Citus's guide gives a test to run on each query the
   application makes: would it still work with "and key = ?"
   added[^citus-model]?
2. **It has many distinct values.** All rows with the same key value live
   together, so the number of distinct values caps the number of pieces the data
   can ever be cut into[^mongo-key]. A boolean column can use two shards.
3. **No value is too common.** Many distinct values do not help if a few of them
   hold most of the rows: those rows cannot be separated, and their shard
   becomes the bottleneck[^mongo-key].
4. **It does not only grow**, if the scheme is range. Otherwise all new data
   lands on one shard[^mongo-key].
5. **It never changes for a row.** Updating the key means moving the row to
   another shard; Vitess simply forbids updating the column that decides the
   shard[^vitess-vindex].

When one value fails test 3, add a second column to the key so that the value
can be split. Discord's message store did this: the key is the channel plus a
time bucket, not the channel alone, so a busy channel is many bounded partitions
instead of one unbounded one[^discord].

```figure
name: shard-key-load
alt:
  Four shards drawn as bars, holding 72,000 orders that belong to twelve
  tenants of very different sizes. Switching the shard key between tenant id by
  range, tenant id by hash, tenant id by directory, and order id by hash changes
  how full each shard is and how many shards hold one tenant's orders.
guide:
  - "**Each row** is one shard. The length of its bar is the number of orders
    stored there; the count is printed on the right."
  - "**The taller segment** at the start of a bar is the queried tenant's
    orders on that shard. The line under each count says how many."
  - "**The vertical line** marks an even share: 18,000 orders, a quarter of the
    data."
  - "**Shard by** switches the key and the scheme. The data never changes: the
    largest tenant, t01, owns a third of all orders."
  - "**Query** picks the tenant whose orders are listed. Try _order id · hash_
    with the smallest tenant: the bars are even, and even a tenant with 1,000
    orders is on every shard."
```

_Figure: No choice wins both counts. Keys built on the tenant keep a tenant on
one shard and inherit the tenants' skew; a key built on the order evens the
shards and scatters every tenant._

### Hot shards and skew

A _hot shard_ is one that carries more than its share. There are two kinds of
skew, and they need different fixes.

- **Data skew**: one shard stores more rows, usually because one key value is
  large. In multi-tenant systems this is the normal case — Citus's maintainers
  report that tenant sizes tend to follow a Zipf distribution, a few very large
  tenants and many small ones[^citus-tenant].
- **Traffic skew**: the rows are spread evenly but the requests are not.
  [DynamoDB](../core-technologies/dynamodb.md)'s team found that real workloads
  are uneven both across keys and over time, so a table could be throttled on
  one partition while its total capacity sat unused[^ddb-paper].

Splitting a hot shard helps only when the heat is spread over many keys.
DynamoDB splits a partition when its traffic crosses a threshold, and skips the
split when the traffic goes to a single item, which would still sit whole on one
side[^ddb-paper]. What is left for one hot key: give it a shard of its
own[^citus-tenant], widen the key so the value can be split[^discord], or take
the reads off the shard with a [cache](./caching.md).

### What gets hard

Everything that used to span the dataset now spans machines.

| Operation                    | Inside one shard        | Across shards                                                                                                                                                           |
| ---------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Query without the shard key  | —                       | Scatter-gather: every shard answers, the router merges[^mongo-router]                                                                                                   |
| Join                         | Works as before         | Works locally only if both tables are sharded by the same key and placed together[^citus-model]                                                                         |
| Foreign key                  | Works as before         | Enforceable only when it is the shard key[^figma]                                                                                                                       |
| Transaction                  | Works as before         | Needs a commit protocol across shards, or gives up atomicity[^vitess-txn] — see [distributed transactions](../concurrency-and-transactions/distributed-transactions.md) |
| Unique constraint            | Works as before         | Enforceable only if the constraint includes the shard key[^mongo-unique]                                                                                                |
| Secondary index              | Local index, cheap      | Scatter-gather read, or a global index with its own costs                                                                                                               |
| Sorted, limited result pages | One index scan and stop | Every shard returns its own first page; the router merges and discards[^mongo-router]                                                                                   |

**Joins and co-location.** The usual way to keep joins is to shard every related
table by the same key and store matching ranges on the same node, so that a join
restricted to one key value is an ordinary local join. Citus calls this
_co-location_; Figma groups tables the same way and gets joins and full
transactions inside one key value[^citus-model][^figma]. Small tables that every
shard needs — currencies, plans — are copied to all shards
instead[^citus-model]. The remaining joins are removed by denormalizing; see
[data modeling](./data-modeling.md#denormalization).

**Unique constraints.** A unique index can only see the rows on its own shard.
It can promise global uniqueness only when the shard key is part of the
constraint, because then two equal values are guaranteed to meet on the same
shard[^pg-partitioning][^mongo-unique]. "Email is unique" on a table sharded by
tenant becomes "email is unique within a tenant" unless something else enforces
it.

**Secondary indexes.** A _local index_ covers one shard's rows and is updated in
the same local write. It answers "rows where status = failed" only for its own
shard, so the query fans out. A _global index_ is one index over all shards,
itself split by the indexed column: a read is one lookup, then one shard. But
the index entry now usually lives on a different shard than the row, so every
write touches two shards. Vitess's lookup tables are global indexes, and its
documentation says plainly that maintaining them amounts to a distributed
transaction[^vitess-vindex]. DynamoDB offers both kinds and makes the trade
visible: a local secondary index must share the table's partition key and can be
read with strong consistency; a global one can use any key and is
[eventually consistent](./cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
only[^ddb-indexes].

**Scatter-gather.** A query without the shard key costs every shard some work,
however few rows match, and the client waits for the slowest of them. To return
the newest 20 rows, the router asks every shard for its own newest 20, merges
them, and throws the rest away[^mongo-router].

The wait compounds, as
[Tail Latency](../reliability/tail-latency.md#fan-out-amplifies-the-tail)
explains in depth. Suppose each shard answers slowly one time in a hundred,
independently. A query that needs one shard is slow 1% of the time. A query that
needs all of 16 shards is slow whenever any of them is: 1 − 0.99¹⁶ ≈ 15% of the
time. And because each such query loads every shard, adding shards does not add
capacity for it[^mongo-key].

### Rebalancing and resharding

Shards fill up and machines are added, so the rule that maps keys to machines
has to survive a change in the number of machines. `hash(key) % machines` does
not: change the count and nearly every key maps elsewhere — the problem
[consistent hashing](./consistent-hashing.md) opens with. Three designs do.

**A fixed number of logical shards.** Choose a number of _logical shards_ far
larger than the number of machines, and never change it. A key's logical shard
is `hash(key) % logical_shards`, forever. A small table maps each logical shard
to a machine. Growing the cluster edits that table and moves whole logical
shards; no key is rehashed.
[Redis Cluster](../core-technologies/redis.md#redis-cluster) has 16,384 such
slots and adds a node by moving some slots to it[^redis]. Notion split its data
into 480 logical shards on 32 databases, and chose 480 because it divides evenly
by many machine counts[^notion].

```figure
name: logical-shard-map
alt:
  Sixteen numbered logical shards, each labeled with the node that holds it.
  Adding a fourth node moves four logical shards to it and leaves twelve where
  they were; the logical shard of the example key never changes.
nodes: 3
guide:
  - "**Each box** is a logical shard, numbered 00 to 15. The letter and the
    colored square name the node that holds it now."
  - "**An outlined box** moved to another node in the last step. Everything in
    it moved together; nothing in any other box moved."
  - "**The underlined number** is the logical shard of the example key. It
    stays underlined on the same box whatever you do — only the letter under it
    can change."
  - "Add a node and count the outlined boxes: about one in _n_ moves, and the
    count of shards per node evens out."
```

_Figure: Growing the cluster changes the small table from logical shard to node,
never the rule from key to logical shard._

The count is the commitment. Too few logical shards and each grows too large to
move comfortably, with no way to cut it; a key value that fills a piece on its
own leaves that piece indivisible[^mongo-key].

**Splitting.** Start with few pieces and cut a piece in two when it grows past a
threshold; either half can then move. This fits range partitioning, where a
split is a new boundary. A Bigtable table starts as a single tablet and is split
automatically as it grows[^bigtable]; DynamoDB splits a partition for size and
also for traffic[^ddb-paper]; MongoDB runs a background balancer that migrates
ranges between shards[^mongo-sharding]. Splitting adapts to data nobody
predicted. A new table starts on one node, though, and a split by size divides
rows, not necessarily load: the busy keys can all end up in one
half[^ddb-paper].

**A hash ring.** Let each node own arcs of the hash space, so that a node
joining takes a small slice from its neighbors.
[Consistent hashing](./consistent-hashing.md) covers it.

**Moving a piece while it serves.** Whatever decides the move, the move itself
has the same parts: copy what exists, keep up with new writes, check, switch.
Notion's migration ran as double-write, backfill, verification,
switch-over[^notion].

```mermaid
sequenceDiagram
    accTitle: Moving a logical shard to another node
    accDescr: A controller tells the source to move a logical shard. The source sends a snapshot and then the changes made since, the controller verifies the copy, writes pause briefly while the last changes drain, and the routers get a new shard map.
    participant R as Routers
    participant C as Controller
    participant S as Source
    participant T as Target
    C->>S: move shard 7 to the target
    S-)T: snapshot of shard 7
    S-)T: changes since the snapshot
    C->>T: verify against the source
    C->>S: pause writes to shard 7
    S-)T: last changes
    C-)R: new map, shard 7 is on the target
    Note over S: drops shard 7 later
```

_Figure: One common shape for a move. The source serves until the map changes,
so the only interruption is the short pause while the last changes drain._

The copy competes with live traffic for the source's resources, which is why a
shard is moved before it is in trouble[^notion].

### Routing

Something has to turn a key into a connection to the right shard. There are
three places to put that logic.

| Where                 | How it works                                                              | Seen in                                                                                                 | Cost                                         |
| --------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| In the client         | A library holds the shard map and connects straight to the shard          | Bigtable's client library, which caches tablet locations[^bigtable]; Notion's application code[^notion] | Every application carries the logic          |
| In a proxy tier       | Applications talk to a stateless router that speaks the database protocol | MongoDB's `mongos`, the only interface applications see[^mongo-router]                                  | One more hop, one more tier to run           |
| In the database nodes | Any node takes the request, then forwards it or names the right node      | Redis Cluster, whose nodes redirect and never forward[^redis]                                           | An extra hop or redirect after a wrong guess |

All three need the same thing underneath: one authoritative shard map, cached
everywhere, with a way for a shard to say "not mine any more" when a cache is
stale.

## Trade-offs

**What it buys.** Capacity for writes and storage that grows with the number of
shards, for the operations that stay inside one shard. Smaller databases, so
backups, restores, and schema changes are faster on each. A failed shard takes
down its keys, not all of them.

**What it costs.**

- The cross-shard operations in [the table above](#what-gets-hard) become slow,
  weaker, or impossible, and the application has to be written around them.
- The shard key is close to permanent. Features that arrive later and query by
  something else pay scatter-gather or need a global index.
- There are now many databases to migrate, back up, monitor, and upgrade, plus a
  router and a shard map that everything depends on[^mongo-sharding].
- Balance is not a one-time result. Data and traffic drift, and rebalancing is
  ongoing work.

**Alternatives, and where each stops.**

| Instead of sharding                                     | It handles                                       | It stops helping when                           |
| ------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------- |
| A bigger machine                                        | Everything, with no design change                | No larger machine exists[^mongo-sharding]       |
| [Replicas](./replication.md) and [caches](./caching.md) | Read load                                        | Writes or data size are the limit               |
| Vertical partitioning                                   | Many tables competing for one node               | A single table is too large for a node[^figma]  |
| Table partitioning in one server                        | Hot indexes, dropping old data[^pg-partitioning] | The machine itself is the limit                 |
| A database that shards for you                          | The mechanics: splits, moves, routing            | Never, but the shard key is still your decision |

## Failure modes

- **One key too big for a shard.** A tenant, a channel, or a celebrity account
  outgrows what one shard can hold or serve. Splitting the shard does nothing,
  because the key cannot be divided[^mongo-key][^ddb-paper]. The key has to be
  widened, or the value isolated.
- **A growing key under range partitioning.** All inserts land on the newest
  range, so one shard takes the entire write load while the rest
  idle[^mongo-key].
- **Scatter-gather creep.** Each new feature that queries without the shard key
  adds load to every shard at once. Latency follows the slowest shard, and
  adding shards does not make these queries any cheaper[^mongo-key].
- **Stale routing.** A router with an old map sends a write to a shard that has
  given the key away. The shard must refuse or redirect, as Redis nodes do, not
  accept[^redis]; a write accepted by the old owner is lost when the old copy is
  dropped.
- **Half-applied cross-shard writes.** A write that touches two shards without a
  commit protocol can succeed on one and fail on the other. Vitess's default
  multi-shard mode is best-effort and documented as having no
  atomicity[^vitess-txn].
- **Moving data too late.** A shard that is already overloaded is the worst
  source for a copy: the move adds load exactly where there is none to
  spare[^notion].

## In practice

- **Notion** sharded its PostgreSQL data by workspace id, because users work
  inside one workspace at a time, into 480 logical shards on 32 databases, with
  routing in the application[^notion].
- **Figma** sharded PostgreSQL horizontally only after vertical partitioning ran
  out, hashes its shard keys, and groups tables that share a key so joins and
  transactions still work inside one key value[^figma].
- **DynamoDB** hash-partitions by partition key and splits partitions by size
  and by traffic; its team's paper is a detailed account of traffic skew in
  production[^ddb-paper].
- **Redis Cluster** hashes keys to 16,384 fixed slots, moves slots between
  nodes, redirects clients, and allows multi-key commands only when all the keys
  share a slot[^redis].

## Worked example

**The situation.** A business-to-business ordering service keeps every order in
one `orders` table. It has 2,000 tenants and 200 million orders, about 2,000 GB
at 10 KB per order with its line items and indexes. Tenant sizes follow a Zipf
distribution: the largest tenant owns 12.2% of the orders (245 GB), the second
6.1%, the ten largest 35.8% together, and the smallest 12,227 orders. Nine
requests in ten are scoped to one tenant — "this tenant's newest orders", "this
tenant's order 8841". The team keeps every database under 250 GB so that a
restore fits its recovery window. Replicas, a cache, and vertical partitioning
are already in place, and the table is still eight times the limit. These are
the givens of the exercise, not measurements of a real system. The job: choose
the shard key and the layout.

**Step 1 — Count the shards.** 2,000 GB ÷ 250 GB is 8 shards with no room to
grow. Take 16: an even share is 125 GB, half the limit.

**Step 2 — Try the key that balances best.** Hash the order id. Every order is
placed on its own, so the shards come out even: the largest holds 1.00 times an
even share. But a tenant's orders are now on all 16 shards — even the smallest
tenant, with 12,227 orders, has some on every one. Nine requests in ten become
scatter-gather. With the one-in-a-hundred slow shard from
[above](#what-gets-hard), 15% of tenant pages are slow instead of 1%. Rejected.
Range on the order date fails faster: every new order goes to the newest shard.

**Step 3 — Shard by tenant, and measure the skew.** Hash the tenant id. Every
tenant-scoped request touches one shard. The balance is poor: the hash places
tenants without knowing their sizes. The fullest shard holds 15.5% of the data
and the emptiest 3.0%, where an even share is 6.25%. That fullest shard is 310
GB — 2.48 times an even share, and over the limit on the first day.

**Step 4 — Add a directory.** Keep the tenant as the key, and replace the hash
with a `tenant → shard` table: 2,000 rows, small enough to cache in every
router. Place tenants largest first, each on the emptiest shard. Now the fullest
shard is 245 GB, 1.96 times an even share — and it holds exactly one tenant. No
placement can do better, because the largest tenant alone is nearly two even
shares. It fits under the limit by 5 GB, and it is still growing.

**Step 5 — Widen the key for one tenant.** For the largest tenant only, the
directory maps `(tenant, hash(order id) % 2)` to two shards of its own, 122 GB
each. The other 1,999 tenants share the remaining 14 shards, and the fullest
shard in the fleet is back to 1.00 times an even share. The cost is contained:
that one tenant's listings touch two shards; every other tenant's touch one.

```chart
type: bar
title: Largest shard, relative to an even share
subtitle: 2,000 tenants, 200 million orders, 16 shards — 1.0 is perfectly even
labels:
  - "Hash of order id"
  - "Hash of tenant id"
  - "Directory, placed by size"
  - "Directory, largest tenant split"
series:
  - name: Largest shard ÷ even share
    values: [1, 2.48, 1.96, 1]
source:
  Simulation, `scripts/experiments/sharding.mjs` (tenant sizes follow a Zipf
  distribution; SHA-256 of the tenant id).
```

_Figure: The directory with one split tenant is as even as hashing the order id,
without scattering every tenant._

| Layout                          | Largest shard | × even share | Shards a tenant's orders are on |
| ------------------------------- | ------------- | ------------ | ------------------------------- |
| Hash of order id                | 125 GB        | 1.00         | 16                              |
| Hash of tenant id               | 310 GB        | 2.48         | 1                               |
| Directory, placed by size       | 245 GB        | 1.96         | 1                               |
| Directory, largest tenant split | 125 GB        | 1.00         | 2 for the largest, 1 for others |

**Step 6 — Check what broke.**

- _Lookups by order id alone._ A payment callback carries an order id and no
  tenant, so it would scatter to 16 shards. Put the tenant into the public order
  identifier, so the router can read the shard key out of it. The alternative, a
  global index from order id to tenant, adds a second shard to every order
  write.
- _Uniqueness._ Order numbers are unique per tenant, which each shard can
  enforce. A number unique across all tenants could not be.
- _Stale directory._ When a tenant moves, the old shard must refuse a router
  that still holds the old table.

**Step 7 — Name what sharding did not solve.**

- Yesterday's revenue across all tenants is a scatter-gather over every shard by
  design. It belongs in a separate analytics store fed from the shards.
- The largest tenant keeps growing; two shards become three. The compound key
  makes that a routine split, but it is still work.
- Moving an order between two tenants spans two shards and needs a
  [cross-shard transaction](./transactions.md#across-databases).
- Each of the 16 shards can still lose its machine;
  [replication](./replication.md) is a separate decision.

**The result.** Sixteen shards keyed by tenant, placed by a directory, with the
largest tenant split in two: the fullest shard holds 125 GB, half the limit, and
all but one tenant are served from a single shard.

## In an interview

**Bring it up when** the numbers say one node cannot hold the data or apply the
writes — after you have said what replicas, caching, and a bigger machine would
and would not fix. Raising it earlier reads as reaching for complexity.

**Say it in one breath:** "Writes are the bottleneck, so I'll shard this table
by tenant id: almost every query is scoped to a tenant, so it hits one shard.
I'll hash tenants into a few thousand logical shards mapped onto the physical
nodes, so I can add nodes by moving logical shards instead of rehashing."

**Then name the cost you are accepting:** queries that are not scoped to the key
become scatter-gather, cross-shard transactions and unique constraints are gone,
and one very large tenant can make a hot shard.

**Expect these follow-ups:**

- Why that key and not the row's own id? (Balance against query alignment.)
- One tenant is a hundred times larger than the rest. What now?
- How do you look a row up by a column that is not the shard key?
- How do you add capacity without downtime, and what happens to requests during
  the move?
- Two rows on different shards must change together. How?
- Where does the routing logic live, and how does it learn that a shard moved?

## Self-check

<details>
<summary>A table is sharded by <code>user_id</code>. Which of these still runs on one shard: "this user's last ten posts", "posts with the tag #launch", "the post with id 77"?</summary>

Only the first. It carries the shard key, so the router can aim it. The other
two do not, so they go to every shard — unless the post id is built to contain
the user id, or a global index maps tag or post id to the shard.

</details>

<details>
<summary>Hashing the shard key gives an even spread. Why can one shard still be overloaded?</summary>

A hash spreads _key values_, not rows or requests. All rows with the same key
value land on the same shard, so one very large or very busy value — a big
tenant, a viral post — makes its shard hot however good the hash is. Splitting
the shard does not help, because the value cannot be divided; the key has to be
widened or the value given its own shard.

</details>

<details>
<summary>Why is <code>hash(key) % 1024</code> with a table from 1,024 logical shards to 8 machines better than <code>hash(key) % 8</code>?</summary>

The number 1,024 never changes, so a key's logical shard never changes. Adding a
ninth machine edits the small table and moves about one ninth of the logical
shards, whole. With `% 8` becoming `% 9`, nearly every key maps to a different
machine and almost all the data moves.

</details>

<details>
<summary>What does a global secondary index buy over a local one, and what does it cost?</summary>

A read by the indexed column becomes one index lookup and one shard instead of a
query to every shard. The cost is on writes: the index entry usually lives on a
different shard than the row, so each write is either a distributed transaction
or an index that lags behind the data.

</details>

<details>
<summary>A table sharded by <code>tenant_id</code> has a unique index on <code>email</code>. What does it guarantee?</summary>

Only that an email appears once per shard. Two tenants on different shards can
both insert the same email, because no shard sees the other's rows. Global
uniqueness needs the shard key inside the constraint, or a separate lookup table
keyed by email.

</details>

## Related

- [Consistent Hashing](./consistent-hashing.md) — one way to map hashed keys to
  nodes so that a membership change moves few of them; the ring this entry
  leaves out.
- [Replication](./replication.md) — the copies of each shard. Sharding spreads
  data; replication keeps it available.
- [Transactions](./transactions.md) — what it takes to change rows on two shards
  atomically, and why designs avoid needing to.
- [Database Indexing](./database-indexing.md) — the first fix to try, and how
  the index inside each shard works.
- [Data Modeling](./data-modeling.md) — shaping tables around access paths, so
  that most queries carry the shard key.
- [Numbers to Know](./numbers-to-know.md) — the capacity figures that tell you
  whether one node is still enough.
- [Distributed Transactions](../concurrency-and-transactions/distributed-transactions.md)
  — the commit protocol a write needs once it spans two shards, and its costs.
- [DynamoDB](../core-technologies/dynamodb.md) — a store that shards for you,
  splitting partitions by size and by traffic; the shard key is still yours.

## Sources

[^bigtable]:
    Chang, Dean, Ghemawat, Hsieh, Wallach, Burrows, Chandra, Fikes, Gruber.
    "Bigtable: A Distributed Storage System for Structured Data." OSDI 2006.
    <https://static.googleusercontent.com/media/research.google.com/en//archive/bigtable-osdi06.pdf>

[^ddb-paper]:
    Elhemali et al. "Amazon DynamoDB: A Scalable, Predictably Performant, and
    Fully Managed NoSQL Database Service." USENIX ATC 2022.
    <https://www.usenix.org/system/files/atc22-elhemali.pdf>

[^ddb-indexes]:
    Amazon Web Services. "Improving data access with secondary indexes in
    DynamoDB." Amazon DynamoDB Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/SecondaryIndexes.html>

[^mongo-sharding]:
    MongoDB. "Sharding." MongoDB Database Manual.
    <https://www.mongodb.com/docs/manual/sharding/>

[^mongo-key]:
    MongoDB. "Choose a Shard Key." MongoDB Database Manual.
    <https://www.mongodb.com/docs/manual/core/sharding-choose-a-shard-key/>

[^mongo-router]:
    MongoDB. "Routing with mongos." MongoDB Database Manual.
    <https://www.mongodb.com/docs/manual/core/sharded-cluster-query-router/>

[^mongo-unique]:
    MongoDB. "Unique Indexes." MongoDB Database Manual.
    <https://www.mongodb.com/docs/manual/core/index-unique/>

[^redis]:
    Redis. "Redis cluster specification."
    <https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/>

[^vitess-vindex]:
    Vitess. "Vindexes." The Vitess Docs.
    <https://vitess.io/docs/reference/features/vindexes/>

[^vitess-txn]:
    Vitess. "Distributed Transactions." The Vitess Docs.
    <https://vitess.io/docs/reference/features/distributed-transaction/>

[^citus-model]:
    Citus Data. "Choosing Distribution Column." Citus 13.0 documentation.
    <https://docs.citusdata.com/en/stable/sharding/data_modeling.html>

[^citus-tenant]:
    Citus Data. "Cluster Management: Tenant Isolation." Citus 13.0
    documentation.
    <https://docs.citusdata.com/en/stable/admin_guide/cluster_management.html>

[^pg-partitioning]:
    PostgreSQL Global Development Group. "Table Partitioning." PostgreSQL 18
    documentation, section 5.12.
    <https://www.postgresql.org/docs/current/ddl-partitioning.html>

[^notion]:
    Garrett Fidalgo. "Herding elephants: Lessons learned from sharding Postgres
    at Notion." Notion blog, 2021.
    <https://www.notion.com/blog/sharding-postgres-at-notion>

[^figma]:
    Sammy Steele. "How Figma's Databases Team Lived to Tell the Scale." Figma
    blog, 2024.
    <https://www.figma.com/blog/how-figmas-databases-team-lived-to-tell-the-scale/>

[^discord]:
    Stanislav Vishnevskiy. "How Discord Stores Billions of Messages." Discord
    blog, 2017.
    <https://discord.com/blog/how-discord-stores-billions-of-messages>
