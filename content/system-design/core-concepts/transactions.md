---
title: Transactions
summary:
  Grouping reads and writes into one all-or-nothing unit, so that crashes and
  concurrent requests cannot leave data half-changed or silently wrong.
type: concept
status: draft
tags: [transactions, isolation, concurrency, databases, distributed-systems]
last-verified: 2026-11-19
terms:
  ACID: "#acid-letter-by-letter"
  Dirty read: "#anomalies"
  Phantom read: "#anomalies"
  Lost update: "#anomalies"
  Write skew: "#anomalies"
  Isolation levels: "#isolation-levels"
  Snapshot isolation: "#isolation-levels"
  MVCC: "#how-isolation-is-enforced"
  Write-ahead log: "#durability-and-the-log"
---

# Transactions

## TL;DR

- A transaction groups several reads and writes into one unit. It commits as a
  whole or leaves no trace, and what it commits survives a crash.
- ACID is four separate promises. Atomicity and durability come from the log,
  isolation comes from concurrency control, and consistency is mostly the
  application's job.
- Isolation is a dial. Each weaker level lets named anomalies through — dirty
  read, non-repeatable read, phantom, lost update, write skew — and neither
  PostgreSQL's nor MySQL's default level is serializable.
- A level's name does not tell you what it prevents. "Repeatable read" aborts a
  lost update in PostgreSQL and lets one through in MySQL when the read was a
  plain `SELECT`. Read your engine's documentation.
- Stronger isolation is paid for in waits, deadlocks, or aborts the application
  must retry. Across databases it takes two-phase commit, which can block, or a
  saga, which gives up isolation.

## Why it matters

Moving 100 from account A to account B is two writes: subtract from A, add to B.
Two things can go wrong between them.

- **A crash.** The process dies after the first write. A is 100 lighter, B never
  got it, and nothing in the data says an operation was in flight.
- **Another request.** Two withdrawals read the same balance of 100. Each
  decides the money is there, each writes back its own result, and one
  withdrawal disappears from the balance.

Without help from the database, every piece of application code would have to
detect half-finished work after any failure and defend against every way two
requests can interleave. A _transaction_ moves that burden into the database: a
group of actions that takes the data from one correct state to another, and that
either happens entirely or not at all[^gray81].

```sql
BEGIN;
UPDATE accounts SET balance = balance - 100 WHERE id = 'A';
UPDATE accounts SET balance = balance + 100 WHERE id = 'B';
COMMIT;
```

Everything between `BEGIN` and `COMMIT` is one unit. `ROLLBACK`, a crash, or an
error before the commit leaves both balances as they were.

## How it works

### ACID, letter by letter

Gray's 1981 paper lists consistency, atomicity, and durability as the properties
of a transaction[^gray81]. Haerder and Reuter's 1983 survey adds isolation and
names the four ACID[^haerder]. Each letter is a different promise, kept by a
different mechanism.

- **Atomicity.** All of the transaction's writes take effect or none do. A
  transaction that does not commit is said to _abort_, and none of its effects
  survive[^gray81]. Atomicity is about failure, not about concurrency.
- **Consistency.** If the data obeys its rules when the transaction starts, it
  obeys them when the transaction commits[^berenson]. The rules are the
  application's — unique keys, references that must resolve, balances that must
  add up[^berenson] — so this is the one letter the database cannot deliver
  alone: a transaction that writes a wrong but legal value is still wrong, and
  only another transaction can correct it[^haerder]. It is also not the
  "consistency" of the CAP theorem, which is about replicas agreeing; see
  [CAP and consistency](./cap-and-consistency.md).
- **Isolation.** What happens inside a transaction is hidden from transactions
  running at the same time[^haerder]. The strictest form is
  [serializability](../concurrency-and-transactions/serializability.md): the
  result of running transactions concurrently equals the result of running them
  one at a time in some order[^pg-iso].
- **Durability.** Once a transaction has committed, its results survive any
  later malfunction[^haerder].

### Anomalies

Full isolation costs performance, so databases let a transaction run at a weaker
_isolation level_ instead[^mysql-iso]. Each weaker level is defined by the
_anomalies_ it lets through: specific ways in which two interleaved transactions
produce a result that no one-at-a-time order could.

