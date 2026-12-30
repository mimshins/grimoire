---
title: "One Key Gets Most of the Traffic. What Do You Do?"
summary:
  One product goes viral and the cache node that holds it is full while the
  others idle. More nodes do not help. Make copies of the key, and split a hot
  counter into parts.
type: problem
status: reviewed
tags: [caching, partitioning, distributed-systems]
last-verified: 2026-12-30
requires:
  - ../core-concepts/caching.md
  - ../core-concepts/sharding.md
---

# One Key Gets Most of the Traffic. What Do You Do?

## TL;DR

- A sharded cache puts each key on one node, so one very popular key overloads
  one node however many nodes there are.
- For **hot reads**, keep a copy in **each application server's memory for one
  second**, refreshed by one request at a time. No list of hot keys is needed.
- If readers cannot accept that delay, keep **copies of the key on several
  nodes**.
- A **hot counter** is another problem: add up in memory, or split the counter.

## The problem

"Your cache is spread over ten machines. A product suddenly goes viral. One
machine is at its limit and the other nine are nearly idle. What do you do?"

A **cache** keeps copies of data in memory, so reads are fast and the database
behind it does less work. You find data by its **key**, a name such as
`product:4711`, and the key returns a **value**, here the product's details. One
machine is too small, so the cache divides the keys among several machines,
called **nodes**. This is [sharding](../core-concepts/sharding.md): a fixed rule
turns a key into the one node that holds it.
[Redis Cluster](../core-technologies/redis.md#redis-cluster), for example,
hashes each key into one of 16,384 slots, and one node serves each
slot[^cluster]. The **application servers**, identical machines that handle
users' requests, read from the cache.

**Why not add nodes?** Sharding spreads _keys_, and the viral product stays
whole on whichever node owns it.
[Consistent hashing](../core-concepts/consistent-hashing.md), a rule that moves
few keys when nodes change, has the same limit, and so does
[splitting a shard](../core-concepts/sharding.md#hot-shards-and-skew). This is
not rare: Facebook reported that one key can account for 20% of a cache server's
requests[^memcache].

### How to notice it

Averages hide it, so graph requests, processor use, and network bytes **per
node**. Then find the key. Redis 8.6 added `HOTKEYS`, which tracks the keys that
use the most processor time and network traffic[^hotkeys]. Or count the keys
yourself in one request out of a hundred (**sampling**). There may be too many
distinct keys to count one by one. A
[Count-Min sketch](../data-and-storage/probabilistic-data-structures.md#count-min-sketch),
a small fixed grid of counters, estimates the count of any key you ask about,
but it cannot list keys. So check each key's estimate as it arrives, and keep
the keys that pass a threshold in a short list of
[**heavy hitters**](./top-k.md), the keys with the most requests.

Check before blaming a key: in Twitter's caches, load spikes often came from hot
keys, but not always[^twitter].

## Requirements

**It must** keep answering reads of any product and count each one's views.
These are givens of the exercise:

- 10 cache nodes, each serving at most 100,000 requests a second.
- Ordinary traffic is 200,000 reads a second, spread evenly: 20,000 per node.
- The viral product adds 300,000 reads a second on one key, so 60% of all reads.
- 100 application servers. A value is 10 KB and is edited a few times an hour.
- A product page may be **one second out of date**.
- Nobody can say in advance which product will be hot.
- Writes, treated separately below: 50,000 views a second to add to one count.

**Assumptions,** with scaling the database and never overselling stock left out
of scope:

- _Each product's readers are spread evenly over the servers._ A **load
  balancer** hands out requests without looking at the product, so each server
  gets 3,000 viral reads a second.
- _Price and stock are checked again at checkout,_ against the database. That is
  why a page one second old does no harm.
- _A view count may lose a few views in a crash._ It is not a bill.

## Estimates

The hot node must serve 20,000 + 300,000 = 320,000 requests a second against a
limit of 100,000, so about two in three fail or wait. It must also send 300,000
× 10 KB = 3 GB, or 24 gigabits, a second, so its network link may give out
before its processor does. The whole cluster receives 500,000 and could serve
1,000,000. With 20 nodes the hot node would still serve 310,000.

_Decides:_ capacity is not short. The work is in the wrong place, so the one key
needs more than one home.

## Three solutions

Each starts from the same place: an application server wants `product:4711`.

### Solution 1 — A one-second copy in each server

Each application server keeps a small table in its own memory: key, value, and
expiry time. How long an entry lives is its **TTL**, "time to live", here one
second.

1. A request arrives at a server, which looks in its own table.
2. **Hit** (the entry is there and fresh): it answers at once, with no network.
3. **Miss**, and nobody is fetching this key: it asks the cache node.
4. Miss, but a fetch is under way: it waits for that one answer. This is
   **request coalescing**, also called
   [singleflight](../reliability/cache-stampede.md#coalescing-inside-one-process).
5. The server stores the answer to expire one second after it _sent_ the fetch,
   so it never counts the answer as younger than it is.

```mermaid
sequenceDiagram
    accTitle: A read with a local copy and coalescing
    accDescr: Two requests reach one application server after its copy has expired. The first fetches the value from the cache node, the second waits for that same fetch, and both are answered from one reply.
    participant A as Request A
    participant B as Request B
    participant S as App server
    participant N as Cache node
    A->>S: read product 4711
    S->>N: get (copy expired)
    B->>S: read product 4711
    Note over B,S: waits for the fetch
    N-->>S: value
    S-->>A: value
    S-->>B: value
```

_Figure: However many requests arrive during a fetch, the node is asked once._

**Load on the node.** Each server asks at most once a second, so 100 servers
send at most 100 reads a second instead of 300,000. The node's total falls from
320,000 to 20,100.

**Why coalescing matters.** Without it, every request that arrives while the
copy is being refetched also goes to the node. With a 5 ms fetch that is 15
requests per server per expiry, 1,500 a second in all. If the node slows to 100
ms it is 30,000: load rises just when the node can least take it.

**Staleness and memory.** An edit shows everywhere within a second, with no
message sent. A server sends its fetch at 12:00:00.000, and a slow node answers
100 ms later with a price of 24. An edit to 19 lands just after the node has
read the 24. The copy expires at 12:00:01.000, counted from the sending, so this
server never shows 24 after that. Counted from the answer, it would live 100 ms
more.

The hot key costs 10 KB per server. Cap the table, say at 10,000 entries (100
MB), evicting the least recently used.

**No list of hot keys.** The copy of a rarely read product expires before the
next read, and a viral product is nearly always in the table. So the table sorts
hot from cold by itself.

- **Good at:** simplicity. No new machine or detector, and it works for a key
  nobody predicted.
- **Costs:** up to a second of delay on every key read through it. Two servers
  may briefly show different versions, so a shopper who reloads can see 19 and
  then 24 again.
- **Breaks when:** readers need the newest value, or the fleet grows very large.
  The node gets servers ÷ TTL reads per hot key, so 10,000 servers send 10,000 a
  second.

### Solution 2 — Copies of the key on several nodes

Solution 1 cools the node by letting servers answer with an old copy. If readers
cannot accept that delay, every read must still go to the cache, so the key
itself needs more homes there. Store the value under ten names, `product:4711#1`
to `product:4711#10`, so that it can live on several nodes.

1. The server looks in a configured list of keys that have copies.
2. `product:4711` is on it, so the server draws a number from 1 to 10 at random.
3. It reads that copy from the node that holds it.
4. If the copy is missing, it reads the database and fills that copy.

An edit must write, or delete, **all ten**.

```mermaid
flowchart TD
    accTitle: Ten named copies of one key
    accDescr: An application server draws a random number and reads that numbered copy. The copies sit on different nodes.
    R[Read] -->|draw 1 to 10| P{Which copy?}
    P --> C1[(Node 1: copy 1)]
    P --> C2[(Node 2: copy 2)]
    P --> C3[(Node 10: copy 10)]
```

_Figure: A read touches one copy of ten._

**How many copies?** A node has 80,000 requests a second to spare, so four
copies is the bare minimum (300,000 ÷ 80,000, rounded up). To keep nodes at 70%
busy or less, you need six. Ten, one per node, puts 50,000 on each, which is
half the limit.

**Placement is the trap.** Hashing ten names puts them on nodes at random. On
average they reach only 6.5 different nodes. With probability 0.60 some node
gets three or more, which means 110,000 requests: over the limit again. So
choose each copy's node deliberately. In Redis Cluster the part of a key inside
braces alone decides its slot[^cluster], so write `product:4711#1{a}`, with a
tag chosen for each node.

**Read replicas** are the other form. A **replica** is a second node that holds
a copy of everything one node has. Redis Cluster clients may read from it if
they accept that it may lag[^cluster]. But you copy a whole node to cool one
key. With 10 GB nodes, three replicas add 30 GB, against 100 KB for ten key
copies.

- **Good at:** freshness. A copy changes as soon as the edit reaches it, however
  many application servers there are.
- **Costs:** every edit is ten writes. If one fails, readers flip between old
  and new until a retry or an expiry fixes it. One read in ten then shows the
  old price. So give copies a TTL as a backstop.
- **Breaks when:** the hot key is not on the list. A product that goes viral at
  night has one copy until somebody adds it.

### Solution 3 — Detect hot keys and treat only those

Solution 1 delays every product by up to a second to cool one of them, and
Solution 2 waits for somebody to name that one. Let the servers find hot keys
themselves, and change nothing for the rest.

1. A server counts each key's reads in the current second. It handles only 5,000
   reads a second (500,000 ÷ 100), so an ordinary hash table is enough for the
   counts.
2. Call a key hot above 10,000 reads a second across the fleet, a tenth of a
   node. With even spreading that is 100 a second on one server.
3. When a key's count passes 100, the server marks it hot for 30 seconds.
4. The server answers a hot key from the local copy of Solution 1. It reads
   every other key from its node, so that read is always fresh.

```mermaid
flowchart TD
    accTitle: Detect, then treat only hot keys
    accDescr: A server counts each read. A key read more than 100 times in a second is marked hot and served from the local copy. Other keys are read from the cache node.
    R[Read, and count it] --> Q{Over 100 this second,<br/>or marked hot?}
    Q -->|yes| L[Local copy, 1 second]
    Q -->|no| N[(Cache node)]
```

_Figure: Only keys that earned it pay the price of a delayed copy._

For the viral product each server passes 100 reads within 1/30 of a second. So
about 10,000 reads reach the node before the whole fleet switches. After that
the node is at 20,100, as in Solution 1.

Few keys ever need this. A theoretical result says that a cache in front only
has to hold the hottest items to balance the nodes under any traffic
pattern[^netcache]. The cache must be fast enough to answer all reads of those
items. The number of items it needs grows with the number of nodes, not with the
number of keys. NetCache does this inside a network switch. Its Count-Min sketch
counts reads of keys not in the cache and reports a key to the controller once
its count passes a threshold[^netcache].

A detector can also give a key numbered copies or a node of its own. DynamoDB is
Amazon's key-value database. It keeps frequently read items out of each other's
**partition**, its unit of data on a server[^ddb-adaptive]. It cannot split the
traffic of one item[^ddb-paper]. So one item of up to 4 KB stays limited to
3,000 strongly consistent reads a second, or 6,000 eventually consistent
ones[^ddb-part].

- **Good at:** keeping ordinary keys fresh while reacting without a human.
- **Costs:** counters, a threshold to tune, and two read paths to test. The
  threshold depends on the number of servers.
- **Breaks when:** load sits just under the threshold. Nine keys at 9,000 reads
  a second on one node add 81,000 to its 20,000, and none is "hot". Keep the
  per-node graphs.

## Comparison

| Requirement                 | 1. Local copy, every key | 2. Copies on several nodes     | 3. Detect, then treat          |
| --------------------------- | ------------------------ | ------------------------------ | ------------------------------ |
| Hot node, from 320,000      | 20,100                   | 50,000, if placed one per node | 20,100, after a brief burst    |
| Key nobody predicted        | Handled                  | Not until listed               | Handled                        |
| At most one second stale    | Yes                      | Yes, unless a write fails      | Yes. Only hot keys are delayed |
| Extra memory, one 10 KB key | 1 MB across the fleet    | About 100 KB                   | 1 MB, plus counters            |
| Cost of an edit             | Nothing extra            | 10 writes                      | Nothing extra                  |
| Parts to build              | A table with expiry      | Key list, writes to all copies | Counters and both read paths   |

## Recommendation

**Pick Solution 1, with coalescing.** Two requirements decide it. Nobody knows
the hot product in advance, which rules out a hand-kept list of copies. And a
page may be one second old, which is all a local copy asks. Solution 3 reaches
the same 20,100 and only adds freshness for cold keys, which nothing here asks
for. Reads that must be current, such as checkout, skip the table.

**Choose differently when:**

- **Readers need the newest value.** Use Solution 2 and accept the list. Or let
  the cache say when to drop a local copy. Redis can remember which clients read
  a key, and send them an invalidation message when it changes[^tracking]. A
  server that loses that connection must empty its copies[^tracking].
- **Most keys must be fresh, and nothing about a key says whether it will be
  hot.** Use Solution 3, so only the hot ones are delayed.
- **Local copies are not enough,** because the fleet is huge or the hot values
  do not fit in memory. Add copies on nodes behind them.

### If the hot key is written: a view counter

Now 50,000 views a second each add one to the same count. Copies do not help,
since every copy must receive every write. Suppose the count lives in DynamoDB,
where one partition takes 1,000 small writes a second[^ddb-part].

**First choice: add up in memory.** Each server keeps its own tally and, once a
second, sends one "add 500". That is 100 writes a second instead of 50,000. A
crashed server loses up to a second of its views, about 500, which the
assumptions allow.

**If you must save every view before you acknowledge it, split the counter**
into `views:4711#0` to `views:4711#99`. Each write adds one to a part chosen at
random, and the total is their sum. AWS calls this write sharding: a random
suffix spreads the writes, and reading means querying every suffix and
merging[^ddb-shard]. Fifty parts is the arithmetic minimum (50,000 ÷ 1,000).
With 100, each part is half used.

The read is now the expensive side. Summing on every page view would cost
300,000 × 100 = 30 million reads a second. So one background job sums the parts
once a second and caches the total, which is then an ordinary hot read.

Neither way makes a retry safe. An "add one" that arrives twice counts twice,
and an "add 500" sent twice adds 500 views that nobody made. That holds unless
each request carries an
[idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys),
an identifier that lets the store recognise a repeat.

You also cannot split a limit such as "only 100 left" this simply, because no
part knows the total. Two buyers who land on two parts could both be sold the
last item. See
[Atomic Operations](../concurrency-and-transactions/atomic-operations.md).

## In an interview

**Open with** two questions: is the hot key read or written, and how stale may a
read be? They pick the design. **If asked** why you do not put a shared cache in
front, answer that the hot key would have one home there too.

**Say it in one breath:** "One key lives on one node, so I give it more homes.
Every app server keeps a one-second copy, with one refresh at a time. That caps
the node at one read per server per second. For a hot counter I batch or split
the writes."

## Self-check

<details>
<summary>With a 1-second TTL and 100 servers, how many reads of the hot key reach the node, and on what does that depend?</summary>

At most 100 a second, which is servers ÷ TTL, however popular the key is. This
depends on coalescing. Without it, every request during a refetch goes through
to the node too.

</details>

<details>
<summary>Why can ten copies of a key still overload a node?</summary>

Hashing places them at random, so one node may receive three, and with them 30%
of the key's reads. So choose the node for each copy.

</details>

<details>
<summary>Why not just add more cache nodes?</summary>

Sharding spreads keys, and one viral key stays whole on one node. With 20 nodes,
the hot node would still serve 310,000 requests a second.

</details>

<details>
<summary>Why is a split counter expensive to read, and what fixes that?</summary>

The total is the sum of 100 parts, so summing on every page view costs 30
million reads a second. Sum once a second in one background job, and cache the
total.

</details>

## Related

- [Caching](../core-concepts/caching.md) — expiry, invalidation, and what else a
  cached copy can get wrong.
- [DynamoDB](../core-technologies/dynamodb.md) — partition limits for one key.
- [How Do You Keep a Cache and a Database Consistent?](./cache-database-consistency.md)
  — what an edit should do to cached copies.

## Sources

[^cluster]:
    Redis. "Redis cluster specification." Redis Open Source documentation.
    <https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/>

[^memcache]:
    Nishtala et al. "Scaling Memcache at Facebook." NSDI 2013.
    <https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf>

[^hotkeys]:
    Redis. "HOTKEYS." Redis command reference.
    <https://redis.io/docs/latest/commands/hotkeys/>

[^twitter]:
    Yang, Yue, Rashmi. "A large scale analysis of hundreds of in-memory cache
    clusters at Twitter." OSDI 2020.
    <https://www.usenix.org/system/files/osdi20-yang.pdf>

[^netcache]:
    Jin, Li, Zhang, Soulé, Lee, Foster, Kim, Stoica. "NetCache: Balancing
    Key-Value Stores with Fast In-Network Caching." SOSP 2017.
    <https://www.cs.cornell.edu/~jnfoster/papers/netcache.pdf>

[^ddb-adaptive]:
    Amazon Web Services. "DynamoDB burst and adaptive capacity." Amazon DynamoDB
    Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/burst-adaptive-capacity.html>

[^ddb-paper]:
    Elhemali et al. "Amazon DynamoDB: A Scalable, Predictably Performant, and
    Fully Managed NoSQL Database Service." USENIX ATC 2022.
    <https://www.usenix.org/system/files/atc22-elhemali.pdf>

[^ddb-part]:
    Amazon Web Services. "Best practices for designing and using partition keys
    effectively in DynamoDB." Amazon DynamoDB Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html>

[^tracking]:
    Redis. "Client-side caching reference." Redis Open Source documentation.
    <https://redis.io/docs/latest/develop/reference/client-side-caching/>

[^ddb-shard]:
    Amazon Web Services. "Using write sharding to distribute workloads evenly in
    your DynamoDB table." Amazon DynamoDB Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-sharding.html>
