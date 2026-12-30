---
title: CAP and Consistency
summary:
  What a replicated store can promise when the network fails or is slow, and how
  to choose a consistency model for each operation.
type: concept
status: reviewed
tags: [consistency, availability, replication, distributed-systems]
last-verified: 2026-12-30
aliases: [CAP theorem]
terms:
  PACELC: "#pacelc-the-trade-you-make-every-day"
  Linearizability: "#the-models-between-always-the-latest-and-eventually"
  Eventual consistency: "#the-models-between-always-the-latest-and-eventually"
  Causal consistency: "#the-models-between-always-the-latest-and-eventually"
  Monotonic reads: "#the-models-between-always-the-latest-and-eventually"
requires:
  - ./replication.md
---

# CAP and Consistency

## TL;DR

- **CAP, precisely:** when a partition separates replicas, a replica that cannot
  reach the others has two options. It must either refuse a request (lose
  availability) or answer from what it has (lose linearizability). No design
  escapes that.
- **"Pick two" misleads.** A partition is a fault, not an option to decline. The
  real choice is consistency or availability. It exists only while a partition
  lasts, and you make it per operation, not per system.
- **CAP is silent on the normal case.** There the trade is consistency against
  latency. You either wait for remote replicas or answer before they agree.
  PACELC names both halves.
- **Between "always the latest" and "eventually" sits a ladder.** Its rungs are
  causal consistency, read-your-writes and monotonic reads. They are often
  enough, and they cost far less than linearizability.
- **Choose per operation** by asking what a stale or conflicting answer would
  break. Pay for linearizability only where an invariant needs it.

## Why it matters

A store keeps copies of its data on several machines, so that losing one machine
loses neither the data nor the service. The copies stay in step by sending each
other messages. The network that carries those messages sometimes drops them or
delivers them late.

When that happens, a replica holding a request has two moves and no third. It
can answer from what it has, which may be out of date. Or it can refuse until it
hears from the others, and the user sees an error. In a ticket shop, that means
selling the last seat twice or selling nothing. Someone has to choose, and it
should be the designer rather than a database default.

You cannot wave this away as a corner case. The authors of Chubby, Google's lock
service, watched a sample of its clusters for a few weeks, 700 cluster-days in
all. They recorded nine outages of 30 seconds or more, six of them
network-related[^chubby].

To choose well, you need three things. You need what the CAP theorem actually
proves, what it leaves out, and the guarantees that lie between the two
extremes. [Replication](./replication.md) covers how replicas copy data and
count acknowledgments.

## How it works

### The theorem, stated precisely

In 2000 Eric Brewer conjectured that a shared-data system can have at most two
of three properties: consistency, availability, and tolerance to network
partitions[^brewer-keynote]. Gilbert and Lynch proved it two years later for the
simplest possible store, which holds one value that you can read and write. They
first gave each word a narrow meaning[^gilbert-lynch]:

- **Consistency** means _linearizability_ (the paper says _atomic_). There is
  one total order of all operations, and each operation looks as if it happened
  at a single instant. A read that begins after a write completes returns that
  write or a later one. The store behaves like one machine.
- **Availability** means every request received by a node that has not failed
  gets a response. That includes a node cut off from all the others. The proof
  sets no deadline for the response.
- **Partition tolerance** means the guarantees must hold even when the network
  loses any number of messages between nodes. A _partition_ is the case where
  every message between two groups of nodes is lost.

The theorem says that no algorithm can guarantee both availability and
linearizability in every execution when messages may be lost. The paper proves
it for a network without clocks and again for one where every node has a clock.
So timeouts do not rescue the combination[^gilbert-lynch].

### The proof in one execution

Split the nodes into two groups and lose every message between them. A client
writes on one side, and availability says the write must complete. A second
client then reads on the other side, and availability says the read must return.
That side received nothing, so the execution looks to it exactly like one in
which no write happened, and it returns the old value. The read began after the
write completed and did not see it, so the result is not
linearizable[^gilbert-lynch].

```mermaid
sequenceDiagram
    accTitle: The CAP proof as one execution
    accDescr: Every message between two replicas is lost. A write completes on one side, and a later read on the other side can only return the old value or never return.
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

_Figure: Replica 2 has two moves, and each gives up one property. It can answer
with the old value, or it can stay silent._

The next figure is the same execution, and this time you control it.

```figure
name: partition-choice
alt:
  Two replicas of one value joined by a network link, with one client on each
  side. Cutting the link and choosing a mode shows what happens to a request on
  the far side. It is refused or answered with a stale value. The figure also
  shows what happens when the link returns.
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
  - "**Favor consistency** makes replica 1 the primary, and a replica that
    cannot reach it refuses. **Favor availability** lets each replica answer
    alone."
  - "**The totals** count what each choice cost: requests refused, reads that
    returned an old value, and acknowledged writes thrown away."
  - "Try this in each mode: cut the link, press _A: write_, then _B: read_, then
    restore the link. Then favor availability, write on both sides while the
    link is cut, and watch what restoring it costs."
