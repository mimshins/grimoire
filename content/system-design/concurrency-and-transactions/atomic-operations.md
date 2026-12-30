---
title: Atomic and Commutative Operations
summary:
  How to change shared data correctly without holding a lock across a read and a
  write. Let the store do it in one step, make the write conditional, or make
  order irrelevant.
type: concept
status: reviewed
tags: [concurrency, consistency, databases, distributed-systems]
last-verified: 2026-12-30
aliases: [atomic operations, commutative operations]
terms:
  Read-modify-write: "#the-read-modify-write-cycle"
  Compare-and-set: "#compare-and-set"
  Optimistic locking: "#compare-and-set"

  G-Counter: "#commutative-operations-across-replicas"
  PN-Counter: "#commutative-operations-across-replicas"
requires:
  - ../core-concepts/transactions.md
---

# Atomic and Commutative Operations

## TL;DR

- It is a race to read a value, decide in application code, and write the result
  back. Two clients that read the same value write over each other, so one
  change is lost.
- An **atomic operation** moves the read, the check, and the write into the
  store as one step, for example `SET n = n - 1 WHERE n > 0`. It takes one round
  trip, and no client holds a lock.
- **Compare-and-set** covers what the store cannot compute. You write only if
  the version is still the one you read, and you redo the work if it is not. It
  is cheap when conflicts are rare, but on a hot record it causes a retry storm.
- Atomic, idempotent, and commutative are three different properties. An
  increment is atomic and commutative but not idempotent, so a blind retry
  counts twice.
- With commutative operations, replicas can accept writes independently and
  merge them without a conflict. None of this protects a rule that spans several
  rows or replicas, because that takes a transaction or coordination.

## Why it matters

A shop keeps the stock of an item in one counter. The obvious purchase code
reads it, checks it, and writes it back:

```ts
const n = await store.get("stock:42");
if (n > 0) await store.set("stock:42", n - 1);
```

