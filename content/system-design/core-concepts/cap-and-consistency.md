---
title: CAP and Consistency
summary:
  What a replicated store can promise when the network fails or is slow, and how
  to choose a consistency model for each operation.
type: concept
status: draft
tags: [consistency, availability, replication, distributed-systems]
last-verified: 2026-11-19
aliases: [CAP theorem]
terms:
  PACELC: "#pacelc-the-trade-you-make-every-day"
  Linearizability: "#the-models-between-always-the-latest-and-eventually"
  Eventual consistency: "#the-models-between-always-the-latest-and-eventually"
  Causal consistency: "#the-models-between-always-the-latest-and-eventually"
requires:
  - ./replication.md
---

# CAP and Consistency

## TL;DR

- **CAP, precisely:** when a partition separates replicas, a replica that cannot
  reach the others must either refuse a request (lose availability) or answer
  from what it has (lose linearizability). No design escapes that.
- **"Pick two" misleads.** A partition is a fault, not an option to decline. The
  real choice is consistency or availability, it exists only while a partition
  lasts, and it is made per operation, not per system.
- **CAP is silent on the normal case.** There the trade is consistency against
  latency: wait for remote replicas, or answer before they agree. PACELC names
  both halves.
- **Between "always the latest" and "eventually" sits a ladder** — causal
  consistency, read-your-writes, monotonic reads — that is often enough and
  costs far less than linearizability.
- **Choose per operation** by asking what a stale or conflicting answer would
  break. Pay for linearizability only where an invariant needs it.

## Why it matters

A store keeps copies of its data on several machines, so that losing one machine
loses neither the data nor the service. The copies stay in step by sending each
other messages, and the network that carries those messages sometimes drops them
or delivers them late.

When that happens, a replica holding a request has two moves and no third. It
can answer from what it has, which may be out of date. Or it can refuse until it
hears from the others, and the user sees an error. Sell the last seat twice, or
sell nothing: someone has to choose, and it should be the designer rather than a
database default.

This is not a corner case to wave away. Brewer recounts that the lock service
Chubby recorded nine outages of 30 seconds or more in 700 days, six of them
network-related[^brewer-spanner].

Choosing well takes three things: what the CAP theorem actually proves, what it
leaves out, and the guarantees that lie between the two extremes. How replicas
copy data and count acknowledgments belongs to [Replication](./replication.md).

## How it works

### The theorem, stated precisely

In 2000 Eric Brewer conjectured that a shared-data system can have at most two
of three properties: consistency, availability, and tolerance to network
partitions[^brewer-keynote]. Gilbert and Lynch proved it two years later for the
simplest possible store, one value that can be read and written, after giving
each word a narrow meaning[^gilbert-lynch]:

- **Consistency** means _linearizability_ (the paper says _atomic_): there is
  one total order of all operations, each looks as if it happened at a single
  instant, and a read that begins after a write completes returns that write or
  a later one. The store behaves like one machine.
- **Availability** means every request received by a node that has not failed
  gets a response. That includes a node cut off from all the others. The proof
  sets no deadline for the response.
- **Partition tolerance** means the guarantees must hold even when the network
  loses any number of messages between nodes. A _partition_ is the case where
  every message between two groups of nodes is lost.

The theorem: no algorithm can guarantee both availability and linearizability in
every execution when messages may be lost. The paper proves it for a network
without clocks and again for one where every node has a clock, so timeouts do
not rescue the combination[^gilbert-lynch].

### The proof in one execution

Split the nodes into two groups and lose every message between them. A client
writes on one side; availability says the write must complete. A second client
then reads on the other side; availability says the read must return. That side
has received nothing, so the execution looks to it exactly like one in which no
write happened, and it returns the old value. The read began after the write
completed and did not see it — not linearizable[^gilbert-lynch].

```mermaid
sequenceDiagram
    accTitle: The CAP proof as one execution
    accDescr: With every message between two replicas lost, a write completes on one side, and a later read on the other side can only return the old value or never return.
    participant A as Client A
    participant R1 as Replica 1
    participant R2 as Replica 2
    participant B as Client B
    A->>R1: write x = 1
    R1--xR2: copy x = 1, lost
    R1-->>A: ok
    B->>R2: read x
    Note over R2: still holds x = 0
    R2-->>B: x = 0, or no answer
```

