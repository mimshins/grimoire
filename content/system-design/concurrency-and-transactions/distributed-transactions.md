---
title: Distributed Transactions
summary:
  One transaction across several databases or services, committed everywhere or
  nowhere — and what two-phase commit costs when a participant or the
  coordinator fails.
type: concept
status: draft
tags: [transactions, distributed-systems, databases, consensus]
last-verified: 2026-11-19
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
  services and must commit in all of them or none, though each can fail alone.
- **Two-phase commit**: every participant makes its work durable and votes; only
  if all vote yes does the coordinator log "commit" and tell them.
- After voting yes, a participant is **in doubt**: it holds its locks and can
  neither commit nor abort. If the coordinator dies there, everyone waits.
- A logged decision survives a coordinator crash; no record means abort.
  Replicating it with consensus, as Spanner does, keeps one crash from stalling
  everyone.
- It costs round trips, locks held across the network, and availability no
  better than all participants together. Between services, use a saga or an
  outbox.

## Why it matters

A transfer moves 40 from an account on one database to an account on another.
Each database can make its own half atomic, as the
[Transactions](../core-concepts/transactions.md#across-databases) entry
explains. Neither can make the _pair_ atomic. Commit the debit, crash before the
credit, and the money is gone; commit the credit first and it is created from
nothing.

The hard part is that every participant fails independently: one database is
down, another is slow, a message is lost, and silence looks the same as death. A
commit protocol has to guarantee, through all of that, that no participant
commits while another aborts, that a commit happens only if every participant
agreed, and that a decision, once made, is never reversed[^gray-lamport].

## How it works

### Two-phase commit

The classic protocol has one _coordinator_ (a transaction manager) and several
_participants_ (resource managers: the databases or services holding the
data)[^gray-lamport]. The work itself is already done; two-phase commit only
decides how it ends[^mysql-xa].

1. **Vote.** The coordinator asks every participant to prepare. A participant
   that can commit writes everything it needs to commit to stable storage, then
   answers yes. One that cannot answers no and aborts at once[^bhg][^xa].
2. **Decide.** If every vote is yes, the coordinator decides commit; one no, or
   a vote that does not arrive in time, means abort[^gray-lamport]. It sends the
   decision to every participant that voted yes, and each one applies it[^bhg].

A yes vote is a promise: "whatever you decide, I can carry it out, even after a
crash." Having made it, the participant gives up the right to abort on its
own[^bhg].

### The decision log

Both sides write before they speak. A participant writes a _yes record_ before
sending its yes; the coordinator writes a _commit record_ before sending
commit[^bhg]. The coordinator's record is the commit point: from that write on,
the transaction is committed, even if no participant has heard yet.

Recovery reads these records. A coordinator that restarts and finds a commit
record sends commit again. One that finds no record may decide abort, because no
participant can have been told to commit[^bhg]. That rule is why the record must
come before the messages. XA makes it the default, _presumed rollback_: the
coordinator records commit decisions and the list of participants, and records
nothing for an abort[^xa].

### The in-doubt window

Between voting yes and hearing the decision, a participant is _in doubt_ — the
textbook term is its _uncertainty period_[^bhg]. It cannot abort, because the
coordinator may already have logged commit; it cannot commit, because another
participant may have voted no. It also keeps every lock it took, so rows it
wrote stay blocked for other transactions[^pg-prepare].

If the coordinator fails after everyone has voted yes, nobody alive knows the
outcome, and the participants wait until it is repaired[^gray-lamport]. Asking
each other helps only if one of them already heard the decision or had not yet
voted; if all of them voted yes and none heard back, they are stuck
together[^bhg].

```figure
name: two-phase-commit
alt:
  A coordinator and three participants across six steps of two-phase commit.
  Crashing the coordinator before it logs its decision leaves the participants
  in doubt until it restarts and aborts; crashing it after logging leaves them
  in doubt until it restarts and commits.
guide:
  - "**Each column** is a process and **each row** one step, top to bottom;
    the outlined row is the current step. A cell names the state and, below
    it, whether that process still holds its locks."
  - "**PREPARED** (amber outline) has voted yes and waits. **IN DOUBT** (red
    outline) is prepared with the coordinator down: it can do nothing."
  - "**COMMITTED** (green outline) and **ABORTED** (gray outline) are final;
    their locks are released."
  - "**P2 votes** makes one participant vote no; **coordinator crashes** picks
    when the coordinator dies."
  - "Try a crash before logging, then after logging, and step to the end both
    times: the same yes votes end in abort, then in commit."
```

_Figure: A crash before the decision is logged forces an abort; a crash after it
delays the commit. Either way the participants hold their locks for the whole
outage._

### Three-phase commit

Three-phase commit adds a round between the vote and the commit. Once all votes
are yes, the coordinator sends _pre-commit_ and waits for every participant to
acknowledge it; only then does it send commit. Survivors who find that none of
them got past voting can safely abort without the coordinator[^bhg]. The price
is an extra round, and an assumption that a silent process has crashed rather
than been cut off: under a network partition the basic protocol can reach
inconsistent decisions. Its 1987 textbook treatment noted that it was not used
in practice, because the cases in which 2PC blocks are rare enough[^bhg].

### Replicated coordinators

Two-phase commit blocks because the decision lives in one place, the
coordinator's log on one machine[^gray-lamport]. No protocol avoids blocking if
messages can be lost or every process can crash[^bhg], but blocking on a
_single_ failure can be removed by replicating the decision. _Paxos Commit_ runs
a [consensus](../distributed-coordination/consensus-and-raft.md) instance per
participant's vote across 2F+1 coordinators, and makes progress while any F+1 of
them work[^gray-lamport]. In the normal case it needs one more message delay
than two-phase commit and more messages — 17 against 12 for five co-located
participants with F = 1 — but the same stable-storage write delays. Two-phase
commit is the special case with a single coordinator, F = 0[^gray-lamport].
Distributed databases do the same thing in a different shape: they run two-phase
commit between groups that are each replicated by consensus (see
[In practice](#in-practice)).

### XA and prepared transactions

The X/Open _XA_ specification is the standard interface between a transaction
manager and resource managers. It defines the prepare and commit calls, presumed
rollback, and recovery: on request, a resource manager lists the transactions it
has prepared but not finished[^xa].

Databases expose the participant side as a _prepared transaction_:

- **[PostgreSQL](../core-technologies/postgresql.md)**:
  `PREPARE TRANSACTION 'id'` stores the transaction on disk and detaches it from
  the session; `COMMIT PREPARED` or `ROLLBACK PREPARED` from any session
  finishes it, and `pg_prepared_xacts` lists the pending ones[^pg-prepare]. The
  feature is off by default: `max_prepared_transactions` is zero[^pg-config].
- **MySQL**: InnoDB implements XA. `XA START` … `XA END`, `XA PREPARE`, then
  `XA COMMIT` or `XA ROLLBACK`; `XA RECOVER` lists prepared transactions. The
  client program acts as the transaction manager[^mysql-xa][^mysql-xa-states].

## Trade-offs

- **Round trips.** Committing takes four message delays and 3N − 1 messages for
  N participants, plus durable writes at the participants and the
  coordinator[^gray-lamport].
- **Locks held across the network.** A prepared participant keeps its locks
  until the decision arrives[^pg-prepare], so lock hold time grows from one
  local commit to a prepare round, a logged decision, and a commit round.
  Contended rows feel it first; see
  [Locks and Deadlocks](./locks-and-deadlocks.md#lock-waits-and-timeouts).
- **Availability multiplies down.** The transaction commits only if every
  participant and the coordinator are up. With independent failures, three
  components at 99.9% each give 0.999³ ≈ 99.7%.
- **Coupling.** Every participant must support prepare, speak the same protocol,
  and trust the same coordinator.
  [Message brokers](../core-concepts/message-queues.md) and third-party APIs
  often cannot, and tying one service's commit to another's uptime is usually
  undesirable[^outbox].

Microservices therefore tend to avoid 2PC. A [saga](./saga.md) runs a sequence
of local transactions and, if one fails, runs
[compensating transactions](./saga.md#compensation-is-not-rollback) for the
steps already done[^sagas]. A [transactional outbox](./transactional-outbox.md)
writes an outgoing message into the same local transaction as the data, and a
relay publishes it afterwards[^outbox]. Both give up isolation between the steps
in exchange for independence.

## Failure modes

- **The coordinator crashes in the in-doubt window.** Every prepared participant
  waits with its locks held until the coordinator returns[^gray-lamport]. A
  coordinator that loses its log loses the outcome.
- **A participant never answers.** Before it votes, the coordinator
  [times out](../reliability/timeouts-and-retries.md#timeouts) and
  aborts[^gray-lamport]. After it voted yes and the decision was commit, the
  others commit and the silent one must be told later: the coordinator keeps
  retrying, and the participant, on restart, finds its yes record and
  asks[^bhg].
- **Heuristic decisions.** A resource manager — or an operator acting by hand —
  commits or rolls back a prepared branch on its own and releases the locks. If
  the coordinator decided the other way, the transaction is now half committed.
  XA requires the resource manager to report such a decision and remember it
  until told to forget[^xa].
- **Orphaned prepared transactions.** A prepared transaction nobody finishes
  keeps its locks, blocks VACUUM from reclaiming space, and in the extreme can
  force PostgreSQL to shut down to avoid
  [transaction ID wraparound](../core-technologies/postgresql.md#limits-and-failure-modes)[^pg-prepare].
  Monitor `pg_prepared_xacts` or `XA RECOVER` for old
  entries[^pg-prepare][^mysql-xa-states].

## In practice

- **Spanner** runs two-phase commit between
  [Paxos](../distributed-coordination/consensus-and-raft.md#paxos-and-its-relatives)
  groups. One participant group's leader acts as coordinator; each participant
  logs its prepare record through Paxos, and the coordinator logs the commit
  record the same way, so the coordinator's state survives a machine failure.
  The designers note that running two-phase commit over Paxos mitigates its
  availability problems[^spanner]. Its commit timestamps come from TrueTime,
  covered in
  [Time and Clocks](../distributed-coordination/time-and-clocks.md#bounded-uncertainty-truetime-and-commit-wait).
- **CockroachDB** keeps a transaction record in the range of the transaction's
  first write, replicated with Raft, and its writes as _write intents_ —
  provisional values that also act as locks and point back to the record. A
  coordinator [heartbeats](../distributed-coordination/failover.md#detect) the
  record; when the heartbeats stop, other transactions can treat it as aborted
  instead of waiting forever. Its _parallel commits_ protocol cuts commit
  latency from two rounds of consensus to one[^crdb].

## Worked example

**The situation.** A wallet's ledger is split across two PostgreSQL databases by
account, shard A and shard B. A transfer between accounts on different shards
must debit one and credit the other atomically. The givens of this exercise: a
round trip from the application to any database is 1 ms, a durable log write is
2 ms, each database is available 99.95% of the time, and one popular merchant
account on shard B receives most transfers.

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

`max_prepared_transactions` must be raised above zero on both shards first.

**Step 2 — Price the locks.** In one database, the merchant's row is locked from
the `UPDATE` until a commit that costs a round trip and a durable write, 3 ms.
Here it is locked through three such rounds — prepare, the decision insert,
commit prepared — so 3 × 3 = 9 ms. Transfers to that one merchant serialize on
its row, so their ceiling drops from about 1000 / 3 ≈ 333 per second to 1000 / 9
≈ 111.

**Step 3 — Place the decision log.** On a third database, a transfer needs three
machines up: 0.9995³ ≈ 99.85%, about 65 minutes a month without cross-shard
transfers (0.15% of 43,200 minutes), against 21.6 minutes for a single database.
Keeping `decisions` on shard A, in its own local transaction, cuts that to
0.9995² ≈ 99.90%, about 43 minutes.

**Step 4 — Survive a coordinator crash.** The application dies between the
prepares and the commits. Both shards hold prepared transactions, and the
merchant row stays locked: if a restart takes 20 s (a given), and 100 transfers
a second target that merchant, about 2,000 of them queue or time out. On start,
a recovery job finishes every prepared `xfer-` transaction it finds.

```mermaid
flowchart TD
    accTitle: Recovering prepared transfers
    accDescr: For each prepared transaction found on a shard, the recovery job looks up its decision row. Commit means commit prepared; abort means rollback prepared; no row means it first tries to insert an abort row, and the unique key decides which outcome wins.
    A[Prepared xfer found on a shard] --> B{Decision row?}
    B -->|commit| C[COMMIT PREPARED]
    B -->|abort| D[ROLLBACK PREPARED]
    B -->|none| E[Insert abort row]
    E -->|insert wins| D
    E -->|commit row exists| C
```

_Figure: "No decision" becomes abort only by winning the same unique row the
coordinator commits through, so recovery cannot roll back a transfer that a
still-running coordinator is about to commit._

**Step 5 — Name what it did not solve.**

- The coordinator is still one process at a time. While it is down, the locked
  merchant row stalls traffic; only a replicated coordinator, or a database that
  does this internally, removes that.
- The card network that funds a top-up cannot prepare. That step needs a
  [saga](./saga.md) with a compensating refund, not 2PC.

**The result.** Cross-shard transfers commit atomically and recover from a
coordinator crash, at three times the lock hold time — about 111 transfers a
second to one merchant instead of 333 — and roughly 43 minutes of monthly
downtime instead of 22.

## In an interview

**Bring it up when** one request must change data that lives in two shards, two
databases, or two services, and the business cannot tolerate one half without
the other.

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

Abort. On restart it finds no decision record, and since a commit is only ever
sent after the record is written, no participant can have committed. The yes
votes are wasted, but nothing is inconsistent.

</details>

<details>
<summary>Why can a participant abort freely before voting but not after voting yes?</summary>

Before voting, the coordinator cannot decide commit without its vote, so an
abort contradicts nobody. After a yes vote, the coordinator may already have
logged commit and told others, so a unilateral abort could leave one participant
committed and another aborted.

</details>

<details>
<summary>All three participants voted yes and the coordinator is down. Can they settle the outcome among themselves?</summary>

No. Each knows only that every vote it saw was yes; none knows whether the
coordinator logged commit or timed out and chose abort. They could settle it
only if one had heard the decision or had not voted.

</details>

<details>
<summary>How does running 2PC between consensus groups, as Spanner does, change the failure picture?</summary>

The coordinator is a replicated group, not a machine. Its prepare and commit
records are written through consensus, so losing the leader elects another that
already has the log, and the in-doubt window lasts an election instead of a
repair.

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
    <https://www.cockroachlabs.com/docs/stable/architecture/transaction-layer>

[^sagas]:
    Garcia-Molina, Salem. "Sagas." SIGMOD 1987.
    <https://doi.org/10.1145/38713.38742>

[^outbox]:
    Richardson. "Pattern: Transactional outbox." microservices.io.
    <https://microservices.io/patterns/data/transactional-outbox.html>
