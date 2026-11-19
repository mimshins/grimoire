---
title: Replication
summary:
  Keeping copies of the same data on several machines to survive failures and
  spread reads, and paying for it with copies that briefly disagree.
type: concept
status: draft
tags: [replication, availability, distributed-systems]
last-verified: 2026-11-19
terms:
  Single-leader replication: "#single-leader-replication"
  Synchronous replication: "#synchronous-and-asynchronous-followers"
  Asynchronous replication: "#synchronous-and-asynchronous-followers"
  Replication lag: "#replication-lag"
  Multi-leader replication: "#multi-leader-replication"
  Leaderless replication: "#leaderless-replication-and-quorums"
  Read and write quorums: "#leaderless-replication-and-quorums"
---

# Replication

## TL;DR

- Replication keeps the same data on several machines — _replicas_ — to survive
  a failure, to spread reads, and to answer from close to the user.
- **Single-leader:** one node orders every write into a log and the followers
  replay it. There are no write conflicts, but followers lag, and a failover can
  lose the writes they had not received yet.
- A **synchronous** follower holds every acknowledged write, and every write
  waits for it. An **asynchronous** one costs the writer nothing, and lags.
- **Multi-leader** and **leaderless** designs accept writes in several places.
  They have no failover pause; they have concurrent writes that conflict.
- **Quorums:** write to _W_ of _N_ replicas and read from _R_. When _W + R > N_,
  every read meets the latest write. Writes survive _N − W_ failures and reads
  survive _N − R_.
- Replication does not add write capacity, and it is not a backup.

## Why it matters

A database on one machine has three limits. When the machine fails, the data is
unavailable until it returns, and gone if its disk is. Every read lands on that
one machine. Every user far from it pays a long network round trip per request.

Copies on other machines answer all three:

- **Availability.** A second server takes over quickly when the first
  fails[^pg-ha].
- **[Read scale](../data-and-storage/read-scaling.md).** Several servers serve
  the same data. Systems with very high read rates replicate far beyond what
  fault tolerance needs[^vogels].