```

_Figure: With the link up, both modes behave the same. Cut it, and each mode
loses exactly one thing: answers, or their correctness._

Both replicas start at `v0`. Cut the link and let A write `v1`. If the figure
favors consistency, B's read is refused. If it favors availability, B reads
`v0`, although `v1` was already acknowledged. Stay in that mode, let B write
`v2`, and restore the link. Both replicas now hold `v2`, and `v1` is gone. The
stale reads end when the link returns, but the lost write does not come back.

The figure simplifies two things. First, it fixes which side keeps working,
whereas real systems usually let the side holding a majority of replicas
continue ([Replication](./replication.md)). Second, it settles a conflict by
[keeping the later write](../distributed-coordination/conflict-resolution.md#last-writer-wins),
as [Cassandra](../core-technologies/cassandra.md) does with
timestamps[^cassandra]. Dynamo can instead return both versions for the
application to merge[^dynamo].

### Why "pick two" misleads

The slogan suggests a menu of three equal items. Brewer himself later called the
"2 of 3" formulation misleading[^brewer-2012], for these reasons:

1. **A partition is a fault, not a feature to decline.** A "CA" design assumes
   partitions will not happen. When one does, the system still has to choose C
   or A[^brewer-2012]. So the choice is between two letters, not three.
2. **The choice exists only during a partition.** While every message arrives, a
   system can be both consistent and available. If it must also answer during a
   partition, its nodes need clocks to time out lost messages[^gilbert-lynch].
   So there is little reason to give up either[^brewer-2012].
3. **It is not one choice per system.** The decision can differ by subsystem, by
   operation, and even by the data or the user involved[^brewer-2012].
4. **Nobody is owed two, and none of the three is all-or-nothing.** Many systems
   deliver one property or none[^brewer-spanner], and each is a matter of
   degree[^brewer-2012].

"CP" and "AP" are therefore shorthand for what one operation does during a
partition, not a classification of databases. Spanner shows how little the
labels say. It chooses consistency during a partition, so it is technically CP.
Yet inside Google it runs at better than five nines, and its users treat it as
both consistent and available[^brewer-spanner].

### What CAP does not say

- **Nothing about the normal case.** The theorem restricts a system only while
  the network loses messages[^abadi], and that is the rarer trouble. Network
  faults, the category that holds partitions, were under 8% of Spanner's
  incidents inside Google[^brewer-spanner].
- **Nothing about latency.** In the proof a response may take arbitrarily
  long[^gilbert-lynch]. A real request has a
  [timeout](../reliability/timeouts-and-retries.md#timeouts). When it fires, the
  node must make what Brewer calls the _partition decision_. It can cancel the
  operation and lose availability, or proceed and risk inconsistency. In
  practice a partition is a time bound on communication[^brewer-2012].
- **Nothing about transactions.** The C in
  [ACID](./transactions.md#acid-letter-by-letter) means a transaction leaves the
  database satisfying its rules, such as unique keys. The C in CAP means the
  copies behave as a single copy[^brewer-2012].
  [Transactions](./transactions.md#isolation-levels) covers isolation levels.

### PACELC: the trade you make every day

Abadi's argument fills the gap. To survive a machine failure, a store must
replicate. Once it replicates, every update has to reach other replicas. The
client either waits for them, which costs latency, or does not, which lets
replicas disagree for a while. That trade is present at all times, while CAP's
applies only during a partition[^abadi].

A ticket shop has one replica in Europe and one in US East. A round trip takes
90 ms between them and 2 ms inside a region. In Europe, a sale that waits for
the other copy needs 90 ms or more. One that does not wait can return in 2 ms,
but for a moment US East still shows the seat as free. The network is healthy in
both cases.

Abadi calls his formulation _PACELC_. If there is a **P**artition, how does the
system trade **A**vailability against **C**onsistency? **E**lse, how does it
trade **L**atency against **C**onsistency[^abadi]?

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
real-time order[^herlihy-wing]. In plain terms, after any client sees a write
complete, no client anywhere reads an older value.

Ivo buys seat 14, and his screen says that it is sold. He phones Marta, and she
opens the seat map. A linearizable store cannot show her seat 14 as free. If she
had opened the map while Ivo's purchase was still running, either answer would
be allowed, because the two operations overlap.

Two neighbors are often confused with it:

- _Sequential consistency_ asks only that some single order explains every
  result and keeps each client's own operations in sequence. It need not match
  real time, so a read may miss a write that finished before the read
  began[^herlihy-wing]. Marta could still see seat 14 as free after the call.
- [Serializability](../concurrency-and-transactions/serializability.md) is about
  transactions that touch several objects. They must behave as if they ran one
  after another, in some order. Linearizability is the special case of _strict_
  serializability in which each transaction is one operation on one
  object[^herlihy-wing]. See
  [Serializability](../concurrency-and-transactions/serializability.md#serializable-strictly-serializable-linearizable).

**Causal consistency.** Suppose one operation
[could have influenced](../distributed-coordination/time-and-clocks.md#happens-before)
another, because the same client did both in sequence or because the second read
what the first wrote. A chain of such links counts too. Then every replica shows
them in that order. Operations with no such link may appear in different orders
on different replicas[^cops]. For example, a reply is never visible before the
message it answers, but two unrelated messages may arrive in either order.

**Session guarantees.** These are promises to one client about its own sequence
of requests, a _session_[^terry]. Under
[Read-your-writes](../data-and-storage/read-scaling.md#reading-your-own-writes),
the session's reads reflect its own earlier writes. Under _Monotonic reads_,
after the session sees some state, it never sees an older one. Two more
constrain the order in which a session's writes spread[^terry]. Without the
first two, a user saves a profile and reloads into the old one, or refreshes a
feed and watches a post vanish. None of the four says when another client sees
the new profile.

**Eventual consistency.** If no new updates arrive, all reads eventually return
the last written value[^vogels]. It says nothing about what a read returns
before then. That period is the _inconsistency window_. If nothing fails, its
maximum length depends on network delay, load, and the number of
replicas[^vogels].

What matters for a design is which of these survive a partition without refusing
anyone:

| Model            | The client can rely on                | A replica cut off from the rest can still provide it?         |
| ---------------- | ------------------------------------- | ------------------------------------------------------------- |
| Linearizable     | Every read sees every completed write | No[^hat], and this is CAP                                     |
| Causal           | Dependent operations appear in order  | Only for clients that stay with the same replica[^hat]        |
| Read-your-writes | Its own writes                        | Only for clients that stay with the same replica[^hat]        |
| Monotonic reads  | Never going back in time              | Yes, if replicas show only writes that all of them have[^hat] |
| Eventual         | Replicas converge once writes stop    | Yes[^hat]                                                     |

Causal consistency is close to the ceiling. Mahajan, Alvisi, and Dahlin prove a
limit for systems that stay always available and converge. No such system can
provide a model stronger than a real-time variant of causal consistency[^cac].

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

_Figure: Take the first branch that applies. Many operations fall through to the
bottom two._

Many stores let each request make this choice, and [In practice](#in-practice)
lists how.

## Trade-offs

Neither side is free. What changes is who pays, and when.

| Cost               | Favoring consistency (linearizable)                               | Favoring availability (weaker models)                  |
| ------------------ | ----------------------------------------------------------------- | ------------------------------------------------------ |
| Latency, every day | Each operation waits for replicas elsewhere                       | The nearest replica answers                            |
| During a partition | The side without a majority refuses                               | Every side answers, and some answers are stale         |
| After a partition  | The cut-off side catches up, with nothing to repair               | You must merge conflicting writes, or drop one         |
| Burden on the team | Invariants tend to hold without anyone listing them[^brewer-2012] | The team must know its invariants and write the repair |

Pay for the first column when the damage cannot be undone, as when two people
hold tickets for one seat. Choose the second when a wrong answer corrects
itself, as a seat map does when its replica catches up.

The latency cost is concrete. Take a
[multi-region](../reliability/multi-region.md) Cosmos DB account with strong
consistency. At the 99th percentile, its documented write latency is twice the
round-trip time between its two farthest regions. Add 10 ms to that. By default,
Cosmos DB also blocks strong consistency for regions more than 5,000 miles
apart[^cosmos]. etcd notes that linearizable requests must pass through
[consensus](../distributed-coordination/consensus-and-raft.md), and offers the
stale read to avoid that[^etcd]. [DynamoDB](../core-technologies/dynamodb.md)
charges twice as much for a strongly consistent read as for an eventually
consistent one[^dynamodb]. Abadi cites studies in which as little as 100 ms of
added latency can sharply lower the chance that a customer keeps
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
  harder than it sounds, because addition commutes, but addition with a balance
  check does not[^brewer-2012].

## Failure modes

- **A slow network read as a partition.** A tight timeout puts a system into its
  partition behavior when the network is merely slow[^brewer-2012]. A
  consistency-favoring store then refuses requests it could have served.
- **A session that changes replica.** Read-your-writes and monotonic reads are
  easy while a client keeps talking to one replica. They break when a
  [failover](../distributed-coordination/failover.md) or a load balancer moves
  it[^vogels]. The user's own write then looks lost, though the data is fine.
- **Lost and resurrected writes.** After a partition, "last write wins" silently
  discards a write that the store acknowledged. Merging instead keeps both
  sides, but Dynamo's shopping cart shows the price, which is that deleted items
  can come back[^dynamo].
- **A label that promises more than it delivers.** Abadi notes that Dynamo-style
  stores do not reach linearizability even with overlapping read and write
  quorums[^abadi]. DynamoDB's strongly consistent reads do not exist for global
  secondary indexes[^dynamodb]. Check the guarantee per access path.
- **An acknowledged write undone by failover.** Abadi describes how MongoDB, as
  of 2012, handled an isolated primary. When the other nodes elected a new one,
  MongoDB set aside the writes that the old primary had accepted but not yet
  replicated[^abadi]. A system can lose consistency without anyone having chosen
  availability.

## In practice

- Amazon built **Dynamo** to be always writeable. Its shopping cart must accept
  changes during network and server failures. So the store gives up consistency
  in those failures and lets the application merge divergent carts[^dynamo].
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
  master copy and closer, possibly stale replicas. After a user updates their
  page, that user's reads go to the master for 20 seconds, then return to the
  nearby copy[^brewer-2012].

## Worked example

**The situation.** A ticket seller keeps its seat data in three regions: Europe,
US East, and Asia. Each region has one replica. A round trip takes 90 ms between
Europe and US East, and 160 ms between Europe and Asia. It takes 220 ms between
US East and Asia, and 2 ms inside a region. These are the givens of the
exercise, not measurements of a real system. Your job is to decide what each
operation promises, what that costs, and what happens when a region is cut off.

**Step 1 — Sort the operations by what a wrong answer breaks.**

| Operation                      | What must never happen                      | Model            |
| ------------------------------ | ------------------------------------------- | ---------------- |
| Reserve a seat                 | The same seat sold twice                    | Linearizable     |
| Show "my tickets" after buying | The buyer not seeing the ticket just bought | Read-your-writes |
| Show the questions on an event | An answer shown without its question        | Causal           |
| Browse the seat map            | Nothing, though a taken seat may look free  | Eventual         |

**Step 2 — Price the linearizable operation.** A reservation goes to one leader
replica. It returns after a majority has it, which means the leader and one
other replica ([Replication](./replication.md) explains why a majority). So it
costs the local hop, the round trip to the leader, and the leader's round trip
to its nearest follower. Put the leader in Europe. A client in Europe then waits
2 + 0 + 90 = 92 ms. A client in US East waits 2 + 90 + 90 = 182 ms. A client in
Asia waits 2 + 160 + 90 = 252 ms.

```chart
type: bar
title: Latency of one linearizable reservation
subtitle: By client region, for each leader placement. A local read takes 2 ms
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
  `scripts/experiments/cap-and-consistency.ts`.
