---
title: Design a Key-Value Store
summary:
  Store billions of values by key on many machines. The hard parts are keeping
  copies in agreement, surviving failures, and growing without stopping.
type: problem
status: reviewed
tags:
  [databases, distributed-systems, partitioning, replication, capacity-planning]
last-verified: 2026-12-25
requires:
  - ../core-concepts/replication.md
  - ../core-concepts/consistent-hashing.md
---

# Design a Key-Value Store

## TL;DR

- Cut the keys into a fixed number of **shards** and keep **three copies** of
  each, one per zone.
- Give each shard **one leader**, which orders its writes using a consensus
  protocol.
- On each machine, use a **log-structured (LSM) storage engine**, so a write is
  a log append plus an update in memory.
- Two requirements decide it. A read sees every write already confirmed, and a
  write can depend on the version the client read.

## The problem

"Design a key-value store that is too big for one machine. Build it from
scratch."

A _key-value store_ keeps pairs: a _key_, which is a short name such as
`user:42:cart`, and a _value_, which is a blob of bytes. A client can store a
value under a key, fetch it, or delete it. The store never looks inside the
value.

One machine with a hash table does this in a few lines. It gets hard because the
data does not fit on one machine, machines break, and copies of a value can
disagree. You must also add and replace machines while clients keep working.

A few words recur. A _node_ is one machine of the store. A _replica_ is one copy
of some data, or the node that holds it. A _zone_ is a data center, or part of
one, with its own power and network. A fire or a power cut then takes out one
zone and leaves the others.

## Requirements

**It must:**

- `get(key)`: return the value and its _version_, which changes on every write
- `put(key, value)`: store or replace a value
- `put(key, value, ifVersion)`: replace only if the version is still the one the
  client read
- `delete(key)`

The third operation matters because two clients may change one value. Lena's
phone and her laptop both read `user:42:cart` at version 7. The phone adds a
lamp and writes the cart back as version 8. The laptop adds a rug to its older
copy and writes that back, so the lamp is gone. With `ifVersion` set to 7, the
store refuses the laptop's write. The laptop reads again and adds the rug to a
cart that holds the lamp.

**How well.** These are givens of the exercise:

- 10 billion keys, and 1 KB for an average key and value together.
- At the busiest hour, 200,000 reads and 50,000 writes a second.
- 99 of 100 reads finish within 10 ms and 99 of 100 writes within 20 ms,
  measured at the store. This is the _99th percentile_ (p99).
- A confirmed write survives the loss of any one machine or any one zone.
- After a write is confirmed, every later read returns it or something newer.
- After a machine dies, writes to its keys work again within 10 seconds.
- Machines can be added without stopping the service.

**Out of scope:** reading keys in sorted ranges, changing several keys in one
step, secondary indexes, and serving from more than one region. A _region_ is a
group of zones in one area.

**Assumptions,** each worth saying aloud:

- _Clients are in the same region as the store._ A 10 ms target cannot absorb a
  trip across an ocean.
- _The region has three zones._ Three copies can then sit in three places, and
  two of them still make a majority when one zone is gone.
- _Values are at most 100 KB and replaced whole._ Larger files belong in
  [object storage](../core-technologies/amazon-s3.md), with only their address
  here.
- _No single key takes a large share of the traffic._ More machines cannot help
  one very popular key, which is a [separate problem](./hot-key.md).

## Estimates

The script `scripts/experiments/key-value-store.ts` reproduces these numbers.

**How much data, on how many machines?** 10 billion keys × 1 KB = 10 TB, and
three copies make 30 TB. We give each node a 2 TB solid-state disk (SSD) and
fill only half, leaving room for file merging, recovery and growth. So 30 TB ÷ 1
TB = **30 nodes**. The data must be split, and moving 1 TB is a routine event.

**How busy is each machine?**

- Writes: 50,000 × 3 copies ÷ 30 nodes = 5,000 a second per node, which is only
  5 MB of new data a second.
