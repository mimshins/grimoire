---
title: Sharding
summary:
  Splitting one dataset across machines by a key, so writes and storage grow
  past one node. The cost is everything that used to span the whole dataset.
type: concept
status: reviewed
tags: [partitioning, sharding, databases, distributed-systems]
last-verified: 2026-12-30
aliases: [partitioning, horizontal partitioning]
terms:
  Shard key: "#choosing-a-shard-key"
  Hot shard: "#hot-shards-and-skew"
  Resharding: "#rebalancing-and-resharding"
  Shard map: "#shards-and-the-shard-key"
  Range partitioning (sharding): "#three-ways-to-map-a-key-to-a-shard"
  Hash partitioning (sharding): "#three-ways-to-map-a-key-to-a-shard"
  Directory-based sharding: "#three-ways-to-map-a-key-to-a-shard"
  Co-location: "#what-gets-hard"
---

# Sharding

## TL;DR

- Sharding splits one dataset into pieces, called _shards_, that live on
  different machines. A _shard key_ carried by every row decides which shard
  holds it.
- It is the answer to a write or storage ceiling, and the last one to reach for.
  Joins, transactions, unique constraints, and secondary indexes all stop at the
  edge of a shard.
- The shard key decides almost everything. A good one appears in most queries,
  so they touch one shard. It also spreads load evenly. Those two goals pull
  against each other.
- Range keeps keys in order and follows their skew. Hash spreads keys and loses
  order. A directory can place any key anywhere, but you must consult it to find
  the key.
- Data has to move later. Hash to many small logical shards and map those to
  machines. Never compute `hash % machines`.

## Why it matters