```

_Figure: The leader belongs in Europe, because its worst case, 252 ms, is the
lowest of the three placements._

Even well placed, a reservation costs between 46 and 126 times a 2 ms local
read. That is the consistency-against-latency half of PACELC, and it is why only
the reservation pays it.

**Step 3 — Give the other operations weaker guarantees.**

- _Browsing_ reads the local replica: 2 ms, eventually consistent. A stale map
  is harmless because the reservation is the gate.
- _My tickets_ needs read-your-writes. The reservation's response carries the
  version it committed at, and the session sends that version with its reads.
  The local replica answers after it applies that version. Otherwise the read
  goes to the leader's replica, which costs a client in Asia 2 + 160 = 162 ms.
- _Questions and answers_ need causal order. Each answer names the question it
  depends on, and a replica shows an answer only once it holds the question.
  Reads stay local: 2 ms.

**Step 4 — Check a partition.** Cut a region off and see who is refused, and who
merely slows down.

```figure
name: region-latency
alt:
  Three regions joined by links labeled with round-trip times of 90, 160, and
  220 milliseconds. You choose the leader's region and cut one region off. For a
  client in each region, the figure shows the latency of a linearizable
  operation or its refusal, beside a 2 millisecond local read.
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

With Asia cut off, the system refuses reservations from Asia. Europe and US East
stay at 92 and 182 ms, because the leader was already waiting for US East. Asia
still browses in 2 ms, from a seat map frozen at the cut. That is safe, because
a reservation attempted there fails instead of selling a seat twice.

