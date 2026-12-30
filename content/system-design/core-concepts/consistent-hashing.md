---
title: Consistent Hashing
summary:
  A way to assign keys to nodes so that adding or removing a node moves only a
  small share of the keys.
type: concept
status: reviewed
tags: [partitioning, hashing, distributed-systems]
last-verified: 2026-12-30
aliases: [hash ring]
terms:
  Virtual nodes: "#virtual-nodes"
requires:
  - ./sharding.md
---

# Consistent Hashing

## TL;DR

- You hash keys and nodes onto the same circle. A key belongs to the first node
  you find clockwise from its position.
- Adding or removing one node out of _n_ moves about 1/_n_ of the keys, and only
  the ones next to that node. `hash(key) % n` moves nearly all of them.
- One position per node gives lumpy load. **Virtual nodes**, which are many
  positions per machine, even it out and let a bigger machine take a bigger
  share.
- It balances _keys_, not _traffic_. One hot key still lands on one node.
- Reach for it when nodes join and leave while the system is serving. Typical
  cases are cache clusters, partitioned stores and sticky load balancing.

## Why it matters

A partitioned system needs a rule that answers "which node owns this key?" Every
client and every node must compute the same answer, without asking a central
service on each request.

The obvious rule is `node = hash(key) % n`. It is fast and even, and it needs no
state. It also breaks the moment `n` changes, because almost every key now maps
to a different node. With 4 nodes, a key whose hash is 29 lives on node 1,
because 29 % 4 = 1. Add a fifth node, and 29 % 5 = 4. Every client now asks node
4, which has never seen the key. For a cache, that is a cluster-wide
[miss storm](../reliability/cache-stampede.md) that lands on the database. For a
store, you have to migrate nearly all the data.

```chart
type: bar
title: Keys that change owner when one node joins
subtitle: Share of 100,000 keys, by cluster size before the join
unit: "%"
labels: ["4 nodes", "8 nodes", "16 nodes", "32 nodes", "64 nodes"]
series:
  - name: Modulo
    values: [80.1, 88.8, 94.1, 97, 98.5]
  - name: Hash ring
    values: [20.3, 11.3, 6, 2.9, 1.4]
source:
  Simulation, `scripts/experiments/consistent-hashing.ts` (SHA-256 positions,
  200 virtual nodes per node).
```

_Figure: Modulo placement gets worse as the cluster grows, and a ring gets
better. The ring tracks the ideal, 1/(n+1)._

Karger and colleagues introduced consistent hashing for exactly this problem,
which was web caches whose membership keeps changing[^karger].

## How it works

### The ring

1. Treat the output range of a hash function as a circle: the largest value
   wraps around to zero.
2. Hash each node's identifier to a position on the circle.
3. Hash each key with the same function. Walk clockwise from the key's position,
   and the first node you meet owns the key. That node is the key's _successor_.

```figure
name: hash-ring
alt:
  A hash ring with three nodes and twenty-four keys. Each key is colored by the
  node that owns it, and adding or removing a node recolors only the keys in one
  arc.
nodes: 3
keys: 24
guide:
  - "**Large squares** are nodes, each placed where its identifier hashes to on
    the circle. The letter beside it is its name."
  - "**Small squares** are keys. A key belongs to the first node clockwise from
    it, and takes that node's color."
  - "**Each colored arc** is the range one node owns: every key under the arc is
    its key."
  - "**An outlined key** changed owner in the last step. Add a node and the
    outlined keys all sit in one arc, the one the new node took over."
  - "**Virtual nodes** give every node eight positions instead of one. The small
    squares on the ring are the extra positions. Watch the arcs, and the counts
    on the right, even out."
```

_Figure: Add a node and watch what moves. Only the keys between the new node and
its predecessor change owner. Everything else stays put._

The figure opens with 11 keys on C, 8 on A, and 5 on B. Add a node, and D lands
between A and C. It takes one key from C, while A and B lose nothing. But C
still has 10 of the 24 keys, because the ring does not promise an even load.

### Lookup

Keep the positions in a sorted array. To find an owner, binary-search for the
first position at or after the key's hash, and wrap to the start if there is
none. That costs `O(log P)` for `P` positions.

```ts
type Position = { at: number; node: string };

function owner(ring: Position[], key: string): string {
  const h = hash(key);
  let lo = 0;
  let hi = ring.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ring[mid].at < h) lo = mid + 1;
    else hi = mid;
  }
  return ring[lo === ring.length ? 0 : lo].node;
}
```