| Anomaly             | What happens                                                                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dirty read          | T2 reads a value T1 has written but not committed. If T1 rolls back, T2 has used a value that never existed[^berenson].                                          |
| Non-repeatable read | T1 reads a row. T2 changes it and commits. T1 reads the row again and gets a different value[^berenson].                                                         |
| Phantom             | T1 reads the rows that match a condition. T2 inserts a matching row and commits. T1 repeats the query and gets a different set of rows[^berenson].               |
| Lost update         | T1 and T2 both read a value, and each writes a new value computed from what it read. The second write replaces the first, whose effect is gone[^berenson].       |
| Write skew          | T1 and T2 read the same rows, then write _different_ rows. Each write is valid against what was read; together they break a rule that spans the rows[^berenson]. |

One more sits below all of these. A _dirty write_ is T2 overwriting a value T1
has written but not committed; it has to be forbidden at every level, because
otherwise a rollback cannot tell which value to restore[^berenson].

The figure below runs each anomaly, and a deadlock, on a small model of a
database engine — not a real database. Its read committed, snapshot, and
serializable levels follow the behavior
[PostgreSQL](../core-technologies/postgresql.md) documents[^pg-iso]; its read
uncommitted level shows other transactions' uncommitted writes, which InnoDB
allows[^mysql-iso] and PostgreSQL never does[^pg-iso].

```figure
name: isolation-timeline
alt:
  Two transactions, T1 and T2, run a fixed sequence of statements against three
  rows. A timeline shows each statement and its result, a second table shows the
  committed rows beside what each transaction sees, and a sentence states the
  outcome for the chosen scenario and isolation level.
scenario: lost-update
level: read-committed
guide:
  - "**The left table is time**, running downward. Each row is one statement,
    in the column of the transaction that runs it. The arrow marks the next
    statement; gray statements have not run yet."
  - "**Waits** means a statement is blocked on a row lock. **Aborted** means
    the engine ended that transaction and discarded its writes."
  - "**The right table is the data.** Committed is what a new transaction would
    read; the columns beside it are what T1 and T2 would read right now. An
    asterisk marks a transaction's own uncommitted write, and a dash a row that
    does not exist."
  - "**The square beside the outcome** is red for an anomaly, amber when a
    transaction was aborted, and green for a correct result. The word next to
    it says the same."
  - "Step the lost update to its end at read committed. Then switch to snapshot
    and step again — the same six statements now end in an abort instead of a
    lost write. Then run write skew at snapshot and at serializable."
```

_Figure: The same statements in the same order end in an anomaly, a wait, or an
abort — the isolation level decides which._

### Isolation levels

The SQL standard names four levels and defines them by which of three anomalies
each one forbids: dirty read, non-repeatable read, and
phantom[^berenson][^pg-iso]. In 1995 Berenson and his co-authors showed what
that definition leaves out — two anomalies, and a level that had become common —
and drew the fuller table[^berenson]:

| Level                   | Dirty read | Non-repeatable read | Phantom   | Lost update | Write skew |
| ----------------------- | ---------- | ------------------- | --------- | ----------- | ---------- |
| Read uncommitted        | possible   | possible            | possible  | possible    | possible   |
| Read committed          | no         | possible            | possible  | possible    | possible   |
| Repeatable read (locks) | no         | no                  | possible  | no          | no         |
| Snapshot isolation      | no         | no                  | sometimes | no          | possible   |
| Serializable            | no         | no                  | no        | no          | no         |

The first three columns of the four standard rows are the standard's own
definition. Three things follow from the rest.

- **Passing the standard's three tests is not serializability.** The standard
  says, in a separate sentence, that serializable must mean a fully serializable
  execution; a reader of its table alone concludes that forbidding three
  anomalies is enough[^berenson].
- **Snapshot isolation is its own level.** A transaction reads from a snapshot
  of the committed data as of its start, and can commit only if no concurrent
  transaction that committed first wrote a row it also wrote — _first committer
  wins_. It shows none of the standard's three anomalies in their strict
  reading, and still permits write skew[^berenson].