Cut off US East instead and nobody in Europe or Asia is refused. However, the
leader must now wait for Asia. So Europe goes from 92 to 162 ms, and Asia from
252 to 322 ms. Cut off Europe, and the other two must first elect a new leader.
After that a reservation costs 222 ms from the new leader's region and 442 ms
from the other.

"My tickets" has a corner of its own. A purchase from Asia that committed just
before the cut may never have reached the Asia replica. Neither the local
replica nor the leader can answer that buyer's read, so read-your-writes becomes
a refusal too. It holds only while the client can reach a copy that has its
writes[^hat].

**Step 5 — Name what this did not solve.**

- Asia cannot sell tickets during the partition. To keep it selling, you have to
  bound the risk instead. For example, you could give each region its own block
  of seats to sell, which is a different design with its own failure modes.
- Reserving a seat and charging for it touch more than one record.
  [Transactions](./transactions.md) keeps them together.
- Electing a new leader takes time, and the store serves nothing linearizable
  meanwhile. [Replication](./replication.md) covers that.

**The result.** One store gives four guarantees. Reservations are linearizable
through a leader in Europe at 92 to 252 ms, and a cut-off region refuses them.
Browsing, the questions, and most "my tickets" reads stay at 2 ms and keep
working.

## In an interview

**Bring it up when** the design replicates data across machines or regions and
the interviewer asks what happens when a replica is unreachable. Bring it up
also when you choose a database and need to justify its consistency settings.

