---
title: Transactional Outbox
summary:
  Write the business change and its message in one local transaction, then let a
  relay publish it. A crash can then repeat an event but never lose or invent
  one.
type: concept
status: reviewed
tags: [transactions, messaging, distributed-systems, idempotency]
last-verified: 2026-12-30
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

- Updating a database and publishing a message is a _dual write_. A crash
  between the two loses the message or publishes one for a change that never
  committed.
- The outbox commits the change and an **outbox row** in one local transaction.
  A separate **relay** publishes the rows afterwards.
- The relay can crash after publishing and before recording it, so delivery is
  **at least once**. Consumers deduplicate, usually with an **inbox** table.
- The relay **polls** the table (simple) or **tails the database log** (faster,
  lighter, more machinery). Reach for the outbox whenever you must announce a
  state change to other services.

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
  packs an order that was never paid: a _phantom message_.

Retrying cannot close either gap, because the process that would retry can be
the one that died.
[Two-phase commit](./distributed-transactions.md#two-phase-commit) across both
is usually not an option. One side may not support it, and it couples the
service to both systems at once[^richardson-outbox]. The outbox gets
all-or-nothing from the one transaction the service already has.

## How it works

### The outbox table

Give the service's own database a second table, the _outbox_. Write the message
there instead of to the broker, in the same transaction as the business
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
that you change[^richardson-outbox], and the store's change stream carries it
out[^aws].

### The relay

A separate process, the _message relay_, reads committed outbox rows and
publishes each one to the broker. Then it records that it did
so[^richardson-outbox], by marking the row sent or deleting it. It sees only
committed rows, so a rolled-back transaction never produces a message[^aws].
Everything after the commit can fail and be retried, because the outbox row is
still there.

```figure
name: outbox-crash-lanes
alt:
  Three lanes run the same order. Commit-then-publish loses the event when it
  crashes after the commit. Publish-then-commit sends a phantom event when it
  crashes before the commit. The outbox ends consistent at every crash point
  except a relay crash after publishing, which sends the event twice.
guide:
  - "**Each lane** lists its steps in the order they run. **A filled square**
    ran, **✕** is where a process died, and a struck-through step never ran."
  - "**order, outbox, sent** are the state so far: the order row, the outbox
    row, and how many events reached the broker."
  - "**The verdict** says whether database and broker agree. A red mark is a
    lost or phantom message, and an amber mark is a duplicate."
  - "Try **after commit**, then **after publish**: each dual write fails at one
    of them, and the outbox's only bad outcome is a duplicate."
```

_Figure: The dual write fails in a different place depending on its order. The
outbox turns every crash into either nothing or a repeat._

The figure opens with a crash just after the commit. In the first lane the order
is saved and 0 events were sent, so shipping never hears of it. The second lane
is consistent here, because it published earlier. Move the crash to before the
commit and run to the end. Now that lane fails instead: 1 event is out for an
order that was rolled back. The outbox lane agrees both times, because its row
commits or rolls back with the order.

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

A database already records every change in its log. In PostgreSQL that is the
[write-ahead log](../core-concepts/transactions.md#durability-and-the-log), in
MySQL the binlog, and in [DynamoDB](../core-technologies/dynamodb.md) a stream
that you enable on the table[^richardson-tailing][^aws]. A relay can read the
outbox inserts from that log instead of querying the table. This is
[change data capture](../data-and-storage/change-data-capture.md) pointed at one
table, with low overhead and near real-time delivery[^morling]. In PostgreSQL it
is
[logical decoding](../data-and-storage/change-data-capture.md#logical-decoding-and-replication-slots)
through a _replication slot_, which streams changes in the order they were made
on the server[^pg-logical]. The costs are database-specific
setup[^richardson-tailing] and another system to run, for example a Debezium
connector on Kafka Connect[^morling].

### Ordering per aggregate

Consumers need one
[aggregate's](../../software-engineering/architecture/ddd-building-blocks.md#aggregates)
events in the order its transactions happened, such as `OrderPaid` before
`OrderCancelled`. They need that order even when several service instances wrote
the events[^richardson-outbox]. Downstream, use the aggregate id as the message
key. That puts all of one order's events on one partition, which a consumer
reads in order[^morling]
([why only per partition](../core-concepts/message-queues.md#ordering-and-partitions)).
Upstream, the relay must read them in order. A log tailer does so by
construction, but a poller has a trap.

The database assigns `seq` when you insert a row, but the row becomes visible
when its transaction commits. Transaction A, for order 42, takes 7. Transaction
B, for order 43, takes 8 and commits first. The poller here remembers the
"highest `seq` sent":

```mermaid
sequenceDiagram
    accTitle: A poller skips an event that commits late
    accDescr: Transaction A inserts row 7 and stays open. Transaction B inserts row 8 and commits. The poller asks for rows above 6, gets only 8, and remembers 8. A then commits, and the poller asks for rows above 8, so it never sees row 7.
    participant A as Transaction A
    participant B as Transaction B
    participant O as Outbox
    participant P as Poller
    A->>O: insert seq 7
    B->>O: insert seq 8
    B->>O: commit
    P->>O: rows above 6?
    O-->>P: 8
    Note over P: remembers 8
    A->>O: commit
    P->>O: rows above 8?
    O-->>P: none
```

_Figure: Row 7 becomes visible only after the poller has moved past it._

Order 42 is paid, its event is in the table, and shipping never hears of it. The
lost message is back. A PostgreSQL sequence does not even promise in-order
values across sessions once it caches them[^pg-sequence]. Selecting all unsent
rows each time avoids the skip, because row 7 is still unsent at the next poll.

One order's events stay in order under two conditions. The sequence must not
cache, which is PostgreSQL's default[^pg-sequence]. Each transaction must also
update the order's row before it inserts its outbox row. The second transaction
then waits on the first's
[row lock](./locks-and-deadlocks.md#shared-and-exclusive-locks), so it takes its
`seq` only after the first one commits. With no cache, that `seq` is higher.

### At-least-once, and the inbox

A relay crash between publishing and marking leaves the row unsent, so the relay
publishes it again on restart[^richardson-outbox]. A log tailer has the same
gap. A PostgreSQL slot saves its position only at checkpoints and may resend
recent changes after a crash[^pg-logical]. Debezium also tells consumers to
expect duplicates during recovery[^dbz-faq]. Marking first would trade the
duplicate for a lost message. So the outbox delivers
[at least once](../core-concepts/message-queues.md#delivery-guarantees), and
consumers make the repeat harmless.

The consumer-side counterpart of the outbox is the _inbox_: a table of the
message ids a consumer processed. The handler inserts the id in the same
transaction as its own changes. The id is the primary key, so a repeat fails the
insert, and the handler rolls back and skips it[^richardson-idempotent]. If
`OrderPaid` for order 42 arrives twice, shipping still creates one shipment. The
event id from the outbox row travels with the message for exactly this purpose,
and Debezium puts it in a header[^dbz-router][^morling]. A side effect outside
the consumer's database, such as an email, needs the id passed on as an
[idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys).

### Cleaning up the outbox

An outbox that only receives inserts grows forever, and a poller's query slows
with it. A poller deletes rows when it publishes them, or marks them and purges
old ones in bounded batches. In PostgreSQL each deleted row is a dead tuple
until [VACUUM](../core-technologies/postgresql.md#vacuum) clears it. A log
tailer needs no rows at all. Debezium's example inserts the outbox row and
deletes it in the same transaction, because the connector reads the insert from
the log[^morling]. Its router then drops the delete events[^dbz-router].

The inbox grows too. A consumer can drop ids older than the broker offset it
committed, since those messages will not arrive again[^morling]. But a relay
that restarts can publish an event a second time, and that copy gets a new
offset. So keep the ids for longer than a relay could take to repeat itself.

## Trade-offs

The choice inside the pattern is the relay.

|                      | Polling the table                                   | Tailing the log (CDC)                                       |
| -------------------- | --------------------------------------------------- | ----------------------------------------------------------- |
| Latency              | Up to one poll interval                             | Near real time[^morling]                                    |
| Load on the database | A query every interval, even when idle              | Reads the log, with no query on the table                   |
| Ordering             | Careful: commit order is not id order               | Log order, by construction                                  |
| Operations           | Any SQL database, code you own[^richardson-polling] | Per-database setup, a connector to run[^richardson-tailing] |

Start with polling when a delay of one interval is acceptable and nobody runs a
connector yet. Move to tailing when that delay is too long, or when the extra
queries load the database too much.

The outbox has costs of its own. You write every event twice, consumers see it
after a delay, and they must be idempotent. The alternatives:

- **Two-phase commit** across database and broker, where both support it, with
  the blocking described in
  [Distributed Transactions](./distributed-transactions.md#the-in-doubt-window).
- **Write to the broker only**, and consume your own events into the database.
  That is one write, but a query right after the request may not see it. The
  outbox keeps
  [read-your-own-writes](../data-and-storage/read-scaling.md#reading-your-own-writes)[^morling].
- **[Event sourcing](../data-and-storage/cqrs-and-event-sourcing.md#event-sourcing-state-as-a-fold-over-events).**
  The events are the stored state, so one write saves the change and its event.
  The event store then has to deliver the events to subscribers[^richardson-es].
  The price is a different storage model.
- **Kafka transactions** do not replace the outbox. They give exactly-once
  processing between Kafka topics. A system outside Kafka, such as the service's
  database, has to cooperate on its own terms[^kafka-design].

## Failure modes

- **The relay publishes and crashes before marking.** The relay publishes the
  batch again on restart. Bound the batch with a limit, and let consumers
  deduplicate.
- **A stuck relay.** The table and the lag grow silently, because the service's
  writes still succeed. Alert on the age of the oldest unsent row. An abandoned
  PostgreSQL slot is worse. It keeps the database from removing write-ahead log
  and catalog rows, which can fill the disk. In the extreme it can force a
  shutdown to prevent
  [transaction ID wraparound](../core-technologies/postgresql.md#limits-and-failure-modes)[^pg-logical].
- **Parallel relays break order.** Two pollers using `SKIP LOCKED`
  ([explicit locking](./locks-and-deadlocks.md#explicit-locking)) each get an
  inconsistent view of the table[^pg-select]. So one order's events can go out
  through different relays in the wrong order. Keep one active relay under a
  [lease](../distributed-coordination/leases-and-fencing.md#from-lock-to-lease),
  or split the rows by a hash of the aggregate id.
- **The outbox row written outside the transaction.** A separate connection or
  an auto-commit call turns the insert back into a second write. Lost and
  phantom messages are then possible again, and no error says so. Test that
  rolling back the business change also removes the row.
- **The event schema coupled to the table.** A payload that is the business row
  serialized as it is breaks consumers on every column rename. Write an explicit
  event shape, so the internal model can change while the event stays
  stable[^morling]. Debezium's router passes the payload through
  unchanged[^dbz-router], so the shape is yours to version.

## In practice

- **Debezium's outbox event router** reads an outbox of event id, aggregate
  type, aggregate id, event type, and payload. It routes each row to a topic
  named after the aggregate type, keyed by the aggregate id. It also puts the
  event id in a header for deduplication[^dbz-router].
- **AWS's pattern guidance** describes a relational outbox table feeding SQS. It
  also describes a DynamoDB variant where the event is an attribute of the item,
  and DynamoDB Streams acts as the log[^aws].

## Worked example

**The situation.** A checkout service stores orders in PostgreSQL and must
publish `OrderPaid` to a Kafka topic that shipping and an email sender read. At
peak it pays 300 orders per second, and each event is about 2 KB. The team does
not run Kafka Connect. Shipping must never miss a paid order, and should hear of
it within a second. These are the givens of the exercise, not measurements of a
real system.

**Step 1 — Write the event with the change.** The payment transaction updates
the order, then inserts the outbox row with the order id as `aggregate_id`. A
paid order without an event is now impossible: they commit together.

**Step 2 — Choose the relay.** With no Connect cluster, a poller is the smaller
step. Take a 250 ms interval and a batch limit of 500 rows. At peak each poll
finds 300 × 0.25 = 75 rows. An event waits up to 250 ms for the next poll, 125
ms on average, which is inside the one-second goal. If a poll and its publish
finish inside the interval, the relay can move 500 × 4 = 2,000 rows a second,
6.7 times the peak.

**Step 3 — Keep the order.** One relay runs at a time, under a lease. It selects
all unsent rows by `seq`, never "above the last `seq` sent". It keys each
message by order id. The sequence keeps its default of no cache, and each
transaction updates the order row first. So one order's events get `seq` in
commit order and reach one partition in that order.

```mermaid
flowchart TD
    accTitle: The checkout outbox, end to end
    accDescr: Checkout commits the order update and the outbox row together. Every 250 ms one leased relay reads unsent rows by seq, publishes them to Kafka keyed by order id, and marks them sent. Shipping records each event id in its inbox in the same commit as the shipment. The email sender passes the event id to its provider as an idempotency key.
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
keeps working, and the outbox gains 300 × 1,800 = 540,000 rows, about 540,000 ×
2 KB ≈ 1.1 GB. Once the relay is back, it gains 2,000 − 300 = 1,700 rows a
second on the backlog. It catches up in 540,000 ÷ 1,700 ≈ 318 s, a little over 5
minutes. An alert on an unsent row older than 10 s pages in the first minute.

**Step 5 — Check a duplicate.** The relay crashes after Kafka acknowledges a
batch and before the `UPDATE`, and republishes it on restart: 75 duplicates at
peak, at most 500. Shipping inserts each event id into its inbox in the same
transaction as the shipment, so repeats fail the insert, and shipping skips
them. The email sender passes the event id to its provider as an idempotency
key. A job deletes sent rows older than a minute: about 300 × 60 = 18,000 rows,
36 MB.

**The result.** The design is one local transaction, one leased poller at 250
ms, an inbox in shipping, and an idempotency key for each email. No paid order
goes unannounced. An event waits about 125 ms on average for its poll, and the
backlog of a 30-minute relay outage drains in about 5 minutes. The outbox did
not solve a paid order that shipping cannot fulfil, because undoing it across
services is a [saga](./saga.md). Also, the `OrderPaid` payload is now a contract
that you have to version like an API.

## In an interview

**Bring it up when** a service writes to its database and must also notify
others: any "and then we publish an event".

**Say it in one breath:** "A crash between the commit and the publish loses the
event. So the service writes it to an outbox table in the same transaction, and
a relay publishes it, by polling or by CDC with Debezium. Consumers deduplicate
by event id, since the relay is at-least-once."

**Then name the cost you are accepting:** a delay before consumers see the
event, idempotent consumers, and one more component to run and watch.

**Expect these follow-ups:**

- How does the relay keep events of one order in order, and what happens if you
  run two relays?
- The relay crashes after publishing. What does the consumer see?
- Why not Kafka transactions, or two-phase commit?
- Polling or CDC: what would make you switch?

## Self-check

<details>
<summary>A service publishes an event first and commits second, so that the event is never lost. What can still go wrong?</summary>

The commit can fail, or the process can die, after the publish. Then consumers
act on a change the database never recorded. Swapping the order swaps a lost
message for a phantom one, and only one commit for both removes the gap.

</details>

<details>
<summary>A poller remembers the highest sequence number it has published and asks only for rows above it. Why can this skip an event?</summary>

The database takes numbers at insert, but rows become visible at commit, and the
two orders can differ. If row 8 commits before row 7, the poller sends 8, moves
its mark past 7, and never sees 7. Selecting every unsent row avoids it.

</details>

<details>
<summary>To double throughput, a team runs two pollers with <code>SKIP LOCKED</code>. What breaks, and how would you scale instead?</summary>

Per-aggregate order breaks. Each poller skips rows the other has locked, so an
order's second event can go out before its first. Split the rows by a hash of
the aggregate id, one relay per slice, or move to log tailing.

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
- [Event-Driven Architecture](../../software-engineering/architecture/event-driven-architecture.md)
  — what the published events are for, and what they should carry.
- [How Do You Process Each Message Exactly Once?](../interview-problems/process-exactly-once.md)
  — the consumer's side, where an inbox makes a redelivery change nothing.
- [How Do You Migrate a Live Database Without Downtime?](../interview-problems/zero-downtime-migration.md)
  — an outbox that carries each new change from the old database to the new one.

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

[^richardson-es]:
    Richardson, Chris. "Pattern: Event sourcing." microservices.io.
    <https://microservices.io/patterns/data/event-sourcing.html>

[^richardson-idempotent]:
    Richardson, Chris. "Pattern: Idempotent Consumer." microservices.io.
    <https://microservices.io/patterns/communication-style/idempotent-consumer.html>

[^morling]:
    Morling, Gunnar. "Reliable Microservices Data Exchange With the Outbox
    Pattern." Debezium blog, 2019.
    <https://debezium.io/blog/2019/02/19/reliable-microservices-data-exchange-with-the-outbox-pattern/>

[^dbz-router]:
    Debezium. "Outbox Event Router." Debezium documentation, stable (3.8).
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