One database node has three ceilings: how much it can store, how many writes it
can apply, and how long its housekeeping takes. Housekeeping means
[backups](../reliability/backups.md), restores, schema changes, and
[vacuums](../core-technologies/postgresql.md#vacuum). You can spread reads over
[replicas](../data-and-storage/read-scaling.md#read-replicas-and-routing) and
absorb them in a [cache](./caching.md). You cannot do that with writes and
storage, because every replica still applies every write and stores every row.

A bigger machine raises the ceilings until the largest machine on offer is the
one you already run[^mongo-sharding]. Figma reached that point on the largest
instance its cloud provider offered[^figma]. The trouble can start earlier.
Notion sharded when routine vacuums began to stall, before it ran out of bigger
machines[^notion].

Sharding removes the ceiling by removing the assumption behind it, which is that
all the data is in one place. That assumption is also what made joins,
transactions, and constraints cheap. That is why sharding comes last, after
these:

- Better [indexes](./database-indexing.md).
- A cache.
- Read replicas.
- A bigger machine.
- [_Vertical partitioning_](../data-and-storage/table-partitioning.md#vertical-partitioning),
  which means moving unrelated tables to their own databases. Figma ran a dozen
  such databases before it sharded any table[^figma].

The delay has a limit of its own. Notion's team names the costs of sharding too
early: more to maintain, new constraints on application code, and a design that
is hard to leave. The team then lists "shard earlier" among its lessons. By the
time it started, the database was too strained to carry the extra load of a
gentle migration[^notion].

## How it works

### Shards and the shard key

A _shard_ is an independent database that holds a subset of the rows, with the
same schema as every other shard. The _shard key_ (also called the partition
key) is a column, or a few columns, present in every row. A fixed rule turns a
key value into a shard, so anything that knows the rule can find the row.

The _shard map_ is the rule together with its current state, that is, which
shard is on which machine. A query that carries the shard key needs one shard. A
query without it needs all of them. Shard a table of orders by tenant, and "the
newest orders of tenant 42" goes to one shard. "Order 8841", with no tenant,
goes to every shard, although only one of them has the row.

Each shard is usually a small replicated group rather than one machine.
[Replication](./replication.md) covers the copies, and this entry is about the
split.

### Three ways to map a key to a shard

**Range.** Each shard owns a contiguous range of key values. Rows stay in key
order, so a scan over a short range reads from one or two shards. Bigtable works
this way. It sorts rows by key and cuts the row space into ranges called
tablets. Applications choose row keys so that data they read together sits
together[^bigtable].

The weakness is that load follows the keys. A key that only grows, such as a
timestamp or an
[auto-increment id](../data-and-storage/unique-id-generation.md#sortable-or-random),
sends every insert to the last range[^mongo-key].

**Hash.** Hash the key and let the hash pick the shard. Neighboring keys land
far apart, so even a key that only grows spreads evenly. But the order is gone.
A range query on the key can rarely aim at one shard, and usually goes to all of
them[^mongo-sharding].

Figma hashes its shard keys for exactly this reason. The ids it had were
sequential or timestamp-prefixed, so they would have piled most data onto one
shard. It accepted slower range scans in exchange[^figma].

**Directory.** Keep a lookup table from key to shard. Nothing computes the
location, so any placement is possible. You can move one customer, or give the
largest one a shard to itself. That need is common enough that Citus ships
tenant isolation as an operation[^citus-tenant]. The price is the table. It sits
on the path of every request, so it must be small enough to cache, always
available, and never wrong.

| Scheme    | Finds the shard by            | Range scans on the key | Balance depends on                        | State to keep     |
| --------- | ----------------------------- | ---------------------- | ----------------------------------------- | ----------------- |
| Range     | Comparing against boundaries  | One or a few shards    | Where keys cluster, and moving boundaries | The boundaries    |
| Hash      | Computing a hash              | Every shard            | No key value being too big                | Almost none       |
| Directory | Looking the key up in a table | Up to every shard      | Whoever maintains the table               | One entry per key |

The schemes combine. A common hybrid hashes the key to one of many logical
shards and keeps a small directory from logical shard to machine. For details,
see [rebalancing](#rebalancing-and-resharding).

### Choosing a shard key

You choose the key once, and changing it is expensive, because it moves every
row. There are five tests, in the order they usually eliminate candidates:

1. **Most queries carry it.** A query that includes the shard key goes to one
   shard. A query that does not goes to every shard, and the router merges the
   answers. That is a
   [scatter-gather](../reliability/fan-out-and-fan-in.md#scatter-gather)
   query[^mongo-router]. Citus's guide gives a test to run on each query the
   application makes: would it still work with "and key = ?"
   added[^citus-model]?
2. **It has many distinct values.** All rows with the same key value live
   together. So the number of distinct values caps the number of pieces you can
   ever cut the data into[^mongo-key]. A boolean column can use two shards.
3. **No value is too common.** Many distinct values do not help if a few of them
   hold most of the rows. You cannot separate those rows, and their shard
   becomes the bottleneck[^mongo-key].
4. **It does not only grow**, if the scheme is range. Otherwise all new data
   lands on one shard[^mongo-key].
5. **It never changes for a row.** Updating the key means moving the row to
   another shard. Vitess simply forbids updating the column that decides the
   shard[^vitess-vindex].

When one value fails test 3, add a second column to the key. Then you can split
the value. Discord's message store did this. The key is the channel plus a time
bucket, not the channel alone. So a busy channel is many bounded partitions
instead of one unbounded one[^discord].

```figure
name: shard-key-load
alt:
  Four shards drawn as bars, holding 72,000 orders that belong to twelve tenants
  of very different sizes. You can switch the shard key between tenant id by
  range, by hash, or by directory, and order id by hash. Each choice changes how
  full each shard is and how many shards hold one tenant's orders.
guide:
  - "**Each row** is one shard. The length of its bar is the number of orders
    stored there, and the count is printed on the right."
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
one shard and inherit the tenants' skew. A key built on the order evens the
shards and scatters every tenant._

The figure opens on ranges of the tenant id, and shard 0 holds 44,000 orders
against an even share of 18,000. Switch to the hash. It hardly helps, because
t01 and t02 land on the same shard, which now holds 42,000. The directory gives
t01 a shard to itself. That shard still holds 24,000 orders, because no scheme
can cut one tenant while the tenant is the whole key.

### Hot shards and skew

A _hot shard_ is one that carries more than its share. There are two kinds of
skew, and they need different fixes.

- **Data skew**: one shard stores more rows, usually because one key value is
  large. In [multi-tenant](../security/multi-tenancy.md) systems this is the
  normal case. Citus's maintainers report that tenant sizes tend to follow a
  Zipf distribution, with a few very large tenants and many small
  ones[^citus-tenant].
- **Traffic skew**: the rows are spread evenly but the requests are not.
  [DynamoDB](../core-technologies/dynamodb.md)'s team found that real workloads
  are uneven both across keys and over time. So a table could be throttled on
  one partition while its total capacity sat unused[^ddb-paper].

Splitting a hot shard helps only when the heat is spread over many keys.
DynamoDB splits a partition when its traffic crosses a threshold. It skips the
split when the traffic goes to a single item, which would still sit whole on one
side[^ddb-paper]. If a hundred keys share the traffic evenly, a cut in the
middle leaves half of it on each side. If one key gets 90% of it, one side keeps
at least 90%.

For one hot key, three options remain:

- Give it a shard of its own[^citus-tenant].
- Widen the key so that you can split the value[^discord].
- Take the reads off the shard with a [cache](./caching.md).

### What gets hard

Everything that used to span the dataset now spans machines.

| Operation                    | Inside one shard        | Across shards                                                                                                                                                          |
| ---------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Query without the shard key  | —                       | Scatter-gather: every shard answers, the router merges[^mongo-router]                                                                                                  |
| Join                         | Works as before         | Works locally only if both tables are sharded by the same key and placed together[^citus-model]                                                                        |
| Foreign key                  | Works as before         | Enforceable only when it is the shard key[^figma]                                                                                                                      |
| Transaction                  | Works as before         | Needs a commit protocol across shards, or gives up atomicity[^vitess-txn], see [distributed transactions](../concurrency-and-transactions/distributed-transactions.md) |
| Unique constraint            | Works as before         | Enforceable only if the constraint includes the shard key[^mongo-unique]                                                                                               |
| Secondary index              | Local index, cheap      | Scatter-gather read, or a global index with its own costs                                                                                                              |
| Sorted, limited result pages | One index scan and stop | Every shard returns its own first page, and the router merges and discards[^mongo-router]                                                                              |

**Joins and co-location.** The usual way to keep joins is to shard every related
table by the same key and to store matching ranges on the same node. Then a join
restricted to one key value is an ordinary local join. Citus calls this
_co-location_. Figma groups tables the same way and gets joins and full
transactions inside one key value[^citus-model][^figma].

Small tables that every shard needs, such as currencies and plans, go to all
shards as copies instead[^citus-model]. You remove the remaining joins by
denormalizing. See [data modeling](./data-modeling.md#denormalization).

**Unique constraints.** A unique index can only see the rows on its own shard.
It can promise global uniqueness only when the shard key is part of the
constraint. Only then are two equal values guaranteed to meet on the same
shard[^pg-partitioning][^mongo-unique]. On a table sharded by tenant, two
tenants on different shards can both store `sam@example.com`. Each shard checks
only its own index and finds no conflict. "Email is unique" therefore becomes
"email is unique within a tenant" unless something else enforces it.

**Secondary indexes.** A _local index_ covers one shard's rows, and the database
updates it in the same local write. It answers "rows where status = failed" only
for its own shard, so the query fans out.

A _global index_ is one index over all shards, itself split by the indexed
column. A read for one row is then one lookup followed by one shard. But the
index entry now usually lives on a different shard than the row. So a write that
changes the entry usually touches two shards. Vitess's lookup tables are global
indexes. Its documentation says that maintaining them essentially results in a
distributed transaction. Its consistent lookup type replaces two-phase commit
with careful locking and ordering[^vitess-vindex].

DynamoDB offers both kinds and makes the trade visible. A local secondary index
must share the table's partition key, and you can read it with strong
consistency. A global one can use any key and is
[eventually consistent](./cap-and-consistency.md#the-models-between-always-the-latest-and-eventually)
only[^ddb-indexes].

**Scatter-gather.** A query without the shard key costs every shard some work,
however few rows match, and the client waits for the slowest of them. To return
the newest 20 rows, the router asks every shard for its own newest 20, merges
them, and throws the rest away[^mongo-router]. With 16 shards, that is up to 320
rows fetched for 20 shown.

The wait compounds. Suppose each shard is slow one time in a hundred,
independently. Then a query that needs all of 16 shards is slow about 15% of the
time, against 1% for one shard
([Tail Latency](../reliability/tail-latency.md#fan-out-amplifies-the-tail)). And
because each such query loads every shard, adding shards does not add capacity
for it[^figma].

### Rebalancing and resharding

Shards fill up and you add machines, so the rule that maps keys to machines has
to survive a change in the number of machines. `hash(key) % machines` does not
survive it. Go from 4 machines to 5, and look at the hash values 0 to 19. Only
0, 1, 2, and 3 give the same remainder for both, and the pattern repeats every
20 values. So four keys in five move, although the new machine needs only one in
five. With more machines, nearly every key maps elsewhere. This is the problem
that [consistent hashing](./consistent-hashing.md) opens with. The three designs
below survive the change.

**A fixed number of logical shards.** Choose a number of _logical shards_ far
larger than the number of machines, and never change it. A key's logical shard
is `hash(key) % logical_shards`, forever. A small table maps each logical shard
to a machine. Growing the cluster edits that table and moves whole logical
shards, and it rehashes no key.

[Redis Cluster](../core-technologies/redis.md#redis-cluster) has 16,384 such
slots and adds a node by moving some slots to it[^redis]. Notion split its data
into 480 logical shards on 32 databases, and chose 480 because it divides evenly
by many machine counts[^notion].

```figure
name: logical-shard-map
alt:
  Sixteen numbered logical shards, each labeled with the node that holds it.
  Adding a fourth node moves four logical shards to it and leaves twelve where
  they were. The logical shard of the example key never changes.
nodes: 3
guide:
  - "**Each box** is a logical shard, numbered 00 to 15. The letter and the
    colored square name the node that holds it now."
  - "**A box with a heavy outline** moved to another node in the last step.
    Everything in it moved together, and nothing in any other box moved."
  - "**The underlined number** is the logical shard of the example key. It stays
    underlined on the same box whatever you do. Only the letter under it can
    change."
  - "Add a node and count the heavy outlines: about one in _n_ moves, and the
    count of shards per node evens out."
```

_Figure: Growing the cluster changes the small table from logical shard to node,
never the rule from key to logical shard._

Follow the example key, `tenant-42`, which hashes to logical shard 13. With
three nodes, shard 13 is on node B. Add a node, and four shards move to D, with
13 among them. A router still computes 13 for the key, and only the table entry
that it looks up next says something new.

The count is the commitment. With too few logical shards, each grows too large
to move comfortably, and you have no way to cut it. A key value that fills a
piece on its own leaves that piece indivisible[^mongo-key].

**Splitting.** Start with few pieces and cut a piece in two when it grows past a
threshold. Either half can then move. This fits range partitioning, where a
split is a new boundary. Splitting adapts to data nobody predicted. Three
systems show it:

- A Bigtable table starts as a single tablet, and Bigtable splits it
  automatically as it grows[^bigtable].
- DynamoDB splits a partition for size and also for traffic[^ddb-paper].
- MongoDB runs a background balancer that migrates ranges between
  shards[^mongo-sharding].

A new table may start with very few partitions, though, and a split by size
divides rows, not necessarily load. The busy keys can all end up in one
half[^ddb-paper].

**A hash ring.** Let each node own arcs of the hash space, so that a node
joining takes a small slice from its neighbors.
[Consistent hashing](./consistent-hashing.md) covers it.

**Moving a piece while it serves.** Whatever decides the move, the move itself
has the same four parts:

- Copy what exists.
- Keep up with new writes.
- Check the copy.
- Switch.

Notion's migration ran as double-write, backfill, verification,
switch-over[^notion].

```mermaid
sequenceDiagram
    accTitle: Moving a logical shard to another node
    accDescr: A controller tells the source to move a logical shard. The source sends a snapshot and then the changes made since. The controller verifies the copy, writes pause briefly while the last changes drain, and the routers get a new shard map.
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

Without the pause, an order could reach the source just after the last changes
left for the target. The routers would then switch to a copy that lacks it.

The copy competes with live traffic for the source's resources. That is why you
move a shard before it is in trouble[^notion].

### Routing

Something has to turn a key into a connection to the right shard. You can put
that logic in three places.

| Where                 | How it works                                                              | Seen in                                                                                                     | Cost                                         |
| --------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| In the client         | A library holds the shard map and connects straight to the shard          | Bigtable's client library, which caches tablet locations[^bigtable], and Notion's application code[^notion] | Every application carries the logic          |
| In a proxy tier       | Applications talk to a stateless router that speaks the database protocol | MongoDB's `mongos`, the only interface applications see[^mongo-router]                                      | One more hop, one more tier to run           |
| In the database nodes | Any node takes the request, then forwards it or names the right node      | Redis Cluster, whose nodes redirect and never forward[^redis]                                               | An extra hop or redirect after a wrong guess |

All three need the same thing underneath: one authoritative shard map, cached
everywhere. A shard also needs a way to say "not mine any more" when a cache is
stale.

## Trade-offs

**What it buys.** For the operations that stay inside one shard, capacity for
writes and storage grows with the number of shards. Each database is smaller, so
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

| Instead of sharding                                                                      | It handles                                       | It stops helping when                           |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------- |
| A bigger machine                                                                         | Everything, with no design change                | No larger machine exists[^mongo-sharding]       |
| [Replicas](./replication.md) and [caches](./caching.md)                                  | Read load                                        | Writes or data size are the limit               |
| [Vertical partitioning](../data-and-storage/table-partitioning.md#vertical-partitioning) | Many tables competing for one node               | A single table is too large for a node[^figma]  |
| [Table partitioning](../data-and-storage/table-partitioning.md) in one server            | Hot indexes, dropping old data[^pg-partitioning] | The machine itself is the limit                 |
| A database that shards for you                                                           | The mechanics: splits, moves, routing            | Never, but the shard key is still your decision |

## Failure modes

- **One key too big for a shard.** A tenant, a channel, or a celebrity account
  outgrows what one shard can hold or serve. Splitting the shard does nothing,
  because you cannot divide the key[^mongo-key][^ddb-paper]. You have to widen
  the key or isolate the value.
- **A growing key under range partitioning.** All inserts land on the newest
  range, so one shard takes the entire write load while the rest
  idle[^mongo-key].
- **Scatter-gather creep.** Each new feature that queries without the shard key
  adds load to every shard at once. Latency follows the slowest shard, and
  adding shards does not make these queries any cheaper[^figma].
- **Stale routing.** A router with an old map sends a write to a shard that has
  given the key away. The shard must refuse or redirect, as Redis nodes do, not
  accept[^redis]. If the old owner accepts a write, the client sees it
  confirmed, and the write is lost when the old copy is dropped.
- **Half-applied cross-shard writes.** A write that touches two shards without a
  commit protocol can succeed on one and fail on the other. Vitess's default
  multi-shard mode is best-effort and documented as having no
  atomicity[^vitess-txn]. This failure and stale routing damage data. The others
  make the system slow or full.
- **Moving data too late.** A shard that is already overloaded is the worst
  source for a copy, because the move adds load exactly where there is none to
  spare[^notion].

## In practice

- **Notion** sharded its PostgreSQL data by workspace id, because users work
  inside one workspace at a time. It split the data into 480 logical shards on
  32 databases, with routing in the application[^notion].
- **Figma** sharded PostgreSQL horizontally only after vertical partitioning ran
  out. It hashes its shard keys and groups tables that share a key, so joins and
  transactions still work inside one key value[^figma].
- **DynamoDB** hash-partitions by partition key and splits partitions by size
  and by traffic. Its team's paper is a detailed account of traffic skew in
  production[^ddb-paper].
- **Redis Cluster** hashes keys to 16,384 fixed slots, moves slots between
  nodes, and redirects clients. It allows multi-key commands only when all the
  keys share a slot[^redis].

## Worked example

**The situation.** A business-to-business ordering service keeps every order in
one `orders` table. The givens of the exercise, which are not measurements of a
real system, are these:

- 2,000 tenants and 200 million orders, about 2,000 GB at 10 KB per order with
  its line items and indexes.
- Tenant sizes follow a Zipf distribution. The largest tenant owns 12.2% of the
  orders (245 GB), the second 6.1%, the ten largest 35.8% together, and the
  smallest 12,227 orders.
- Nine requests in ten are scoped to one tenant, such as "this tenant's newest
  orders" or "this tenant's order 8841".
- The team keeps every database under 250 GB so that a restore fits its recovery
  window.

Replicas, a cache, and vertical partitioning are already in place, and the table
is still eight times the limit. The job is to choose the shard key and the
layout.

**Step 1 — Count the shards.** 2,000 GB ÷ 250 GB is 8 shards with no room to
grow. Take 16, so that an even share is 125 GB, half the limit.

**Step 2 — Try the key that balances best.** Hash the order id. The hash places
every order on its own, so the shards come out even, and the largest holds 1.00
times an even share. But a tenant's orders are now on all 16 shards. Even the
smallest tenant, with 12,227 orders, has some on every one. So nine requests in
ten become scatter-gather. With the one-in-a-hundred slow shard from
[above](#what-gets-hard), 15% of tenant pages are slow instead of 1%. Rejected.
Range on the order date fails faster, because every new order goes to the newest
shard.

**Step 3 — Shard by tenant, and measure the skew.** Hash the tenant id. Every
tenant-scoped request touches one shard. The balance is poor, because the hash
places tenants without knowing their sizes. The fullest shard holds 15.5% of the
data and the emptiest 3.0%, where an even share is 6.25%. That fullest shard is
310 GB, which is 2.48 times an even share and over the limit on the first day.

**Step 4 — Add a directory.** Keep the tenant as the key, and replace the hash
with a `tenant → shard` table. It has 2,000 rows, small enough to cache in every
router. Place tenants largest first, each on the emptiest shard. Now the fullest
shard is 245 GB, 1.96 times an even share, and it holds exactly one tenant. No
placement can do better, because the largest tenant alone is nearly two even
shares. It fits under the limit by 5 GB, and it is still growing.

**Step 5 — Widen the key for one tenant.** For the largest tenant only, the
directory maps `(tenant, hash(order id) % 2)` to two shards of its own, 122 GB
each. The other 1,999 tenants share the remaining 14 shards, and the fullest
shard in the fleet is back to 1.00 times an even share. The cost is contained.
That one tenant's listings touch two shards, and every other tenant's touch one.

```chart
type: bar
title: Largest shard, relative to an even share
subtitle: 2,000 tenants, 200 million orders, 16 shards. 1.0 is perfectly even
labels:
  - "Hash of order id"
  - "Hash of tenant id"
  - "Directory, placed by size"
  - "Directory, largest tenant split"
series:
  - name: Largest shard ÷ even share
    values: [1, 2.48, 1.96, 1]
source:
  Simulation, `scripts/experiments/sharding.ts` (tenant sizes follow a Zipf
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
  tenant, so it would scatter to 16 shards. So put the tenant into the public
  order identifier, so the router can read the shard key out of it. The
  alternative, a global index from order id to tenant, usually adds a second
  shard to the write of every new order.
- _Uniqueness._ Order numbers are unique per tenant. A shard can enforce that
  for each tenant it holds whole. The split tenant needs one counter that hands
  out its numbers, because neither of its shards sees the other's rows. No shard
  can enforce a number that is unique across all tenants.
- _Stale directory._ When a tenant moves, the old shard must refuse a router
  that still holds the old table.

**Step 7 — Name what sharding did not solve.**

- Yesterday's revenue across all tenants is a scatter-gather over every shard by
  design. It belongs in a separate analytics store fed from the shards.
- The largest tenant keeps growing, and two shards become three. The compound
  key allows that, but the change from `% 2` to `% 3` moves about two thirds of
  that tenant's orders.
- Moving an order between two tenants usually spans two shards, and then it
  needs a [cross-shard transaction](./transactions.md#across-databases).
- Each of the 16 shards can still lose its machine, and
  [replication](./replication.md) is a separate decision.

**The result.** There are sixteen shards keyed by tenant, placed by a directory,
with the largest tenant split in two. The fullest shard holds 125 GB, half the
limit, and every tenant but one gets its requests from a single shard.

## In an interview

**Bring it up when** the numbers say one node cannot hold the data or apply the
writes. First say what replicas, caching, and a bigger machine would and would
not fix. Raising it earlier reads as reaching for complexity.

**Say it in one breath:** "Writes are the bottleneck, so I'll shard this table
by tenant id: almost every query is scoped to a tenant, so it hits one shard.
I'll hash tenants into a few thousand logical shards mapped onto the physical
nodes, so I can add nodes by moving logical shards instead of rehashing."

**Then name the cost you are accepting.** Queries that are not scoped to the key
become scatter-gather. Transactions across shards need a commit protocol, and
unique constraints must include the key. One very large tenant can make a hot
shard.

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
two do not, so they go to every shard. The exceptions are a post id built to
contain the user id, or a global index that maps tag or post id to the shard.

</details>

<details>
<summary>Hashing the shard key gives an even spread. Why can one shard still be overloaded?</summary>

A hash spreads _key values_, not rows or requests. All rows with the same key
value land on the same shard. So one very large or busy value, such as a big
tenant or a viral post, makes its shard hot however good the hash is. Splitting
the shard does not help, because you cannot divide the value. You have to widen
the key or give the value its own shard.

</details>

<details>
<summary>Why is <code>hash(key) % 1024</code> with a table from 1,024 logical shards to 8 machines better than <code>hash(key) % 8</code>?</summary>

The number 1,024 never changes, so a key's logical shard never changes. Adding a
ninth machine edits the small table and moves about one ninth of the logical
shards, whole. But when `% 8` becomes `% 9`, nearly every key maps to a
different machine and almost all the data moves.

</details>

<details>
<summary>What does a global secondary index buy over a local one, and what does it cost?</summary>

A read of one row by the indexed column becomes one index lookup and one shard
instead of a query to every shard. The cost is on writes, because the index
entry usually lives on a different shard than the row. So a write that changes
the entry must coordinate two shards, or the index lags behind the data.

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
  nodes so that a membership change moves few of them. It is the ring this entry
  leaves out.
- [Replication](./replication.md) — the copies of each shard. Sharding spreads
  data, and replication keeps it available.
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
  splitting partitions by size and by traffic. The shard key is still yours.
- [Hot Key](../interview-problems/hot-key.md) — one key that overloads its node
  however many nodes there are, for hot reads and for a hot counter.
- [Zero-Downtime Migration](../interview-problems/zero-downtime-migration.md) —
  the move itself while the service runs, including moving customers a few at a
  time.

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
    MongoDB. "Sharding Introduction and Architecture." MongoDB Database Manual.
    <https://www.mongodb.com/docs/manual/sharding/>

[^mongo-key]:
    MongoDB. "Choose a Shard Key." MongoDB Database Manual.
    <https://www.mongodb.com/docs/manual/core/sharding-choose-a-shard-key/>

[^mongo-router]:
    MongoDB. "Routing with mongos." MongoDB Database Manual.
    <https://www.mongodb.com/docs/manual/core/sharded-cluster-query-router/>

[^mongo-unique]:
    MongoDB. "Unique Indexes and Duplicate Values." MongoDB Database Manual.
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
    <https://www.postgresql.org/docs/18/ddl-partitioning.html>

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