**Say it in one breath:** "During a partition each operation has to pick
consistency or availability, so I'll decide per operation. Reservations go
through a majority and fail closed. Browsing reads the nearest replica and can
be slightly stale."

**Then name the cost you are accepting.** The linearizable path pays a
cross-region round trip on every request and refuses on the minority side. The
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

"CA" is not a behavior. It is an assumption that partitions will not happen.
They are less likely inside a datacenter, not impossible. When one occurs, each
replica that cannot reach the others still has to refuse or answer alone. So the
system turns out to favor consistency or availability after all, and the team
should know which before it happens.

</details>

<details>
<summary>No partition has occurred all year, yet the store still serves stale reads. Does CAP explain that?</summary>

No. CAP only constrains a system while the network loses messages. Stale reads
in normal operation come from the other trade-off. A nearby replica that is not
yet up to date answers faster than a system that waits for the replicas to
agree. PACELC names this half: else, latency or consistency.

</details>

<details>
<summary>A replica on the minority side holds a value. No write can reach it, so why may it not serve a linearizable read?</summary>

Because it cannot tell whether the other side has accepted a newer write. From
where it sits, that case and the case where nothing was written look identical.
If a newer write completed over there, the local value would answer a read that
started after that write finished. The read would then miss it. Refusing is the
only safe move.

</details>

<details>
<summary>A user changes their display name. One reload shows the old name, the next shows the new one, and the next shows the old one again. Which guarantees are missing, and does the fix require linearizability?</summary>

The first reload violates read-your-writes. The last violates it again, and
violates monotonic reads too. Neither needs linearizability. Both are session
guarantees. You can keep the user on one replica, for writes as well as reads.
Alternatively, have the session carry the version it last wrote or saw, and read
only from replicas that have reached it.

</details>

## Related

- [Replication](./replication.md) — how copies stay in step, plus quorums and
  failover, which are the mechanics behind every guarantee here.
- [Transactions](./transactions.md) — isolation levels and the other "C", which
  is about guarantees across several objects rather than across several copies.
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

[^chubby]:
    Burrows. "The Chubby lock service for loosely-coupled distributed systems."
    OSDI, 2006. <https://research.google.com/archive/chubby-osdi06.pdf>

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
    <https://cs.brown.edu/people/mph/HerlihyW90/p463-herlihy.pdf>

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
    <https://www.cs.utexas.edu/~dahlin/papers/cac-tr.pdf>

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
    etcd. "etcd API guarantees." etcd v3.7 documentation.
    <https://etcd.io/docs/v3.7/learning/api_guarantees/>

[^cosmos]:
    Microsoft. "Consistency level choices." Azure Cosmos DB documentation.
    <https://learn.microsoft.com/en-us/azure/cosmos-db/consistency-levels>