- **Repeatable read and snapshot isolation are not ordered.** Each allows
  something the other forbids. The "sometimes" is one case: a snapshot never
  shows a transaction a new row halfway through, but two transactions can each
  check a condition over a set of rows and then insert a row the other's check
  did not see[^berenson].

### What real databases do

The standard sets a floor: a level must prevent at least its listed anomalies
and may prevent more[^pg-iso]. Engines use that freedom differently, so the same
name buys different guarantees.

|                      | PostgreSQL                                                                                                                                      | MySQL (InnoDB)                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Default**          | Read committed[^pg-iso]                                                                                                                         | Repeatable read[^mysql-iso]                                                                                                                                                        |
| **Read uncommitted** | Behaves as read committed; no dirty reads[^pg-iso]                                                                                              | Dirty reads allowed[^mysql-iso]                                                                                                                                                    |
| **Repeatable read**  | Snapshot isolation. No phantoms; write skew remains. A write to a row that changed since the snapshot fails with a serialization error[^pg-iso] | Plain `SELECT`s read one snapshot; locking reads, `UPDATE`, and `DELETE` work on the latest committed rows and lock the index records or ranges they scan[^mysql-iso][^mysql-read] |
| **Serializable**     | Snapshot isolation plus tracking of read/write dependencies; aborts instead of blocking[^pg-iso]                                                | Repeatable read with every plain `SELECT` turned into a shared-lock read, when autocommit is off[^mysql-iso]                                                                       |

The repeatable-read row is the one that bites. In InnoDB the snapshot applies to
`SELECT` statements, not to `UPDATE` or `DELETE`, which can change rows that
another transaction committed after the snapshot was taken[^mysql-read]. So a
value computed from a plain `SELECT` can be written over a newer commit without
an error: a lost update. PostgreSQL at the same level name aborts that
write[^pg-iso].

### How isolation is enforced

Three techniques, usually combined.

