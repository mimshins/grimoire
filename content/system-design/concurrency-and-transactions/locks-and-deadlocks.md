---
title: Locks and Deadlocks
summary:
  The locks a database takes to make transactions wait for one another, and what
  each one blocks. When the waiting forms a cycle, you have a deadlock.
type: concept
status: reviewed
tags: [transactions, concurrency, databases, locking, deadlocks]
last-verified: 2026-12-30
aliases: [database locks, deadlock]
terms:
  Shared and exclusive locks: "#shared-and-exclusive-locks"
  Intention lock: "#granularity-and-intention-locks"
  SKIP LOCKED: "#explicit-locking"
  Predicate lock: "#predicate-locks-and-phantoms"
  Gap lock: "#index-range-locks"
  Next-key lock: "#index-range-locks"
  Two-phase locking: "#two-phase-locking"
  Wait-for graph: "#deadlocks-and-the-wait-for-graph"
  Advisory lock: "#advisory-locks"
requires:
  - ../core-concepts/transactions.md
---

# Locks and Deadlocks

## TL;DR

- A lock makes one transaction wait for another. Shared locks coexist, an
  exclusive lock does not, and row locks last until the transaction ends.
- A row lock cannot cover a row that does not exist yet. InnoDB locks index
  ranges instead (**gap** and **next-key locks**), which also blocks inserts
  nobody asked to block. PostgreSQL has no such locks.
- Waits can form a cycle, a **deadlock**. The engine finds it in the wait-for
  graph and aborts one transaction, and the application runs it again.
- To prevent deadlocks, use one lock order and short transactions, and bound the
  rest with timeouts. You see lock trouble as latency and an empty connection
  pool.

## Why it matters