### Membership changes

When a node joins, it takes over part of its successor's arc: the keys between
its predecessor and itself. Nothing else moves. When a node leaves, its keys
fall to its successor.

```mermaid
sequenceDiagram
    accTitle: A node joins a hash ring
    accDescr: The new node claims a position, copies the keys in its range from its successor, and only then starts serving them.
    participant N as New node D
    participant M as Membership
    participant S as Successor E
    participant K as Clients
    N->>M: join at hash(D)
    M-->>N: predecessor is C, successor is E
    N->>S: send me the keys in (C, D]
    S-->>N: stream of keys in (C, D]
    N->>M: ready to serve
    M-)K: ring updated
    K->>N: requests for (C, D]
    Note over S: E drops (C, D] once D serves it
```

_Figure: One common shape for a join. Systems differ in how the nodes agree on
membership. Dynamo-style stores gossip it between nodes[^dynamo], and others use
a coordinator._

Until the ring update arrives, clients keep asking E, which still has the keys.
If D announced itself before the copy, those requests would reach a node without
the data. The figure leaves out writes that reach E during the copy, and a real
join needs an answer for those too.

### Virtual nodes

With one position per node, the arcs are random, and random arcs are uneven, so
a few nodes own several times their fair share. The fix is to give each physical
node many positions on the ring. These are _virtual nodes_, also called
_tokens_. The original construction already hashes each node to several points
for this reason[^karger], and Dynamo adopted virtual nodes for three
effects[^dynamo]:

- Load averages out over many small arcs instead of one large one.
- A departing node's load spreads across many nodes rather than landing on a
  single successor.
- A bigger machine can take more positions, and so a bigger share.

Turn on virtual nodes in the ring figure while it has three nodes. C, A, and B
go from 11, 8, and 5 keys to 9, 7, and 8. If D joins now, it takes four keys
from B and three from C.

```chart
type: line
title: Load on the busiest node, relative to the mean
subtitle: 10 nodes, 100,000 keys. 1.0 is a perfect balance
labels: [1, 2, 5, 10, 20, 50, 100, 200, 500]
xLabel: Positions per node (steps are not evenly spaced)
zero: false
series:
  - name: Busiest node ÷ mean
    values: [3.09, 1.84, 1.8, 1.38, 1.39, 1.24, 1.18, 1.09, 1.07]
source:
  Simulation, `scripts/experiments/consistent-hashing.ts` (SHA-256 positions).
```

_Figure: The first few positions buy the most. Ten per node removes most of the
skew, but you need hundreds to get within ten percent of even._

More positions are not free. The ring's metadata grows, and each node now holds
many small ranges, which the system has to track, stream and repair separately.

### Replication on the ring

