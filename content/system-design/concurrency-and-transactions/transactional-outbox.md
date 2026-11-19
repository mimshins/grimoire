---
title: Transactional Outbox
summary:
  Write the business change and the message to publish in one local transaction,
  then let a relay publish it, so a crash can repeat an event but never lose or
  invent one.
type: concept
status: draft
tags: [transactions, messaging, distributed-systems, idempotency]
last-verified: 2026-11-19
aliases: [outbox pattern]
terms:
  Dual write: "#why-it-matters"
  Outbox table: "#the-outbox-table"
  Message relay: "#the-relay"
  Polling publisher: "#polling-the-table"
  Transaction log tailing: "#tailing-the-log"
  Inbox pattern: "#at-least-once-and-the-inbox"
requires:
  - ../core-concepts/transactions.md
  - ../core-concepts/message-queues.md
---

# Transactional Outbox

## TL;DR

- Updating a database and publishing a message is a _dual write_: a crash
  between the two loses the message or publishes one for a change that never
  committed.
- The outbox commits the change and an **outbox row** in one local transaction;
  a separate **relay** publishes the rows afterwards.
- The relay can crash after publishing and before recording it, so delivery is
  **at least once**: consumers deduplicate, usually with an **inbox** table.
- The relay **polls** the table (simple) or **tails the database log** (faster,
  lighter, more machinery). Reach for the outbox whenever a state change must be
  announced to other services.

## Why it matters

An order service marks an order paid and must tell shipping. The obvious code
does two things in a row: commit to its database, then publish `OrderPaid` to a
broker. Nothing makes those two writes one unit. The database and the broker
each have their own commit, and a broker such as
[Kafka](../core-technologies/kafka.md) cannot join a distributed (XA)
transaction with the database[^morling].

So each order of the two steps has its own gap[^morling][^aws]:

- **Commit, then publish.** The process dies, or the broker is down, after the
  commit. The order is paid and shipping never hears of it: a _lost message_.
- **Publish, then commit.** The event goes out, then the commit fails. Shipping
  packs an order that does not exist: a _phantom message_.

