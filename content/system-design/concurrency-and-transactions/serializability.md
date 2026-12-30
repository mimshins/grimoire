---
title: Serializability
summary:
  The guarantee that concurrent transactions leave the same result as running
  them one at a time in some order. You can test for it, and engines pay to
  provide it.
type: concept
status: reviewed
tags: [transactions, isolation, concurrency, databases]
last-verified: 2026-12-30
aliases: [serializable isolation]
terms:
  Conflict serializability: "#conflicts-and-the-precedence-graph"
  Precedence graph: "#conflicts-and-the-precedence-graph"
  Serial execution: "#serial-execution"
  Serializable snapshot isolation: "#serializable-snapshot-isolation"
  Strict serializability: "#serializable-strictly-serializable-linearizable"
requires:
  - ../core-concepts/transactions.md
---

# Serializability

## TL;DR

- An execution is _serializable_ when its result equals that of running the same
  transactions one at a time, in some order. Which order is not promised.
- At this level, code that is correct alone is also correct under concurrency.
  There is no list of anomalies to check and no interleavings to reason about.
- The test: for every pair of conflicting operations, draw an edge between the
  two transactions in the order they ran. No cycle means serializable.
- Engines get there by running one transaction at a time, by locking (waits,
  deadlocks), or by snapshots plus aborts (retries). Most default to less.
- It promises nothing about real time, so a serializable read can be stale. It
  also promises nothing across two databases.

## Why it matters

Two deploy jobs run at once. One drains gateway X after it checks that gateway Y
is serving. The other drains Y after it checks X. Each job is correct alone, and
together they leave nothing serving.

