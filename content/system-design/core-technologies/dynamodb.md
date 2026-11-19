---
title: DynamoDB
summary:
  A managed key-value and document store that serves reads and writes by key in
  single-digit milliseconds at any size, if the access patterns are known first.
type: technology
status: draft
tags: [databases, key-value, partitioning, distributed-systems]
last-verified: 2026-11-19
covers: Amazon DynamoDB, as documented in November 2026
aliases: [Amazon DynamoDB]
terms:
  Item collection: "#tables-items-and-keys"
  Single-table design: "#tables-items-and-keys"
  Global secondary index: "#secondary-indexes"
  Local secondary index: "#secondary-indexes"
  Read capacity unit: "#capacity-units"
  Write capacity unit: "#capacity-units"
  Global tables: "#conditional-writes-and-other-features"
requires:
  - ../core-concepts/sharding.md
  - ../core-concepts/data-modeling.md
---

# DynamoDB

## TL;DR

- DynamoDB is AWS's managed key-value and document database. You create a table
  and call an API; partitioning, replication, and repair are the service's job.
- An item is found through its primary key: the partition key is hashed to pick
  a partition, and an optional sort key orders the items that share it.
- Reads are charged for the bytes read, not the bytes returned. A question the
  keys and indexes cannot answer is a Scan that pays for every item.
- Hard edges: 400 KB per item, 1 MB per Query or Scan call, and 3,000 read units
  or 1,000 write units a second on one partition.
- Reach for it when the access patterns are few, known, and keyed; look
  elsewhere while the questions are still open.

## What it is

Most databases get slower as they grow, and somebody has to run them. DynamoDB
is Amazon's answer to both: a fully managed, multi-tenant service in which an
application creates a table, calls an API, and never sees a server. Its promise
is predictability. The design goal is to complete every request in low
single-digit milliseconds, and to hold that as a table grows from a few
megabytes to hundreds of terabytes[^ddb-paper]. During the 66-hour Prime Day
event of 2021, Amazon's own systems peaked at 89.2 million requests per second
against it[^ddb-paper]. It keeps the promise by narrowing what can be asked: a
few questions, chosen in advance, are cheap and fast, and any other question is
slow and costly[^ddb-design].