- A storage engine
  [rewrites data several times](../data-and-storage/storage-engines.md#three-kinds-of-amplification)
  as it merges files. We assume 20 times, so each disk writes about 100 MB a
  second.
- Reads: if one copy serves a read, 200,000 ÷ 30 ≈ 6,700 a second per node.
  Asking two copies makes it 13,300, and asking all three makes it 20,000.

So writes must be cheap on disk, and every extra copy asked adds read work.

**What fits in memory?** Each node holds 10 billion × 3 ÷ 30 = 1 billion keys.
An index with every key in memory, at an assumed 60 bytes a key, needs 60 GB. A
_Bloom filter_ is a compact summary that can say a key is surely absent from a
file. It needs about 10 bits a key for a 1% rate of false "maybe"
answers[^bloom], so 1.25 GB. So we do not keep every key in memory.

**Where does the time go?** We assume 1 ms for a message and its reply between
zones. We also assume 2 ms for a forced log write and under 1 ms for an SSD
read. So a write costs about 4 ms and a read from one node half that. The rare
slow machine is therefore the danger ([Failure modes](#failure-modes)).

## Three solutions

All three solutions share the **storage engine**, the code that puts data on the
disk. We use an
[LSM tree](../data-and-storage/storage-engines.md#writing-in-order)
(log-structured merge tree). One write goes like this:

1. Append the change to a _log_ file and force it to the disk, so a power cut
   cannot lose it. Writes that arrive together share one forced write, which is
   why 5,000 a second is possible at 2 ms each.
2. Put it in the _memtable_, a sorted table in memory.
3. When the memtable is full, write it out as one sorted file that never
   changes.

A read looks in the memtable and then in the files, newest first, and Bloom
filters skip most files that lack the key. In the background, _compaction_
merges files and drops old versions. This is the rewriting we assumed, and
RocksDB, a widely used LSM engine, says its usual leveled style often rewrites
more than 10 times[^level].

**Every value has a version**, so two copies can tell which is newer. And **a
delete writes a marker**, called a _tombstone_. If a node just erased the value,
a copy that missed the delete would be the only one with data. Repair would then
bring the value back.

### Solution 1 — One primary with a replica

Use one machine, the _primary_, for all reads and writes, and a second machine
in another zone as its _replica_.

**A write:** the client sends `put` to the primary, which checks any condition
and appends to its log. It sends the log record to the replica and confirms only
when the replica has it on disk. This is
[synchronous replication](../core-concepts/replication.md#synchronous-and-asynchronous-followers).
A read goes to the primary, which always has the newest value.

```mermaid
flowchart TD
    accTitle: One primary and its replica
    accDescr: Clients send all reads and writes to the primary in one zone. The primary sends each write to a replica in another zone and waits for it before confirming.
    C[Clients] -->|reads and writes| P[(Primary, zone A)]
    P -->|each write, waits| R[(Replica, zone B)]
```

_Figure: One machine orders every write, so it also counts the versions. The
replica applies writes and deletes in the same order._

**Failure** is the weak point. If the primary dies, someone must promote the
replica. The replica alone cannot tell a dead primary from a broken network link
to it. Say that only the link broke, and the replica promotes itself. Lena's
phone reaches the new primary and stores the lamp. Her laptop still reaches the
old one, which shows a cart without it and can even take writes alone. Two
active primaries are called _split brain_. So a person or a third machine
decides and shuts the old primary out (see
[Failover](../distributed-coordination/failover.md)). If the replica dies, the
primary must stop writing, which hurts availability, or risk its only copy.
Redis copies _asynchronously_ by default, confirming before the replica has the
write, and its documentation says a failover can lose confirmed writes[^redis].
**Adding a node** adds no capacity, because every node holds everything.

- **Good at:** simplicity. Every read sees the latest write, conditional writes
  are a local check, and the whole design fits in your head.
- **Costs:** a standby that does little, and a failover procedure that someone
  must own and rehearse.
- **Breaks when:** the data or the write load outgrows one machine. Our 10 TB
  does not fit on a 2 TB disk. With less than 1 TB, and a few minutes of manual
  failover allowed, this is the design to ship.

### Solution 2 — A leader for each shard, with consensus

Split the keys into 1,000 _shards_, which are fixed slices of the data. The rule
is `shard = hash(key) mod 1000`. A _hash_ turns a key into a number that looks
random, so shards come out about equal. Each shard holds about 10 GB.

The count stays fixed, and only the placement of shards on nodes changes.
Hashing straight to nodes (`mod 30`) would move almost every key when node 31
arrives ([why](../core-concepts/consistent-hashing.md#why-it-matters)).

Each shard has three replicas, in three zones, on three nodes. So each node
holds 100 shard copies and leads about 33.

- The **replicas of one shard** form a group that runs
  [Raft](../distributed-coordination/consensus-and-raft.md). Raft is a
  _consensus protocol_, a set of rules by which machines agree on one ordered
  log even when some fail. The group elects one _leader_, and only the leader
  accepts writes.
- A **shard map** records which three nodes hold each shard, and which one
  leads. It lives in a small store of its own that also uses consensus, because
  two machines must never disagree about it (see
  [ZooKeeper](../core-technologies/zookeeper.md)). Its members sit in all three
  zones.
- A **router** is a stateless server, or a library in the client. It keeps a
  cached copy of the map and sends each request to the right leader. A node that
  is no longer the leader says so, and the router refreshes its copy.

**A write:**

1. The client sends `put` to a router. The router hashes the key, finds shard
   317, and passes the request to that shard's leader.
2. The leader checks the condition and holds back later writes to the same key
   until this one is applied. Otherwise a second conditional write could pass
   the check while the first still waits for a follower.
3. It appends the change to the log on its own disk and sends it to both
   followers at the same time.
4. A follower stores the record on its disk and answers.
5. When one follower has answered, two of three disks hold the record. That is a
   majority, so the record is _committed_[^raft].
6. The leader applies it to its storage engine and confirms. The log position
   serves as the version.
7. The other follower stores the record a moment later, which makes three disks.

```mermaid
sequenceDiagram
    accTitle: A write through a shard leader
    accDescr: The router passes the write to the shard leader. The leader stores it and sends it to two followers. After one follower stores it, the leader confirms. The second follower stores it later.
    participant R as Router
    participant L as Leader, zone A
    participant F1 as Follower, zone B
    participant F2 as Follower, zone C
    R->>L: put key, value
    Note over L: write to disk
    L->>F1: log record
    L-)F2: log record
    F1-->>L: on disk
    L-->>R: committed
    F2-->>L: on disk, later
```

_Figure: The leader waits for the faster follower only, so one slow follower
does not slow the write._

If zone A loses power right after `committed`, the record is safe on the disk in
zone B. If zone C does not have it yet, its follower must not become the leader.
The voting rule under **Failure** below prevents that.

**A read** also goes to the leader, with one catch. A leader that was cut off
may not know that the others elected a new one. It would return Lena's cart
without the lamp, although the new leader has confirmed it. So it must first
confirm that it still leads. It can exchange messages with a majority, which
makes a read about 3 ms, and waiting reads can share one exchange. Or it can
hold a _lease_, a time-limited right to lead, which saves the trip but relies on
clocks running at about the same speed[^raft].

[DynamoDB](../core-technologies/dynamodb.md) runs a design like this. It
replicates each partition across three zones with Multi-Paxos, an older
consensus protocol. It confirms a write when two of the three have logged it,
and a leader with a lease serves strongly consistent reads[^ddb].

**Failure.** When a node dies, the 67 shards where it was a follower carry on,
since two of three copies remain. In the 33 shards it led, the followers stop
hearing from it. After a randomized _election timeout_, one of them asks for
votes. A node votes only for a log at least as complete as its own, so the
winner holds every committed write[^raft]. It commits an empty entry before it
answers reads[^raft], and with leases it waits out the old one[^ddb]. A write in
flight may survive or vanish. A timeout of about a second fits our 10 second
target, and a much shorter one would start elections on brief stalls.

**Repair.** If the node stays dead, the system creates each lost copy elsewhere.
The leader sends a _snapshot_, the shard's data at one point in its log, and
then the later records[^raft]. The new copies must stay in the dead node's zone,
so the 9 other nodes there receive them. At an assumed 100 MB a second each, 1
TB is rebuilt in about 19 minutes, not nearly 3 hours onto one new machine. A
delete is a log record too, so a follower that missed it cannot bring it back.

**Adding nodes.** Add them in threes, one per zone, because each zone holds one
full copy. With 11 nodes in a zone, each new node receives about 0.91 TB. For
each moved shard, the new node first joins as a _learner_, a member that
receives the log but does not vote[^raft]. An empty voter would raise the number
needed for a majority before it could help, so etcd added learners[^etcd]. Once
the learner catches up, one change makes it a voter and removes the old copy.
Raft's _joint consensus_ needs a majority of both groups during that
change[^raft]. Adding first and removing later would put two of four voters in
one zone, whose loss would stop the shard. At an assumed 100 MB a second the
move takes about 2.5 hours, while clients keep working.

- **Good at:** every requirement, while nodes are healthy. Reads see confirmed
  writes, conditional writes cost nothing extra, and growth means moving whole
  shards.
- **Costs:** consensus, a shard map, and rebalancing logic. These are subtle, so
  use a proven Raft library instead of writing your own.
- **Breaks when:** a shard loses two of its three copies, and then it stops. If
  a network split cuts off one zone, the other two elect leaders, and clients
  inside that zone cannot write. A slow leader slows every shard that it leads.

### Solution 3 — Leaderless, with quorums

Remove the leader. This design follows Dynamo, the store that Amazon described
in 2007[^dynamo]. It is a different system from today's DynamoDB.

**Placement** uses [consistent hashing](../core-concepts/consistent-hashing.md).
Picture the hash values as a circle. Cut it into many equal partitions, give
each node an equal number of them, and put each key's three copies on three
different machines. Dynamo reported that equal partitions with an equal count
per node balanced load best among the schemes it tried[^dynamo]. Also place the
three copies in three zones.

Three numbers set the behavior: _N_ copies, _W_ of them must confirm a write,
and _R_ must answer a read. We pick N = 3, W = 2, R = 2, the common setting in
Dynamo[^dynamo]. Because W + R > N, the two that stored a write and the two that
answer a read
[share at least one node](../core-concepts/replication.md#leaderless-replication-and-quorums).

Any node can act as the _coordinator_, the node that handles one request on the
client's behalf.

**A write:** the coordinator gives the value a version and sends it to all three
replicas. Each logs it and updates its memtable. When two have confirmed, the
coordinator confirms to the client, and the third gets it later.

**A read:** the coordinator asks all three and returns the newest version among
the first two answers. If it sees an older copy, it writes the newer one back,
which is _read repair_[^dynamo]. Asking all three costs disk reads, but it
avoids waiting for one slow node.

```mermaid
flowchart TD
    accTitle: A read that repairs a stale copy
    accDescr: The coordinator asks three replicas for a key. Replica A answers with version 8 and replica B with version 7. The coordinator returns version 8 and writes it back to replica B.
    C[Coordinator] -->|get| A[Replica A: version 8]
    C -->|get| B[Replica B: version 7]
    C -->|get| D[Replica C: slow]
    C -.->|repair with version 8| B
```

_Figure: The read that finds a stale copy also fixes it, so often-read keys heal
quickly._

A and B answer first, so nobody waits for C. If version 8 was confirmed, two
replicas stored it. B did not, so C must hold it too. Whichever two answer
first, at least one of them says 8.

**Versions and conflicts.** With no leader, two coordinators can write the same
key at once, and neither write came
[after the other](../distributed-coordination/conflict-resolution.md#when-two-copies-change-at-once).
You must choose what happens:

- **Last writer wins.** Keep the write with the later timestamp.
  [Cassandra](../core-technologies/cassandra.md) does this, so it depends on
  synchronized clocks[^cass]. One of the two writes
  [disappears silently](../distributed-coordination/conflict-resolution.md#last-writer-wins).
- **Keep both.** Attach a _version vector_, a small list of counters that shows
  whether one version grew from another. When neither did, return
  [both versions](../distributed-coordination/conflict-resolution.md#keeping-both-versions)
  and let the application merge them. Dynamo did this for shopping carts, and
  noted that a deleted item can come back after a merge[^dynamo].

**Overlap is weaker than it looks.** A read of two copies does meet a write that
two copies confirmed, but gaps remain:

- With last writer wins, a skewed clock can stamp a later write as older. A node
  whose clock is five seconds fast stamps the lamp 12:00:05. Two seconds later,
  a correct node stamps the rug 12:00:02. The client gets a confirmation for the
  rug, and reads keep returning the cart without it.
- A write that reached only A is visible to a reader of A and B. A later reader
  of B and C misses it, if the repair has not reached B. Lena sees the lamp,
  reloads, and it is gone. A failed write is not undone on A.
- A sloppy quorum, described below, can put a confirmed write on nodes that the
  read never asks.

Cassandra closes the second gap by default, because a quorum read waits for its
repair to reach a quorum[^repair]. That costs one more round trip. The other two
gaps stay, so quorum arithmetic alone does not meet the requirement.

A **conditional write** needs more than a quorum, because two coordinators can
both pass the check. One serves Lena's phone and the other her laptop, and both
find version 7. Cassandra, as of version 5.0, runs a consensus protocol, Paxos,
for these operations, which it calls lightweight transactions[^guar].

**Failure.** No election happens: a dead node is one answer fewer, and two of
three still answer. To stay writable when a key's usual nodes are unreachable,
Dynamo writes to other healthy nodes, which hand the data back later. This is a
_sloppy quorum_ with _hinted handoff_[^dynamo]. It keeps writes available, and
it gives up the overlap, because the read may ask nodes that never got the
write.

**Repair.** A node that was away for long missed writes that nobody may read for
months. A background job compares replicas with _Merkle trees_, which are trees
of hashes, so only differing ranges are sent[^dynamo].

A **delete** needs care, because a replica that missed it still has the value.
The tombstone must reach every replica before any replica discards it. Cassandra
keeps tombstones for ten days by default. A node that stays away longer can
bring deleted data back[^tomb].

**Adding a node** means it takes its share of partitions from the others and
copies their data, about 0.91 TB per node as above. Nodes spread the membership
list among themselves by
[gossip](../distributed-coordination/gossip-protocols.md): each tells a few
others, who tell more.

- **Good at:** writing with no election pause, staying writable during splits
  with sloppy quorums, and hiding one slow replica.
- **Costs:** conflict handling in the application, or lost writes, plus repair
  jobs that someone must run. A read costs three disk reads instead of one.
- **Breaks when:** the application needs a current value or a safe
  read-modify-write, such as a balance or a unique username.

## Comparison

| Requirement              | 1. Primary and replica              | 2. Leader per shard                  | 3. Leaderless quorums         |
| ------------------------ | ----------------------------------- | ------------------------------------ | ----------------------------- |
| Holds 10 TB              | No                                  | Yes                                  | Yes                           |
| Reads see confirmed data | Yes, while only one primary runs    | Yes, from a leader that checks       | Not guaranteed                |
| Conditional write        | A local check                       | A check at the leader                | Needs consensus on top        |
| Latency targets          | Met while both are healthy          | Met, unless a leader is slow         | Met, hides one slow replica   |
| Lose a machine or zone   | Data safe, writes wait for failover | Writes pause for an election         | No pause                      |
| Network split            | Writes stop or risk split brain     | Only the majority side works         | Sloppy quorum: both sides     |
| Add a node               | No gain in capacity                 | Move shards, one group at a time     | Move partitions               |
| Hardest part to run      | Failover                            | Consensus, shard map and rebalancing | Conflicts, repair, tombstones |

## Recommendation

**Pick Solution 2.** Two requirements decide it: every read after a confirmed
write returns it or something newer, and `put` can depend on a version. Quorums
alone give Solution 3 neither, and adding consensus to it for both costs what a
leader costs. Solution 1 cannot hold 10 TB.

The price is a short pause in writes when a leader dies, which the 10 second
target allows. This is the
[consistency and availability trade](../core-concepts/cap-and-consistency.md#why-pick-two-misleads):
during a split, the minority side of a shard refuses requests rather than answer
wrongly.

**Choose differently when:**

- **Writes must never pause, or succeed even on the small side of a split, or
  one sick node must never slow a key.** Merging versions must also be natural,
  as for a shopping cart. Pick Solution 3, perhaps with
  [data types that merge by themselves](../distributed-coordination/conflict-resolution.md#data-types-that-always-agree).
- **The data is small** and an operator can handle a failover. Pick Solution 1.

## Failure modes

**A sick machine that is still alive.** It is harder to detect than a dead one,
because it only stalls now and then. Assume a stall takes far longer than 10 ms.
A healthy copy stalls on 0.1% of requests and a sick one on 5%. Stalls are
independent. To meet p99, at most 1% of requests may be slow.

```chart
type: bar
title: Requests that must wait for a stalled copy, when one of three is sick
subtitle: A target of p99 allows at most 1%
unit: "%"
labels:
  ["S2 read, sick leader", "S2 write, sick leader", "S2 write, sick follower", "S3, one sick copy"]
series:
  - name: Slow requests
    values: [5, 5, 0.105, 0.01]
source: Calculation, `scripts/experiments/key-value-store.ts`.
```

_Figure: Waiting for the fastest two of three hides a sick copy. S2 and S3 are
Solutions 2 and 3. A sick leader cannot be skipped, so its shards miss the
target._

Solution 3's low bar depends on asking all three copies. One sick node leads 33
of 1,000 shards, so the whole store sees about 0.26% slow reads and keeps its
p99. That is 3.3% × 5% from the sick node and 96.7% × 0.1% from the healthy
ones. The keys on the sick node's shards miss the target. So the recommended
design must watch each node's own latency and move leadership away from a slow
one. **Other ways it breaks:**

- **A timeout with no answer.** The write may or may not have happened. A retry
  with `ifVersion` cannot apply twice, but if the first try succeeded it reports
  a version mismatch. The client cannot tell that from another client's write.
  To fix this, each request carries a unique number, and the shard records it in
  the log with the answer. A repeat then gets the first answer[^raft]. A plain
  `put` retried late can overwrite a newer value, and no error appears.
- **A full disk.** A node that cannot append to its log cannot confirm a write.
  The three copies of a shard hold the same data, so they can fill together. A
  delete frees space only after
  [compaction](../data-and-storage/storage-engines.md#compaction). So alarm
  early, move shards away, and refuse new writes while space remains. etcd, past
  its space quota, accepts only reads and deletes[^quota].
- **The shard map store is down.** Elections still work, and followers tell
  routers who leads now[^raft]. No shard can move. This is
  [static stability](../distributed-coordination/service-discovery.md#when-the-registry-fails).
- **Two zones are lost.** Every shard stops writing. Forcing the last copy to
  lead may lose confirmed writes, so make it a deliberate human step.

## In an interview

**Open with** the questions that pick the design: How much data? May a read be
stale? May writes pause? Is a conditional write needed? Then walk through size,
one node, shards, one write and failures.

**Say it in one breath:** "I hash keys into a thousand shards with three
replicas in three zones. Each shard is a Raft group over an LSM engine. Reads
are current and writes can be conditional. The price is a short pause when a
leader dies."

**Expect these follow-ups:**

- _Why three copies?_ Two cannot form a majority after one fails. Five survive
  two failures, at more storage and more messages.
- _Why not leaderless, as Dynamo did?_ It wins when writes may never pause and
  merged values are acceptable. Here reads must be current and `put` can be
  conditional.

## Self-check

<details>
<summary>In Solution 2, why can a leader not just answer reads from its own disk?</summary>

It may have been replaced without knowing it, for example behind a network
split. Its data would then be old. It must first hear from a majority, or hold a
lease that stops others from leading until it expires.

</details>

<details>
<summary>N = 3, W = 2, R = 2. Why can one reader see a new value and a later reader the old one?</summary>

Overlap covers only writes that reached two replicas. While a write is on one
replica, a reader that includes it sees the new value. A reader that asks the
other two does not, unless the first read waited for its repair.

</details>

<details>
<summary>A node was offline for three weeks. Why is it dangerous to plug it back into Solution 3?</summary>

The others may have discarded tombstones by now. The old node still holds the
deleted values, and repair treats them as data that the others lack. Wipe it and
let it join empty.

</details>

## Related

- [Replication](../core-concepts/replication.md) — the copy schemes behind all
  three solutions.
- [Consistent Hashing](../core-concepts/consistent-hashing.md) — how Solution 3
  places keys.
- [Consensus and Raft](../distributed-coordination/consensus-and-raft.md) —
  elections, commit, and membership changes.
- [Conflicts and CRDTs](../distributed-coordination/conflict-resolution.md) —
  what to do with two versions.

## Sources

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP, 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^ddb]:
    Elhemali et al. "Amazon DynamoDB: A Scalable, Predictably Performant, and
    Fully Managed NoSQL Database Service." USENIX ATC, 2022.
    <https://www.usenix.org/system/files/atc22-elhemali.pdf>

[^raft]:
    Ongaro, Ousterhout. "In Search of an Understandable Consensus Algorithm
    (Extended Version)." 2014. <https://raft.github.io/raft.pdf>

[^etcd]:
    etcd Authors. "etcd learner design." etcd 3.6 documentation. Accessed
    December 2026. <https://etcd.io/docs/v3.6/learning/design-learner/>

[^redis]:
    Redis. "Redis replication." Redis documentation. Accessed December 2026.
    <https://redis.io/docs/latest/operate/oss_and_stack/management/replication/>

[^cass]:
    Apache Software Foundation. "Dynamo." Apache Cassandra documentation.
    Accessed December 2026.
    <https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html>

[^repair]:
    Apache Software Foundation. "Read repair." Apache Cassandra documentation.
    Accessed December 2026.
    <https://cassandra.apache.org/doc/latest/cassandra/managing/operating/read_repair.html>

[^quota]:
    etcd Authors. "Maintenance." etcd 3.6 documentation. Accessed December 2026.
    <https://etcd.io/docs/v3.6/op-guide/maintenance/>

[^guar]:
    Apache Software Foundation. "Guarantees." Apache Cassandra documentation.
    Accessed December 2026.
    <https://cassandra.apache.org/doc/latest/cassandra/architecture/guarantees.html>

[^tomb]:
    Apache Software Foundation. "Tombstones." Apache Cassandra documentation.
    Accessed December 2026.
    <https://cassandra.apache.org/doc/latest/cassandra/managing/operating/compaction/tombstones.html>

[^level]:
    RocksDB Authors. "Leveled Compaction." RocksDB Wiki. Accessed December 2026.
    <https://github.com/facebook/rocksdb/wiki/Leveled-Compaction>

[^bloom]:
    RocksDB Authors. "RocksDB Bloom Filter." RocksDB Wiki. Accessed
    December 2026.
    <https://github.com/facebook/rocksdb/wiki/RocksDB-Bloom-Filter>