[Transactions](../core-concepts/transactions.md#how-isolation-is-enforced) names
locking as one way to enforce isolation and gives deadlocks
[a paragraph](../core-concepts/transactions.md#deadlocks). This entry is the
level below: which locks a statement takes, what they block, and how code that
passes every test stalls under load. Three examples:

- two transfers that lock the same accounts in opposite order
- an InnoDB query that matches no rows but still makes an unrelated insert wait
- a session that updates a row and then sits on a slow call

## How it works

Engine facts are from the PostgreSQL 18 and MySQL 8.4 (InnoDB) manuals.

### Shared and exclusive locks

A _lock_ is a record that the engine keeps: this transaction holds this item in
this mode. A _shared_ (S) lock lets its holder read the item, an _exclusive_ (X)
lock lets it change the item. Only S with S is compatible. The engine grants a
compatible request at once, and any other request waits[^mysql-lock].

Plain reads stay out of it. PostgreSQL's row locks block only writers and
lockers of the same row, never a query[^pg-lock]. InnoDB's plain `SELECT` reads
a snapshot and sets no locks below the serializable level[^mysql-locks-set].
That is [MVCC](../core-concepts/transactions.md#how-isolation-is-enforced). Row
locks are for writers, and for readers that ask for them.

### Granularity and intention locks

A lock can cover a row, a page, or a table, and engines mix the levels. A
transaction that wants the whole table must not get it while another transaction
holds a row in it. Checking every row would be too slow. So before a transaction
locks a row, it takes an _intention lock_ on the table. This is a weak lock that
says "I hold row locks below".

InnoDB takes intention-shared (IS) before a shared row lock and
intention-exclusive (IX) before an exclusive one. The two are compatible, so
transactions on different rows never meet at the table level. A request for the
whole table can conflict with them: S with IX, and X with both[^mysql-lock]. So
a checkout that locks one row of `stock` leaves an IX on the table. A job that
asks for S on all of `stock` meets that IX and waits, without checking a row.

PostgreSQL does the same under other names. A locking read takes `ROW SHARE` on
the table and a write takes `ROW EXCLUSIVE`, which are table locks despite the
name. Its strongest mode is `ACCESS EXCLUSIVE`, which `DROP TABLE` and many
forms of `ALTER TABLE` take. It conflicts with every mode, and it is the only
mode that blocks a plain `SELECT`. Its page locks are internal and
brief[^pg-lock].

### Explicit locking

A write takes its locks itself, but a read takes one only when you ask. Both
engines have `SELECT … FOR UPDATE` and
`SELECT … FOR SHARE`[^pg-lock][^mysql-reads]. `FOR UPDATE` locks the rows as an
`UPDATE` would, so use it when application code sits between the read and the
write. In PostgreSQL it is a little stronger than the lock of an `UPDATE` that
leaves the key columns alone[^pg-lock].

`FOR SHARE` admits other sharers and blocks writers. Never use it on a row you
will then update. Two transactions that hold the shared lock each wait for the
other before they can upgrade, which is a deadlock on one row[^mysql-reads].

Two options change what a conflict does[^pg-select][^mysql-reads]. `NOWAIT`
fails with an error instead of waiting. `SKIP LOCKED` leaves out the rows it
cannot lock at once. Both manuals reserve that inconsistent view for consumers
of a queue-like table, which is a
[message queue](../core-concepts/message-queues.md) inside the database. An
example is a
[job worker that claims a job](../distributed-coordination/job-scheduling.md#claiming-a-job).

### Predicate locks and phantoms

A transaction reads "every booking for room 12 on Friday", finds none, and
inserts one. No row lock protects that decision, because there was no row to
lock. A second transaction does the same, and the row that each one missed is a
[phantom](../core-concepts/transactions.md#anomalies). Room 12 now has two
bookings, although both transactions checked first.

The 1976 paper that describes the problem also gives the cure: lock the
_predicate_, which means every row that satisfies the condition, existing or
not. Two such locks conflict when a possible row satisfies both and one is a
write. But nobody can decide in general whether two arbitrary conditions can
hold for one row[^eswaran], so engines lock something coarser.

### Index-range locks

InnoDB locks the part of the index that a statement scanned. Its row locks are
locks on index records, and there are three kinds:

- a _record lock_ on one index record
- a _gap lock_ on the open interval between two neighboring records, whose only
  effect is to stop inserts into it
- a _next-key lock_, which is a record lock plus the gap before it

At repeatable read, its default, InnoDB sets next-key locks on searches and
index scans, which keeps phantoms out[^mysql-lock]. The approximation is wider
than the predicate:

- **It locks what was scanned, not what matched.** InnoDB remembers index
  ranges, not the `WHERE` clause. With no usable index a statement scans the
  table, locks every row, and blocks every insert[^mysql-locks-set].
- **Gap locks do not conflict with each other.** Two transactions can hold the
  same gap, and only inserts wait[^mysql-lock].
- **It has exceptions.** When you find one row through a unique index, InnoDB
  takes only the record lock[^mysql-locks-set]. At read committed, gap locks are
  off except for foreign-key and duplicate-key checks[^mysql-lock].

PostgreSQL has no range locks. A locking read locks the rows it
returns[^pg-select]. A row lock blocks only writers and lockers of that
row[^pg-lock], so a new matching row goes in. Its
[serializable level](./serializability.md#serializable-snapshot-isolation)
detects such conflicts instead of blocking, as
[Transactions](../core-concepts/transactions.md#how-isolation-is-enforced) says.

### Two-phase locking

Locks give isolation only if transactions hold them long enough. A job moves 40
lamps from warehouse A to warehouse B, which hold 100 each. It locks row A,
writes 60, and unlocks. Before it locks row B, a report reads both rows under
shared locks and counts 160 lamps instead of 200. Every access was locked, and
the total is still wrong.

Under _two-phase locking_ (2PL) a transaction first only acquires locks, and
after its first release it acquires none. The job would have to hold A until it
also has B, so the report could not read between the two writes. Suppose every
transaction locks what it touches and follows that rule. Then any interleaving
that the locks allow is equivalent to running the transactions one after
another[^eswaran]. That is the property that
[Serializability](./serializability.md#schedules-and-serial-order) defines.

_Strict_ 2PL also keeps every write lock until the transaction ends. The reason
is that the undo of its updates may not work once it has unlocked something it
modified[^eswaran]. In practice PostgreSQL releases row locks at transaction
end[^pg-lock], and InnoDB releases a locking read's locks at commit or
rollback[^mysql-reads]. So a lock lasts as long as the transaction stays open
after it takes the lock.

### Lock waits and timeouts

In PostgreSQL a waiter waits forever unless the engine finds a
deadlock[^pg-lock]. `lock_timeout` aborts a statement that waits too long for
any one lock, and it is off by default. `idle_in_transaction_session_timeout`
ends sessions that sit idle in an open transaction[^pg-client].

InnoDB waits for a row lock for `innodb_lock_wait_timeout`, 50 seconds by
default, then rolls back only the statement[^mysql-vars]. The transaction keeps
its earlier locks until the application rolls it back.

### Deadlocks and the wait-for graph

Draw each transaction as a node, and an arrow from T1 to T2 when T1 waits for a
lock that T2 holds. That is the _wait-for graph_, and there is a deadlock
exactly when it has a cycle[^bernstein]. Each transaction on the cycle waits for
the next, so none will ever release anything.

```figure
name: lock-wait-graph
alt:
  Three transactions request shared and exclusive locks on four rows. A lock
  table shows who holds and who waits for each row. A wait-for graph draws an
  arrow from each waiter to its holder and marks the cycle and the victim.
scenario: two-way
step: 4
guide:
  - "**Requests, in order** is the script: `T1 X r2` asks for an exclusive lock
    on row r2, `S` for a shared one. The outlined line just ran, with the lock
    manager's answer beside it."
  - "**The lock table** shows who holds each row, in which mode (`T1·X`), and
    who is queued for it."
  - "**The wait-for graph** has an arrow from each waiter to the holder it
    waits for. Thick arrows are a cycle, and the dashed box is the victim. Here
    that is whoever closed the cycle, though real engines have their own rules."
  - "Press next to see the abort free the survivor. Then run _upgrade
    deadlock_: two shared locks on one row, both asking for exclusive."
```

_Figure: A deadlock is a cycle of waits. No lock release can break it from
inside, so something has to abort one transaction._

Read r1 and r2 as two accounts, with T1 moving money one way and T2 the other.
T1 locks r1, T2 locks r2, and then each asks for the row that the other holds.
The figure opens there, with T2 as the victim. Press next, and the abort hands
r2 to T1, which can commit. If T2 had also started with r1, it would have waited
at its first request, while it held nothing that T1 needs.

### Detection and prevention

**Detection** lets transactions wait, searches the graph for cycles, and aborts
one transaction on the cycle. This is the _victim_, which the engine usually
chooses by how much work would be lost[^bernstein]. PostgreSQL runs the check
only after a wait lasts `deadlock_timeout`, one second by default, because the
check is expensive[^pg-locks]. It is hard to predict which transaction it
aborts[^pg-lock]. InnoDB detects a deadlock immediately[^mysql-vars] and tries
to roll back the smaller transaction, counted in rows changed[^mysql-detect].

**Prevention** makes a cycle impossible:

- _A consistent lock order._ Lock items in ascending order. A transaction then
  waits only for an item above all it holds, and a cycle would need an item
  above itself[^bernstein]. PostgreSQL's manual calls this the best
  defense[^pg-lock].
- _Timeouts._ Abort whoever waits too long. You need no graph, but a slow holder
  looks the same as a deadlock.
- _Wait-die_ and _wound-wait_ order transactions by age. In wait-die an older
  transaction waits for a younger holder, and a younger one that meets an older
  holder aborts itself. In wound-wait an older transaction aborts the younger
  holder, and a younger one waits[^ww]. Let T1 be the older one in the figure.
  Under wait-die, T1 waits for r2, and T2 aborts itself when it asks for r1.
  Under wound-wait, T1 aborts T2 as soon as it asks for r2.

Either way the engine aborts a transaction that did nothing wrong. The
application must catch the error and run the whole transaction again[^pg-lock]
(see [Transactions](../core-concepts/transactions.md#failure-modes)).

### Advisory locks

PostgreSQL also has _advisory locks_. These are locks on identifiers that the
application chooses, which the engine grants and queues but never ties to data.
They last until the transaction or the session ends, and a session-level one
survives a rollback[^pg-lock]. They reach one database only. Between services,
use a
[lease with a fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens),
and inside one process use a [mutex](./concurrency-primitives.md#mutex).

## Trade-offs

Locking buys correctness with waiting.
[Transactions](../core-concepts/transactions.md#trade-offs) compares it with
aborting, and [atomic operations](./atomic-operations.md#atomic-operations) need
no lock. Within locking:

| Choice                       | You get                                           | You pay                                                                |
| ---------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| Range locks (InnoDB default) | No phantoms under locking statements[^mysql-lock] | Inserts near the range wait, and can deadlock on it                    |
| Row locks only (PostgreSQL)  | A locking read never blocks an insert             | A rule about absent rows needs a unique index or a parent row to lock  |
| Deadlock detection           | Only real deadlocks abort                         | A graph search, and in PostgreSQL a second of waiting first[^pg-locks] |
| Lock ordering                | No deadlocks and no aborts                        | Every code path must know its rows up front and agree on the order     |
| Wait-die, wound-wait         | No graph to build                                 | Aborts of transactions that were never deadlocked[^bernstein]          |

Use a lock order wherever the code knows its rows up front, and let detection
catch the rest. Keep the retry, because one code path can break the order.

## Failure modes

A detected deadlock costs one rerun. In the two cases below there is no cycle,
so the engine has nothing to break and the waiting goes on.

- **A queue behind one open transaction.** A session locks a row and does not
  commit. Every later writer waits, and each one holds a connection. So latency
  climbs and the pool empties while the database looks idle. PostgreSQL lists
  locks in `pg_locks`[^pg-lock] and can log long waits with
  `log_lock_waits`[^pg-locks]. InnoDB prints them in
  `SHOW ENGINE INNODB STATUS`[^mysql-lock].
- **A schema change that stops a table.** In PostgreSQL an `ALTER TABLE` that
  needs `ACCESS EXCLUSIVE` waits without limit behind any transaction using the
  table[^pg-lock]. Every later query on the table conflicts with that request,
  so it queues behind the waiting `ALTER TABLE`[^pg-info]. Give the migration a
  `lock_timeout`[^pg-client].

## In practice

- **PostgreSQL** marks row locks in the rows themselves, so the number of locked
  rows has no limit. Table-level and advisory locks share a memory pool that can
  run out[^pg-lock].
- **The Linux kernel** offers wait-die and wound-wait mutexes, with both names
  taken from the database literature[^ww].

## Worked example

**The situation.** A shop runs on MySQL 8.4 with InnoDB at repeatable read. Its
`carts` table has a non-unique index on `customer_id`, and its `stock` table has
one row per SKU. At peak there are 200 checkouts a second, a checkout
transaction takes 10 ms, and the connection pool holds 50. "Create cart"
sometimes fails with a deadlock, and once a day everything stalls for a minute.
These are givens of the exercise, not a real system.

**Step 1 — Find the deadlock in a gap.** Cart creation runs
`SELECT id FROM carts WHERE customer_id = 1042 FOR UPDATE` and inserts if no row
comes back. Customer 1042 is new and clicks twice, and say the nearest ids in
the index are 1040 and 1047. Each locking read finds nothing and locks the range
it scanned[^mysql-locks-set], which is the gap from 1040 to 1047. Both succeed,
because gap locks do not conflict. Each `INSERT` then waits for the other's gap
lock[^mysql-lock].

```mermaid
sequenceDiagram
    accTitle: Two inserts deadlock on a shared gap lock
    accDescr: Two sessions each run a locking read that finds no row and takes a gap lock on the same index gap. Each insert then waits for the other session's gap lock, and InnoDB rolls one back.
    participant A as Session A
    participant B as Session B
    Note over A: locking read, no row
    Note over B: locking read, no row
    Note over A,B: both hold the gap 1040 to 1047
    A->>B: INSERT waits for B
    B->>A: INSERT waits for A
    Note over A,B: InnoDB rolls one session back
```

_Figure: The lock meant to prevent a duplicate cart is shared by both requests,
and it is what they deadlock on._

**Step 2 — Stop locking an absence.** While either request holds the gap, nobody
with an id from 1041 to 1046 can create a cart. So a query about one customer
blocks six. Make the index unique and insert directly. The second `INSERT` waits
for the first one's record lock and then gets a duplicate-key
error[^mysql-locks-set], which the code reads as "the cart exists".

**Step 3 — Size the daily stall.** Normally 200 checkouts a second at 10 ms each
keep 200 × 0.010 = 2 connections busy. Once a day an admin tool updates the
stock row of SKU A and then calls a slow service for 60 seconds before it
commits. If SKU A is in one checkout in ten, 20 checkouts a second now wait for
that row, and each one holds a connection. The pool is empty after 50 ÷ 20 = 2.5
seconds. Then no checkout gets a connection, including the 180 a second that
never touch SKU A. The default lock wait of 50 seconds[^mysql-vars] frees nobody
in time.

**Step 4 — Bound the wait.** The tool makes its call first and opens a short
transaction after. Checkout sets `innodb_lock_wait_timeout` to 1 second for its
session, so at most 20 × 1 = 20 connections wait on locks and 30 stay free. The
timeout undoes only the statement[^mysql-vars], so checkout rolls back itself
and fails fast. It retries a deadlock victim, up to three times.

**Step 5 — Name what locks did not solve.** SKU A's row is still one row. Take
20 checkouts a second that each hold it for 10 ms. The row is then locked 20 ×
0.010 = 20% of the time. At five times the traffic that is 100%, and the queue
only grows. That takes a different data model, not a lock setting.

**The result.** The fix has three parts: a unique index instead of a gap lock, a
one-second lock wait, and a retry for deadlock victims. The gap-lock deadlock
cannot form, and a stuck lock holder costs a tenth of the checkouts instead of
all of them.

## In an interview

**Bring it up when** the design reads a row, decides, and writes it back, as
with stock, balances, or seats. Bring it up also when the design uses a table as
a job queue.

**Say it in one breath:** "I'll lock the row with `SELECT … FOR UPDATE` so the
second request waits instead of deciding on stale data; every code path takes
its locks in the same order, transactions stay short, and the caller retries if
the database picks it as a deadlock victim."

**Then name the cost you are accepting:** every wait holds a connection, and a
hot row serializes everything that touches it.

**Expect these follow-ups:**

- The row does not exist yet. What do you lock?
- How does the database notice a deadlock, and which transaction dies?
- Why `SKIP LOCKED` for the job queue, and what does it give up?

## Self-check

<details>
<summary>Two transactions each hold a shared lock on the same row, and both now want to update it. What happens, and how do you avoid it?</summary>

The result is a deadlock on one row. Each update needs an exclusive lock, which
conflicts with the other's shared lock, so each waits for the other to finish.
The engine aborts one. Take the strongest lock first: read with `FOR UPDATE`.

</details>

<details>
<summary>In InnoDB at repeatable read, a <code>SELECT … FOR UPDATE</code> on a non-unique index matches no rows. What is locked, and who waits?</summary>

InnoDB locks the gap in the index where the row would be. Any insert into that
gap waits, for that key or a neighboring one. A second transaction that runs the
same `SELECT` does not wait, because gap locks do not conflict. PostgreSQL would
lock no row and no gap.

</details>

<details>
<summary>Why does a consistent lock order prevent deadlocks, and why is it hard to guarantee?</summary>

A transaction then waits only for an item above all it holds. Around a cycle,
the items would have to keep rising and still return to the start. The order
must hold in every code path, even one that learns its rows as it goes.

</details>

<details>
<summary>Eight workers take jobs with <code>SELECT … LIMIT 1 FOR UPDATE</code>. What changes with <code>SKIP LOCKED</code>, and why is it wrong for a report?</summary>

Without it, all eight ask for the same first row, so one gets it and seven wait.
With it, each worker skips locked rows and takes the next free one. A report
must not use it, because skipped rows are simply missing from the result.

</details>

## Related

- [Transactions](../core-concepts/transactions.md) — the anomalies and isolation
  levels these locks exist to control.
- [Serializability](./serializability.md) — the property two-phase locking
  guarantees, and the other ways to get it.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) —
  locks between machines, where a holder can die without releasing.
- [Database Indexing](../core-concepts/database-indexing.md) — range locks are
  locks on index records, so the index decides what is locked.

## Sources

[^pg-lock]:
    PostgreSQL Global Development Group. "Explicit Locking." PostgreSQL 18
    Documentation, section 13.3.
    <https://www.postgresql.org/docs/18/explicit-locking.html>

[^pg-select]:
    PostgreSQL Global Development Group. "SELECT: The Locking Clause."
    PostgreSQL 18 Documentation, SQL commands.
    <https://www.postgresql.org/docs/18/sql-select.html>

[^pg-locks]:
    PostgreSQL Global Development Group. "Lock Management." PostgreSQL 18
    Documentation, section 19.12.
    <https://www.postgresql.org/docs/18/runtime-config-locks.html>

[^pg-client]:
    PostgreSQL Global Development Group. "Client Connection Defaults."
    PostgreSQL 18 Documentation, section 19.11.
    <https://www.postgresql.org/docs/18/runtime-config-client.html>

[^pg-info]:
    PostgreSQL Global Development Group. "System Information Functions and
    Operators: pg_blocking_pids." PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/functions-info.html>

[^mysql-lock]:
    Oracle. "InnoDB Locking." MySQL 8.4 Reference Manual, section 17.7.1.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-locking.html>

[^mysql-reads]:
    Oracle. "Locking Reads." MySQL 8.4 Reference Manual, section 17.7.2.4.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-locking-reads.html>

[^mysql-locks-set]:
    Oracle. "Locks Set by Different SQL Statements in InnoDB." MySQL 8.4
    Reference Manual, section 17.7.3.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-locks-set.html>

[^mysql-detect]:
    Oracle. "Deadlock Detection." MySQL 8.4 Reference Manual, section 17.7.5.2.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-deadlock-detection.html>

[^mysql-vars]:
    Oracle. "InnoDB Startup Options and System Variables." MySQL 8.4 Reference
    Manual, section 17.14.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-parameters.html>

[^eswaran]:
    Eswaran, Gray, Lorie, Traiger. "The Notions of Consistency and Predicate
    Locks in a Database System." Communications of the ACM 19(11), 1976.
    <https://doi.org/10.1145/360363.360369>

[^bernstein]:
    Bernstein, Goodman. "Concurrency Control in Distributed Database Systems."
    ACM Computing Surveys 13(2), 1981. <https://doi.org/10.1145/356842.356846>

[^ww]:
    The Linux Kernel documentation. "Wound/Wait Deadlock-Proof Mutex Design."
    <https://docs.kernel.org/locking/ww-mutex-design.html>