The ring also answers "where do the
[copies](./replication.md#leaderless-replication-and-quorums) go?" Store a key
on its owner and on the next _N − 1_ nodes clockwise. With virtual nodes, skip
positions that belong to a machine you already chose, so the copies land on _N_
distinct machines. Dynamo keeps these nodes in the key's _preference list_, with
a few extra ones for when some fail[^dynamo].

## Trade-offs

The ring is one member of a family. The other members trade its flexibility for
speed, memory, or tighter balance.

| Scheme                  | Lookup             | State                 | Remove any node?                  | Best at                                             |
| ----------------------- | ------------------ | --------------------- | --------------------------------- | --------------------------------------------------- |
| Ring with virtual nodes | `O(log P)`         | `P` positions         | Yes                               | General use, with weights via position count        |
| Rendezvous (HRW)[^hrw]  | `O(n)`             | The node list         | Yes                               | Small clusters, with no ring to maintain            |
| Jump hash[^jump]        | `O(log n)`         | None                  | No, only the last one             | Numbered shards that only grow or shrink at the end |
| Maglev[^maglev]         | `O(1)`             | A lookup table        | Yes, with a little extra movement | Load balancers picking a backend per connection     |
| Bounded loads[^bounded] | Ring, then walk on | Ring plus load counts | Yes                               | Capping every node near the average load            |

Two schemes outside the family compete with it:

- **[Range partitioning](./sharding.md#three-ways-to-map-a-key-to-a-shard)**
  keeps keys in order, so range scans work. Hashing destroys order, so a ring
  cannot serve "all keys from A to F" without asking every node.
- **A fixed number of slots**, mapped to nodes by a directory, lets you move
  whole slots instead of rehashing keys.
  [Redis Cluster](../core-technologies/redis.md#redis-cluster) does this with
  16,384 hash slots[^redis]. It is simpler to operate when you control
  placement, but you have to maintain the directory.

> [!TIP]
> If your database or cache already shards for you, say so and continue. Reach
> for a ring when _you_ own the placement rule and membership changes while you
> are serving.

## Failure modes

- **[Hot keys](../interview-problems/hot-key.md).** Consistent hashing spreads
  keys evenly, not requests. A key that takes ten percent of traffic puts ten
  percent of traffic on one node, however good the ring is.
- **Cascading overload.** Without virtual nodes, a failed node hands its entire
  load to one successor, which may then fail too. Virtual nodes spread that load
  out, and bounded loads cap it[^bounded].
- **Disagreeing rings.** Two clients with different views of membership send the
  same key to different nodes. In a cache that means stale or duplicated
  entries. In a store it means writes that some readers cannot find. So you have
  to version membership and
  [spread it quickly](../distributed-coordination/gossip-protocols.md).
- **Unstable node identity.** A node's position may come from something that
  changes on restart, such as an address. A restart then looks like one node
  leaving and another joining, and keys move for no reason.
- **Returning cache nodes.** A cache node that drops out and comes back without
  a restart still holds what it had before it left. Those entries may be stale
  by now, and the ring routes requests straight back to them.

## In practice

- **Dynamo-style stores** place data on a ring with virtual nodes and replicate
  along it[^dynamo].
- **[Network load balancers](../networking-and-security/load-balancing.md#hashing-for-affinity)**
  such as Maglev use a consistent-hashing table. With it, a connection will
  likely keep reaching the same backend when the set of backends or balancers
  changes[^maglev].
- **Not everything uses a ring.** Redis Cluster uses fixed hash slots with an
  explicit slot-to-node map[^redis].

## Worked example

**The situation.** A product-page cache of 12 nodes sits in front of a database.
Traffic grew, and the tier needs 16 nodes. The database can absorb the misses of
about a tenth of the keys at once, and beyond that it falls over. These are the
givens of the exercise, not measurements of a real system. Your job is to grow
the tier without a miss storm, and to keep it safe when a node dies.

**Step 1 — Rule out modulo.** With `hash(key) % n`, going from 12 to 16 nodes
changes the owner of 75% of the keys in one moment. Three quarters of the cache
goes cold at once, which is more than seven times the budget.

**Step 2 — Use a ring, and grow one node at a time.** On a ring, the four new
nodes take about a quarter of the keys between them. If you add them together,
that is still 25%, which is over budget. If you add them one at a time, each
join moves about 6% to 8% of the keys. The cache then warms up again before the
next node joins.

```chart
type: bar
title: Keys that go cold at each step
subtitle: Share of 100,000 keys. The database's budget is 10%
unit: "%"
labels:
  - "Modulo: 12 to 16 at once"
  - "Ring: 12 to 16 at once"
  - "Ring: 12 to 13"
  - "Ring: 13 to 14"
  - "Ring: 14 to 15"
  - "Ring: 15 to 16"
series:
  - name: Keys moved
    values: [75.1, 25.5, 8.1, 7.6, 6.3, 6.4]
source:
  Simulation, `scripts/experiments/consistent-hashing.ts` (SHA-256 positions,
  150 virtual nodes per node).
```

_Figure: Only the ring grown one node at a time stays under the ten-percent
budget at every step._

**Step 3 — Choose the number of positions.** With 150 positions per node, the
busiest of the 16 nodes carries 1.11 times the mean load. Size every node for
that load, about 11% above an even share, and not for the average.

**Step 4 — Check a failure.** A node dies. It held about one sixteenth of the
keys, 5.5% in this run, which is inside the budget. With 150 positions per node
those keys spread across all 15 survivors, and no survivor receives more than
11.6% of them. With one position per node, every one of the dead node's keys
lands on a single neighbor. That is the cascading overload from
[Failure modes](#failure-modes).

**Step 5 — Name what the ring did not solve.**

- A sale makes one product page far hotter than the rest. That key lives on one
  node however you draw the ring, so it needs its own answer. For example, each
  application server can keep a short-lived copy in memory, so most reads never
  reach the cache tier.
- Every client has to move to the new ring at about the same time. Ship the ring
  as versioned configuration, so two clients can tell when their views differ.

**The result.** You have one ring with 150 positions per node, and you grow it
one node at a time. No step chills more than about 8% of the cache. The busiest
node runs 11% above an even share, and a failure spreads its load fifteen ways.

## In an interview

**Bring it up when** the design has a set of stateful nodes that you address by
key, and nodes join or leave while traffic flows. Examples are a cache cluster,
a partitioned store, and connection or session affinity.

**Say it in one breath:** "I'll place the nodes on a hash ring with virtual
nodes. A membership change then moves about one _n_-th of the keys instead of
nearly all of them. Clients route locally from a shared view of the ring."

**Then name the cost you are accepting.** The ring balances keys rather than
traffic, so hot keys need their own answer. Every client also has to agree on
membership.

**Expect these follow-ups:**

- How do clients learn the ring, and what happens while their views differ?
- A node dies. Where do its keys go, and what protects the node that receives
  them?
- One key is a thousand times hotter than the rest. What now?
- Why not `hash % n` with a fixed, large `n`? (That is the fixed-slots design —
  a fair alternative, so know when you would choose it.)

## Self-check

<details>
<summary>A cluster grows from 9 nodes to 10. Roughly what share of keys moves under <code>hash % n</code>, and under a hash ring?</summary>

About 90% under modulo and about 10% under a ring. Modulo keeps a key in place
only when `h % 9` equals `h % 10`, which is true for roughly one key in ten. The
ring moves only the keys in the new node's arc, which is about 1/10 of them.

</details>

<details>
<summary>Why are virtual nodes needed if the hash function is already uniform?</summary>

A uniform hash makes _positions_ uniform on average. With one position per node,
though, the arcs between them still vary a lot, and a few nodes get several
times their fair share. Many positions per node average those arcs out. They
also spread a failed node's load across many nodes and let you weight machines
by capacity.

</details>

<details>
<summary>What does consistent hashing not protect you from?</summary>

Skewed traffic. It balances the number of keys per node, not the requests per
key, so a hot key still overloads the one node that owns it. It also does
nothing for clients that disagree on membership.

</details>

<details>
<summary>When is jump hash a poor fit?</summary>

When any node can disappear. Jump hash numbers its buckets 0 to _n_ − 1 and can
only add or remove the last one. So it suits shards whose count changes at the
end, not cache nodes that fail at random.

</details>

<details>
<summary>How does a ring decide where replicas go?</summary>

It takes the key's owner plus the next _N_ − 1 nodes clockwise. It skips
positions that belong to a machine already in the list, so the copies sit on _N_
distinct machines.

</details>

## Related

- [Sharding](./sharding.md) — the problem the ring answers, and the fixed-slot
  and directory designs that compete with it.
- [Caching](./caching.md) — the cache tiers a ring keeps mostly warm while nodes
  come and go.
- [Replication](./replication.md) — the copies a ring's preference list places,
  and how leaderless stores read and write them.
- [Load Balancing](../networking-and-security/load-balancing.md) — Maglev and
  the other hashing schemes that keep a connection on one backend.
- [Cassandra](../core-technologies/cassandra.md) — a Dynamo-style store that
  puts each node's tokens on a ring.
- [Design a Web Crawler](../interview-problems/web-crawler.md) — a ring assigns
  hosts to crawler machines, so few hosts move when a machine joins or leaves.
- [Gossip Protocols](../distributed-coordination/gossip-protocols.md) — how
  nodes learn the ring's membership without a coordinator.

## Sources

[^karger]:
    Karger, Lehman, Leighton, Panigrahy, Levine, Lewin. "Consistent Hashing and
    Random Trees: Distributed Caching Protocols for Relieving Hot Spots on the
    World Wide Web." STOC 1997. <https://doi.org/10.1145/258533.258660>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^hrw]:
    Thaler, Ravishankar. "Using Name-Based Mappings to Increase Hit Rates."
    IEEE/ACM Transactions on Networking, 1998.
    <https://doi.org/10.1109/90.663936>

[^jump]:
    Lamping, Veach. "A Fast, Minimal Memory, Consistent Hash Algorithm." 2014.
    <https://arxiv.org/abs/1406.2294>

[^maglev]:
    Eisenbud et al. "Maglev: A Fast and Reliable Software Network Load
    Balancer." NSDI 2016.
    <https://www.usenix.org/conference/nsdi16/technical-sessions/presentation/eisenbud>

[^bounded]:
    Mirrokni, Thorup, Zadimoghaddam. "Consistent Hashing with Bounded
    Loads." 2016. <https://arxiv.org/abs/1608.01350>

[^redis]:
    Redis. "Redis cluster specification."
    <https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/>