Retrying cannot close either gap: the process that would retry is the one that
died. [Two-phase commit](./distributed-transactions.md#two-phase-commit) across
both is usually not an option: one side may not support it, and it couples the
service to both systems at once[^richardson-outbox]. The outbox gets
all-or-nothing from the one transaction the service already has.

## How it works

### The outbox table

Give the service's own database a second table, the _outbox_, and write the
message there instead of to the broker, in the same transaction as the business
change[^richardson-outbox]. The [transaction](../core-concepts/transactions.md)
makes the two rows atomic: both commit or neither does. A message therefore
exists if and only if its change committed[^richardson-outbox].

```sql
BEGIN;
UPDATE orders SET status = 'paid' WHERE id = 42;
INSERT INTO outbox (id, aggregate_id, type, payload)
VALUES (gen_random_uuid(), '42', 'OrderPaid', '{"orderId": 42}');
COMMIT;
```

The row carries a unique event id, the id of the
[_aggregate_](../data-and-storage/cqrs-and-event-sourcing.md#aggregates-streams-and-expected-versions)
it concerns (here, the order), an event type, and the payload[^dbz-router]. In a
store without multi-table transactions, the outbox becomes a field on the record
being changed[^richardson-outbox], and the store's change stream carries it
out[^aws].

### The relay

A separate process, the _message relay_, reads committed outbox rows, publishes
each one to the broker, and then records that it did — by marking the row sent
or deleting it[^richardson-outbox]. It sees only committed rows, so a
rolled-back transaction never produces a message[^aws]. Everything after the
commit can fail and be retried, because the outbox row is still there.

```figure
name: outbox-crash-lanes
alt:
  Three lanes run the same order. Commit-then-publish loses the event when it
  crashes after the commit; publish-then-commit sends a phantom event when it
  crashes before the commit. The outbox ends consistent at every crash point
  except a relay crash after publishing, which sends the event twice.
guide:
  - "**Each lane** lists its steps in the order they run. **A filled square**
    ran; **✕** is where a process died; a struck-through step never ran."
  - "**order, outbox, sent** are the state so far: the order row, the outbox
    row, and how many events reached the broker."
  - "**The verdict** says whether database and broker agree. A red mark is a
    lost or phantom message; an amber mark is a duplicate."
  - "Try **after commit**, then **after publish**: each dual write fails at one
    of them, and the outbox's only bad outcome is a duplicate."
```

_Figure: The dual write fails in a different place depending on its order. The
outbox turns every crash into either nothing or a repeat._

### Polling the table

The simplest relay is a loop: select unsent rows oldest first, publish them,
wait for the broker's acknowledgement, mark them sent. It works with any SQL
database[^richardson-polling].

```sql
SELECT id, aggregate_id, type, payload FROM outbox
WHERE sent_at IS NULL ORDER BY seq LIMIT 500;
-- publish each row and wait for the broker to acknowledge, then:
UPDATE outbox SET sent_at = now() WHERE id = ANY($1);
```

Every message waits up to one poll interval, the query runs whether or not there
is work, and publishing in order is tricky[^richardson-polling] (see
[below](#ordering-per-aggregate)).

### Tailing the log

A database already records every change in its log — the
[write-ahead log](../core-concepts/transactions.md#durability-and-the-log) in
PostgreSQL, the binlog in MySQL, a stream in
[DynamoDB](../core-technologies/dynamodb.md)[^richardson-tailing]. A relay can
read the outbox inserts from that log instead of querying the table. This is
[change data capture](../data-and-storage/change-data-capture.md) pointed at one
table, with low overhead and near real-time delivery[^morling]. In PostgreSQL it
is
[logical decoding](../data-and-storage/change-data-capture.md#logical-decoding-and-replication-slots)
through a _replication slot_, which streams changes in the order they were made
on the server[^pg-logical]. The costs are database-specific setup and another
system to run, usually a Debezium connector on Kafka
Connect[^richardson-tailing][^dbz-router].

### Ordering per aggregate

Consumers need one aggregate's events in the order its transactions happened —
`OrderPaid` before `OrderCancelled` — even when several service instances wrote
them[^richardson-outbox]. Downstream, the aggregate id as the message key puts
all of one order's events on one partition, which a consumer reads in
order[^morling]
([why only per partition](../core-concepts/message-queues.md#ordering-and-partitions)).
Upstream, the relay must read them in order. A log tailer does so by
construction; a poller has a trap.

`seq` is assigned when a row is inserted, but the row becomes visible when its
transaction commits. Transaction A takes 7, B takes 8 and commits first; a
poller that remembers "highest `seq` sent" moves past 8 and never sees 7. A
PostgreSQL sequence does not even promise in-order values across sessions once
it caches them[^pg-sequence]. Selecting all unsent rows each time avoids the
skip. One order's events stay in order if each transaction updates the order's
row before inserting its outbox row: the second waits on the first's
[row lock](./locks-and-deadlocks.md#shared-and-exclusive-locks), so it takes its
`seq` only after the first has committed.

### At-least-once, and the inbox

A relay crash between publishing and marking leaves the row unsent, so the relay
publishes it again on restart[^richardson-outbox]. A log tailer has the same
gap: a PostgreSQL slot saves its position only at checkpoints and may resend
recent changes after a crash[^pg-logical], and Debezium tells consumers to
expect duplicates during recovery[^dbz-faq]. Marking first would trade the
duplicate for a lost message. So the outbox delivers
[at least once](../core-concepts/message-queues.md#delivery-guarantees), and
consumers make the repeat harmless.

The consumer-side counterpart of the outbox is the _inbox_: a table of the
message ids a consumer has processed. The handler inserts the id in the same
transaction as its own changes; the id is the primary key, so a repeat fails the
insert and the handler rolls back and skips it[^richardson-idempotent]. The
event id from the outbox row travels with the message — Debezium puts it in a
header — for exactly this[^dbz-router][^morling]. A side effect outside the
consumer's database, such as an email, needs the id passed on as an
[idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys).

### Cleaning up the outbox

An outbox that is only inserted into grows forever, and a poller's query slows
with it. A poller deletes rows when it publishes them, or marks them and purges
old ones in bounded batches; in PostgreSQL each deleted row is a dead tuple
until [VACUUM](../core-technologies/postgresql.md#vacuum) clears it. A log
tailer needs no rows at all: Debezium's example inserts the outbox row and
deletes it in the same transaction, because the connector reads the insert from
the log[^morling], and its router drops the delete events[^dbz-router]. The
inbox grows too; a consumer can drop ids older than the broker offset it has
committed, since those messages will not arrive again[^morling].

## Trade-offs

The choice inside the pattern is the relay.

|                      | Polling the table                                   | Tailing the log (CDC)                                       |
| -------------------- | --------------------------------------------------- | ----------------------------------------------------------- |
| Latency              | Up to one poll interval                             | Near real time[^morling]                                    |
| Load on the database | A query every interval, even when idle              | Reads the log; no query on the table                        |
| Ordering             | Careful: commit order is not id order               | Log order, by construction                                  |
| Operations           | Any SQL database, code you own[^richardson-polling] | Per-database setup, a connector to run[^richardson-tailing] |

The outbox's own costs: every event is written twice, consumers see it after a
delay, and they must be idempotent. The alternatives:

- **Two-phase commit** across database and broker, where both support it, with
  the blocking described in
  [Distributed Transactions](./distributed-transactions.md#the-in-doubt-window).
- **Write to the broker only**, and consume your own events into the database:
  one write, but a query right after the request may not see it. The outbox
  keeps
  [read-your-own-writes](../data-and-storage/read-scaling.md#reading-your-own-writes)[^morling].
- **[Event sourcing](../data-and-storage/cqrs-and-event-sourcing.md#event-sourcing-state-as-a-fold-over-events).**
  The events are the stored state, so there is nothing separate to
  publish[^richardson-outbox] — at the price of a different storage model.
- **Kafka transactions** do not replace the outbox. They give exactly-once
  processing between Kafka topics; a system outside Kafka, such as the service's
  database, has to cooperate on its own terms[^kafka-design].

## Failure modes

- **The relay publishes and crashes before marking.** The batch is published
  again on restart. Bound it with a batch limit; consumers deduplicate.
- **A stuck relay.** The table and the lag grow silently, because the service's
  writes still succeed. Alert on the age of the oldest unsent row. An abandoned
  PostgreSQL slot is worse: it keeps the database from removing write-ahead log
  and catalog rows, filling the disk, and in the extreme forces a shutdown to
  prevent
  [transaction ID wraparound](../core-technologies/postgresql.md#limits-and-failure-modes)[^pg-logical].
- **Parallel relays break order.** Two pollers using `SKIP LOCKED`
  ([explicit locking](./locks-and-deadlocks.md#explicit-locking)) each get an
  inconsistent view of the table[^pg-select], so one order's events can go out
  through different relays in the wrong order. Keep one active relay under a
  [lease](../distributed-coordination/leases-and-fencing.md#from-lock-to-lease),
  or split the rows by a hash of the aggregate id.
- **The outbox row written outside the transaction.** A separate connection or
  an auto-commit call turns the insert back into a second write. Test that
  rolling back the business change also removes the row.
- **The event schema coupled to the table.** A payload that is the business row
  serialized as it is breaks consumers on every column rename. Write an explicit
  event shape, so the internal model can change while the event stays
  stable[^morling]; Debezium's router passes the payload through
  unchanged[^dbz-router], so the shape is yours to version.

## In practice

- **Debezium's outbox event router** reads an outbox of event id, aggregate
  type, aggregate id, event type, and payload; routes each row to a topic named
  after the aggregate type, keyed by the aggregate id; and puts the event id in
  a header for deduplication[^dbz-router].
- **AWS's pattern guidance** describes a relational outbox table feeding SQS,
  and a DynamoDB variant where the event is an attribute of the item and
  DynamoDB Streams acts as the log[^aws].

## Worked example

**The situation.** A checkout service stores orders in PostgreSQL and must
publish `OrderPaid` to a Kafka topic read by shipping and by an email sender. At
peak it pays 300 orders per second, and each event is about 2 KB. The team does
not run Kafka Connect. Shipping must never miss a paid order, and should hear of
it within a second. These are the givens of the exercise, not measurements of a
real system.

**Step 1 — Write the event with the change.** The payment transaction updates
the order, then inserts the outbox row with the order id as `aggregate_id`. A
paid order without an event is now impossible: they commit together.

**Step 2 — Choose the relay.** With no Connect cluster, a poller is the smaller
step. Given a 250 ms interval and a batch limit of 500 rows: at peak each poll
finds 300 × 0.25 = 75 rows; an event waits up to 250 ms for the next poll, 125
ms on average — inside the one-second goal. If a poll and its publish finish
inside the interval, the relay can move 500 × 4 = 2,000 rows a second, 6.7 times
the peak.

**Step 3 — Keep the order.** One relay runs at a time, under a lease. It selects
all unsent rows by `seq`, never "above the last `seq` sent", and keys each
message by order id. Because each transaction updates the order row first, one
order's events get `seq` in commit order and reach one partition in that order.

```mermaid
flowchart TD
    accTitle: The checkout outbox, end to end
    accDescr: Checkout commits the order update and the outbox row together. Every 250 ms one leased relay reads unsent rows by seq, publishes them to Kafka keyed by order id, and marks them sent. Shipping records each event id in its inbox in the same commit as the shipment; the email sender passes the event id to its provider as an idempotency key.
    C[Checkout] -->|order and outbox row, one commit| P[Postgres outbox]
    P -->|every 250 ms, unsent rows by seq| R[Relay under a lease]
    R -->|keyed by order id, then mark sent| K[Kafka topic]
    K -->|at least once| S[Shipping]
    K -->|at least once| E[Email sender]
    S -->|event id and shipment, one commit| I[Inbox table]
    E -->|event id as idempotency key| M[Email provider]
```

_Figure: The request ends at the commit. The relay's loop and the consumer's
inbox turn a crash anywhere after it into a delay or a skipped repeat._

**Step 4 — Check a stuck relay.** The relay's host dies for 30 minutes. Checkout
keeps working; the outbox gains 300 × 1,800 = 540,000 rows, about 540,000 × 2 KB
≈ 1.1 GB. Back up, the relay gains 2,000 − 300 = 1,700 rows a second on the
backlog and catches up in 540,000 ÷ 1,700 ≈ 318 s, a little over 5 minutes. An
alert on an unsent row older than 10 s pages in the first minute.

**Step 5 — Check a duplicate.** The relay crashes after Kafka acknowledges a
batch and before the `UPDATE`, and republishes it on restart: 75 duplicates at
peak, at most 500. Shipping inserts each event id into its inbox in the same
transaction as the shipment, so repeats fail the insert and are skipped. The
email sender passes the event id to its provider as an idempotency key. A job
deletes sent rows older than a minute: about 300 × 60 = 18,000 rows, 36 MB.

**The result.** One local transaction, one leased poller at 250 ms, and an inbox
per consumer: no paid order goes unannounced, events arrive in about 125 ms on
average, and a 30-minute relay outage drains in about 5 minutes. The outbox did
not solve a paid order that shipping cannot fulfil — undoing it across services
is a [saga](./saga.md) — and the `OrderPaid` payload is now a contract that has
to be versioned like an API.

## In an interview

**Bring it up when** a service writes to its database and must also notify
others: any "and then we publish an event".

**Say it in one breath:** "A crash between the commit and the publish loses the
event, so the service writes it to an outbox table in the same transaction, a
relay publishes it — polling, or CDC with Debezium — and consumers deduplicate
by event id, since the relay is at-least-once."

**Then name the cost you are accepting:** a delay before consumers see the
event, idempotent consumers, and one more component to run and watch.

**Expect these follow-ups:**

- How does the relay keep events of one order in order, and what happens if you
  run two relays?
- The relay crashes after publishing. What does the consumer see?
- Why not Kafka transactions, or two-phase commit?
- Polling or CDC — what would make you switch?

## Self-check

<details>
<summary>A service publishes an event first and commits second, so that the event is never lost. What can still go wrong?</summary>

The commit can fail, or the process die, after the publish: consumers act on a
change the database never recorded. Swapping the order swaps a lost message for
a phantom one; only one commit for both removes the gap.

</details>

<details>
<summary>A poller remembers the highest sequence number it has published and asks only for rows above it. Why can this skip an event?</summary>

Numbers are taken at insert, but rows become visible at commit, and the two
orders can differ. If row 8 commits before row 7, the poller sends 8, moves its
mark past 7, and never sees 7. Selecting every unsent row avoids it.

</details>

<details>
<summary>To double throughput, a team runs two pollers with <code>SKIP LOCKED</code>. What breaks, and how would you scale instead?</summary>

Per-aggregate order: each poller skips rows the other has locked, so an order's
second event can go out before its first. Split the rows by a hash of the
aggregate id, one relay per slice, or move to log tailing.

</details>

<details>
<summary>The service's database is PostgreSQL and its broker is Kafka. Do Kafka transactions make the outbox unnecessary?</summary>

No. Kafka transactions make writes to Kafka partitions and consumer offsets
atomic with each other. The PostgreSQL commit is outside them, so the gap
between the database commit and the publish is still there.

</details>

## Related

- [Message Queues](../core-concepts/message-queues.md) — delivery guarantees,
  partitions, and why consumers must be idempotent anyway.
- [Saga Pattern](./saga.md) — each saga step publishes through an outbox.
- [Distributed Transactions](./distributed-transactions.md) — the atomic
  alternative the outbox avoids.
- [Change Data Capture](../data-and-storage/change-data-capture.md) — the
  technique behind a log-tailing relay.
- [Kafka](../core-technologies/kafka.md) — the usual broker, and what its
  transactions cover.
- [PostgreSQL](../core-technologies/postgresql.md) — the write-ahead log,
  replication slots, and vacuum, which a relay leans on.

## Sources

[^richardson-outbox]:
    Richardson, Chris. "Pattern: Transactional outbox." microservices.io.
    <https://microservices.io/patterns/data/transactional-outbox.html>

[^richardson-polling]:
    Richardson, Chris. "Pattern: Polling publisher." microservices.io.
    <https://microservices.io/patterns/data/polling-publisher.html>

[^richardson-tailing]:
    Richardson, Chris. "Pattern: Transaction log tailing." microservices.io.
    <https://microservices.io/patterns/data/transaction-log-tailing.html>

[^richardson-idempotent]:
    Richardson, Chris. "Pattern: Idempotent Consumer." microservices.io.
    <https://microservices.io/patterns/communication-style/idempotent-consumer.html>

[^morling]:
    Morling, Gunnar. "Reliable Microservices Data Exchange With the Outbox
    Pattern." Debezium blog, 2019.
    <https://debezium.io/blog/2019/02/19/reliable-microservices-data-exchange-with-the-outbox-pattern/>

[^dbz-router]:
    Debezium. "Outbox Event Router." Debezium documentation, stable (3.7).
    <https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html>

[^dbz-faq]:
    Debezium. "Frequently Asked Questions." Debezium documentation.
    <https://debezium.io/documentation/faq/>

[^aws]:
    Amazon Web Services. "Transactional outbox pattern." AWS Prescriptive
    Guidance: Cloud design patterns, architectures, and implementations.
    <https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html>

[^kafka-design]:
    Apache Kafka. "Design." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/design/design/>

[^pg-logical]:
    PostgreSQL Global Development Group. "Logical Decoding Concepts." PostgreSQL
    18 Documentation, section 47.2.
    <https://www.postgresql.org/docs/18/logicaldecoding-explanation.html>

[^pg-select]:
    PostgreSQL Global Development Group. "SELECT" (The Locking Clause).
    PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/sql-select.html>

[^pg-sequence]:
    PostgreSQL Global Development Group. "CREATE SEQUENCE." PostgreSQL 18
    Documentation. <https://www.postgresql.org/docs/18/sql-createsequence.html>
