---
title: Distributed Transactions
summary:
  One transaction across several databases or services, committed everywhere or
  nowhere. Two-phase commit does this, at a price when a participant or the
  coordinator fails.
type: concept
status: reviewed
tags: [transactions, distributed-systems, databases, consensus]
last-verified: 2026-12-30
aliases: [atomic commitment, global transaction]
terms:
  Two-phase commit: "#two-phase-commit"
  2PC: "#two-phase-commit"
  Transaction coordinator: "#two-phase-commit"
  Presumed rollback: "#the-decision-log"
  In-doubt transaction: "#the-in-doubt-window"
  Three-phase commit: "#three-phase-commit"
  Paxos Commit: "#replicated-coordinators"
  XA: "#xa-and-prepared-transactions"
  Prepared transaction: "#xa-and-prepared-transactions"
  Heuristic decision: "#failure-modes"
requires:
  - ../core-concepts/transactions.md
---

# Distributed Transactions

## TL;DR

- A distributed transaction changes data in several shards, databases, or
  services. It must commit in all of them or in none, although each can fail
  alone.
- **Two-phase commit**: every participant makes its work durable and votes. Only
  if all vote yes does the coordinator log "commit" and tell them.
- After voting yes, a participant is **in doubt**: it holds its locks and can
  neither commit nor abort. If the coordinator dies there, everyone waits.
- A logged decision survives a coordinator crash, and no record means abort. If
  you replicate the decision with consensus, as Spanner does, one crash does not
  stall everyone.
- It costs round trips, locks held across the network, and availability no
  better than all participants together. Between services, use a saga or an
  outbox.

## Why it matters