It is not Dynamo. The 2007 Dynamo paper describes a decentralized,
[leaderless](../core-concepts/replication.md#leaderless-replication-and-quorums)
store that is eventually consistent and hands conflicting versions back to the
application[^dynamo]; DynamoDB, launched in 2012, kept most of the name and, in
its authors' words, little of the architecture[^ddb-paper].

## How it works

### Tables, items, and keys

A _table_ is a collection of _items_, and an item is a collection of
_attributes_. Only the key attributes are declared; the rest can differ from
item to item. The _primary key_ is named when the table is
created[^ddb-components] — choosing it is the
[shard key](../core-concepts/sharding.md#choosing-a-shard-key) decision — and
has one of two forms[^ddb-partitions]:

- **Partition key only.** The key's value goes through a hash function, and the
  output picks the partition that stores the item. One value, one item.
- **Partition key and sort key.** Many items can share a partition key when
  their sort keys differ. Those items are an _item collection_: DynamoDB keeps
  them together, in sort key order.

Three read operations follow from that layout[^ddb-partitions][^ddb-capacity]:

| Operation | You supply                                           | It reads                                        |
| --------- | ---------------------------------------------------- | ----------------------------------------------- |
| `GetItem` | The whole primary key                                | One item                                        |
| `Query`   | One partition key value, optionally a sort key range | A slice of one item collection, in either order |
| `Scan`    | Nothing                                              | Every item in the table or index                |

AWS's guidance is to keep as few tables as possible and to choose keys so that
related items sort together[^ddb-design]. _Single-table design_ follows that to
its end: a customer's profile and orders share one table and one partition key,
so one Query returns both — a join done at write time, which works only when the
[access patterns come first](../core-concepts/data-modeling.md#design-from-the-access-patterns).

### Partitions, replicas, and the request path

A table is split into _partitions_, each a contiguous part of its key range,
with three [replicas](../core-concepts/replication.md) in different Availability
Zones. They elect a leader with Multi-Paxos, a
[consensus](../distributed-coordination/consensus-and-raft.md#paxos-and-its-relatives)
protocol, and the leader keeps its role by renewing a
[lease](../distributed-coordination/leases-and-fencing.md#leader-leases). Every
request first reaches a _request router_, which authenticates it, finds the
key's partition in a metadata service, and forwards it[^ddb-paper].

- **A write** goes to the leader, which appends a write-ahead log record and
  sends it to its peers. The write is acknowledged once a quorum — two of the
  three replicas — has persisted the record[^ddb-paper].
- **A strongly consistent read** is served only by the leader[^ddb-paper].
- **An eventually consistent read**, the default, can be served by any replica
  and costs half as much[^ddb-paper][^ddb-capacity]. It may miss a write
  acknowledged a moment earlier; what each level promises is in
  [CAP and consistency](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually).

```mermaid
sequenceDiagram
    accTitle: A write and two reads on one DynamoDB partition
    accDescr: The request router sends a write to the partition's leader, which acknowledges it once one of its two followers has stored the log record. A strongly consistent read goes to the leader. An eventually consistent read is answered by a follower that may not hold the write yet.
    participant R as Router
    participant L as Leader
    participant F as Follower 1
    participant G as Follower 2
    R->>L: PutItem
    L->>F: log record
    L->>G: log record
    F-->>L: stored
    L-->>R: OK, 2 of 3 hold it
    R->>L: GetItem, strong
    L-->>R: new value
    R->>G: GetItem, eventual
    G-->>R: maybe old value
```

_Figure: A write is acknowledged when two of three replicas hold it, which is
why only the leader can promise a read that includes it._

### Admission control

Many customers' partitions share each storage node, so DynamoDB refuses work it
did not promise. It meters requests with token buckets (see
[rate limiting](../reliability/rate-limiting.md#token-bucket)), and a request
that finds no token is rejected: _throttled_. At first each partition held a
fixed share of its table's throughput, so one busy partition throttled while the
table's capacity sat unused. Today request routers draw tokens from a global
admission control service that tracks the whole table, so uneven traffic can use
it up to the ceiling of one partition, and a partition that stays busy is
split[^ddb-paper].

### Secondary indexes

A table answers questions about its primary key only. A _secondary index_ is a
copy of chosen attributes that DynamoDB maintains under a different key and that
is queried the same way. [Sharding](../core-concepts/sharding.md#what-gets-hard)
has the general trade between the two kinds; these are DynamoDB's[^ddb-indexes]:

|                  | Global secondary index (GSI)         | Local secondary index (LSI)               |
| ---------------- | ------------------------------------ | ----------------------------------------- |
| Key              | Any partition key, optional sort key | The table's partition key, a new sort key |
| Stored           | In partitions of its own             | With the item collection it indexes       |
| Read consistency | Eventual only                        | Eventual or strong                        |
| Created          | With the table or later              | Only with the table                       |
| Per table        | 20 by default                        | 5                                         |

A global index is eventually consistent because of where it lives. Its entry for
an item sits in a different partition from the item, and DynamoDB updates it
asynchronously after the table write, normally within a fraction of a
second[^ddb-gsi]. The alternative would turn every write into a
[transaction across two partitions](../concurrency-and-transactions/distributed-transactions.md).
A local index avoids the lag by living in the item's own partition, and pays
with size: its item collection can never be split, so it is capped at 10 GB, the
size of one partition[^ddb-constraints].

An index holds only the attributes _projected_ into it, and a query on a global
index can return nothing else[^ddb-indexes]. A table write that changes an
index's key or projected attributes is also a write to the index, and changing
the key costs two: a delete and a put. An index is paid for on the write
path[^ddb-gsi].

### Capacity units

Every request is metered by bytes and by consistency[^ddb-capacity]:

| Request                     | Costs                                 |
| --------------------------- | ------------------------------------- |
| Strongly consistent read    | 1 read unit per 4 KB, rounded up      |
| Eventually consistent read  | Half of that                          |
| Write                       | 1 write unit per 1 KB, rounded up     |
| Transactional read or write | 2 units per 4 KB read or 1 KB written |

`GetItem` rounds each item up on its own. A Query sums the sizes of the items it
reads and rounds once. A Scan is charged for the items it evaluates, not the
ones it returns. An update is charged for the whole item even when one attribute
changes[^ddb-capacity].

A _read capacity unit_ (RCU) or _write capacity unit_ (WCU) is one such unit per
second[^ddb-constraints]. A **provisioned** table states the RCUs and WCUs it
may use; requests beyond them are throttled once up to 300 seconds of unused
capacity, kept as burst, is spent. An **on-demand** table states nothing:
DynamoDB sizes it from the traffic it sees and absorbs up to double the previous
peak at once[^ddb-paper].

```figure
name: dynamodb-access-patterns
alt:
  A table of ten orders grouped by customer, beside a global index of the same
  orders grouped by status. Buttons choose an access pattern; the items read are
  outlined, and a ledger counts items read, items returned, and read units.
guide:
  - "**Each row** is one item collection: the items that share a partition key,
    in sort key order. The left grid is the table, keyed by customer; the right
    grid is a global index over the same orders, keyed by status."
  - "**An outlined cell** was read. A **filled square** means the item was also
    returned; a **hollow square** means it was read, charged, and discarded."
  - "**Strongly consistent read** doubles the charge. It does not apply to the
    index, which is eventually consistent only."
  - "Try both ways of finding the late orders. The Scan reads ten items to
    return three; the index reads three. Grow the table and only the first
    number grows."
```

_Figure: A key or an index turns a question into one row of the grid; without
one, the question reads the whole table and is charged for all of it._

### Conditional writes and other features

- **Conditional writes.** A write can carry a condition that must hold for it to
  succeed[^ddb-capacity]:
  [compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set).
- **[Transactions](../core-concepts/transactions.md).** One call touches up to
  100 items, 4 MB in total, all or nothing[^ddb-constraints]. Each item is
  written twice, to prepare and to commit, so it costs double[^ddb-capacity].
- **DynamoDB Streams** records every change to an item, in order, for 24
  hours[^ddb-components]: the feed for
  [change data capture](../data-and-storage/change-data-capture.md).
- **Global tables** replicate a table across Regions, and every replica accepts
  writes. By default replication is asynchronous, typically within a second; a
  strongly consistent mode needs exactly three Regions[^ddb-global].

## What it is good at

- **Reads and writes by key, at any table size.** A hash of the key finds the
  partition, and the request touches the replicas of that one partition whether
  the table holds megabytes or hundreds of terabytes[^ddb-paper].
- **One-to-many reads in one request.** An item collection is stored together
  and sorted, so "this customer's newest twenty orders" is one Query with no
  sort step[^ddb-partitions].
- **Traffic nobody forecast.** An on-demand table needs no capacity plan:
  partitions split as load grows, and failed replicas are replaced[^ddb-paper].

## Limits and failure modes

- **Unplanned questions are Scans.** A question that names no partition key, of
  the table or of an index, reads everything and is charged for
  it[^ddb-capacity]. The questions must be known before the keys[^ddb-design].
- **400 KB per item**, attribute names included[^ddb-constraints]. An item at
  the limit takes 100 read units to read with strong consistency and 400 write
  units to change at all[^ddb-capacity]; large values belong in
  [Amazon S3](./amazon-s3.md).
- **One partition's ceiling.** A partition delivers at most 3,000 read units and
  1,000 write units a second[^ddb-partition-key]. A hotter key is throttled
  whatever the table may use, and DynamoDB does not split for a single
  [hot](../core-concepts/sharding.md#hot-shards-and-skew) item[^ddb-paper].
- **Throttling is a normal answer.** A throttled request is rejected; to the
  caller it is an outage while the service works as designed[^ddb-paper].
  Clients [retry with backoff](../reliability/timeouts-and-retries.md).
- **1 MB per call.** A Query or a Scan returns at most 1 MB and a key to
  continue from[^ddb-constraints], so every list is
  [paginated](../core-concepts/api-design.md#pagination).
- **Indexes lag, and push back.** A global index can miss a recent write, and
  one that cannot absorb its writes throttles writes to the table[^ddb-gsi].
- **Global tables can drop a write.** By default, two writes to one item in
  different Regions are settled by
  [last writer wins](../distributed-coordination/time-and-clocks.md#why-it-matters):
  the later timestamp survives and the other write vanishes[^ddb-global].

## Operating it

Stay on-demand until the load is known; a table can go from provisioned to
on-demand four times in 24 hours[^ddb-constraints]. Leave reads eventually
consistent unless a stale answer is a bug. Decide on local indexes before
creating the table: they can never be added or removed[^ddb-indexes]. Alarm on
throttled requests, not average consumption: one hot key throttles while the
table looks idle[^ddb-paper].

## Choosing it

**Reach for it when** the data is read and written by key, the access patterns
are few and known, and the size or the traffic is hard to bound.

**Look elsewhere when** the questions are still open, or need joins:

| Instead of it                 | When                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| [PostgreSQL](./postgresql.md) | You need joins, ad-hoc filters, or constraints across rows, and one primary can carry the writes.         |
| [Cassandra](./cassandra.md)   | You want the same partition-and-sort-key model on machines you run, outside AWS or across your own sites. |

## Worked example

**The situation.** An order service keeps 50 million orders of 2 KB each. Each
second at peak it takes 1,200 new orders, ships 1,200, marks 12 late, clears 12,
and serves 3,000 single-order reads and 500 "recent orders" pages of 20. Support
wants a list of the 5,000 or so orders that are late right now. These are givens
of the exercise; every number below is from `scripts/experiments/dynamodb.mjs`.

**Step 1 — Choose keys from the access patterns.** Partition key `customer`,
sort key `date` plus the order id: the table of the [figure](#capacity-units),
grown. A single order is a `GetItem`; the recent page is a Query on one
customer, newest first, limited to 20. The table is 95.4 GB, so at 10 GB a
partition[^ddb-constraints] it has at least 10 partitions; assume no customer
nears the ceiling.

**Step 2 — Price the reads.** With eventual consistency a 2 KB `GetItem` costs
0.5 read units, and a page of 20 orders is 40 KB: 5 read units. Peak reads are
1,500 + 2,500 = 4,000 read units a second.

**Step 3 — Answer the question the key cannot.** "Which orders are late?" names
no customer. Three designs, read with eventual consistency:

| Design                                     | Items read | Read units per answer | Calls  | Index write units per second |
| ------------------------------------------ | ---------- | --------------------- | ------ | ---------------------------- |
| Scan the table, filter on status           | 50,000,000 | 12,500,000            | 97,657 | 0                            |
| Global index on `status`, all attributes   | 5,000      | 1,250                 | 10     | 7,296                        |
| Global index on `late`, 200-byte keys only | 5,000      | 125                   | 1      | 24                           |

The Scan is out. The table's own writes cost 4,848 units a second; the `status`
index adds 7,296, or 3,648 with keys only, because each status change deletes
one entry and writes another. The last row is a _sparse_ index: `late` exists
only while an order is late, and an item without the index key gets no
entry[^ddb-gsi].

**Step 4 — Check a failure.** The `status` index, sorted by date like the
figure's, has three partition key values, and every new order lands under
`open`, at the newest end: 1,200 puts a second, plus 1,212 deletes. The puts
alone need at least 1,200 write units a second at one end of one range; one
partition takes at most 1,000, and a range written in order gains nothing from a
split[^ddb-partition-key][^ddb-paper]. The index throttles, and then so do
orders[^ddb-gsi]. The sparse index takes 24 writes a second.

**The result.** One table keyed by customer and date, plus a sparse, keys-only
index on `late`: 4,000 read units a second for the keyed reads, 125 for each
refresh of the late list, and 4,872 write units a second. It did not solve the
next unplanned question: "revenue by product last month" is a Scan again, and
belongs in [an analytical store](../data-and-storage/oltp-vs-olap.md).

## In an interview

**Name it when** the workload is lookups and short range reads by key, at a size
one database node cannot hold, and the list of questions is short.

**Say it in one breath:** "I'll keep orders in DynamoDB with customer as
partition key and order date as sort key, so both reads hit one partition at any
size; the cross-customer question gets an eventually consistent global index."

**Then name the cost:** every new question needs a new index or a Scan, and one
partition, so one hot item, is capped at 3,000 read and 1,000 write units a
second.

**Expect these follow-ups:**

- One customer is a thousand times busier than the rest. What happens?
- Why is the global index eventually consistent, and what breaks if you forget?
- How do you stop two requests from both selling the last unit of stock?

## Self-check

<details>
<summary>A Scan with a filter returns 3 items out of 10 million. Why does it cost the same as returning all of them?</summary>

A Scan is charged for the items it evaluates, which is every item in the table;
the filter only decides what is sent back. Only a key or an index reads less.

</details>

<details>
<summary>What do a strongly consistent read, an eventually consistent read, a write, and a transactional write of one 6 KB item cost?</summary>

Reads round up to 4 KB: 2 read units strongly consistent, 1 eventually
consistent. Writes round up to 1 KB: 6 write units, and 12 in a transaction.

</details>

<details>
<summary>A table is provisioned for 10,000 write units, and one item receives 1,500 one-kilobyte writes a second. What happens, and does more capacity help?</summary>

About a third are throttled: one partition delivers at most 1,000 write units a
second, and no split can divide one item. More capacity does not help; spreading
the writes over more keys does.

</details>

<details>
<summary>Why can a local secondary index be read with strong consistency when a global one cannot, and what does it give up?</summary>

A local index lives in its items' partition; a global one lives elsewhere and is
updated asynchronously. The price: the item collection stops at 10 GB.

</details>

## Related

- [Sharding](../core-concepts/sharding.md) — choosing the partition key, and why
  a hot key defeats any amount of capacity.
- [Replication](../core-concepts/replication.md) — the leader and quorum behind
  each partition, and the multi-leader conflicts behind global tables.
- [Cassandra](./cassandra.md) — the same key model as software you operate.

## Sources

[^ddb-paper]:
    Elhemali et al. "Amazon DynamoDB: A Scalable, Predictably Performant, and
    Fully Managed NoSQL Database Service." USENIX ATC 2022.
    <https://www.usenix.org/system/files/atc22-elhemali.pdf>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^ddb-components]:
    AWS. "Core components of Amazon DynamoDB." Developer Guide, 2026.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.CoreComponents.html>

[^ddb-partitions]:
    AWS. "Partitions and data distribution in DynamoDB." Developer Guide, 2026.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.Partitions.html>

[^ddb-capacity]:
    AWS. "DynamoDB read and write operations." Developer Guide, 2026.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/read-write-operations.html>

[^ddb-constraints]:
    AWS. "Constraints in Amazon DynamoDB." Developer Guide, 2026.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html>

[^ddb-indexes]:
    AWS. "Improving data access with secondary indexes in DynamoDB." Developer
    Guide, 2026.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/SecondaryIndexes.html>

[^ddb-gsi]:
    AWS. "Using Global Secondary Indexes in DynamoDB." Developer Guide, 2026.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html>

[^ddb-partition-key]:
    AWS. "Best practices for designing and using partition keys effectively in
    DynamoDB." Developer Guide, 2026.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html>

[^ddb-global]:
    AWS. "How DynamoDB global tables work." Developer Guide, 2026.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/V2globaltables_HowItWorks.html>

[^ddb-design]:
    AWS. "NoSQL design for DynamoDB." Developer Guide, 2026.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-general-nosql-design.html>
