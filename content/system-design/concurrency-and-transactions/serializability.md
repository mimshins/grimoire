---
title: Serializability
summary:
  The guarantee that concurrent transactions leave the same result as running
  them one at a time in some order, how to test for it, and what engines pay to
  provide it.
type: concept
status: draft
tags: [transactions, isolation, concurrency, databases]
last-verified: 2026-11-19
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
- It is the level at which code that is correct alone is correct under
  concurrency: no list of anomalies to check, no interleavings to reason about.
- The test: draw an edge between two transactions for every pair of conflicting
  operations, in the order they ran. No cycle means serializable.
- Engines get there by running one transaction at a time, by locking (waits,
  deadlocks), or by snapshots plus aborts (retries). Most default to less.
- It promises nothing about real time — a serializable read can be stale — and
  nothing across two databases.

## Why it matters

Below serializable, isolation is a list of
[anomalies](../core-concepts/transactions.md#anomalies) that each
[level](../core-concepts/transactions.md#isolation-levels) lets through, and the
application has to prove that none of them breaks a rule. That proof is about
pairs: every transaction must be checked against every transaction it might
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
interleave at all, and _serializable_ when it is equivalent to some serial
schedule of the same transactions[^bhg-theory].

Two details hide in that sentence. "Some" means any of the _n_! serial orders of
_n_ transactions will do; if the application needs a particular one, it has to
enforce it itself. And only committed transactions count: an aborted transaction
is not part of the schedule being judged[^bhg-theory].

### Conflicts and the precedence graph

"Equivalent" needs a test. Two operations _conflict_ when they come from
different transactions, touch the same item, and at least one is a write.
Swapping two neighboring operations that do not conflict changes nothing — no
read returns a different value — while swapping two that conflict
can[^bhg-theory]. So two schedules are equivalent when they order every
conflicting pair the same way, and a schedule that can be rearranged into a
serial one by such harmless swaps is
_conflict-serializable_[^papadimitriou][^bhg-theory].

The _precedence graph_ (or _serialization graph_) makes that checkable. Each
transaction is a node. There is an edge Ti → Tj when an operation of Ti comes
before a conflicting operation of Tj: Ti must precede Tj in any equivalent
serial order. The schedule is conflict-serializable exactly when the graph has
no cycle, and any order that follows the arrows is an equivalent serial
order[^bhg-theory].

```figure
name: precedence-graph
alt:
  A schedule of six reads and writes by two or three transactions, as a table
  with time running downward, beside its precedence graph. Each edge is listed
  with the operations that cause it; a verdict names the serial order or cycle.
schedule: interleaved
guide:
  - "**The table is the schedule.** Time runs downward, and each operation
    sits in its transaction's column. `r(x)` reads item x; `w(y)` writes y."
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

The test is deliberately stricter than the definition. Some schedules are
equivalent to a serial one without being conflict-serializable, but recognizing
all of them is NP-complete[^papadimitriou], so engines enforce the conflict
version[^bhg-theory]. Real data adds one complication: a query reads every row
that matches a condition, and so conflicts with the insert of a row that does
not exist yet — the [phantom](../core-concepts/transactions.md#anomalies) — so
an engine has to lock or track conditions, not only rows[^bhg-locking].

### Serial execution

The first way to get a serializable schedule is to produce only serial ones: run
each transaction to completion on one thread. It is practical when a transaction
is short and never waits — data in memory, no disk read and no pause for a user
inside it, the whole transaction sent as one stored procedure. Stonebraker and
his co-authors argued that this describes most transaction processing: the
heaviest TPC-C transaction does under a millisecond of useful work in
memory[^stonebraker]. At 1 ms each, one thread finishes at most 1,000
transactions a second, and one 100 ms transaction holds up a hundred others.
Their H-Store uses more cores by giving each partition of the data its own
thread; a transaction that spans partitions needs coordination
again[^stonebraker].

### Two-phase locking

The second way is to make conflicting operations wait. Under two-phase locking a
transaction locks an item before using it and takes no new lock after releasing
one, and every schedule that discipline allows is serializable; nearly all
implementations hold every lock until the transaction ends[^bhg-locking]. The
later of two conflicting operations waits, so an edge can only point from the
transaction that got there first. Two transactions that each need to wait for
the other — a cycle in the making — are a deadlock, and one is
aborted[^bhg-locking]. Lock modes and deadlock handling are in
[Locks and Deadlocks](./locks-and-deadlocks.md).

### Serializable snapshot isolation

The third way lets everything run and aborts when it must. PostgreSQL's
serializable level runs each transaction on a snapshot, exactly as its
repeatable read level does, and adds monitoring that introduces no
blocking[^pg-iso]. The technique is _serializable snapshot isolation_ (SSI).

It watches one kind of edge. When T1 reads a row and a concurrent T2 writes a
newer version of it, T1 saw the world before T2 and must precede it in any
serial order, whichever commits first: a _read-write dependency_ T1 → T2. Every
cycle that snapshot isolation allows contains two of these in a row, T1 → T2 →
T3, where T3 may be T1 again. So SSI does not search for cycles. It aborts a
transaction when it finds that _dangerous structure_, which is cheaper and
sometimes aborts a transaction that would have been harmless[^ports].

PostgreSQL remembers what was read with
[predicate locks](./locks-and-deadlocks.md#predicate-locks-and-phantoms) that
block nothing and are kept until every overlapping transaction has
finished[^pg-iso]. A read-only transaction declared `DEFERRABLE` waits for a
snapshot that cannot be part of an anomaly, then runs with no tracking and no
risk of abort[^pg-iso][^ports].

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

Papadimitriou noted in 1979 that such schedules exist and defined the strict
class to exclude them[^papadimitriou]. Two-phase locking gives the strict
guarantee; multiversion timestamp schemes do not[^herlihy-wing].

One more limit: neither serializability nor its strict form is a _local_
property[^herlihy-wing]. Two databases that are each serializable do not add up
to a serializable whole, because each may choose a different order. A
transaction that spans both needs a
[distributed transaction](./distributed-transactions.md) protocol on top.

## Trade-offs

The three mechanisms charge for a conflict in different currencies: serial
execution in queueing, locking in waits and deadlocks, SSI in aborts.

Ports and Grittner measured the last two against plain snapshot isolation in
PostgreSQL 9.1 on the RUBiS auction benchmark: 85% read-only transactions, a 6
GB database, one quad-core server with a single hard disk[^ports].

| Concurrency control      | Throughput (requests/s) | Serialization failures |
| ------------------------ | ----------------------- | ---------------------- |
| Snapshot isolation       | 435                     | 0.004%                 |
| SSI                      | 422                     | 0.03%                  |
| Strict two-phase locking | 208                     | 0.76%                  |

Locking cut throughput by more than half, because that workload's reads and
writes keep meeting; SSI cost 3%. The numbers belong to that workload and that
2012 hardware; what carries over is the shape.

**Why it is rarely the default.** In a 2013 survey of 18 databases, three were
serializable by default and eight did not offer it at all; the authors put this
down to its cost in concurrency and in aborts[^hat]. PostgreSQL defaults to read
committed[^pg-iso]. The alternative is a weaker level plus
[hand-placed locks](../core-concepts/transactions.md#trade-offs).

**What it asks of the application.** A serialization failure is a normal answer:
run the transaction again from the top. PostgreSQL will not do it for you,
because the logic that chose the statements has to run again too[^pg-retry].

## Failure modes

- **Retries that do not converge.** Under heavy contention a transaction can
  need many attempts[^pg-retry]. Keep transactions short, declare read-only ones
  as such[^pg-iso], and cap the attempts.
- **Acting on what an aborted attempt read.** Until a serializable transaction
  commits, what it read may belong to no serial order; PostgreSQL says not to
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
- **Spanner** uses two-phase locking for read-write transactions and delays each
  commit until its timestamp has certainly passed, so that its serial order
  matches real time across datacenters[^spanner].
- **CockroachDB** provides serializable transactions and no stale reads, but can
  order two transactions against the clock when their data does not overlap — a
  _causal reverse_ — so it does not claim strict serializability[^crdb].

## Worked example

**The situation.** A deploy tool keeps the state of two API gateways, X and Y,
in one table of a PostgreSQL-style database at read committed. The rule: at
least one gateway is serving. `drain(g)` is one transaction — read both rows,
and if the other gateway is serving, mark `g` drained. A status page reads both
rows 300 times a second, a nightly audit query runs for 2 seconds, and every
other transaction takes about 1 ms. These are givens of the exercise, not a real
system. Two jobs once drained X and Y at the same instant; make that impossible.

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
  edge from T1 to T2 and one from T2 to T1; the verdict is not serializable.
schedule: write-skew
guide:
  - "**T1 is drain(X) and T2 is drain(Y).** The thick arrows are the cycle:
    each transaction read a row before the other wrote it."
  - "Swap steps to find an order with no cycle, and note what it has to do."
```

_Figure: The outage was a write skew. No lock on a single row would have stopped
it, because the two drains write different rows._

**Step 3 — Count the exposure.** Two three-step transactions can take turns in
6! / (3! × 3!) = 20 orders. An enumeration finds a cycle in 15 of them. The
other 5 are equivalent to a serial order: 1 to T1 then T2, 4 to T2 then T1.

**Step 4 — Choose the mechanism.** The enumeration also runs every order through
a model of each engine, and adds a status read beside one drain (10 orders):

| Mechanism                | Two drains, 20 orders           | Drain and status read, 10 orders   |
| ------------------------ | ------------------------------- | ---------------------------------- |
| Strict two-phase locking | 5 untouched, 15 deadlock        | 7 untouched, 3 make the drain wait |
| SSI                      | 2 untouched, 18 abort one drain | 10 untouched                       |

Serial execution is correct, and the load fits one thread: 300 reads × 1 ms is
0.3 seconds of work per second. But the 2-second audit would queue 2 × 300 = 600
status reads, and every drain, behind it. Locking turns every unsafe order into
a deadlock, and its readers block writers: the audit's read locks would hold up
a drain for up to 2 seconds. SSI never makes a reader wait. It aborts in 18
orders rather than 15 because drains read from snapshots: one that starts before
the other commits still sees two serving gateways. Drains are rare and reads
dominate, so the choice is SSI, for every transaction that touches the table.

**Step 5 — Check the failure.** The losing drain receives SQLSTATE
`40001`[^pg-retry] and the tool runs it again from the top. It now starts after
the winner committed, reads one serving gateway, and refuses. PostgreSQL picks
its victim so that an immediate retry does not fail the same way[^ports].

**Step 6 — Name what it did not solve.** The load balancer is another system:
telling it happens after the commit, in a step that must be safe to repeat. And
serializability lets the status page be answered from an older snapshot — a
replica, say — so nothing should decide from what it shows.

**The result.** One isolation level and one retry loop: no order leaves both
gateways drained, status reads never wait, and an overlap costs one retry.

## In an interview

**Bring it up when** a rule spans several rows or tables — a limit, a balance
across accounts, "at least one of" — and concurrent requests could each pass the
check.

**Say it in one breath:** "I'd run these transactions at serializable, so the
database guarantees the outcome matches some one-at-a-time order, and wrap them
in a retry loop for serialization failures. The cost is aborts under contention,
and it promises nothing about real-time order or other databases."

**Expect these follow-ups:**

- How does the engine do it — locks, or snapshots with aborts — and which would
  you want for a read-heavy workload?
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
nobody; an abort needs two read-write dependencies in a row, which a lone reader
beside a lone writer never forms.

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

Not by that fact alone. Serializability is not a local property: each database
picks its own serial order, and the two orders can disagree, or one half can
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
    <https://cs.brown.edu/~mph/HerlihyW90/p463-herlihy.pdf>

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