A transfer moves 40 from an account on one database to an account on another.
Each database can make its own half atomic, as the
[Transactions](../core-concepts/transactions.md#across-databases) entry
explains. Neither can make the _pair_ atomic. If you commit the debit and crash
before the credit, the money is gone. If you commit the credit first and then
crash, money appears from nothing.

The hard part is that every participant fails independently. One database is
down, another is slow, a message is lost, and silence looks the same as death.
Through all of that, a commit protocol has to guarantee three
things[^gray-lamport]:

- no participant commits while another aborts
- a commit happens only if every participant agreed
- a decision, once made, is never reversed

## How it works

### Two-phase commit

The classic protocol has one _coordinator_ (a transaction manager) and several
_participants_ (resource managers: the databases or services that hold the
data)[^gray-lamport]. The work itself is already done, so two-phase commit only
decides how it ends[^mysql-xa].

1. **Vote.** The coordinator asks every participant to prepare. A participant
   that can commit writes everything it needs to commit to stable storage, then
   answers yes. One that cannot answers no and aborts at once[^bhg][^xa].
2. **Decide.** If every vote is yes, the coordinator decides commit. One no, or
   a vote that does not arrive in time, means abort[^gray-lamport]. It sends the
   decision to every participant that voted yes, and each one applies it[^bhg].

In the transfer, shard A holds the debit and shard B the credit. A writes its
debit to stable storage and votes yes. B finds its disk full and votes no. The
coordinator decides abort, and A undoes the debit, so no money has moved. Had A
committed as soon as its own half was ready, the 40 would be gone.

A yes vote is a promise: "whatever you decide, I can carry it out, even after a
crash." Having made it, the participant gives up the right to abort on its
own[^bhg].

### The decision log

Both sides write before they speak. A participant writes a _yes record_ before
it sends its yes, and the coordinator writes a _commit record_ before it sends
commit[^bhg]. The coordinator's record is the commit point. From that write on,
the transaction is committed, even if no participant has heard yet.

Recovery reads these records. A coordinator that restarts and finds a commit
record knows that it decided commit, and can tell any participant that asks. One
that finds no record may decide abort, because no participant can have been told
to commit[^bhg].

That rule is why the record must come before the messages. In the reverse order,
the coordinator tells shard B to commit and crashes before it writes anything. B
keeps the credit. The restarted coordinator finds no record and aborts shard A,
so 40 appears from nothing.

XA makes "no record means abort" the default, called _presumed rollback_. The
coordinator records commit decisions and the list of participants, and records
nothing for an abort[^xa].

### The in-doubt window

Between voting yes and hearing the decision, a participant is _in doubt_. The
textbook term is its _uncertainty period_[^bhg]. It cannot abort, because the
coordinator may already have logged commit. If shard A then undid its debit on
its own, shard B would still add the 40. A participant cannot commit either,
because another participant may have voted against it. It also keeps every lock
it took, so rows it wrote stay blocked for other writers[^pg-prepare].

Suppose the coordinator fails after everyone voted yes. Then nobody alive knows
the outcome, and the participants wait until someone repairs it[^gray-lamport].
It helps to ask each other only if one of them already heard the decision or had
not yet voted. If all of them voted yes and none heard back, they are stuck
together[^bhg].

```figure
name: two-phase-commit
alt:
  A coordinator and three participants across six steps of two-phase commit.
  Crashing the coordinator before it logs its decision leaves the participants
  in doubt until it restarts and aborts. Crashing it after logging leaves them
  in doubt until it restarts and commits.
guide:
  - "**Each column** is a process and **each row** one step, top to bottom. The
    outlined row is the current step. A cell names the state and, below it,
    whether that process still holds its locks."
  - "**PREPARED** (amber outline) has voted yes and waits. **IN DOUBT** (red
    outline) is prepared with the coordinator down: it cannot decide alone."
  - "**COMMITTED** (green outline) and **ABORTED** (gray outline) are final.
    Their locks are released."
  - "**P2 votes** makes one participant vote no. **coordinator crashes** picks
    when the coordinator dies."
  - "Try a crash before logging, then after logging, and step to the end both
    times: the same yes votes end in abort, then in commit."
```

_Figure: A crash before the coordinator logs the decision forces an abort, and a
crash after it delays the commit. Either way the participants hold their locks
for the whole outage._

Compare the two crashes from where P1 stands. In both it voted yes, heard
nothing, and shows `IN DOUBT`. Only the coordinator's log differs, and P1 cannot
read it, so any guess would be wrong in one of the two runs. Then let P2 vote no
and crash the coordinator before logging. P1 and P3 are still in doubt, but now
asking helps, because P2 knows that the answer can only be abort.

### Three-phase commit

Three-phase commit adds a round trip between the vote and the commit. Once all
votes are yes, the coordinator sends _pre-commit_ and waits for every
participant to acknowledge it. Only then does it send commit. Survivors who find
that none of them got past voting can safely abort without the
coordinator[^bhg].

The price is that extra round trip, and an assumption that a silent process has
crashed rather than been cut off. Under a network partition the basic protocol
can reach inconsistent decisions. Its 1987 textbook treatment noted that nobody
used it in practice, because the cases in which 2PC blocks are rare
enough[^bhg].

### Replicated coordinators

Two-phase commit blocks because the decision lives in one place, the
coordinator's log on one machine[^gray-lamport]. No protocol avoids blocking if
messages can be lost or every process can crash[^bhg]. But you can remove
blocking on a _single_ failure if you replicate the decision.

_Paxos Commit_ runs a
[consensus](../distributed-coordination/consensus-and-raft.md) instance per
participant's vote across 2F+1 coordinators. It makes progress while any F+1 of
them work[^gray-lamport]. In the normal case it needs one more message delay
than two-phase commit. It also needs more messages: 17 against 12 for five
co-located participants with F = 1. The stable-storage write delays are the
same. Two-phase commit is the special case with a single coordinator, F =
0[^gray-lamport].

Distributed databases do the same thing in a different shape. They run two-phase
commit between groups that consensus replicates (see
[In practice](#in-practice)).

### XA and prepared transactions

The X/Open _XA_ specification is the standard interface between a transaction
manager and resource managers. It defines the prepare and commit calls, presumed
rollback, and recovery. On request, a resource manager lists the transactions it
prepared but did not finish[^xa].

Databases expose the participant side as a _prepared transaction_:

- **[PostgreSQL](../core-technologies/postgresql.md)**:
  `PREPARE TRANSACTION 'id'` stores the transaction on disk and detaches it from
  the session. `COMMIT PREPARED` or `ROLLBACK PREPARED` from any session
  finishes it, and `pg_prepared_xacts` lists the pending ones[^pg-prepare]. The
  feature is off by default: `max_prepared_transactions` is zero[^pg-config].
- **MySQL**: InnoDB implements XA. You run `XA START` … `XA END`, `XA PREPARE`,
  then `XA COMMIT` or `XA ROLLBACK`, and `XA RECOVER` lists prepared
  transactions. The client program acts as the transaction
  manager[^mysql-xa][^mysql-xa-states].

## Trade-offs

- **Round trips.** Committing takes three message delays (request, vote,
  decision) and 3N messages for N participants[^bhg]. Gray and Lamport count
  four delays and 3N − 1 messages, because one participant starts their version.
  Add the durable writes at the participants and the coordinator[^gray-lamport].
- **Locks held across the network.** A prepared participant keeps its locks
  until the decision arrives[^pg-prepare]. Lock hold time therefore grows from
  one local commit to a prepare round, a logged decision, and a commit round.
  Contended rows feel it first (see
  [Locks and Deadlocks](./locks-and-deadlocks.md#lock-waits-and-timeouts)).
- **Availability multiplies down.** The transaction commits only if every
  participant and the coordinator are up. With independent failures, three
  components at 99.9% each give 0.999³ ≈ 99.7%.
- **Coupling.** Every participant must support prepare, speak the same protocol,
  and trust the same coordinator.
  [Message brokers](../core-concepts/message-queues.md) and third-party APIs
  often cannot. It is also often undesirable to tie a service to both its
  database and a message broker[^outbox].

[Microservices](../../software-engineering/architecture/microservices.md#database-per-service)
therefore tend to avoid 2PC. A [saga](./saga.md) runs a sequence of local
transactions. If one fails, it runs
[compensating transactions](./saga.md#compensation-is-not-rollback) for the
steps already done[^sagas]. A [transactional outbox](./transactional-outbox.md)
writes an outgoing message into the same local transaction as the data, and a
relay publishes it afterwards[^outbox]. Both give up isolation between the steps
in exchange for independence.

Choose 2PC when you control every participant and one half must never commit
without the other. Choose a saga or an outbox when a participant cannot prepare,
or when one stopped service must not block the rest.

## Failure modes

- **The coordinator crashes in the in-doubt window.** Every prepared participant
  waits with its locks held until the coordinator returns[^gray-lamport]. A
  coordinator that loses its log loses the outcome.
- **A participant never answers.** Before it votes, the coordinator
  [times out](../reliability/timeouts-and-retries.md#timeouts) and
  aborts[^gray-lamport]. Now suppose it voted yes and the decision was commit.
  The others commit, and the silent one must hear of it later. When it restarts,
  it finds its yes record and asks[^bhg].
- **Heuristic decisions.** A resource manager, or an operator acting by hand,
  commits or rolls back a prepared branch on its own and releases the locks. If
  the coordinator decided the other way, the transaction is now half committed.
  In the transfer, that is a debit without its credit, or the reverse. XA
  requires the resource manager to report such a decision and remember it until
  told to forget[^xa].
- **Orphaned prepared transactions.** A prepared transaction that nobody
  finishes keeps its locks and blocks VACUUM from reclaiming space. In the
  extreme, it can force PostgreSQL to shut down to avoid
  [transaction ID wraparound](../core-technologies/postgresql.md#limits-and-failure-modes)[^pg-prepare].
  Monitor `pg_prepared_xacts` or `XA RECOVER` for old
  entries[^pg-prepare][^mysql-xa-states].

## In practice

- **Spanner** runs two-phase commit between
  [Paxos](../distributed-coordination/consensus-and-raft.md#paxos-and-its-relatives)
  groups. One participant group's leader acts as coordinator. Every other
  participant logs its prepare record through Paxos. The coordinator skips that
  record and logs the commit record the same way. Its state therefore survives a
  machine failure. The designers note that running two-phase commit over Paxos
  mitigates its availability problems[^spanner]. Its commit timestamps come from
  TrueTime, which
  [Time and Clocks](../distributed-coordination/time-and-clocks.md#bounded-uncertainty-truetime-and-commit-wait)
  covers.
- **CockroachDB** keeps a transaction record in the range of the transaction's
  first write, replicated with Raft. It stores the writes as _write intents_,
  which are provisional values that also act as locks and point back to the
  record. A coordinator
  [heartbeats](../distributed-coordination/failover.md#detect) the record. When
  the heartbeats stop, other transactions can treat it as aborted instead of
  waiting forever. Its _parallel commits_ protocol cuts commit latency from two
  rounds of consensus to one[^crdb].

## Worked example

**The situation.** A wallet's ledger is split across two PostgreSQL databases by
account, shard A and shard B. A transfer between accounts on different shards
must debit one and credit the other atomically. The givens of this exercise are:

- a round trip from the application to any database is 1 ms
- a durable log write is 2 ms
- each database is available 99.95% of the time
- one popular merchant account on shard B receives most transfers

**Step 1 — Run the protocol.** The application is the coordinator. It keeps its
decisions in a `decisions` table whose primary key is the transaction id.

```sql
-- On shard A (and the matching credit on shard B):
BEGIN;
UPDATE accounts SET balance = balance - 40 WHERE id = 1017;
PREPARE TRANSACTION 'xfer-88231';

-- On the coordinator's store, after both PREPAREs succeed:
INSERT INTO decisions (gid, outcome) VALUES ('xfer-88231', 'commit');

-- Then on each shard:
COMMIT PREPARED 'xfer-88231';
```

First, raise `max_prepared_transactions` above zero on both shards.

**Step 2 — Price the locks.** In one database, the merchant's row stays locked
from the `UPDATE` until the commit. The commit costs 3 ms, which is a round trip
and a durable write. Here the lock lasts through three such rounds: prepare, the
decision insert, and commit prepared. That is 3 × 3 = 9 ms of lock time.
Transfers to that one merchant serialize on its row, so their ceiling drops from
about 1000 / 3 ≈ 333 per second to 1000 / 9 ≈ 111.

**Step 3 — Place the decision log.** If you put it on a third database, a
transfer needs three databases up: 0.9995³ ≈ 99.85%. That is about 65 minutes a
month without cross-shard transfers (0.15% of 43,200 minutes), against 21.6
minutes for a single database. If you keep `decisions` on shard A, in its own
local transaction, you cut that to 0.9995² ≈ 99.90%, about 43 minutes.

**Step 4 — Survive a coordinator crash.** The application dies between the
prepares and the commits. Both shards hold prepared transactions, and the
merchant row stays locked. Assume that a restart takes 20 s (a given) and that
100 transfers a second target that merchant. Then about 2,000 of them queue or
time out. On start, a recovery job finishes every prepared `xfer-` transaction
it finds.

```mermaid
flowchart TD
    accTitle: Recovering prepared transfers
    accDescr: For each prepared transaction found on a shard, the recovery job looks up its decision row. Commit means commit prepared, and abort means rollback prepared. With no row, the job first tries to insert an abort row, and the unique key decides which outcome wins.
    A[Prepared xfer found on a shard] --> B{Decision row?}
    B -->|commit| C[COMMIT PREPARED]
    B -->|abort| D[ROLLBACK PREPARED]
    B -->|none| E[Insert abort row]
    E -->|insert wins| D
    E -->|commit row exists| C
```

_Figure: "No decision" becomes abort only if recovery wins the same unique row
that the coordinator commits through. So recovery cannot roll back a transfer
that a still-running coordinator is about to commit._

**Step 5 — Name what it did not solve.**

- The coordinator is still one process at a time. While it is down, the locked
  merchant row stalls traffic. Only a replicated coordinator, or a database that
  does this internally, removes that.
- The card network that funds a top-up cannot prepare. That step needs a
  [saga](./saga.md) with a compensating refund, not 2PC.

**The result.** Cross-shard transfers commit atomically and recover from a
coordinator crash. The price is three times the lock hold time, so one merchant
gets about 111 transfers a second instead of 333. Monthly downtime is roughly 43
minutes instead of 22.

## In an interview

**Bring it up when** one request must change data in two shards, databases, or
services. The other condition is that the business cannot tolerate one half
without the other.

**Say it in one breath:** "Across shards of one database I'd let the database
run two-phase commit over consensus groups, as Spanner does; across services I'd
avoid 2PC and use a saga or an outbox, because it holds locks across the network
and blocks when the coordinator dies."

**Then name the cost you are accepting:** round trips with locks held, and
availability no better than all participants together.

**Expect these follow-ups:**

- What happens if the coordinator crashes after everyone voted yes?
- Why can't a prepared participant just time out and abort?
- How does Spanner avoid the blocking problem?
- What would you use instead between an order service and a payment provider?

## Self-check

<details>
<summary>The coordinator crashes after deciding commit but before writing it down. What is the outcome, and why is that safe?</summary>

Abort. On restart it finds no decision record. The coordinator only ever sends
commit after it writes the record, so no participant can have committed. The yes
votes are wasted, but nothing is inconsistent.

</details>

<details>
<summary>Why can a participant abort freely before voting but not after voting yes?</summary>

Before the participant votes, the coordinator cannot decide commit without its
vote, so an abort contradicts nobody. After a yes vote, the coordinator may
already have logged commit and told others. A unilateral abort could then leave
one participant committed and another aborted.

</details>

<details>
<summary>All three participants voted yes and the coordinator is down. Can they settle the outcome among themselves?</summary>

No. Each knows only that every vote it saw was yes. None knows whether the
coordinator logged commit or timed out and chose abort. They could settle it
only if one had heard the decision or had not voted.

</details>

<details>
<summary>How does running 2PC between consensus groups, as Spanner does, change the failure picture?</summary>

The coordinator is a replicated group, not a machine. The group writes the
commit record through consensus, as the other groups do with their prepare
records. If it loses the leader, it elects another that already has the log, so
the in-doubt window lasts an election instead of a repair.

</details>

## Related

- [Transactions](../core-concepts/transactions.md) — ACID and isolation inside
  one database, which every participant here provides locally.
- [Saga Pattern](./saga.md) — the usual replacement for 2PC between services.
- [Transactional Outbox](./transactional-outbox.md) — making a database write
  and a message atomic without a coordinator.
- [Locks and Deadlocks](./locks-and-deadlocks.md) — why locks held during the
  in-doubt window stall other transactions.
- [Consensus and Raft](../distributed-coordination/consensus-and-raft.md) — the
  replication that makes a coordinator survive a crash.
- [PostgreSQL](../core-technologies/postgresql.md) — the database whose prepared
  transactions the worked example uses.
- [Time, Clocks, and Ordering](../distributed-coordination/time-and-clocks.md) —
  the commit timestamps Spanner layers on top of two-phase commit.

## Sources

[^gray-lamport]:
    Gray, Lamport. "Consensus on Transaction Commit." Microsoft Research
    technical report MSR-TR-2003-96, 2004. <https://arxiv.org/abs/cs/0408036>

[^bhg]:
    Bernstein, Hadzilacos, Goodman. "Distributed Recovery," chapter 7 of
    _Concurrency Control and Recovery in Database Systems_.
    Addison-Wesley, 1987.
    <https://www.microsoft.com/en-us/research/wp-content/uploads/2016/05/chapter7.pdf>

[^xa]:
    X/Open Company. "Distributed Transaction Processing: The XA Specification."
    X/Open CAE Specification XO/CAE/91/300, 1991.
    <https://pubs.opengroup.org/onlinepubs/009680699/toc.pdf>

[^pg-prepare]:
    PostgreSQL Global Development Group. "PREPARE TRANSACTION." PostgreSQL 18
    Documentation, SQL commands.
    <https://www.postgresql.org/docs/18/sql-prepare-transaction.html>

[^pg-config]:
    PostgreSQL Global Development Group. "Resource Consumption:
    max_prepared_transactions." PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/runtime-config-resource.html>

[^mysql-xa]:
    Oracle. "XA Transactions." MySQL 8.4 Reference Manual, section 15.3.8.
    <https://dev.mysql.com/doc/refman/8.4/en/xa.html>

[^mysql-xa-states]:
    Oracle. "XA Transaction States." MySQL 8.4 Reference Manual, section
    15.3.8.2. <https://dev.mysql.com/doc/refman/8.4/en/xa-states.html>

[^spanner]:
    Corbett et al. "Spanner: Google's Globally-Distributed Database." OSDI 2012.
    <https://www.usenix.org/system/files/conference/osdi12/osdi12-final-16.pdf>

[^crdb]:
    Cockroach Labs. "Transaction Layer." CockroachDB v26.4 documentation,
    Architecture.
    <https://docs.cockroachlabs.com/docs/stable/architecture/transaction-layer>

[^sagas]:
    Garcia-Molina, Salem. "Sagas." SIGMOD 1987.
    <https://doi.org/10.1145/38713.38742>

[^outbox]:
    Richardson. "Pattern: Transactional outbox." microservices.io.
    <https://microservices.io/patterns/data/transactional-outbox.html>