Below serializable, isolation is a list of
[anomalies](../core-concepts/transactions.md#anomalies) that each
[level](../core-concepts/transactions.md#isolation-levels) lets through. The
application has to prove that none of them breaks a rule. That proof is about
pairs: you must check every transaction against every transaction it might
overlap with[^ports]. A codebase with 40 kinds of transaction has 40 × 41 / 2 =
820 pairs to examine, counting a kind overlapping with itself. A missed pair
does not fail loudly: the anomaly shows up as wrong data, found much later and
hard to reproduce[^ports].

Serializability replaces that analysis with one question per transaction: is it
correct when it runs alone? If it is, it is correct in any mix of serializable
transactions, whatever the others do[^pg-iso]. Concurrency-control theory takes
it as the definition of a correct concurrent execution[^papadimitriou].

## How it works

### Schedules and serial order

Reduce each transaction to its reads and writes of named items: `r1(x)` is
transaction T1 reading item x, `w2(y)` is T2 writing y. A _schedule_ (the
literature also says _history_) is one interleaving of several transactions'
operations that keeps each transaction's own operations in their
order[^bhg-theory]. A schedule is _serial_ when the transactions do not
interleave at all. It is _serializable_ when it is equivalent to some serial
schedule of the same transactions[^bhg-theory].

Two details hide in that sentence. "Some" means any of the _n_! serial orders of
_n_ transactions will do. If the application needs a particular one, it has to
enforce it itself. And only committed transactions count: an aborted transaction
is not part of the schedule you judge[^bhg-theory].

### Conflicts and the precedence graph

"Equivalent" needs a test. Two operations _conflict_ when they come from
different transactions, touch the same item, and at least one is a write.
Swapping two neighboring operations that do not conflict changes nothing,
because no read returns a different value. Swapping two that conflict can change
the result[^bhg-theory]. So two schedules are equivalent when they order every
conflicting pair the same way. A schedule is _conflict-serializable_ if such
harmless swaps can rearrange it into a serial one[^papadimitriou][^bhg-theory].

The _precedence graph_ (or _serialization graph_) makes that checkable. Each
transaction is a node. There is an edge Ti → Tj when an operation of Ti comes
before a conflicting operation of Tj. That means Ti must precede Tj in any
equivalent serial order. The schedule is conflict-serializable exactly when the
graph has no cycle, and any order that follows the arrows is an equivalent
serial order[^bhg-theory].

```figure
name: precedence-graph
alt:
  A schedule of six reads and writes by two or three transactions, as a table
  with time running downward, beside its precedence graph. Each edge is listed
  with the operations that cause it. A verdict names the serial order or cycle.
schedule: interleaved
guide:
  - "**The table is the schedule.** Time runs downward, and each operation
    sits in its transaction's column. `r(x)` reads item x, and `w(y)` writes y."
  - "**The rows marked ▸** are the pair the slider selects. The swap button is
    disabled when both belong to one transaction, whose own order is fixed."
  - "**An arrow from T1 to T2** means an operation of T1 ran before a
    conflicting operation of T2. The list names one such pair for each arrow."
  - "**Thick arrows and filled squares** are the edges of a cycle."
  - "Swap steps 3 and 4 of the interleaved schedule. An edge turns around and
    the schedule stays serializable, in another order. Then select steps 5
    and 6 and swap them, and a cycle appears."
```

_Figure: A schedule is serializable when its conflicts never point both ways.
One swap of two conflicting neighbors is enough to close a cycle._

In the opening schedule, `w1(x)` runs before `r3(x)`, so T1 must come before T3.
`r2(y)` runs before `w3(y)`, so T2 must come before T3 as well. T1 and T2 touch
no common item, and no arrow joins them. So two serial orders explain this
schedule: T1, T2, T3 and T2, T1, T3. After the first swap in the guide, only T2,
T3, T1 is left.

The test is deliberately stricter than the definition. Some schedules are
equivalent to a serial one without being conflict-serializable. However,
recognizing all of them is NP-complete[^papadimitriou], so engines enforce the
conflict version[^bhg-theory]. Real data adds one complication. A query reads
every row that matches a condition, so it conflicts with the insert of a row
that does not exist yet. This is the
[phantom](../core-concepts/transactions.md#anomalies). So an engine has to lock
or track conditions, not only rows[^bhg-locking].

### Serial execution

The first way to get a serializable schedule is to produce only serial ones: run
each transaction to completion on one thread. It is practical when a transaction
is short and never waits. That means the data is in memory, with no disk read or
user pause inside the transaction. The client also sends the whole transaction
as one stored procedure. Stonebraker and his co-authors argued that this
describes most transaction processing. The heaviest TPC-C transaction does under
a millisecond of useful work in memory[^stonebraker].

At 1 ms each, one thread finishes at most 1,000 transactions a second, and one
100 ms transaction holds up a hundred others. Their H-Store uses more cores by
giving each partition of the data its own thread. A transaction that spans
partitions needs coordination again[^stonebraker].

### Two-phase locking

The second way is to make conflicting operations wait, with
[two-phase locking](./locks-and-deadlocks.md#two-phase-locking). The later of
two conflicting operations waits, so an edge can only point from the transaction
that got there first. A cycle in the making becomes a deadlock, and the engine
aborts one transaction[^bhg-locking]. In the gateway case, both jobs hold shared
locks on both rows. Each then waits to write a row that the other has read. One
job is aborted, and the other drains its gateway.

### Serializable snapshot isolation

The third way lets everything run and aborts when it must. PostgreSQL's
serializable level runs each transaction on a snapshot, exactly as its
repeatable read level does, and adds monitoring that introduces no
blocking[^pg-iso]. The technique is _serializable snapshot isolation_ (SSI).

It watches one kind of edge. Suppose T1 reads a row and a concurrent T2 writes a
newer version of it. T1 saw the world before T2 and must precede it in any
serial order, whichever commits first. This is a _read-write dependency_ T1 →
T2. Every cycle that snapshot isolation allows contains two of these in a row,
T1 → T2 → T3, where T3 may be T1 again. The two jobs are that short case. Each
reads a row of which the other writes a newer version, so the edges run T1 → T2
→ T1.

So SSI does not search for cycles. It aborts a transaction when it finds that
_dangerous structure_. That is cheaper, and it sometimes aborts a transaction
that would have been harmless[^ports]. As at repeatable read, a transaction also
fails when it writes a row that a concurrent transaction changed and
committed[^pg-iso].

PostgreSQL remembers what each transaction read with
[predicate locks](./locks-and-deadlocks.md#predicate-locks-and-phantoms). They
block nothing. PostgreSQL often has to keep them after the commit, until
overlapping read-write transactions finish[^pg-iso]. A read-only transaction
declared `DEFERRABLE` waits for a snapshot that cannot be part of an anomaly,
then runs with no tracking and no risk of abort[^pg-iso][^ports].

### Serializable, strictly serializable, linearizable

Serializability orders transactions without looking at a clock.

| Guarantee                                                                                                   | About                                  | The order must respect real time?                                       |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------- |
| Serializable                                                                                                | Transactions over many items           | No — any serial order will do                                           |
| Strictly serializable                                                                                       | Transactions over many items           | Yes — if T1 finished before T2 began, T1 comes first[^herlihy-wing]     |
| [Linearizable](../core-concepts/cap-and-consistency.md#the-models-between-always-the-latest-and-eventually) | One operation on one object, no groups | Yes — it is strict serializability for that special case[^herlihy-wing] |

```mermaid
sequenceDiagram
    accTitle: A serializable execution that is not strictly serializable
    accDescr: Client A commits a write. Afterwards client B starts a transaction, reads from an older snapshot, and does not see the write. The serial order T2 then T1 explains the result, but contradicts real time.
    participant A as Client A
    participant D as Database
    participant B as Client B
    A->>D: T1 writes x = 1, commits
    D-->>A: committed
    B->>D: T2 reads x
    D-->>B: x = 0, from an older snapshot
    Note over D: Serial order T2, T1 explains it
```

_Figure: Serializable and stale. The only serial order that explains the read
puts T2 before a transaction that had already finished._

A can phone B and say that x is 1, and B still reads 0. A strictly serializable
database must return 1, because T1 finished before T2 began.

Papadimitriou noted in 1979 that such schedules exist and defined the strict
class to exclude them[^papadimitriou]. Two-phase locking gives the strict
guarantee, but multiversion timestamp schemes do not[^herlihy-wing].

One more limit: neither serializability nor its strict form is a _local_
property[^herlihy-wing]. Two databases that are each serializable do not add up
to a serializable whole, because each may choose a different order. If one puts
T1 before T2 and the other puts T2 before T1, no single order fits both. A
transaction that spans both needs a
[distributed transaction](./distributed-transactions.md) protocol on top.

## Trade-offs

The three mechanisms charge for a conflict in different currencies. Serial
execution charges in queueing, locking in waits and deadlocks, and SSI in
aborts.

Ports and Grittner measured the last two against plain snapshot isolation in
PostgreSQL 9.1 on the RUBiS auction benchmark. The setup was 85% read-only
transactions, a 6 GB database, and one quad-core server with a single hard
disk[^ports].

| Concurrency control      | Throughput (requests/s) | Serialization failures |
| ------------------------ | ----------------------- | ---------------------- |
| Snapshot isolation       | 435                     | 0.004%                 |
| SSI                      | 422                     | 0.03%                  |
| Strict two-phase locking | 208                     | 0.76%                  |

Locking cut throughput by more than half, because that workload's reads and
writes keep meeting. SSI cost 3%. The numbers belong to that workload and that
2012 hardware, so what carries over is the shape.

Choose serial execution when the data fits in memory, every transaction is
short, and one thread can carry the load. Choose SSI when reads dominate and
conflicts are rare. Choose locking when conflicts are common and a wait costs
less than a rerun.

**Why it is rarely the default.** In a 2013 survey of 18 databases, three were
serializable by default and eight did not offer it at all. The authors put this
down to its cost in concurrency and in aborts[^hat]. PostgreSQL defaults to read
committed[^pg-iso]. The alternative is a weaker level plus
[hand-placed locks](../core-concepts/transactions.md#trade-offs).

**What it asks of the application.** A serialization failure is a normal answer:
run the transaction again from the top. PostgreSQL will not do it for you,
because the logic that chose the statements has to run again too[^pg-retry].

## Failure modes

The first two come with an error that your code can see. The last two let wrong
data through without one.

- **Retries that do not converge.** Under heavy contention a transaction can
  need many attempts[^pg-retry]. Keep transactions short, declare read-only ones
  as such[^pg-iso], and cap the attempts.
- **Acting on what an aborted attempt read.** Until a serializable transaction
  commits, what it read may belong to no serial order, so PostgreSQL says not to
  rely on it[^pg-iso]. Side effects wait for the commit.
- **One transaction at a weaker level.** The guarantee covers the transactions
  that run at serializable. PostgreSQL's tracking ignores a writer at a weaker
  level[^ports], so one legacy code path reopens the anomalies.
- **The check and the write in separate transactions.** Serializability orders
  whole transactions. If the read that justifies a write committed earlier on
  its own, nothing connects them.

## In practice

- **PostgreSQL** has implemented serializable as SSI since 9.1, the first
  production release of the technique. Before that, a request for `SERIALIZABLE`
  got snapshot isolation, as it still did in Oracle in 2012[^ports].
- **Spanner** uses two-phase locking for read-write transactions. It delays each
  commit until its timestamp has certainly passed, so that its serial order
  matches real time across datacenters[^spanner].
- **CockroachDB** provides serializable transactions and no stale reads. It can
  still order two transactions against the clock when their data does not
  overlap, which is a _causal reverse_. So it does not claim strict
  serializability[^crdb].

## Worked example

**The situation.** A deploy tool keeps the state of two API gateways, X and Y,
in one table of a PostgreSQL-style database at read committed. The rule is that
at least one gateway is serving. `drain(g)` is one transaction. It reads both
rows. If the other gateway is serving, it marks `g` drained. A status page reads
both rows 300 times a second. A nightly audit query runs for 2 seconds, and
every other transaction takes about 1 ms. These are givens of the exercise, not
a real system. Two jobs once drained X and Y at the same instant, and your task
is to make that impossible.

**Step 1 — Write the schedule.** Call the rows x and y. `drain(X)` is T1 =
`r1(x) r1(y) w1(x)` and `drain(Y)` is T2 = `r2(x) r2(y) w2(y)`. The outage was
the schedule `r1(x) r1(y) r2(x) r2(y) w1(x) w2(y)`.

**Step 2 — Draw the graph.** `r2(x)` comes before `w1(x)`: edge T2 → T1. `r1(y)`
comes before `w2(y)`: edge T1 → T2. That is a cycle. In either serial order the
second drain would have read one drained gateway and refused.

```figure
name: precedence-graph
alt:
  The outage schedule as six steps beside its precedence graph, which has an
  edge from T1 to T2 and one from T2 to T1. The verdict is not serializable.
schedule: write-skew
guide:
  - "**T1 is drain(X) and T2 is drain(Y).** The thick arrows are the cycle:
    each transaction read a row before the other wrote it."
  - "Swap steps to find an order with no cycle, and note what it has to do."
```

_Figure: The outage was a write skew. A lock on only the row that each drain
writes would not have stopped it, because the two rows are different._

**Step 3 — Count the exposure.** Two three-step transactions can take turns in
6! / (3! × 3!) = 20 orders. An enumeration finds a cycle in 15 of them. The
other 5 are equivalent to a serial order: 1 to T1 then T2, 4 to T2 then T1.

**Step 4 — Choose the mechanism.** The enumeration also runs every order through
a model of each engine, and it adds a status read beside one drain (10 orders):

| Mechanism                | Two drains, 20 orders           | Drain and status read, 10 orders   |
| ------------------------ | ------------------------------- | ---------------------------------- |
| Strict two-phase locking | 5 untouched, 15 deadlock        | 7 untouched, 3 make the drain wait |
| SSI                      | 2 untouched, 18 abort one drain | 10 untouched                       |

Serial execution is correct, and the load fits one thread: 300 reads × 1 ms is
0.3 seconds of work per second. But the 2-second audit would queue 2 × 300 = 600
status reads, and every drain, behind it. Locking turns every unsafe order into
a deadlock. Its readers also block writers, so the audit's read locks would hold
up a drain for up to 2 seconds. SSI never makes a reader wait. It aborts in 18
orders rather than 15 because drains read from snapshots. A drain that starts
before the other commits still sees two serving gateways. Drains are rare and
reads dominate, so the choice is SSI, for every transaction that touches the
table.

**Step 5 — Check the failure.** The losing drain receives SQLSTATE
`40001`[^pg-retry] and the tool runs it again from the top. It now starts after
the winner committed, reads one serving gateway, and refuses. PostgreSQL picks
its victim so that an immediate retry does not fail the same way[^ports].

**Step 6 — Name what it did not solve.** The load balancer is another system.
You tell it after the commit, in a step that must be safe to repeat. Also,
serializability lets an older snapshot answer the status page. So nothing should
decide from what the page shows.

**The result.** With one isolation level and one retry loop, no order leaves
both gateways drained. Status reads never wait, and an overlap costs one retry.

## In an interview

**Bring it up when** a rule spans several rows or tables and concurrent requests
could each pass its check. Such rules include a limit, a balance across
accounts, and "at least one of".

**Say it in one breath:** "I'd run these transactions at serializable, so the
database guarantees the outcome matches some one-at-a-time order. I'd wrap them
in a retry loop for serialization failures. The cost is aborts under contention,
and it promises nothing about real-time order or other databases."

**Expect these follow-ups:**

- How does the engine do it, with locks or with snapshots and aborts? Which
  would you want for a read-heavy workload?
- What does your code do when the commit fails with a serialization error?
- A user saves and the next page load misses the save. Is that allowed?
- The rule spans two services with their own databases. Now what?

## Self-check

<details>
<summary>A precedence graph has the edges T1 → T2, T2 → T3, and T1 → T3. Is the schedule serializable? What changes if T3 → T1 is added?</summary>

Yes. The graph has no cycle, and the only order that follows every arrow is T1,
T2, T3. Adding T3 → T1 closes a cycle: no serial order can put T1 before T3 and
T3 before T1.

</details>

<details>
<summary>Two-phase locking and SSI both abort transactions. Why does SSI do better on a workload that is mostly reads?</summary>

Under locking, readers and writers of the same row wait for each other, so long
reads and frequent writes stall. SSI readers work from a snapshot and block
nobody. Two writers of one row still conflict. Any other abort needs two
read-write dependencies in a row, and a lone reader beside a lone writer never
forms them.

</details>

<details>
<summary>A user saves a setting on a serializable database, and the next request does not see it. Is the database violating serializability?</summary>

No. Serializability only requires that some serial order explains the results,
and "the read, then the save" does. Ruling this out takes strict
serializability, which adds that a transaction that finished before another
began must come first.

</details>

<details>
<summary>Two services each use a serializable database. A transfer debits one and credits the other. Is the transfer serializable?</summary>

Not by that fact alone. Serializability is not a local property. Each database
picks its own serial order, and the two orders can disagree. Also, one half can
commit while the other aborts. The transfer needs a protocol that spans both.

</details>

## Related

- [Transactions](../core-concepts/transactions.md) — the anomalies and the
  weaker levels that serializability is the top of.
- [Locks and Deadlocks](./locks-and-deadlocks.md) — the mechanics of the
  pessimistic route.
- [Atomic and Commutative Operations](./atomic-operations.md) — when one
  statement can carry the whole rule and no transaction is needed.
- [CAP and Consistency](../core-concepts/cap-and-consistency.md) —
  linearizability and the other real-time guarantees.

## Sources

[^papadimitriou]:
    Papadimitriou. "The Serializability of Concurrent Database Updates." Journal
    of the ACM 26(4), 1979. <https://doi.org/10.1145/322154.322158>

[^bhg-theory]:
    Bernstein, Hadzilacos, Goodman. "Concurrency Control and Recovery in
    Database Systems," chapter 2. Addison-Wesley, 1987.
    <https://www.microsoft.com/en-us/research/wp-content/uploads/2016/05/chapter2.pdf>

[^bhg-locking]:
    Bernstein, Hadzilacos, Goodman. "Concurrency Control and Recovery in
    Database Systems," chapter 3. Addison-Wesley, 1987.
    <https://www.microsoft.com/en-us/research/wp-content/uploads/2016/05/chapter3.pdf>

[^stonebraker]:
    Stonebraker et al. "The End of an Architectural Era (It's Time for a
    Complete Rewrite)." VLDB 2007.
    <https://www.vldb.org/conf/2007/papers/industrial/p1150-stonebraker.pdf>

[^ports]:
    Ports, Grittner. "Serializable Snapshot Isolation in PostgreSQL."
    Proceedings of the VLDB Endowment 5(12), 2012.
    <https://arxiv.org/abs/1208.4179>

[^pg-iso]:
    PostgreSQL Global Development Group. "Transaction Isolation." PostgreSQL 18
    Documentation, section 13.2.
    <https://www.postgresql.org/docs/18/transaction-iso.html>

[^pg-retry]:
    PostgreSQL Global Development Group. "Serialization Failure Handling."
    PostgreSQL 18 Documentation, section 13.5.
    <https://www.postgresql.org/docs/18/mvcc-serialization-failure-handling.html>

[^herlihy-wing]:
    Herlihy, Wing. "Linearizability: A Correctness Condition for Concurrent
    Objects." ACM Transactions on Programming Languages and Systems 12(3), 1990.
    <https://cs.brown.edu/people/mph/HerlihyW90/p463-herlihy.pdf>

[^hat]:
    Bailis, Davidson, Fekete, Ghodsi, Hellerstein, Stoica. "Highly Available
    Transactions: Virtues and Limitations (Extended Version)." Proceedings of
    the VLDB Endowment 7(3), 2013. <https://arxiv.org/abs/1302.0309>

[^spanner]:
    Corbett et al. "Spanner: Google's Globally-Distributed Database." OSDI 2012.
    <https://www.usenix.org/system/files/conference/osdi12/osdi12-final-16.pdf>

[^crdb]:
    Matei. "CockroachDB's consistency model." Cockroach Labs blog, 2021.
    <https://www.cockroachlabs.com/blog/consistency-model/>