_Figure: Replica 2 has two moves, and each gives up one property: answer with
the old value, or do not answer._

The figure below is the same execution with the controls in your hands.

```figure
name: partition-choice
alt:
  Two replicas of one value joined by a network link, with one client on each
  side. Cutting the link and choosing a mode shows a request on the far side
  being refused, or answered with a stale value, and what happens when the link
  returns.
mode: consistency
guide:
  - "**The two lower boxes** are replicas of one value, `x`. Each shows the
    version it holds: `v3` is the third write the system accepted."
  - "**The line between them** is the network link. A broken line is a
    partition: the replicas cannot exchange messages."
  - "**Each client** talks only to the replica below it and shows how its last
    request ended."
  - "**A dashed replica** is refusing requests. **Missing v3** marks a replica
    that has not seen the latest acknowledged write."
  - "**Favor consistency** makes replica 1 the primary; a replica that cannot
    reach it refuses. **Favor availability** lets each replica answer alone."
  - "**The totals** count what each choice cost: requests refused, reads that
    returned an old value, and acknowledged writes thrown away."
  - "Try this in each mode: cut the link, press _A: write_, then _B: read_, then
    restore the link. Then favor availability, write on both sides while the
    link is cut, and watch what restoring it costs."
```

_Figure: With the link up, both modes behave the same. Cut it, and each mode
loses exactly one thing: answers, or their correctness._

The figure simplifies two things. It fixes which side keeps working, where real
systems usually let the side holding a majority of replicas continue
([Replication](./replication.md)). And it settles a conflict by keeping the
later write, as [Cassandra](../core-technologies/cassandra.md) does with
timestamps[^cassandra]; Dynamo can instead return both versions for the
application to merge[^dynamo].

### Why "pick two" misleads

The slogan suggests a menu of three equal items. Brewer himself later called the
"2 of 3" formulation misleading[^brewer-2012], for these reasons:

1. **A partition is a fault, not a feature to decline.** A "CA" design assumes
   partitions will not happen. When one does, the system still ends up choosing
   C or A[^brewer-2012]. So the choice is between two letters, not three.
2. **The choice exists only during a partition.** While every message arrives, a
   system can be both consistent and available[^gilbert-lynch], and there is
   little reason to give up either[^brewer-2012].
3. **It is not one choice per system.** The decision can differ by subsystem, by
   operation, and even by the data or the user involved[^brewer-2012].
4. **Nobody is owed two, and none of the three is all-or-nothing.** Many systems
   deliver one property or none[^brewer-spanner], and each is a matter of
   degree[^brewer-2012].

"CP" and "AP" are therefore shorthand for what one operation does during a
partition, not a classification of databases. Spanner shows how little the
labels say: it chooses consistency during a partition, so it is technically CP,
yet inside Google it runs at better than five nines, and its users treat it as
both consistent and available[^brewer-spanner].

### What CAP does not say

- **Nothing about the normal case.** The theorem restricts a system only while
  messages are being lost[^abadi], and that is the rarer trouble: network
  faults, the category that holds partitions, were under 8% of Spanner's
  incidents inside Google[^brewer-spanner].