- **Locality.** A copy near the user removes the long round trip. When GitHub's
  database primaries moved to the opposite coast from its application servers in
  2018, the added cross-country latency made the service unusable for many
  users[^github]. [Numbers to know](./numbers-to-know.md#the-latency-ladder) has
  the round-trip times.

Copying data that never changes is easy. The difficulty is writes: a write to
any server has to reach all of them before they agree again[^pg-ha]. Every
design in this entry is an answer to two questions: which replicas accept
writes, and when does a write count as done?

## How it works

Three families follow, named by who accepts writes: one leader, several leaders,
or no leader at all.

### Single-leader replication

One replica is the _leader_ (or primary): the only one that accepts writes. The
others are _followers_ (standbys, secondaries)[^pg-ha]. The leader records every
change in an ordered _replication log_, and each follower applies that log in
the same order, so a follower passes through the same states as the leader, only
later. With one writer, two writes can never conflict.

What the log carries decides what a follower can be:

| The log carries                                                          | Example                                                                                                                          | What follows                                                                                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The statements as written                                                | Middleware that broadcasts SQL                                                                                                   | `random()`, `CURRENT_TIMESTAMP`, and sequences produce different values on each server[^pg-compare] |
| The engine's [write-ahead log](./transactions.md#durability-and-the-log) | [PostgreSQL streaming replication](../core-technologies/postgresql.md#replication)[^pg-standby]                                  | The whole server or nothing[^pg-compare], and not across major versions[^pg-standby]                |
| Row changes decoded from it                                              | PostgreSQL [logical replication](../data-and-storage/change-data-capture.md#logical-decoding-and-replication-slots)[^pg-compare] | Replicates table by table, and can flow in more than one direction[^pg-compare]                     |

### Synchronous and asynchronous followers

The second question — when is a write done? — has two answers per follower.

- An _asynchronous_ follower is not waited for. The leader acknowledges as soon
  as its own log is safe. PostgreSQL's streaming replication works this way by
  default[^pg-standby].
- A _synchronous_ follower must confirm that the write is in its own log on disk
  before the leader acknowledges. The write now takes at least one extra round
  trip between the two[^pg-standby].

```mermaid
sequenceDiagram
    accTitle: One write with a synchronous and an asynchronous follower
    accDescr: The leader appends the write and sends it to both followers. It answers the client after the synchronous follower confirms. The asynchronous follower applies the write later.
    participant C as Client
    participant L as Leader
    participant S as Sync follower
    participant A as Async follower
    C->>L: write x = 5
    Note over L: append to log
    L->>S: log entry
    L-)A: log entry
    S-->>L: on disk
    L-->>C: ok
    Note over A: applies it later
```

_Figure: The client waits for the synchronous follower and never for the
asynchronous one — so only the first is certain to hold the write._

Synchronous replication loses a write only if both machines fail
together[^pg-standby]. Its price is availability: if the synchronous follower
stops, commits wait, possibly forever[^pg-standby]. So real deployments wait for
_some_ followers, not all. PostgreSQL can wait for any _k_ of a list, and the
remaining candidates carry on when one of them fails[^pg-standby].

### Replication lag

An asynchronous follower is always a little behind. The delay is the
_replication lag_: typically under a second for a PostgreSQL standby that keeps
up[^pg-standby], and unbounded for one that does not — while GitHub recovered
from that incident, read replicas ran hours behind[^github].

A read from a follower is stale by its lag. Two guarantees name what users
notice when that goes wrong[^terry]:

- **Read-your-writes:** a session's reads reflect its own earlier writes.
  Without it, a user saves a change, reloads, and the change is missing.
- **Monotonic reads:** successive reads never go back in time. Without it, two
  reloads hit two followers, and the newer state is replaced by an older one.

```figure
name: follower-lag
alt:
  A leader that has applied three writes and two followers that have applied two
  and one; reading from a follower returns an older value than the reader wrote,
  and crashing the leader loses the writes no follower had received.
guide:
  - "**Each row** is one node's copy of the log. A **filled slot** is a write
    that node has applied, so a shorter row is a node that lags. `x = n` is the
    value a read from that node returns."
  - "**write** appends to the leader only. **ship to** hands a follower its next
    write — you are the network."
  - "**An outlined slot** is the value your last read returned. The readout
    names the guarantee it broke, if any."
  - "**F1 synchronous** makes the leader wait for F1 before it acknowledges, so
    F1's row always matches the leader's."
  - "**A crossed slot** is a write that was acknowledged and then lost: the
    leader crashed before any follower had it."
  - "Try this: read from F1, then from F2. Then press reset, write twice, and
    crash the leader. Repeat with F1 synchronous and compare what is lost."
```

_Figure: A follower knows only what it has been sent. Reading from it shows the
past; promoting it makes that past the official history._

The fixes, cheapest first;
[Read-Scaling Architecture](../data-and-storage/read-scaling.md#reading-your-own-writes)
covers them in depth:

- **Read from the leader** whatever the user may have just changed. Simple, and
  it puts those reads back on one machine.
- **Pin a session to one replica.** A
  [sticky session](../networking-and-security/load-balancing.md#session-affinity-and-slow-start)
  never jumps to a replica that is further behind, which gives monotonic
  reads[^vogels].
- **Carry a version.** The client remembers the version of its last write and
  rejects, or retries elsewhere, any answer older than it[^terry][^vogels].
- **Wait for the follower to apply.** PostgreSQL's `remote_apply` holds the
  commit until synchronous standbys have replayed it, so their readers see
  it[^pg-standby].

The formal consistency models behind these guarantees are in
[CAP and consistency](./cap-and-consistency.md#the-models-between-always-the-latest-and-eventually).

### Failover

When the leader dies, a follower is promoted: a
[failover](../distributed-coordination/failover.md). It has three steps — decide
that the leader is dead, usually by a timeout; pick a successor; point clients
and the other followers at it — and each has a hazard;
[Failover](../distributed-coordination/failover.md#the-four-steps) covers the
steps in depth.

- **Lost writes.** A promoted asynchronous follower is missing the leader's last
  writes. The loss is proportional to the lag at that moment[^pg-standby]. When
  the old leader rejoins, it has to discard them: MongoDB calls this a
  rollback[^mongo-rollback].
- **Split brain.** A leader that was only slow or cut off still believes it
  leads. Two nodes now accept writes, which ends in data loss, so something must
  tell the old leader it is no longer the leader[^pg-failover].
- **Two winners.** If followers promoted themselves independently, two could win
  at once. Choosing exactly one leader is a
  [consensus problem](../distributed-coordination/consensus-and-raft.md#leader-election):
  in Raft a candidate needs votes from a majority, so at most one leader exists
  per numbered term[^raft]. This entry stops there.

The defense against a stale leader is _fencing_: every leadership term gets a
larger number, every request carries it, and a node refuses any request with a
number older than one it has seen. The old leader cannot be trusted to step
aside — it does not know it was replaced — so the receivers enforce it. Raft's
terms work this way[^raft], and the same idea guards any shared resource as a
[fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens)[^fencing].

```mermaid
sequenceDiagram
    accTitle: A stale leader is fenced off by its term number
    accDescr: The old leader stalls in term 7. A follower elects a new leader for term 8 and accepts its writes. When the old leader resumes, its write is rejected because it carries the older term, and it steps down.
    participant O as Old leader
    participant F as Follower
    participant N as New leader
    Note over O: term 7, stalls
    N->>F: vote for me, term 8
    F-->>N: granted
    N->>F: append, term 8
    Note over O: resumes
    O->>F: append, term 7
    F-->>O: rejected, term is 8
    Note over O: steps down
```

_Figure: The follower, not the old leader, ends the old term: it has seen term 8
and refuses anything older._

### Multi-leader replication

Several nodes accept writes, and each sends its changes to the others. It suits
sites that must keep writing when the link between them is slow or
down[^pg-compare], and regions that should each write locally: a
[DynamoDB global table](../core-technologies/dynamodb.md#conditional-writes-and-other-features)
has a replica per Region and copies a write to the others, typically within a
second[^ddb-global].

The price is the _write conflict_: two leaders accept different writes to the
same record, and neither knows until they exchange changes. Something has to
decide the outcome.

| Strategy               | How it decides                                                                                                                                                                                | What it costs                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Last write wins        | Keep the write with the latest timestamp[^ddb-global][^cassandra]                                                                                                                             | The other write vanishes silently, and correctness depends on [clocks](../distributed-coordination/time-and-clocks.md)[^cassandra] |
| Keep both, merge later | Store the versions side by side; the application merges them on a read[^dynamo]                                                                                                               | Every reader handles conflicts; a merged cart can bring back deleted items[^dynamo]                                                |
| Convergent data types  | Use types ([CRDTs](../concurrency-and-transactions/atomic-operations.md#commutative-operations-across-replicas)) built so replicas that received the same updates reach the same state[^crdt] | Only the operations those types support                                                                                            |
| Avoid the conflict     | Send all writes for one record to the same leader                                                                                                                                             | Breaks when that leader fails or the user moves                                                                                    |

### Leaderless replication and quorums

Drop the leader entirely. A coordinator sends each write to all the replicas of
a key and counts answers[^dynamo]. Three numbers define the scheme[^dynamo]:

- _N_ — how many replicas hold each key.
- _W_ — how many must acknowledge before a write succeeds.
- _R_ — how many must answer before a read returns.

If _W + R > N_, the replicas that acknowledged a write and the replicas that
answer a read must share at least one member, so every read receives the latest
write among its answers and returns the newest version[^vogels][^cassandra].
Because only _W_ of _N_ must answer, writes keep working with _N − W_ replicas
down, and reads with _N − R_. There is no failover: a dead replica is one answer
fewer.

```figure
name: quorum-overlap
alt:
  Three replicas in a row; the latest write is held by two of them and a read
  asks two of them, so at least one replica is in both sets and the read returns
  the latest value.
n: 3
w: 2
r: 2
guide:
  - "**A filled square** is a replica that acknowledged the latest write and
    holds `v2`. The figure shows the worst case: exactly W replicas have it."
  - "**A small square under a replica** means the read asked it. The read picks
    the stalest replicas that are up — the worst case again."
  - "**A thick outline, labeled overlap,** is a replica in both sets. One is
    enough: the read returns the newest version it was given."
  - "**A dashed, crossed square** is a replica you marked down. It answers
    neither reads nor new writes."
  - "Try this: lower R to 1 and the read misses the write. Return to W = 2,
    R = 2 and mark replicas down one at a time, watching when writes and reads
    become blocked. Then try N = 5 with W = 3, R = 3."
```

_Figure: Overlap is arithmetic — W + R > N forces a shared replica — and each
path stops when more replicas are down than its quorum can spare._

A replica that missed a write catches up in three ways:

- **Read repair.** The coordinator sees a stale answer during a read and writes
  the latest version back to that replica[^dynamo].
- **Hinted handoff.** A node that accepted a write on behalf of an unreachable
  replica keeps it with a hint and delivers it when the replica
  returns[^dynamo].
- **[Anti-entropy](../distributed-coordination/gossip-protocols.md#anti-entropy-and-rumor-mongering).**
  A background process compares replicas using hash trees (Merkle trees), so
  only the ranges that differ are transferred[^dynamo]. The first two are
  best-effort; this one is what guarantees convergence[^cassandra].

Two cautions. Dynamo's _sloppy quorum_ takes a write on the first _N_ healthy
nodes, even when they are not the key's usual replicas[^dynamo]. Writes stay
available, but the _W_ acknowledgments may sit on stand-ins that a later read
never asks, so the overlap is no longer guaranteed. And overlap says nothing
about two clients writing at once: that is the multi-leader conflict again, with
the same strategies. Which nodes hold a key's _N_ replicas is the subject of
[consistent hashing](./consistent-hashing.md#replication-on-the-ring).

## Trade-offs

|                  | Single leader                          | Multi-leader                               | Leaderless                        |
| ---------------- | -------------------------------------- | ------------------------------------------ | --------------------------------- |
| Accepts writes   | One node                               | Several nodes                              | Any replica of the key            |
| Write conflicts  | None                                   | Yes — must be resolved                     | Yes — must be resolved            |
| A node fails     | Failover: a pause, and its hazards     | The other leaders carry on                 | One answer fewer                  |
| Fresh reads from | The leader                             | The leader that took the write             | Any _R_ replicas, if _W + R > N_  |
| Fits             | Data with transactions and constraints | Writes in several regions; offline clients | Independent keys, always writable |

The dials inside each design:

- **Synchronous or asynchronous.** Synchronous buys durability with latency and
  availability; over a slow network it might cut performance by more than
  half[^pg-ha].
- **Quorum size.** An operation is as slow as the slowest of the _R_ or _W_
  replicas it waits for, so small quorums are faster[^dynamo]. With _W + R ≤ N_
  a read can miss the latest write, though a model of production workloads found
  such stores frequently return consistent data within tens of
  milliseconds[^pbs].
- **Replica count.** A majority quorum needs three copies to survive one failure
  and five to survive two[^kafka]. Every copy is storage, and one more place
  each write must be applied.

Two things replication does not do. It does not add write capacity: every
replica applies every write, so more replicas mean more work per write, not
less. Splitting the data is [sharding](./sharding.md). And it is not a backup: a
mistaken delete is replicated as faithfully as any other write.

## Failure modes

- **A read misses the user's own write.** The write went to the leader and the
  read to a lagging follower. It looks like data loss and is reported as one.
- **Acknowledged writes lost in a failover.** In GitHub's 2018 incident, a
  43-second network partition triggered an automated failover to another region.
  Each side then held writes the other lacked — 954 in one busy cluster — and
  the service ran degraded for 24 hours and 11 minutes[^github].
- **Split brain.** Two leaders accept writes after a partition or a long pause.
  Without fencing, both histories look valid.
- **Writes stall behind a synchronous follower.** One crashed synchronous
  standby can hold every commit[^pg-standby].
- **A follower falls too far behind.** Either the leader keeps the log for it
  until its disk fills, or it recycles the log and the follower must be rebuilt
  from a fresh copy[^pg-standby].
- **Last write wins with skewed clocks.** A write that happened later but
  carries an earlier timestamp is discarded, and nothing reports it.
  [Cassandra](../core-technologies/cassandra.md)'s documentation says its
  correctness depends on these clocks and asks for
  [time synchronization](../distributed-coordination/time-and-clocks.md#drift-skew-and-what-ntp-can-promise)[^cassandra].

## In practice

- **PostgreSQL** ships its write-ahead log from one primary to standbys,
  asynchronously by default, with optional any-_k_ synchronous
  commit[^pg-standby].
- **MongoDB** replica sets elect a primary by majority vote. Writes stop until
  the election completes, typically within 12 seconds on default
  settings[^mongo-election]. A write acknowledged under the `majority` write
  concern is protected from rollback[^mongo-rollback].
- **[Kafka](../core-technologies/kafka.md#replication-and-the-in-sync-set)**
  gives every partition one leader and a set of in-sync replicas. A message is
  committed once all of them have it, and only they may become leader[^kafka].
- **Dynamo and Cassandra** are leaderless. Dynamo commonly ran with (_N_, _R_,
  _W_) = (3, 2, 2)[^dynamo]; Cassandra lets each operation pick its consistency
  level[^cassandra].
- **Amazon Aurora** stores six copies across three availability zones with a
  write quorum of four and a read quorum of three. It can lose a zone and keep
  writing, and lose a zone plus one more copy without losing data[^aurora].

## Worked example

**The situation.** A web product keeps login sessions in a key-value store.
Every request reads a session: 20,000 reads per second. Logins, logouts, and
token refreshes write one: 500 writes per second. There are three availability
zones, and each is unreachable 0.1% of the time, independently. These are the
givens of the exercise, not measurements of a real system. Three goals:

1. Losing any one zone blocks neither reads nor logins.
2. A logout sticks: once it is acknowledged, no read returns the session as
   active.
3. No acknowledged write is lost when a zone dies.

**Step 1 — Count the copies.** One zone alone is unreachable 0.1% of the time:
0.001 × 525,600 minutes in a year = 526 minutes. Put one replica in each zone:
_N_ = 3.

**Step 2 — Try the default.** One leader, two asynchronous followers, reads on
the followers. Assume the followers run 200 ms behind. A read that reaches a
follower within 200 ms of a logout still sees an active session: goal 2 fails. A
failover drops what the followers had not received — 500 writes/s × 0.2 s = 100
acknowledged writes — so goal 3 fails too.

**Step 3 — Tighten the leader.** Make the leader wait for either follower before
acknowledging, and send session reads to the leader. Goals 2 and 3 now hold: any
acknowledged write is on two machines. Goal 1 does not. When the leader's zone
drops, writes stop for the length of an election. MongoDB's documentation puts a
typical one at up to 12 seconds[^mongo-election]; at that length, 12 s × 500 =
6,000 logins and logouts wait or fail.

**Step 4 — Go leaderless and choose W and R.** Sessions are independent keys,
and each write replaces the whole session, so nothing needs a single ordered
log. Set the figure to each row of the table below and read the verdict.

```figure
name: quorum-overlap
alt:
  Three replicas, one per zone, starting with W = 1 and R = 1; the single
  replica that holds the latest write is not the one the read asks, so the read
  returns a stale session.
n: 3
w: 1
r: 1
guide:
  - "**Replicas A, B, C** are the three zones. Marking one **down** is a zone
    outage."
  - "**A filled square** holds the logout; **a small square below** marks a
    replica the read asked. The read returns the logout only if some replica
    has both."
  - "Try this: find the setting where overlap is guaranteed and both writes
    and reads stay available with any one zone down. There is exactly one."
```

_Figure: W = 1, R = 1 is the fastest setting and the one that lets a read miss a
logout. Only W = 2, R = 2 keeps the overlap and survives a zone on both paths._

| _W_ | _R_ | Overlap guaranteed | Writes survive | Reads survive | Against the goals              |
| --- | --- | ------------------ | -------------- | ------------- | ------------------------------ |
| 1   | 1   | No                 | 2 zones down   | 2 zones down  | A read can miss a logout       |
| 1   | 3   | Yes                | 2 zones down   | 0             | One zone down stops every read |
| 3   | 1   | Yes                | 0              | 2 zones down  | One zone down stops logins     |
| 2   | 2   | Yes                | 1 zone down    | 1 zone down   | Meets goals 1 and 2            |

The overlap column is checked by enumerating every pair of write set and read
set in `scripts/experiments/replication.mjs`. The same count sizes the miss:
with _W_ = 1 and _R_ = 1, 66.7% of the possible reads ask a replica that does
not hold the write yet.

**Step 5 — Price the availability.** With independent zones, the same script
finds a request that needs two zones of three blocked for 1.58 minutes a year.
One that needs all three is blocked for 1,575 minutes a year — three times worse
than the 526 minutes of no replication at all.

**Step 6 — Size for the bad day.** Each read asks two replicas: 40,000 replica
reads per second. Spread over three replicas that is 13,333 each; with a zone
down it is 20,000 each. Size every replica for 20,000.

**Step 7 — Check a failure.** Zone C is cut off for an hour. Writes still
collect two acknowledgments, so goal 3 holds: every acknowledged write is in two
zones. C returns up to 500 × 3,600 = 1.8 million writes behind. A read that asks
B and C still gets the current session from B, and read repair corrects C for
that key; anti-entropy corrects the keys nobody reads. One setting matters here:
keep quorums strict. If a stand-in node may count toward _W_, a logout can be
acknowledged by A and the stand-in, and a later read of B and C misses it.

**Step 8 — Name what replication did not solve.**

- A token refresh races a logout on the same session. Overlap does not order
  them; last write wins does, by timestamp, and a skewed clock lets the refresh
  win. Ordering the two needs a stronger guarantee than overlap — see
  [CAP and consistency](./cap-and-consistency.md).
- Every replica holds every session. When they outgrow one machine, the answer
  is [sharding](./sharding.md), not a fourth replica.

**The result.** Three replicas, one per zone, with strict quorums of _W_ = 2 and
_R_ = 2: any one zone can fail without blocking a login or hiding a logout, at
the cost of two replica reads per request and replicas sized for 20,000 reads
per second.

## In an interview

**Bring it up when** the design has a stateful component and someone can ask
"what happens when this node dies?" — and again when reads far outnumber writes,
or users are in several regions.

**Say it in one breath:** "One leader takes the writes and two followers in
other zones replay its log. The leader waits for one of them before it
acknowledges, so a failover loses no acknowledged write, and reads that tolerate
a second of staleness go to the followers."

**Then name the cost you are accepting:** followers lag, so a user's own data is
read from the leader; a failover pauses writes for seconds; and none of this
adds write capacity.

**Expect these follow-ups:**

- A user updates their profile and the next page shows the old one. Why, and
  what are two fixes?
- The leader is cut off but still running. What stops it from accepting writes?
- Why not make every follower synchronous?
- With three replicas you chose _W_ = 2, _R_ = 2. What would _W_ = 1 buy, and
  what would it cost?
- Two regions accept a write to the same record at the same moment. Who wins?

## Self-check

<details>
<summary>A follower runs three seconds behind. A user posts a comment, reloads, and the comment is gone. Which guarantee is missing, and how would you restore it?</summary>

Read-your-writes. The write went to the leader and the reload read a follower
that had not applied it yet. Read the user's own content from the leader for a
short while after they write, or have the client carry the version of its last
write and refuse any answer older than it.

</details>

<details>
<summary>N = 5 and W = 3. What is the smallest R that guarantees a read sees the latest write, and how many failed replicas can reads and writes each survive?</summary>

_R_ = 3, the smallest value with _W + R > N_. Writes survive _N − W_ = 2
replicas down and reads survive _N − R_ = 2. Choosing _W_ = 4 and _R_ = 2 keeps
the overlap and shifts the tolerance: writes survive 1, reads survive 3.

</details>

<details>
<summary>Why must the followers check the term number? Could the old leader not simply stop when it is replaced?</summary>

The old leader is the one node that does not know. It was paused or cut off when
the election happened, and from its side nothing changed. Only nodes that have
seen the newer term can tell that its requests are stale, so they are the ones
that must refuse them.

</details>

<details>
<summary>A team makes both of its followers synchronous "for safety". What did they give up?</summary>

Availability and latency. Every write now waits for the slower follower, and if
either follower stops, writes stop too: three machines that must all be up are
less available than one. Waiting for any one of the two keeps each acknowledged
write on two machines without that fragility.

</details>

<details>
<summary>With N = 3, W = 2, R = 2, two clients write the same key at the same instant. Does the quorum rule say which write wins?</summary>

No. Overlap guarantees that a later read sees the writes; it does not order two
concurrent ones. The store needs a conflict rule: last write wins and lose one
silently, keep both versions for the application to merge, or use a data type
that merges itself.

</details>

## Related

- [CAP and consistency](./cap-and-consistency.md) — the formal models behind
  "stale" and "latest", and what a network partition forces a replicated system
  to give up.
- [Sharding](./sharding.md) — replication copies the same data; sharding splits
  it. Large systems do both: every shard is a replicated group.
- [Consistent hashing](./consistent-hashing.md) — how a leaderless store decides
  which nodes hold a key's _N_ replicas.
- [Transactions](./transactions.md) — what the leader commits before the log
  carries it to the followers.
- [Caching](./caching.md) — a cache is one more copy that lags its source, with
  the same stale-read problem.
- [Numbers to know](./numbers-to-know.md) — the round-trip times that decide
  what a synchronous follower in another zone or region costs.
- [Failover](../distributed-coordination/failover.md) — detecting a dead leader,
  promoting a follower, fencing the old one, and redirecting clients.
- [Consensus and Raft](../distributed-coordination/consensus-and-raft.md) — how
  a group elects exactly one leader and agrees on one log.

## Sources

[^pg-ha]:
    PostgreSQL Global Development Group. "High Availability, Load Balancing, and
    Replication." PostgreSQL 18 Documentation, chapter 26.
    <https://www.postgresql.org/docs/18/high-availability.html>

[^pg-compare]:
    PostgreSQL Global Development Group. "Comparison of Different Solutions."
    PostgreSQL 18 Documentation, section 26.1.
    <https://www.postgresql.org/docs/18/different-replication-solutions.html>

[^pg-standby]:
    PostgreSQL Global Development Group. "Log-Shipping Standby Servers."
    PostgreSQL 18 Documentation, section 26.2.
    <https://www.postgresql.org/docs/18/warm-standby.html>

[^pg-failover]:
    PostgreSQL Global Development Group. "Failover." PostgreSQL 18
    Documentation, section 26.3.
    <https://www.postgresql.org/docs/18/warm-standby-failover.html>

[^vogels]:
    Vogels. "Eventually Consistent – Revisited." All Things Distributed, 2008.
    <https://www.allthingsdistributed.com/2008/12/eventually_consistent.html>

[^terry]:
    Terry, Demers, Petersen, Spreitzer, Theimer, Welch. "Session Guarantees for
    Weakly Consistent Replicated Data." PDIS 1994.
    <https://doi.org/10.1109/PDIS.1994.331722>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^cassandra]:
    Apache Cassandra. "Dynamo." Cassandra Documentation, Architecture.
    <https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html>

[^kafka]:
    Apache Kafka. "Design", section "Replication". Kafka 4.1 Documentation.
    <https://kafka.apache.org/41/design/design/>

[^raft]:
    Ongaro, Ousterhout. "In Search of an Understandable Consensus Algorithm
    (Extended Version)." 2014. <https://raft.github.io/raft.pdf>

[^fencing]:
    Kleppmann. "How to do distributed locking." 2016.
    <https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html>

[^github]:
    Warner. "October 21 post-incident analysis." The GitHub Blog, 2018.
    <https://github.blog/news-insights/company-news/oct21-post-incident-analysis/>

[^mongo-rollback]:
    MongoDB. "Rollbacks During Replica Set Failover." MongoDB Manual.
    <https://www.mongodb.com/docs/manual/core/replica-set-rollbacks/>

[^mongo-election]:
    MongoDB. "Replica Set Elections." MongoDB Manual.
    <https://www.mongodb.com/docs/manual/core/replica-set-elections/>

[^aurora]:
    Gupta. "Amazon Aurora under the hood: quorums and correlated failure." AWS
    Database Blog, 2017.
    <https://aws.amazon.com/blogs/database/amazon-aurora-under-the-hood-quorum-and-correlated-failure/>

[^ddb-global]:
    Amazon Web Services. "How DynamoDB global tables work." Amazon DynamoDB
    Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/V2globaltables_HowItWorks.html>

[^crdt]:
    Preguiça, Baquero, Shapiro. "Conflict-free Replicated Data Types
    (CRDTs)." 2018. <https://arxiv.org/abs/1805.06358>

[^pbs]:
    Bailis, Venkataraman, Franklin, Hellerstein, Stoica. "Probabilistically
    Bounded Staleness for Practical Partial Quorums." PVLDB 5(8), 2012.
    <https://arxiv.org/abs/1204.6082>