Nothing stops a second request from running the same two lines between the `get`
and the `set`. Both read 2 and both write 1, so the shop sells two units but the
counter drops by one. This
[lost update](../core-concepts/transactions.md#anomalies) is the normal outcome.
Take three buyers and a stock of 2. Their reads and writes have 90 possible
orderings, and 84 of them sell a third unit. Only the 6 in which the buyers take
strict turns are correct (`scripts/experiments/atomic-operations.ts`).

The classic fix is a lock that you hold from the read to the write
([Locks and deadlocks](./locks-and-deadlocks.md)). It makes every buyer queue
across two network round trips. This entry covers the ways to get the right
answer without it.

## How it works

### The read-modify-write cycle

A _read-modify-write cycle_ is any change that a client computes from a value it
read earlier: read, modify in application code, write. It is unsafe whenever the
value can change between the read and the write, because the write then rests on
a stale read. The figure opens inside that window and runs each method below on
the same schedule.

```figure
name: stock-race
step: 3
alt:
  A step-by-step log of three clients each taking one unit from a stock of two,
  opening after all three have read 2. With read-then-write all three buy and
  the counter ends at 1. With an atomic decrement or with compare-and-set, two
  buy, the store turns one away, and the counter ends at 0.
guide:
  - "**Each row** is one step. The letter under A, B, or C says which client
    acted. **count** is the counter in the store after the step, with its
    version when the method uses one."
  - "**Stale** marks a write computed from a read that was already out of date.
    **Refused** marks a write the store rejected."
  - "**The list beside the log** says what each client holds and how often it
    retried. **Verdict** checks the counter against the units sold."
  - "Step read-then-write to its end. Then run the other two methods on the
    same schedule, and count the steps and the retries each one needs."
```

_Figure: On the same schedule, read-then-write sells three units of two, but a
check and a write done as one step sell exactly two._

The figure opens with A, B, and C all holding a read of 2. Step on, and each of
them writes 1, so the counter says 1 after three sales. On the same schedule,
the atomic decrement needs three steps, and C is told that nothing is left.
Compare-and-set gets the same result in eleven steps, because B is refused once
and C twice.

### Atomic operations

An operation is _atomic_ when the store applies it as one indivisible step. It
happens completely or not at all, and no other client can act between its read
and its write. ACID uses the word more narrowly, for all-or-nothing under
failure (see
[ACID, letter by letter](../core-concepts/transactions.md#acid-letter-by-letter)).
If you can phrase the change as one such operation, the window is gone, because
the value never leaves the store:

- **SQL.** `UPDATE stock SET n = n - 1 WHERE id = 42 AND n > 0`. At
  [PostgreSQL](../core-technologies/postgresql.md)'s default level, a second
  `UPDATE` of the same row waits for the first to commit. It then re-evaluates
  its `WHERE` clause against the updated row and applies its change to that
  version[^pg-iso]. The number of rows changed, 1 or 0, answers "did I get one?"
- **[Redis](../core-technologies/redis.md).** `INCR` reads, increments, and
  stores while no other client's command runs. Two clients that increment 10
  therefore always end at 12, never 11[^redis-strings].
- **[DynamoDB](../core-technologies/dynamodb.md).** An update expression such as
  `SET Price = Price + :incr` is an _atomic counter_: it changes the number
  without interfering with other writes[^ddb-items].

The limit is expressiveness: the store must be able to compute the new value
from the old one. Inside one process, the same idea is a CPU instruction. For
atomic variables and compare-and-swap at that level, see
[Concurrency primitives](./concurrency-primitives.md#atomic-variables-and-compare-and-swap).

### Compare-and-set

Sometimes the new value needs application code, such as a person who edits a
document or a call to another service. Then the store cannot compute it.
_Compare-and-set_ keeps the read-modify-write cycle and makes the write
conditional: "write this, but only if the record is still as I read it." The
store checks and writes as one atomic step, and the client holds no lock in
between.

The pattern bets that nobody else writes in the meantime, so it is also called
_optimistic locking_[^redis-tx]. It is the single-record form of the optimistic
concurrency control that
[How isolation is enforced](../core-concepts/transactions.md#how-isolation-is-enforced)
describes.

The condition is usually a version that every write advances. One version can
guard a whole
[aggregate](../../software-engineering/architecture/ddd-building-blocks.md#aggregates):

- **SQL.**
  `UPDATE doc SET body = $1, version = version + 1 WHERE id = $2 AND version = $3`.
  Zero rows changed means someone else wrote first.
- **DynamoDB.** A _conditional write_ succeeds only if the item's attributes
  meet the stated condition, and returns an error otherwise[^ddb-items].
- **HTTP.** A response carries an `ETag`, a validator for that representation.
  The client sends it back in `If-Match`, and the server must not perform the
  method if it no longer matches. The server may answer
  `412 Precondition Failed`. The stated purpose is to prevent the "lost update"
  problem[^rfc9110].

Priya and Leo both open an item's description at version 7. Priya corrects the
size and saves, which makes it version 8. Leo fixes a typo and saves on
condition that the version is still 7, so the store refuses him. A refused
writer reads again and **recomputes**, so Leo applies his fix to Priya's text.
If he sends his old text with the number 8 instead, the store accepts it. Her
correction is gone, and you have the lost update again.

Under contention you lose the bet. Of _k_ clients that read the same version,
exactly one can succeed, because the first success changes the version. If all
of them retry at once, they need _k_ rounds and _k_(_k_ + 1)/2 conditional
writes before every one of them succeeds. For 500 clients that is 125,250
writes.

The pattern fits the case that Redis describes for `WATCH`, its check-and-set.
Clients mostly touch different keys, so collisions are unlikely and you rarely
have to repeat the operation[^redis-tx].

### Atomic, idempotent, commutative

People often use these three words as if they were one, but each answers a
different question:

- _Atomic_: can anyone act in the middle of it? If not, it is safe against
  concurrent clients.
- _Idempotent_: does doing it twice equal doing it once? HTTP defines an
  idempotent method this way: several identical requests have the same intended
  effect as one[^rfc9110]. Such an operation is
  [safe to retry after a timeout](../reliability/timeouts-and-retries.md).
- _Commutative_: does the order of two operations change the result? If not, you
  can apply them in any order, which is what replicas need.

| Operation, sent as one command unless noted | Atomic | Idempotent                             | Commutative                |
| ------------------------------------------- | ------ | -------------------------------------- | -------------------------- |
| Read `n`, then `SET n` to it minus 1        | No     | No                                     | No: the steps interleave   |
| `SET n = 5`                                 | Yes    | Yes                                    | No: the later write wins   |
| `INCR n`, `SET n = n + 1`                   | Yes    | No: twice adds two[^ddb-items]         | Yes: any order, same sum   |
| `SET n = 5, version = 8 IF version = 7`     | Yes    | Yes: the repeat is refused[^ddb-items] | No: the first to land wins |
| Add an element to a set, or `n = max(n, x)` | Yes    | Yes                                    | Yes[^shapiro]              |

Commutativity belongs to a pair of operations. Increments commute with each
other and with decrements[^shapiro], but not with an overwrite. The middle
column is a production hazard. DynamoDB's documentation warns that a retried
atomic counter update can count twice. Where you cannot tolerate a miscount, it
points to a conditional update[^ddb-items]. The request-level fix is an
[idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys).

### Commutative operations across replicas

Everything above assumes one store that sees every write. Under
[multi-leader replication](../core-concepts/replication.md#multi-leader-replication),
two replicas accept writes to the same record without seeing each other's, and
something has to reconcile them later. If all concurrent operations commute,
there is nothing to reconcile. Every order of applying them is equivalent, so
the replicas converge to the same state. Data types built on this are
[CRDTs](../distributed-coordination/conflict-resolution.md#data-types-that-always-agree),
which means convergent or commutative replicated data types[^shapiro].

A counter is the smallest one. Replicas could ship operations ("+1"), since
addition and subtraction commute. But that needs a channel that delivers every
operation to every replica[^shapiro], and "+1" delivered twice counts twice.

If the replicas ship state instead, they need a merge, and a single integer has
no good one. Suppose two replicas each count one increment. If they merge by
`max`, they converge to 1, not 2. If they merge by addition, the merge is not
idempotent[^shapiro].

The _G-Counter_ (grow-only counter) solves both[^shapiro]:

- **State**: a vector with one entry per replica.
- **Increment**: a replica adds 1 to its own entry, and to no other.
- **Value**: the sum of the entries.
- **Merge**: the larger of the two values, entry by entry.

Count the same two increments again. One replica holds `[1, 0]` and the other
`[0, 1]`. They exchange states, both merge to `[1, 1]`, and the value is 2. If a
state arrives a second time, the maximum is still `[1, 1]`.

This merge is commutative, associative, and idempotent. States may therefore be
lost, arrive out of order, or arrive twice. The replicas still converge once new
state reaches each of them[^shapiro]. A decrement would break it, because taking
the maximum would undo it. The _PN-Counter_ therefore keeps two G-Counters, `P`
for increments and `N` for decrements. It merges each the same way and reports
sum(`P`) − sum(`N`)[^shapiro]. The [worked example](#worked-example) runs one.

## Trade-offs

| Approach                   | What it can express               | Under contention                               | What it costs                                                               |
| -------------------------- | --------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------- |
| Lock held across the cycle | Anything                          | Writers queue                                  | Round trips under a lock, and a stalled holder blocks the rest              |
| Atomic operation           | Only what the store can compute   | One statement each, which the store orders     | Usually not idempotent, and logic moves into the store's operation language |
| Compare-and-set            | Anything the application computes | One winner per round, and the others redo work | An extra read, retries, and every writer has to use it                      |
| Commutative operations     | Only operations that commute      | No conflict, on any replica                    | One vector entry per replica[^shapiro], and no rule across replicas         |

Use an atomic operation when the store can express the change. Use
compare-and-set when it cannot and conflicts are rare. Use a lock or a stricter
isolation level when conflicts are common. Two limits always apply.

**One record.** Each of the three lock-free tools protects a single record. A
rule across rows, such as one that debits one account and credits another, needs
a [transaction](../core-concepts/transactions.md). Its isolation level must
prevent the anomaly in question.
[Serializability](./serializability.md#schedules-and-serial-order) is the bar
for such interleavings.

**Convergence is not correctness.** Commutativity guarantees that replicas
agree, but it does not guarantee that the agreed state obeys a rule. Two
replicas that each see 1 can both decrement, and the merged value is −1. You
cannot enforce a global rule from local state[^shapiro]. A "stays above a
threshold" rule survives concurrent increments. It does not survive concurrent
decrements, which need coordination[^bailis].

## Failure modes

- **A retried increment counts twice.** The response is lost, the client sends
  the atomic update again, and the store applies it again[^ddb-items].
- **The check sits outside the step.** `if (get() > 0) decr()` uses an atomic
  decrement and is still a race. The decision rests on a stale read, so the
  counter goes negative. The condition has to be inside the operation.
- **Retry storm.** On a hot record, compare-and-set lets one writer through per
  round and sends the rest back to read, so the slowest client may never win.
  This costs time, while the other three failures store a wrong value and report
  success. Cap the attempts and
  [back off](../reliability/timeouts-and-retries.md#exponential-backoff), or
  move the record to an atomic operation.
- **One writer skips the condition.** Compare-and-set protects only against
  writers that use it, so one unconditional write overwrites the rest.

## In practice

- **[Kubernetes](../core-technologies/kubernetes.md)** gives every API object a
  `resourceVersion`. The API rejects an update that carries a stale one with
  `409 Conflict`, and it expects the client to handle the retry[^k8s].
- **Redis Active-Active** databases resolve concurrent string writes by last
  write wins. The exception is a string that you use with `INCR`. That counter
  accumulates every member's increments and decrements at each sync[^redis-aa].

## Worked example

**The situation.** A shop releases 100 units of a limited item, and 500 buyers
press "buy" in the same second. The stock is one row in the shop's primary
database. The product page also shows a like count. Three regions (`eu`, `us`,
`ap`) each accept writes to it and exchange state in the background. These are
givens of the exercise, not a real system.

The job has three parts:

- never sell unit 101
- keep a purchase to one round trip
- make the like count agree everywhere

The numbers come from `scripts/experiments/atomic-operations.ts`, in which every
buyer acts in each round and retries at once.

**Step 1 — Rule out read-then-write.** All 500 read 100 before the first write
lands, and each writes 99. That makes 500 sales, and a counter that says 99 are
left.

**Step 2 — Make the decrement atomic and conditional.** One statement per
purchase: `UPDATE stock SET n = n - 1 WHERE item_id = 42 AND n > 0`. That is 500
writes and no reads. The first 100 change a row. The other 400 change none, and
their buyers hear "sold out".

**Step 3 — Decide against compare-and-set for this row.** It is just as correct
but far more expensive, because each round has one winner. To sell the same 100
units, it needs 45,450 reads and 45,050 conditional writes, and the store
refuses 44,950 of those writes. Keep it where it fits: staff edit the item's
description with an `ETag` and `If-Match`, and two editors rarely collide.

**Step 4 — Check a failure: the retry.** A buyer's request times out after the
decrement committed, and the client sends it again. The decrement is not
idempotent, so the buyer takes a second unit. The fix is an
[idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys).
You record it with the order in the same transaction as the decrement. That
touches two rows, so the atomic statement is no longer enough on its own.

**Step 5 — Let the likes commute.** Each region keeps a PN-Counter and adds only
to its own entries. Before any exchange, `eu` holds `P = [4, 0, 0]`, `us` holds
`P = [0, 3, 0]` and `N = [0, 1, 0]`, and `ap` holds `P = [0, 0, 2]`. That is
nine likes and one unlike, which the regions see as 4, 2, and 2. A merge by
entry-wise maximum gives every region `P = [4, 3, 2]`, `N = [0, 1, 0]`, value 8.
The order of the merges does not matter, and a state that arrives twice changes
nothing.

```chart
type: bar
title: Like count each region reports
subtitle: A PN-Counter on three replicas; 9 likes and 1 unlike in total
labels: ["No exchange yet", "After eu–us", "After us–ap", "After ap–eu"]
series:
  - name: eu
    values: [4, 6, 6, 8]
  - name: us
    values: [2, 6, 8, 8]
  - name: ap
    values: [2, 2, 8, 8]
source: Computed by `scripts/experiments/atomic-operations.ts`.
```

_Figure: Each region counts alone, and three pairwise exchanges of state are
enough for all of them to report 8._

**Step 6 — Name what this did not solve.** The stock cannot move to the three
regions the same way. If a stock of 1 is a PN-Counter on two replicas, it looks
like 1 to both. Each sells it, and the merge reports −1. "Never below zero" is a
rule over the merged state. So the stock stays with one leader, or you split it
into allotments that each region may sell without asking[^bailis].

**The result.** One conditional `UPDATE` per purchase sells exactly 100 units in
500 statements, and the like count converges to 8 in every region. The retry
needed a transaction, and stock in several regions needs coordination.

## In an interview

**Bring it up when** two requests can change the same record, for example
inventory, a balance, a counter, or an edit screen. Bring it up also when the
interviewer asks "what if two users do this at once?"

**Say it in one breath:** "I won't read the stock and write it back. I'll send
one conditional update — decrement where stock is above zero — and treat zero
rows changed as sold out, so there is no lost update and no lock held across
round trips."

**Then name the cost you are accepting:**

- it protects one row
- the decrement is not idempotent, so the request needs an idempotency key
- anything across rows goes in a transaction

**Expect these follow-ups:**

- The client times out and retries. Did it buy two?
- The new value needs a call to another service. Now what?
- Ten thousand buyers hit one row. What does compare-and-set do then?
- Every region must accept writes. Which of your counters still work?

## Self-check

<details>
<summary>Two servers each run <code>n = GET stock</code>, then <code>DECR stock</code> if <code>n</code> is above zero. <code>DECR</code> is atomic. Can the stock go negative?</summary>

Yes. The decrement is atomic, but the decision to make it is not part of it, so
both servers can read 1 and both can decrement. The check has to live inside the
atomic step, as in a conditional update.

</details>

<details>
<summary>A client sends an increment and the connection drops before the reply. Is it safe to send again? What about a write conditional on <code>version = 7</code>?</summary>

The increment is not safe. It is atomic and commutative but not idempotent, so
if the first one landed, the retry counts twice. The conditional write is safe.
If the first one landed, the version is no longer 7, and the store refuses the
repeat.

</details>

<details>
<summary>Why does a G-Counter keep one entry per replica instead of a single number?</summary>

A single number has no merge that works. `max` loses concurrent increments, and
addition counts a state twice when that state arrives twice. With one entry per
replica, each entry has a single writer and only grows, so the entry-wise
maximum is always the newest value.

</details>

<details>
<summary>A team wants every region to sell from one stock counter, kept as a PN-Counter. What goes wrong?</summary>

The counter converges, but to a wrong answer. Two regions that each see one unit
left both sell it, and the merged value is −1. Commutativity gives agreement,
but it cannot give "never below zero". That rule needs one leader or a
per-region allotment.

</details>

## Related

- [Transactions](../core-concepts/transactions.md) — the lost update among the
  other anomalies, and what to use when one statement is not enough.
- [Concurrency primitives](./concurrency-primitives.md) — the same ideas inside
  one process: atomic variables and compare-and-swap.
- [Locks and deadlocks](./locks-and-deadlocks.md) — the pessimistic alternative
  when conflicts are the common case.
- [Serializability](./serializability.md) — what "correct" means once a change
  takes more than one step.
- [Replication](../core-concepts/replication.md#multi-leader-replication) — the
  write conflicts that commutative operations avoid.
- [Design a Ticket Booking System](../interview-problems/ticket-booking.md) — a
  conditional update that holds a seat, so two buyers cannot both take it.

## Sources

[^pg-iso]:
    PostgreSQL Global Development Group. "Transaction Isolation." PostgreSQL 18
    Documentation, section 13.2.
    <https://www.postgresql.org/docs/18/transaction-iso.html>

[^redis-strings]:
    Redis. "Redis Strings." Redis documentation.
    <https://redis.io/docs/latest/develop/data-types/strings/>

[^redis-tx]:
    Redis. "Transactions." Redis documentation.
    <https://redis.io/docs/latest/develop/using-commands/transactions/>

[^ddb-items]:
    Amazon Web Services. "Working with items and attributes in DynamoDB." Amazon
    DynamoDB Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/WorkingWithItems.html>

[^rfc9110]:
    Fielding, Nottingham, Reschke (eds.). "HTTP Semantics." RFC 9110,
    IETF, 2022. Sections 8.8.3, 9.2.2, 13.1.1, and 15.5.13.
    <https://www.rfc-editor.org/rfc/rfc9110.html>

[^shapiro]:
    Shapiro, Preguiça, Baquero, Zawirski. "A comprehensive study of Convergent
    and Commutative Replicated Data Types." INRIA Research Report 7506, 2011.
    <https://inria.hal.science/inria-00555588>

[^bailis]:
    Bailis, Fekete, Franklin, Ghodsi, Hellerstein, Stoica. "Coordination
    Avoidance in Database Systems (Extended Version)." 2014.
    <https://arxiv.org/abs/1402.2237>

[^k8s]:
    Kubernetes. "Kubernetes API Concepts." Kubernetes documentation.
    <https://kubernetes.io/docs/reference/using-api/api-concepts/>

[^redis-aa]:
    Redis. "Strings and bitfields in Active-Active databases." Redis Software
    documentation.
    <https://redis.io/docs/latest/operate/rs/databases/active-active/develop/data-types/strings/>