**Locks.** A transaction takes a
[shared lock to read and an exclusive lock to write](../concurrency-and-transactions/locks-and-deadlocks.md#shared-and-exclusive-locks);
two locks on the same item conflict when at least one is exclusive, and the
later request waits[^berenson]. Under
[two-phase locking](../concurrency-and-transactions/locks-and-deadlocks.md#two-phase-locking)
a transaction locks everything it reads or writes and takes no new lock after it
has released one; that discipline is what guarantees serializability[^berenson].
The weaker levels are the same scheme with shorter read locks: read committed
releases a read lock as soon as the read is done, while write locks are held to
the end at every level[^berenson]. Stopping phantoms needs a lock on a
_condition_ rather than on rows, covering rows that do not exist yet[^berenson].
InnoDB does this with
[next-key locks](../concurrency-and-transactions/locks-and-deadlocks.md#index-range-locks):
a lock on an index record plus the gap before it[^mysql-lock]. How those indexes
are built is in [Database indexing](./database-indexing.md).

**Multiversion concurrency control (MVCC).** The engine keeps
[several versions of a row](../core-technologies/postgresql.md#heap-pages-and-tuple-versions)[^berenson],
and a reader is given a snapshot: the versions that were committed at one point
in time. Readers and writers then do not block each other[^pg-mvcc]. A fresh
snapshot for every statement gives read committed; one snapshot for the whole
transaction gives snapshot isolation[^pg-iso]. Writers still lock rows: a second
transaction that updates the same row waits for the first to commit or roll
back[^pg-iso].

**Optimistic concurrency control.** Instead of waiting, a transaction runs
against private copies, and its reads and writes are validated when it finishes;
if validation fails, the transaction is thrown away and run again. The bet is
that conflicts are rare[^kung].
[PostgreSQL's serializable level](../concurrency-and-transactions/serializability.md#serializable-snapshot-isolation)
is in this spirit: it adds no blocking to snapshot isolation, watches for
combinations of reads and writes that no serial order could produce, and aborts
a transaction when it finds one[^pg-iso].

### Deadlocks

Locks that wait can wait for each other. T1 locks row A and asks for B; T2 has
locked B and asks for A. Neither can proceed: a
[deadlock](../concurrency-and-transactions/locks-and-deadlocks.md#deadlocks-and-the-wait-for-graph)[^pg-lock].
The deadlock scenario in the figure above ends the same way at every isolation
level, because writers lock rows at every level.

The database detects the cycle and aborts one transaction to break it; which one
is hard to predict. The defenses are to take locks in one agreed order
everywhere, and to retry the transaction that was aborted[^pg-lock].

### Durability and the log

Atomicity and durability both rest on a _write-ahead log_ (WAL). The rule: a
change reaches the data files only after the log record describing it has been
flushed to permanent storage[^pg-wal]. A commit therefore has to flush only the
log, which is written sequentially, and not every data page the transaction
touched[^pg-wal].

```mermaid
sequenceDiagram
    accTitle: Committing through a write-ahead log
    accDescr: The engine flushes the log records of a transaction to disk at commit and only then confirms. The data files are written later, and after a crash the log is replayed to redo what they missed.
    participant C as Client
    participant E as Engine
    participant L as Log on disk
    participant D as Data files
    C->>E: UPDATE
    Note over E: Change the page in memory
    C->>E: COMMIT
    E->>L: flush log records
    L-->>E: on disk
    E-->>C: committed
    E-)D: write changed pages later
    Note over L: Replayed after a crash
```

_Figure: The commit is acknowledged when the log is on disk, not when the data
files are — recovery closes the gap by replaying the log[^pg-wal]._

The log also records how to undo each change, which is how a transaction that
aborts, or was in flight during a crash, is rolled back[^gray81]. One flush can
carry the commits of many concurrent transactions[^pg-wal]. The log protects
against a crash, not against losing the disk it lives on; surviving that is the
job of [replication](./replication.md).

### Across databases

Everything so far assumes one database with one log. When a transaction touches
two databases, two shards, or two services, each has its own log, and the commit
must appear in all of them or in none[^gray81]. Which operations end up crossing
shards is a consequence of how the data is split; see [Sharding](./sharding.md).

[Two-phase commit](../concurrency-and-transactions/distributed-transactions.md#two-phase-commit)
(2PC) solves this with a coordinator. In the first phase it asks every
participant to prepare. A participant that answers yes gives up its right to
abort on its own. If all answer yes, the coordinator decides to commit and tells
everyone; otherwise everyone aborts[^gray81].

```mermaid
sequenceDiagram
    accTitle: Two-phase commit with two participants
    accDescr: The coordinator asks both participants to prepare and collects their yes votes. It then records the decision and tells both to commit. Between voting yes and hearing the decision, a participant cannot decide alone.
    participant C as Coordinator
    participant A as Participant A
    participant B as Participant B
    C->>A: prepare
    C->>B: prepare
    A-->>C: yes
    B-->>C: yes
    Note over A,B: In doubt, locks held
    Note over C: Record the decision
    C->>A: commit
    C->>B: commit
```

_Figure: After voting yes, a participant can neither commit nor abort until the
coordinator's decision reaches it._

That window is the protocol's weakness, and
[Distributed Transactions](../concurrency-and-transactions/distributed-transactions.md#the-in-doubt-window)
covers it in depth. If the coordinator fails after every participant has
prepared, the participants cannot know whether the decision was commit or abort,
and the protocol blocks until the coordinator is repaired[^gray-lamport]. A
prepared transaction keeps the locks it held[^pg-prepare], so the stall spreads
to every transaction that needs those rows. The protocol is not free when it
works, either: it takes 3N − 1 messages for N participants in the normal
case[^gray-lamport].

There are two ways out. One keeps atomic commit and removes the single point of
failure: several coordinators reach the decision through a
[consensus protocol](../distributed-coordination/consensus-and-raft.md), which
keeps making progress while a majority of them work[^gray-lamport]. The other
gives up the single transaction. A
[saga](../concurrency-and-transactions/saga.md) splits the work into a sequence
of local transactions, each paired with a
[compensating transaction](../concurrency-and-transactions/saga.md#compensation-is-not-rollback)
that undoes it in business terms; either the whole sequence completes, or the
compensations for the completed steps run[^sagas]. A saga has atomicity of a
kind and no isolation: other transactions can see the intermediate states, and a
compensation does not restore the earlier state, because other work may have
happened in between[^sagas].

## Trade-offs

Isolation is bought with one of three currencies: waiting, aborting, or the
engineer's attention.

| Choice                                 | You get                                                             | You pay                                                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Read committed                         | No dirty reads; readers and writers rarely in each other's way      | Lost updates and write skew are yours to find and prevent, one code path at a time[^berenson]                                           |
| Read committed plus explicit row locks | The specific conflict you locked cannot happen                      | Waits, deadlocks, and a missed lock is a silent bug[^pg-iso][^pg-lock]                                                                  |
| Snapshot isolation                     | A stable view for the whole transaction; no lost updates[^berenson] | Write skew remains[^berenson]; in PostgreSQL, conflicting writers abort and must retry[^pg-iso]                                         |
| Serializable                           | Code that is correct alone is correct under concurrency[^pg-iso]    | Aborts and retries under contention, plus the cost of tracking what was read[^pg-iso] — or, with locks, more waiting and more deadlocks |

**Pessimistic or optimistic.** Locking makes the second transaction wait;
optimistic schemes let it run and abort it at the end. Optimism is cheap when
conflicts are rare[^kung] and wasteful when they are not: a long transaction
competing with many short ones on the same rows is unlikely to be the first
writer of everything it writes, and so will probably be aborted[^berenson].

**Often the best transaction is one statement.** A
[check and a write](../concurrency-and-transactions/atomic-operations.md#compare-and-set)
folded into a single `UPDATE … WHERE` cannot be interleaved with another writer
of that row: at read committed PostgreSQL makes the second writer wait and then
re-evaluates its `WHERE` clause against the new version of the row[^pg-iso].
Likewise, data that must change together is cheapest to keep consistent when it
lives in one row or one partition; that is a [data modeling](./data-modeling.md)
decision.

**Across services.** Two-phase commit keeps all-or-nothing and holds locks until
the decision, so one dead coordinator can stall its participants[^gray-lamport].
A saga never blocks that way, but exposes its intermediate states and needs a
compensating action for every step[^sagas].

> [!IMPORTANT]
> A transaction that can be aborted by the database must be safe to run again.
> Keep calls to other systems — a payment, an email — out of it, and make the
> request that triggers it idempotent; see [API design](./api-design.md).

## Failure modes

- **Assuming the default is serializable.** PostgreSQL defaults to read
  committed and InnoDB to repeatable read[^pg-iso][^mysql-iso]. Code that reads,
  decides, and writes is exposed to lost updates or write skew at those levels,
  and only when two requests overlap — so it passes every single-user test.
- **Trusting the level's name.** The same name gives different guarantees in
  different engines, so a migration between engines can introduce a race without
  a line of code changing.
- **Aborts with no retry.** A serialization failure or a deadlock is a normal
  outcome, not a bug. The application must run the whole transaction again from
  the start, and must not act on anything it read in the attempt that
  failed[^pg-iso][^pg-lock].
- **Side effects inside a retried transaction.** The database rolls back its own
  writes, not the message that was sent or the card that was charged in the
  middle. An action that cannot be undone has to
  [wait until the transaction has committed](../concurrency-and-transactions/transactional-outbox.md)[^gray81].
- **Long transactions.** A transaction waiting for a lock waits for as long as
  the holder stays open, so a transaction left open across user input or a slow
  call stalls everyone who needs its rows[^pg-lock]. Long transactions also
  touch more rows, which makes deadlocks and aborts more likely[^sagas].
- **Participants left in doubt.** A coordinator that dies after the prepare
  phase leaves participants unable to decide[^gray-lamport], with their locks
  still held. PostgreSQL warns that a transaction left prepared for long also
  stops
  [storage from being reclaimed](../core-technologies/postgresql.md#vacuum)[^pg-prepare].

## In practice

- **PostgreSQL** uses MVCC, defaults to read committed, implements repeatable
  read as snapshot isolation, and since version 9.1 implements serializable as
  serializable snapshot isolation[^pg-mvcc][^pg-iso]. It exposes the prepare
  step of 2PC as `PREPARE TRANSACTION`, intended for an external transaction
  manager[^pg-prepare].
- **MySQL's InnoDB** defaults to repeatable read, serves plain reads from
  snapshots, and uses next-key locks so that locking reads do not see
  phantoms[^mysql-iso][^mysql-lock].
- **Spanner** uses two-phase locking for read-write transactions. A transaction
  that stays inside one replicated group — most of them — needs no 2PC; one that
  spans groups runs 2PC between the groups' leaders. Each group is replicated
  with
  [Paxos](../distributed-coordination/consensus-and-raft.md#paxos-and-its-relatives),
  which the authors say mitigates 2PC's availability problems[^spanner].

## Worked example

**The situation.** A ticketing service sells seats for events from one
PostgreSQL-style database at its default level, read committed. Two rules must
hold: an event never sells more seats than it has, and a customer holds at most
four seats for an event. The cases to survive: one seat is left and two buyers
arrive together; and a customer who holds three seats submits two orders for one
more at the same moment. These are givens of the exercise, not a description of
a real system.

**Step 1 — Name the anomalies.** A purchase reads `seats_left`, checks it in
application code, and writes the new count. Two buyers who both read 1 both
write 0: a lost update. The limit check counts the customer's seats and then
inserts a new one. Two orders that both count 3 both insert, and the customer
holds 5. This has the shape of write skew — both read the same rows and write
different ones — and the row each one missed is a phantom.

**Step 2 — Count the ways it goes wrong.** Each transaction is three statements:
read, write, commit. Two of them can take turns in 6! / (3! × 3!) = 20 orders. A
model of the engine, run over all 20, gives:

```chart
type: bar
title: Orderings that break the rule
subtitle: Of the 20 ways two three-statement transactions can take turns
labels: ["Read committed", "Snapshot", "Serializable"]
series:
  - name: Last seat (lost update)
    values: [18, 0, 0]
  - name: Seat limit (write skew)
    values: [18, 18, 0]
source: Exhaustive enumeration, `scripts/experiments/transactions.mjs`.
```

_Figure: Snapshot isolation stops the double sale and leaves the seat limit
broken; only serializable protects both rules._

Only the two orderings where one transaction finishes before the other starts
are safe at read committed. This is a count of orderings, not a probability: in
production the overlap is a window of milliseconds, which is why the bug is
rare, survives testing, and appears on the day a popular event goes on sale. A
zero in the chart is not free either. In those 18 orderings one transaction is
aborted and has to be retried.

**Step 3 — Fix the seat count where it is cheapest.** The rule concerns one row,
so the check can move into the write:

```sql
UPDATE events SET seats_left = seats_left - 1
WHERE id = $1 AND seats_left > 0;
```

At read committed the second buyer's `UPDATE` waits for the first to commit,
then re-evaluates `seats_left > 0` against the new row, matches nothing, and
reports zero rows changed[^pg-iso]. The application reads that as "sold out". In
the model this is correct in all 6 orderings of the two-statement transactions,
4 of them with a short wait. Reading with `SELECT … FOR UPDATE` before writing
works too — all 20 orderings correct, 18 with a wait — and is the tool when the
decision needs application code between the read and the write.

**Step 4 — Fix the limit, which a row lock cannot see.** The conflicting row
here is the one the other order has not inserted yet, and a row lock only blocks
writers of a row that exists[^pg-lock]. Two options:

| Approach                                                | Orderings | Rule broken | One aborted | Correct |
| ------------------------------------------------------- | --------- | ----------- | ----------- | ------- |
| Count, then insert — read committed or snapshot         | 20        | 18          | 0           | 2       |
| Count, then insert — serializable                       | 20        | 0           | 18          | 2       |
| Lock the customer's row, count, insert — read committed | 70        | 0           | 0           | 70      |

Serializable needs no change to the queries, only a retry loop around them.
Locking a row that does exist — the customer's — turns the invisible conflict
into an ordinary one: the second order waits (in 68 of its 70 orderings, now
that each transaction has four statements), then counts 4 and refuses. The
choice here is the lock: the limit is checked in one code path, and a wait is
cheaper than a retry when the customer has clicked twice. A system with many
such rules in many code paths should prefer serializable, where correctness does
not depend on finding every one[^pg-iso].

**Step 5 — Check a failure: deadlock.** An exchange moves a seat from event A to
event B and updates both rows. Two exchanges in opposite directions lock the
rows in opposite orders, and 12 of their 20 orderings deadlock. If every
exchange updates the event with the lower id first, none do. Since the database
may still abort a transaction, the purchase path gets one retry loop that
handles serialization failures and deadlocks alike.

**Step 6 — Name what the transaction did not solve.** Payment happens in another
company's system, so it cannot be inside the database transaction, and holding
the event's row lock while waiting for a card network would stall every other
buyer of that event. The purchase becomes a short saga: reserve the seat with an
expiry time, charge the card, then confirm — or release the seat if the charge
fails or the reservation expires[^sagas]. A retried request must not charge
twice, which is the idempotency key's job; see [API design](./api-design.md).

**The result.** One conditional `UPDATE` for the seat count, a lock on the
customer's row for the limit, a fixed lock order for exchanges, and a retry
loop: no ordering in the model breaks either rule, at the database's default
isolation level.

## In an interview

**Bring it up when** two or more writes must succeed or fail together, or when a
request reads something, decides, and then writes — stock, balances, seats,
quotas, unique names.

**Say it in one breath:** "These writes go in one database transaction so a
crash can't leave half of them. The default isolation level won't stop two
requests from both passing the check, so I'll make the write conditional — or
lock the row — and retry on conflict."

**Then name the cost you are accepting:** writers of the same row queue behind
each other, aborted transactions must be retried and so must be free of outside
side effects, and none of this reaches across services.

**Expect these follow-ups:**

- Which isolation level, and exactly which anomaly would you see one level down?
- The data is sharded and this write touches two shards. What now?
- The payment provider is slow. Is it inside the transaction? (No — reserve,
  charge, confirm; compensate on failure.)
- How do you retry safely? What makes the request idempotent?
- Two of these transactions deadlock. How do you know, and what do you change?

## Self-check

<details>
<summary>Two requests each read a stock count of 1 and each write 0, at read committed. Which anomaly is this, and what are two ways to stop it?</summary>

A lost update: both writes were computed from the same read, and the second
replaced the first. Fold the check into the write
(`UPDATE … SET stock = stock - 1 WHERE stock > 0`), so the second writer waits
and re-checks; or lock the row when reading it (`SELECT … FOR UPDATE`). A
snapshot or serializable level in PostgreSQL also stops it, by aborting the
second writer, which then has to retry.

</details>

<details>
<summary>Why does snapshot isolation stop a lost update but not write skew?</summary>

Its conflict rule looks only at writes: a transaction cannot commit if a
concurrent transaction already committed a write to the same row. In a lost
update both transactions write the same row, so the rule fires. In write skew
they write different rows after reading the same ones, so nothing they wrote
overlaps. Catching it requires tracking what was _read_, which is what a
serializable level adds.

</details>

<details>
<summary>A database's documentation says it runs at "repeatable read". What do you still have to find out?</summary>

What that engine actually prevents. The standard's repeatable read only promises
no dirty and no non-repeatable reads. PostgreSQL's version is snapshot
isolation: no phantoms, lost updates abort, write skew remains. InnoDB's
snapshot covers plain reads but not `UPDATE` and `DELETE`, so a read-then-write
can lose an update. You need the engine's own description, not the name.

</details>

<details>
<summary>In two-phase commit, the coordinator crashes after every participant has voted yes. What can a participant do?</summary>

Only wait. By voting yes it gave up the right to abort on its own, and it cannot
commit either, because it does not know what the coordinator decided. It stays
prepared, holding its locks, until the coordinator recovers. That is the
blocking problem, and it is why the coordinator's decision is replicated by
consensus in systems that cannot afford the stall.

</details>

<details>
<summary>A transaction fails with a serialization error. What must the application do, and what must it not have done inside the transaction?</summary>

Run the whole transaction again from the beginning, with fresh reads — nothing
read in the failed attempt can be trusted. It must not have performed anything
the database cannot undo, such as calling a payment API or sending a message,
because the retry would repeat it.

</details>

## Related

- [CAP and consistency](./cap-and-consistency.md) — the other meaning of
  "consistency": whether replicas agree, rather than whether rules hold.
- [Replication](./replication.md) — what makes a commit survive the loss of a
  machine, and what a read from a replica can and cannot see.
- [Sharding](./sharding.md) — how splitting data decides which transactions stay
  local and which need 2PC or a saga.
- [Data modeling](./data-modeling.md) — placing data that changes together in
  one row or one partition, so a single-node transaction is enough.
- [Database indexing](./database-indexing.md) — the index records and ranges
  that row locks and gap locks are taken on.
- [API design](./api-design.md) — idempotency keys, which make it safe to retry
  a request whose transaction was aborted.
- [Serializability](../concurrency-and-transactions/serializability.md) — the
  strongest level in depth: serial execution, two-phase locking, and SSI.
- [Distributed Transactions](../concurrency-and-transactions/distributed-transactions.md)
  — two-phase commit across databases, its in-doubt window, and XA.

## Sources

[^gray81]:
    Gray. "The Transaction Concept: Virtues and Limitations." Proceedings of the
    7th International Conference on Very Large Data Bases (VLDB), 1981.
    <https://jimgray.azurewebsites.net/papers/thetransactionconcept.pdf>

[^haerder]:
    Haerder, Reuter. "Principles of Transaction-Oriented Database Recovery." ACM
    Computing Surveys 15(4), 1983. <https://doi.org/10.1145/289.291>

[^berenson]:
    Berenson, Bernstein, Gray, Melton, O'Neil, O'Neil. "A Critique of ANSI SQL
    Isolation Levels." SIGMOD 1995. <https://arxiv.org/abs/cs/0701157>

[^pg-iso]:
    PostgreSQL Global Development Group. "Transaction Isolation." PostgreSQL 18
    Documentation, section 13.2.
    <https://www.postgresql.org/docs/18/transaction-iso.html>

[^pg-mvcc]:
    PostgreSQL Global Development Group. "Concurrency Control: Introduction."
    PostgreSQL 18 Documentation, section 13.1.
    <https://www.postgresql.org/docs/18/mvcc-intro.html>

[^pg-lock]:
    PostgreSQL Global Development Group. "Explicit Locking." PostgreSQL 18
    Documentation, section 13.3.
    <https://www.postgresql.org/docs/18/explicit-locking.html>

[^pg-wal]:
    PostgreSQL Global Development Group. "Write-Ahead Logging (WAL)." PostgreSQL
    18 Documentation, section 28.3.
    <https://www.postgresql.org/docs/18/wal-intro.html>

[^pg-prepare]:
    PostgreSQL Global Development Group. "PREPARE TRANSACTION." PostgreSQL 18
    Documentation, SQL commands.
    <https://www.postgresql.org/docs/18/sql-prepare-transaction.html>

[^mysql-iso]:
    Oracle. "Transaction Isolation Levels." MySQL 8.4 Reference Manual, section
    17.7.2.1.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-transaction-isolation-levels.html>

[^mysql-read]:
    Oracle. "Consistent Nonlocking Reads." MySQL 8.4 Reference Manual, section
    17.7.2.3.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-consistent-read.html>

[^mysql-lock]:
    Oracle. "InnoDB Locking." MySQL 8.4 Reference Manual, section 17.7.1.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/innodb-locking.html>

[^kung]:
    Kung, Robinson. "On Optimistic Methods for Concurrency Control." ACM
    Transactions on Database Systems 6(2), 1981.
    <https://doi.org/10.1145/319566.319567>

[^gray-lamport]:
    Gray, Lamport. "Consensus on Transaction Commit." Microsoft Research
    technical report MSR-TR-2003-96, 2004. <https://arxiv.org/abs/cs/0408036>

[^sagas]:
    Garcia-Molina, Salem. "Sagas." SIGMOD 1987.
    <https://doi.org/10.1145/38713.38742>

[^spanner]:
    Corbett et al. "Spanner: Google's Globally-Distributed Database." OSDI 2012.
    <https://www.usenix.org/system/files/conference/osdi12/osdi12-final-16.pdf>