- **Nothing about latency.** In the proof a response may take arbitrarily
  long[^gilbert-lynch]. A real request has a
  [timeout](../reliability/timeouts-and-retries.md#timeouts), and when it fires
  the node must make what Brewer calls the _partition decision_: cancel the
  operation and lose availability, or proceed and risk inconsistency. In
  practice a partition is a time bound on communication[^brewer-2012].
- **Nothing about transactions.** The C in
  [ACID](./transactions.md#acid-letter-by-letter) means a transaction leaves the
  database satisfying its rules, such as unique keys; the C in CAP means the
  copies behave as a single copy[^brewer-2012]. Isolation levels belong to
  [Transactions](./transactions.md#isolation-levels).

### PACELC: the trade you make every day

Abadi's argument fills the gap. To survive a machine failure, a store must
replicate. Once it replicates, every update has to reach other replicas, and the
client either waits for them, which costs latency, or does not, which lets
replicas disagree for a while. That trade is present at all times, while CAP's
applies only during a partition[^abadi].

His formulation, _PACELC_: if there is a **P**artition, how does the system
trade **A**vailability against **C**onsistency; **E**lse, how does it trade
**L**atency against **C**onsistency[^abadi]?

| During a partition | Otherwise   | The system…                                                    | Abadi's examples (2012 defaults)[^abadi] |
| ------------------ | ----------- | -------------------------------------------------------------- | ---------------------------------------- |
| Availability       | Latency     | gives up consistency both times (PA/EL)                        | Dynamo, Cassandra, Riak                  |
| Consistency        | Consistency | pays in availability and latency to stay consistent (PC/EC)    | VoltDB/H-Store, Megastore, BigTable      |
| Availability       | Consistency | is consistent until a partition, then stays up (PA/EC)         | MongoDB                                  |
| Consistency        | Latency     | loosens consistency for speed, but no further when cut (PC/EL) | PNUTS                                    |

The second column is the one a design lives in. A product that is never
partitioned still pays, on every request, for whichever answer it gave there.

### The models between "always the latest" and "eventually"

CAP knows one consistency model. Design uses several. From the strongest:

**Linearizability.** Every operation appears to take effect at one instant
between its call and its return, so operations that do not overlap keep their
real-time order[^herlihy-wing]. In plain terms: once any client has seen a write
complete, no client anywhere reads an older value.

Two neighbors are often confused with it:

- _Sequential consistency_ asks only that some single order explains every
  result. It need not match real time, so a read may miss a write that finished
  before the read began[^herlihy-wing].
- [Serializability](../concurrency-and-transactions/serializability.md) is about
  transactions that touch several objects: they must behave as if run one after
  another, in some order. Linearizability is the special case of _strict_
  serializability in which each transaction is one operation on one
  object[^herlihy-wing]. See
  [Serializability](../concurrency-and-transactions/serializability.md#serializable-strictly-serializable-linearizable).

**Causal consistency.** If one operation
[could have influenced](../distributed-coordination/time-and-clocks.md#happens-before)
another — because the same client did both in sequence, or because the second
read what the first wrote — every replica shows them in that order. Operations
with no such link may appear in different orders on different replicas[^cops]. A
reply is never visible before the message it answers; two unrelated messages may
arrive in either order.

**Session guarantees.** These are promises to one client about its own sequence
of requests, a _session_[^terry].
[Read-your-writes](../data-and-storage/read-scaling.md#reading-your-own-writes):
the session's reads reflect its own earlier writes. _Monotonic reads_: once the
session has seen some state, it never sees an older one. Two more constrain the
order in which a session's writes spread[^terry]. Without them, a user saves a
profile and reloads into the old one, or refreshes a feed and watches a post
vanish.

**Eventual consistency.** If no new updates are made, all reads eventually
return the last written value[^vogels]. It says nothing about what a read
returns before then, and the time that takes — the _inconsistency window_ —
depends on network delay, load, and the number of replicas[^vogels].

What matters for a design is which of these survive a partition without refusing
anyone:

| Model            | The client can rely on                | A replica cut off from the rest can still provide it?  |
| ---------------- | ------------------------------------- | ------------------------------------------------------ |
| Linearizable     | Every read sees every completed write | No[^hat] — this is CAP                                 |
| Causal           | Dependent operations appear in order  | Only for clients that stay with the same replica[^hat] |
| Read-your-writes | Its own writes                        | Only for clients that stay with the same replica[^hat] |
| Monotonic reads  | Never going back in time              | Yes[^hat]                                              |
| Eventual         | Replicas converge once writes stop    | Yes[^hat]                                              |

Causal consistency is close to the ceiling: Mahajan, Alvisi, and Dahlin prove
that no model stronger than a real-time variant of causal consistency can be
provided by a system that stays always available and converges[^cac].

### Choosing per operation

Because the choice is per operation, start from the operation, not from the
database. Ask what a stale or conflicting answer would break.

```mermaid
flowchart TD
    accTitle: Choosing a consistency model for one operation
    accDescr: A decision path that starts by asking whether a stale answer can break an invariant and ends at linearizable, causal, session, or eventual consistency.
    Q1{Can a stale answer break an invariant?}
    Q1 -- yes --> L[Linearizable]
    Q1 -- no --> Q2{Do users act on each other's writes?}
    Q2 -- yes --> C[Causal]
    Q2 -- no --> Q3{Must a user see their own writes?}
    Q3 -- yes --> S[Session guarantees]
    Q3 -- no --> E[Eventual]
```

_Figure: Take the first branch that applies; most operations in most products
fall through to the bottom two._

Many stores let each request make this choice; [In practice](#in-practice) lists
how.

## Trade-offs

Neither side is free. What changes is who pays, and when.

| Cost               | Favoring consistency (linearizable)                       | Favoring availability (weaker models)                  |
| ------------------ | --------------------------------------------------------- | ------------------------------------------------------ |
| Latency, every day | Each operation waits for replicas elsewhere               | The nearest replica answers                            |
| During a partition | The side without a majority refuses                       | Every side answers; some answers are stale             |
| After a partition  | The cut-off side catches up; nothing to repair            | Conflicting writes must be merged, or one is dropped   |
| Burden on the team | Invariants hold without anyone listing them[^brewer-2012] | The team must know its invariants and write the repair |

The latency cost is concrete. Cosmos DB documents the write latency of a
multi-region account with strong consistency as twice the round-trip time
between its two farthest regions, plus 10 ms, at the 99th percentile — and
blocks strong consistency by default for regions more than 5,000 miles
apart[^cosmos]. etcd notes that linearizable requests must pass through
[consensus](../distributed-coordination/consensus-and-raft.md), and offers the
stale read to avoid that[^etcd]. [DynamoDB](../core-technologies/dynamodb.md)
charges twice as much for a strongly consistent read as for an eventually
consistent one[^dynamodb]. Abadi cites studies in which as little as 100 ms of
added latency sharply lowers the chance that a customer keeps
interacting[^abadi].

There is ground between the two:

- **Bound the staleness.** Cosmos DB's bounded-staleness level caps how far a
  region may lag, in versions or in time[^cosmos].
- **Bound the risk.** Keep serving during a partition, but limit what an
  operation may do. Brewer's example is a cash machine that, cut off from the
  bank, still dispenses up to a fixed amount[^brewer-2012].
- **Make writes mergeable.** If every operation
  [commutes](../concurrency-and-transactions/atomic-operations.md#commutative-operations-across-replicas),
  the two sides can replay each other's writes in any order and converge. It is
  harder than it sounds: addition commutes, addition with a balance check does
  not[^brewer-2012].

## Failure modes

- **A slow network read as a partition.** A tight timeout puts a system into its
  partition behavior when the network is merely slow[^brewer-2012]. A
  consistency-favoring store then refuses requests it could have served.
- **A session that changes replica.** Read-your-writes and monotonic reads are
  easy while a client keeps talking to one replica, and break when a
  [failover](../distributed-coordination/failover.md) or a load balancer moves
  it[^vogels]: the user's own write looks lost, though the data is fine.
- **Lost and resurrected writes.** After a partition, "last write wins" silently
  discards a write that was acknowledged. Merging instead keeps both sides, but
  Dynamo's shopping cart shows the price: deleted items can come back[^dynamo].
- **A label that promises more than it delivers.** Abadi notes that Dynamo-style
  stores do not reach linearizability even with overlapping read and write
  quorums[^abadi]. DynamoDB's strongly consistent reads do not exist for global
  secondary indexes[^dynamodb]. Check the guarantee per access path.
- **An acknowledged write undone by failover.** Abadi describes MongoDB, as of
  2012, setting aside writes that an isolated primary had accepted but not yet
  replicated when the other nodes elected a new one[^abadi]. A system can lose
  consistency without anyone having chosen availability.

## In practice

- **Dynamo** was built to be always writeable: Amazon's shopping cart must
  accept changes during network and server failures, so the store gives up
  consistency in those failures and lets the application merge divergent
  carts[^dynamo].
- **Spanner** chooses consistency during a partition and relies on a private
  wide-area network to make partitions rare enough that users do not plan for
  them[^brewer-spanner].
- **etcd** reads are linearizable unless a request asks for a serializable read,
  which is cheaper and may be stale[^etcd].
- **Cassandra** takes a consistency level on every operation[^cassandra], and
  **DynamoDB** reads are eventually consistent unless a request sets
  `ConsistentRead`[^dynamodb].
- **Azure Cosmos DB** offers five levels and lets a request relax the account's
  default for its reads. It reports that the session level — read-your-writes
  within a session — is the most widely used[^cosmos].
- **Read-your-writes by routing.** Brewer describes a Facebook design with one
  master copy and closer, possibly stale replicas: after a user updates their
  page, that user's reads go to the master for 20 seconds, then return to the
  nearby copy[^brewer-2012].

## Worked example

**The situation.** A ticket seller keeps its seat data in three regions —
Europe, US East, and Asia — with one replica in each. A round trip takes 90 ms
between Europe and US East, 160 ms between Europe and Asia, 220 ms between US
East and Asia, and 2 ms inside a region. These are the givens of the exercise,
not measurements of a real system. The job: decide what each operation promises,
what that costs, and what happens when a region is cut off.

**Step 1 — Sort the operations by what a wrong answer breaks.**

| Operation                      | What must never happen                          | Model            |
| ------------------------------ | ----------------------------------------------- | ---------------- |
| Reserve a seat                 | The same seat sold twice                        | Linearizable     |
| Show "my tickets" after buying | The buyer not seeing the ticket just bought     | Read-your-writes |
| Show the questions on an event | An answer shown without its question            | Causal           |
| Browse the seat map            | Nothing; a taken seat may look free for a while | Eventual         |

**Step 2 — Price the linearizable operation.** A reservation goes to one leader
replica and returns once a majority — the leader and one other replica — has it
([Replication](./replication.md) explains why a majority). So it costs the local
hop, the round trip to the leader, and the leader's round trip to its nearest
follower. With the leader in Europe, a client in Europe waits 2 + 0 + 90 = 92
ms, one in US East 2 + 90 + 90 = 182 ms, and one in Asia 2 + 160 + 90 = 252 ms.

```chart
type: bar
title: Latency of one linearizable reservation
subtitle: By client region, for each leader placement; a local read takes 2 ms
unit: ms
labels: [Client in Europe, Client in US East, Client in Asia]
series:
  - name: Leader in Europe
    values: [92, 182, 252]
  - name: Leader in US East
    values: [182, 92, 312]
  - name: Leader in Asia
    values: [322, 382, 162]
source:
  Computed from the exercise's round-trip times by
  `scripts/experiments/cap-and-consistency.mjs`.
```

_Figure: The leader belongs in Europe: its worst case, 252 ms, is the lowest of
the three placements._

Even well placed, a reservation costs between 46 and 126 times a 2 ms local
read. That is the consistency-against-latency half of PACELC, and it is why only
the reservation pays it.

**Step 3 — Give the other operations weaker guarantees.**

- _Browsing_ reads the local replica: 2 ms, eventually consistent. A stale map
  is harmless because the reservation is the gate.
- _My tickets_ needs read-your-writes. The reservation's response carries the
  version it committed at; the session sends that version with its reads; the
  local replica answers once it has applied it. Otherwise the read goes to the
  leader's replica, which costs a client in Asia 2 + 160 = 162 ms.
- _Questions and answers_ need causal order. Each answer names the question it
  depends on, and a replica shows an answer only once it holds the question.
  Reads stay local: 2 ms.

**Step 4 — Check a partition.** Cut a region off and see who is refused, and who
merely slows down.

```figure
name: region-latency
alt:
  Three regions joined by links labeled with round-trip times of 90, 160, and
  220 milliseconds. Choosing the leader's region and cutting one region off
  shows, for a client in each region, the latency of a linearizable operation or
  its refusal, beside a 2 millisecond local read.
leader: Europe
cut: Asia
guide:
  - "**Each box** is a region holding one replica. The numbers on the lines are
    round-trip times between regions."
  - "**The thick box** holds the leader. A linearizable operation goes there and
    waits for the nearest follower the leader can still reach."
  - "**A dashed box with dashed lines** is a region cut off from the other two.
    It cannot reach a majority."
  - "**The table** gives, for a client in each region, what a linearizable
    operation costs and what a read from the local replica costs."
  - "**An outlined value** differs from the same placement with no partition.
    _Stale_ means the local replica stopped receiving updates at the cut."
  - "Try cutting off US East while the leader is in Europe: nobody in Europe or
    Asia is refused, yet both get slower. Then cut off the leader's own region."
```

_Figure: A partition refuses the minority side outright and can also slow the
majority side, because the leader loses its nearest follower._

With Asia cut off, reservations from Asia are refused, while Europe and US East
stay at 92 and 182 ms: the leader was already waiting for US East. Asia still
browses in 2 ms, from a seat map frozen at the cut. That is safe, because a
reservation attempted there fails instead of selling a seat twice.

Cut off US East instead and nobody in Europe or Asia is refused, but the leader
must now wait for Asia: Europe goes from 92 to 162 ms, Asia from 252 to 322 ms.
Cut off Europe, and the other two must first elect a new leader; after that a
reservation costs 222 ms from the new leader's region and 442 ms from the other.

"My tickets" has a corner of its own. A purchase from Asia that committed just
before the cut may never have reached the Asia replica. That buyer's read can be
answered neither locally nor by the leader, so read-your-writes becomes a
refusal too: it holds only while the client can reach a copy that has its
writes[^hat].

**Step 5 — Name what this did not solve.**

- Asia cannot sell tickets during the partition. Keeping it selling means
  bounding the risk instead — for example, giving each region its own block of
  seats to sell — which is a different design with its own failure modes.
- Reserving a seat and charging for it touch more than one record. Keeping them
  together is the job of [Transactions](./transactions.md).
- Electing a new leader takes time, and nothing linearizable is served
  meanwhile. That belongs to [Replication](./replication.md).

**The result.** One store, four guarantees: reservations are linearizable
through a leader in Europe at 92 to 252 ms and are refused in a cut-off region,
while browsing, the questions, and most "my tickets" reads stay at 2 ms and keep
working.

## In an interview

**Bring it up when** the design replicates data across machines or regions and
the interviewer asks what happens when a replica is unreachable, or when you
choose a database and need to justify its consistency settings.

**Say it in one breath:** "During a partition each operation has to pick
consistency or availability, so I'll decide per operation: reservations go
through a majority and fail closed, while browsing reads the nearest replica and
can be slightly stale."

**Then name the cost you are accepting:** the linearizable path pays a
cross-region round trip on every request and refuses on the minority side; the
weak path can show stale data, so nothing irreversible may depend on it.

**Expect these follow-ups:**

- Is that system CP or AP? (Answer per operation, and say what happens to the
  minority side.)
- There is no partition. Why is the write still slow? (PACELC: latency against
  consistency.)
- A user saves and then sees the old value. What is missing, and what is the
  cheapest fix?
- Both sides accepted writes during the partition. How do you reconcile them,
  and what can be lost?
- How is the C in CAP different from the C in ACID?

## Self-check

<details>
<summary>A team calls its database "CA" because it runs in one datacenter. What is wrong with that?</summary>

"CA" is not a behavior; it is an assumption that partitions will not happen.
They are less likely inside a datacenter, not impossible. When one occurs, each
replica that cannot reach the others still has to refuse or answer alone, so the
system turns out to favor consistency or availability after all — and the team
should know which before it happens.

</details>

<details>
<summary>No partition has occurred all year, yet the store still serves stale reads. Does CAP explain that?</summary>

No. CAP only constrains a system while messages are being lost. Stale reads in
normal operation come from the other trade-off: answering from a nearby replica
before it has caught up is faster than waiting for the replicas to agree. PACELC
names it — else, latency or consistency.

</details>

<details>
<summary>A replica on the minority side holds a value. No write can reach it, so why may it not serve a linearizable read?</summary>

Because it cannot tell whether the other side has accepted a newer write. From
where it sits, that case and the case where nothing was written look identical.
If a newer write completed over there, returning the local value would be a read
that started after a write finished and missed it. Refusing is the only safe
move.

</details>

<details>
<summary>A user changes their display name, reloads and sees the old name, reloads again and sees the new one, then reloads once more and sees the old one. Which guarantees are missing, and does the fix require linearizability?</summary>

The first reload violates read-your-writes; the last violates monotonic reads.
Neither needs linearizability. Both are session guarantees: keep the user on one
replica, or have the session carry the version it last wrote or saw and read
only from replicas that have reached it.

</details>

## Related

- [Replication](./replication.md) — how copies are kept in step, quorums, and
  failover: the mechanics behind every guarantee here.
- [Transactions](./transactions.md) — isolation levels and the other "C":
  guarantees across several objects rather than across several copies.
- [Sharding](./sharding.md) — how data is split, which decides how much of it
  one partition can touch.
- [Caching](./caching.md) — a cache is a deliberately stale copy, and raises the
  same questions about what a reader may see.
- [Timeouts, Retries, and Jitter](../reliability/timeouts-and-retries.md) —
  where a slow link becomes a partition decision.
- [Numbers to Know](./numbers-to-know.md) — the round-trip times that set the
  price of a linearizable operation.
- [Serializability](../concurrency-and-transactions/serializability.md) — the
  transaction-level guarantee, and how strict serializability relates to
  linearizability.
- [Consensus and Raft](../distributed-coordination/consensus-and-raft.md) — how
  a majority agrees on one order, which is what a linearizable operation waits
  for.

## Sources

[^brewer-keynote]:
    Brewer. "Towards Robust Distributed Systems." Keynote, ACM Symposium on
    Principles of Distributed Computing (PODC), 2000.
    <https://people.eecs.berkeley.edu/~brewer/cs262b-2004/PODC-keynote.pdf>

[^gilbert-lynch]:
    Gilbert, Lynch. "Brewer's Conjecture and the Feasibility of Consistent,
    Available, Partition-Tolerant Web Services." ACM SIGACT News 33(2), 2002.
    <https://www.comp.nus.edu.sg/~gilbert/pubs/BrewersConjecture-SigAct.pdf>

[^brewer-2012]:
    Brewer. "CAP Twelve Years Later: How the 'Rules' Have Changed." IEEE
    Computer 45(2), 2012.
    <https://www.infoq.com/articles/cap-twelve-years-later-how-the-rules-have-changed/>

[^brewer-spanner]:
    Brewer. "Spanner, TrueTime and the CAP Theorem." Google, 2017.
    <https://static.googleusercontent.com/media/research.google.com/en//pubs/archive/45855.pdf>

[^abadi]:
    Abadi. "Consistency Tradeoffs in Modern Distributed Database System Design:
    CAP is Only Part of the Story." IEEE Computer 45(2), 2012.
    <https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf>

[^herlihy-wing]:
    Herlihy, Wing. "Linearizability: A Correctness Condition for Concurrent
    Objects." ACM Transactions on Programming Languages and Systems 12(3), 1990.
    <https://cs.brown.edu/~mph/HerlihyW90/p463-herlihy.pdf>

[^terry]:
    Terry, Demers, Petersen, Spreitzer, Theimer, Welch. "Session Guarantees for
    Weakly Consistent Replicated Data." International Conference on Parallel and
    Distributed Information Systems (PDIS), 1994.
    <https://doi.org/10.1109/PDIS.1994.331722>

[^vogels]:
    Vogels. "Eventually Consistent — Revisited." All Things Distributed, 2008;
    also in Communications of the ACM 52(1), 2009.
    <https://www.allthingsdistributed.com/2008/12/eventually_consistent.html>

[^hat]:
    Bailis, Davidson, Fekete, Ghodsi, Hellerstein, Stoica. "Highly Available
    Transactions: Virtues and Limitations (Extended Version)." Proceedings of
    the VLDB Endowment 7(3), 2013. <https://arxiv.org/abs/1302.0309>

[^cac]:
    Mahajan, Alvisi, Dahlin. "Consistency, Availability, and Convergence."
    Technical Report UTCS TR-11-22, The University of Texas at Austin, 2011.
    <https://www.cs.utexas.edu/users/dahlin/papers/cac-tr.pdf>

[^cops]:
    Lloyd, Freedman, Kaminsky, Andersen. "Don't Settle for Eventual: Scalable
    Causal Consistency for Wide-Area Storage with COPS." SOSP 2011.
    <https://www.cs.cmu.edu/~dga/papers/cops-sosp2011.pdf>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^cassandra]:
    Apache Cassandra. "Dynamo" (architecture documentation).
    <https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html>

[^dynamodb]:
    Amazon Web Services. "DynamoDB read consistency." Amazon DynamoDB Developer
    Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html>

[^etcd]:
    etcd. "etcd API guarantees." etcd v3.5 documentation.
    <https://etcd.io/docs/v3.5/learning/api_guarantees/>

[^cosmos]:
    Microsoft. "Consistency level choices." Azure Cosmos DB documentation.
    <https://learn.microsoft.com/en-us/azure/cosmos-db/consistency-levels>
