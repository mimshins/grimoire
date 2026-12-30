---
title: "How Do You Process Each Message Exactly Once?"
summary:
  No broker can promise exactly one delivery across crashes. What you can build
  is exactly one effect, by making the second delivery change nothing.
type: problem
status: reviewed
tags: [messaging, idempotency, transactions, distributed-systems]
last-verified: 2026-12-30
requires:
  - ../core-concepts/message-queues.md
  - ../core-concepts/transactions.md
---

# How Do You Process Each Message Exactly Once?

## TL;DR

- Exactly-once **delivery** is not available when consumers can crash. Accept
  redelivery and build exactly-once **effect**.
- **Write the points under a business key,** a value that names what happened:
  one grant per order id. A repeat then inserts nothing.
- Save "email owed" in the same transaction. Send the email with an idempotency
  key, which tells the provider that a retry is the same request. That makes a
  second email rare, not impossible.

## The problem

"A consumer reads _order paid_ messages. For each one it must credit loyalty
points and send one email. How do you make sure it happens exactly once?"

A _message broker_ is a server that keeps messages until a program, the
_consumer_, has dealt with them
([Message Queues](../core-concepts/message-queues.md)). The consumer then sends
an _acknowledgement_ (ack). Without one, the broker delivers the message again.

The consumer can die between the work and the ack, so it has to pick an order.
If it sends the ack first, a crash loses the message and the customer gets no
points. If it does the work first, a crash repeats the message and adds the
points twice. No order avoids both, because of what the broker can see:

```mermaid
sequenceDiagram
    accTitle: Two crashes the broker cannot tell apart
    accDescr: In the first history the consumer crashes before crediting the points. In the second it credits them and crashes before the acknowledgement. In both the broker receives nothing and delivers the message again.
    participant B as Broker
    participant C as Consumer
    participant D as Database
    B->>C: order 7 paid
    alt crash before the work
        C--xC: dies
    else crash after the work
        C->>D: add 50 points
        C--xC: dies before the ack
    end
    Note over B: no ack, in both cases
    B->>C: order 7 paid, again
```

_Figure: The broker receives the same silence in both histories. It must either
send again, and risk a repeat, or not, and risk a loss._

**Delivery and effect differ.** _Exactly-once delivery_ means one arrival per
message. You cannot have it when messages can be lost, because the last sender
never learns whether its message arrived. In the _two generals_ problem, no
fixed number of losable messages lets two parties be sure both will act[^gray].
_Exactly-once effect_ is reachable. Deliver _at least once_, which means never
lose a message but sometimes repeat it, and then make the repeat change nothing.
An operation with that property is _idempotent_[^helland].

## Requirements

**It must**, for every paid order, add 50 loyalty points to the customer's
balance and send one confirmation email, both within five minutes.

**How well.** These are givens of the exercise:

- No paid order may be left without its points or its email.
- Points are never credited twice, because they can be spent.
- A second email is tolerated only if it is very rare.
- 2,000,000 paid orders a day. The broker keeps messages for seven days, and
  they can be replayed within that time.

**Out of scope:** spending points, refunds, and publishing the message without
losing it (the
[transactional outbox](../concurrency-and-transactions/transactional-outbox.md)).

**Assumptions,** each worth saying aloud:

- _The broker delivers at least once,_ because a consumer can repair a repeat
  but not a loss.
- _Points live in the consumer's own relational database,_ which offers
  _transactions_: writes that all take effect or none do.
- _One order earns one grant,_ and the business keeps a line for every balance
  change, so a customer can see where points came from.
- _An outside provider sends the email,_ so it cannot join our transaction.

## Three solutions

All three solutions send the ack **only after** they safely store the work, so a
crash causes a repeat and never a loss. They differ in what makes the repeat
harmless. The figure crashes the first delivery and runs the second to the end.

```figure
name: crash-consumer
alt:
  A consumer handles one order, crashes at a chosen step, and receives the
  message again. With no protection the points can be added twice. With a keyed
  write, an inbox, or a Kafka transaction they are added once. The email can be
  sent twice in every design unless the provider checks an idempotency key.
guide:
  - "**Each column** is one delivery. **A filled square** ran, and the consumer
    skipped **a dashed square** as already done. **✕** is where it died."
  - "Try **no protection**, then **1: keyed write** with a crash **after the
    email**. Tick **provider checks a key**, and the provider refuses to send
    twice."
```

_Figure: Each design fixes the points. None of them fixes the email without help
from the provider._

The figure opens with no protection and a crash after the email. The second
delivery repeats every step, so the customer has 100 points and two emails.
Switch to the keyed write. The second delivery skips the grant and the points
stay at 50, but there are still two emails. The database can refuse a second row
for order 7, but it has no way to call back an email.

### Solution 1 — Make the write itself idempotent

Do not say "add 50 to the balance", because saying it twice adds 100. Say "the
grant for order 7 is 50 points", and a second copy cannot add to that. The grant
is a row in a table whose _primary key_, the column no two rows may share, is
the order id. A customer's balance is the sum of their grants.

```sql
BEGIN;
INSERT INTO points_grant (order_id, customer_id, points)
VALUES (7, 42, 50) ON CONFLICT (order_id) DO NOTHING;
INSERT INTO email_to_send (order_id, customer_id)
VALUES (7, 42) ON CONFLICT (order_id) DO NOTHING;
COMMIT;
```

**Handling a message:**

1. The consumer receives "order 7 paid".
2. It runs the transaction above. `ON CONFLICT DO NOTHING` tells PostgreSQL to
   skip a row whose key already exists instead of raising an error[^pg-insert].
3. It acknowledges.
4. A separate loop, the _email sender_, reads rows not yet marked sent, calls
   the provider, and marks each one.

The second table exists because sending mail is slow and can fail. The
transaction records the debt with the points, so nobody can forget it, and the
consumer need not wait for the provider. A crash before the commit leaves
nothing, so the repeat does the work. A crash after the commit leaves both rows,
so the repeat inserts nothing.

**Other forms:** you can use an _upsert_ (insert, or update if the key exists).
You can also use a
[conditional write](../concurrency-and-transactions/atomic-operations.md#compare-and-set)
such as `SET status = 'paid' WHERE status = 'new'`. Setting a value instead of
adding to it also repeats safely. A late copy of "the balance is 750" still
overwrites a newer balance, unless a version number stops it.

- **Good at:** simplicity. There is no list of processed messages to maintain,
  and the protection never expires: a replay a year later still finds the grant.
- **Costs:** you must be able to express the effect as a write under a key. You
  also keep every grant row, and 2,000,000 a day is 730 million a year.
- **Breaks when:** there is no stable key, or the change is only "add to this
  number" and you cannot store the parts.

### Solution 2 — Remember what you processed, in the same transaction

Keep the balance as one number and add to it. To stop the repeat, store the
message's id in a table, the _inbox_, **in the same transaction** as the change
([how the inbox works](../concurrency-and-transactions/transactional-outbox.md#at-least-once-and-the-inbox)).

```sql
BEGIN;
INSERT INTO inbox (message_id, received_at)
VALUES ('m-7', now()) ON CONFLICT (message_id) DO NOTHING;
-- if no row was inserted, stop here: ROLLBACK
UPDATE customer SET points = points + 50 WHERE id = 42;
INSERT INTO email_to_send (order_id, customer_id)
VALUES (7, 42) ON CONFLICT (order_id) DO NOTHING;
COMMIT;
```

**Why the same transaction.** If the consumer saves `m-7` on its own and dies
before it adds the points, the repeat finds the id and skips. The customer never
gets the 50 points. In the other order, it adds the points and dies before it
saves the id, so the repeat adds 50 more. A separate store for ids, such as a
cache, brings that gap back.

**Two copies at the same time.** A queue hands a message to a consumer for a
limited time, the _visibility timeout_, which is 30 seconds by default on Amazon
SQS[^sqs]. If the work takes longer, the queue gives the message to a second
consumer while the first is still busy. A check such as "`SELECT` the id, and
insert it if missing" fails here, because both consumers can find nothing. The
unique key still works:

```mermaid
sequenceDiagram
    accTitle: A slow consumer and a redelivered copy
    accDescr: Consumer A inserts the message id and is slow. The broker gives the same message to consumer B, whose insert of that id waits until A commits. It then inserts nothing, so B rolls back and acknowledges.
    participant B as Broker
    participant A as Consumer A
    participant C as Consumer B
    participant D as Database
    B->>A: order 7 paid
    A->>D: begin, insert m-7
    Note over B: visibility timeout<br/>expires
    B->>C: order 7 paid, again
    C->>D: begin, insert m-7
    Note over C,D: B waits for A
    A->>D: add points, commit
    D-->>C: m-7 exists, nothing inserted
    C->>B: ack
```

_Figure: The database, not the consumers, decides which copy wins. The loser
waits for the winner to commit before it gets an answer._

PostgreSQL behaves this way. When an insert meets the same key from an
uncommitted transaction, it waits to see whether that transaction
commits[^pg-unique]. If the first consumer rolls back instead, the second goes
ahead. Also set the timeout above the normal processing time, and have a long
job extend it while it works. SQS caps that total at 12 hours[^sqs].

**Which id?** A _message id_ names one publication. A _business key_ names the
thing that happened. Someone may publish order 7 again as a new message, after a
bug or a manual rerun. That message has a new id, such as `m-91`, so a consumer
that checks only message ids adds the points again. The order id is still 7. So
prefer the business key, here `(order_id, 'points')`.

**How long to keep ids:** as long as a message can come back. That is seven days
of replay plus, we assume, seven more in a
[dead-letter queue](../core-concepts/message-queues.md#poison-messages-and-dead-letter-queues),
where failing messages wait for a person. At 2,000,000 orders a day, 14 days is
28 million rows. At an allowance of 100 bytes each with the index, that is 2.8
GB. The average rate, 2,000,000 ÷ 86,400 ≈ 23 a second, is modest for one
database.

- **Good at:** any change the database can make in one transaction, including
  increments and several tables at once.
- **Costs:** one more table and a cleanup job.
- **Breaks when:** a copy arrives after you delete its id, or the effect is
  outside the database.

### Solution 3 — Let the broker's transactions cover the work

[Kafka](../core-technologies/kafka.md) is a broker that stores messages in named
streams called _topics_. Each topic is split into _partitions_, and each
partition is an ordered, append-only log. A consumer records how far it read in
a partition as a number, the _offset_, and committing the offset is its ack.
Kafka can write output records and that offset in **one Kafka transaction**, so
both appear or neither does[^kafka]. Here the output is a new record, "order 7
earned 50 points".

**Handling a message:**

1. The consumer reads "order 7 paid" and begins a transaction.
2. It writes the points record to a second topic and adds its own read offset to
   the transaction.
3. It commits.

A crash before the commit leaves a transaction that never commits. After the
restart, the program's _producer_, the part that writes, registers with Kafka
under the same name, its _transactional id_. That makes Kafka abort the old
transaction, and the consumer reads from the old offset[^kafka]. Readers
configured as `read_committed`, a setting that shows only committed records,
never see the aborted record[^kafka].

[Flink](../core-technologies/flink.md), a stream computing engine, gets there by
saving _checkpoints_, snapshots of its totals and read position, and rewinding
both after a crash. Its Kafka _sink_, the output stage, can commit a Kafka
transaction with each checkpoint[^flink].

**What neither covers:** if an aborted attempt updated a database or sent an
email, that already happened. Exactly-once delivery into other systems generally
needs their cooperation[^kafka], so the balance database still needs Solution 1
or 2.

- **Good at:** pipelines whose input, output, and running totals are all in
  Kafka. The application needs no list of ids.
- **Costs:** transactions to configure, readers that must opt in to
  `read_committed`, and results that become visible only at commit.
- **Breaks when:** the effect leaves the broker. In this problem, both effects
  finally do.

## Comparison

| Requirement                     | 1. Keyed write             | 2. Inbox                      | 3. Broker transaction               |
| ------------------------------- | -------------------------- | ----------------------------- | ----------------------------------- |
| Points credited once            | Yes, forever               | Yes, while the id is kept     | In Kafka. The database needs 1 or 2 |
| Same order published twice      | Caught: same order id      | Caught only with business key | Not caught: two input records       |
| Effect may be "add to a number" | No                         | Yes                           | Yes, inside Kafka or Flink          |
| Email                           | Needs the provider's key   | Needs the provider's key      | Needs the provider's key            |
| Works with a plain queue        | Yes                        | Yes                           | No                                  |
| Extra to run                    | Nothing but the constraint | Inbox table and cleanup       | Transactions, `read_committed`      |

## Recommendation

**Pick Solution 1.** Write a grant row keyed by order id and an owed-email row
in the same transaction, and then send the ack. A separate sender passes the
order id to the provider as the idempotency key.

The deciding requirement is that points are **never** credited twice. With the
order id as the key, the database catches every repeat. That covers redelivery,
two consumers at once, a replay next year, and an order that someone published
twice.

**The email** leaves your database, so it has the same two-step problem: you
send it, then you mark it sent. An _idempotency key_ is a value that says "this
is the same request as before". If the provider accepts one, pass
`points-email/7`
([how keys work](../core-concepts/api-design.md#retries-and-idempotency-keys)).
Resend, one email provider, does not send twice for one key and keeps keys for
24 hours[^resend]. The sender mails order 7 at 09:00 and dies before it marks
the row. If it restarts at 09:01, the provider recognizes the key and sends
nothing. If it restarts at 10:00 the next day, the key is 25 hours old, and the
customer gets a second email.

Without a key, choose which mistake to risk. If you mark the email sent before
you send it, you sometimes send nothing. If you mark it afterwards, you
sometimes send twice. The requirements forbid the first and tolerate the second
if it is very rare, so mark it afterwards.

One trap: a repeat must skip only the database write. A handler that skips the
whole message loses an email that it did not send yet. `email_to_send` avoids
this.

**Choose differently when:**

- **The effect cannot be a keyed row,** such as a counter and three tables you
  cannot redesign. Use Solution 2, with the business key in the inbox.
- **Input, output, and totals all stay in Kafka,** such as counting orders per
  minute. Use Solution 3.
- **The only effect is a call to someone else's API.** None of the three is
  enough. The other side must accept an idempotency key.

Also move messages that always fail to the dead-letter queue, and alert on
unsent emails.

## In an interview

**Open with:** can a key name the effect? Can the email provider deduplicate?

**Say it in one breath:** "Exactly-once delivery isn't possible across crashes,
so I take at-least-once and make the effect idempotent. That means a points
grant keyed by order id, with the pending email in the same transaction. I ack
after the commit, and I put an idempotency key on the email."

**Expect these follow-ups:**

- _Doesn't Kafka offer exactly-once?_ From Kafka back to Kafka. Your database
  and email provider are outside it.
- _A FIFO queue with deduplication?_ FIFO means first in, first out. SQS FIFO
  queues drop a repeated **send** within five minutes[^fifo]. A consumer that
  crashes before deleting the message still receives it again.

## Self-check

<details>
<summary>The consumer records the message id in Redis, then updates the database. What can go wrong?</summary>

A crash between the two leaves an id with no points. The consumer then skips the
repeat, so the credit is lost. Reversing the order gives a double credit
instead. Only one transaction that covers both closes the gap.

</details>

<details>
<summary>An operator replays 30 days of messages from an archive. Which design is safe?</summary>

Solution 1, because the grant rows are still there. An inbox that you clean
after 14 days treats the older half as new and credits those orders again. The
emails are a risk in both designs unless `email_to_send` keeps its sent rows,
because the provider's key expired long ago.

</details>

<details>
<summary>Why not send the ack before doing the work?</summary>

A crash after the ack loses the message, because the broker does not send it
again. The order then gets no points and no email. Work first and ack after, and
make the repeat harmless.

</details>

<details>
<summary>Why does a "<code>SELECT</code>, then insert" check fail with two consumers?</summary>

Both can read before either commits, so both find no id and both add the points.
A unique key makes the second insert wait for the first transaction, and then
insert nothing.

</details>

## Sources

[^gray]:
    Gray. "Notes on Data Base Operating Systems," section 5.8.3.3.1, in
    _Operating Systems: An Advanced Course_, Springer, 1978.
    <https://jimgray.azurewebsites.net/papers/dbos.pdf>

[^helland]:
    Helland. "Idempotence Is Not a Medical Condition." Communications of the
    ACM, 2012.
    <https://cacm.acm.org/practice/idempotence-is-not-a-medical-condition/>

[^kafka]:
    Apache Software Foundation. "Design," Message Delivery Semantics and Using
    Transactions. Apache Kafka 4.4 documentation.
    <https://kafka.apache.org/44/design/design/>

[^flink]:
    Apache Software Foundation. "Apache Kafka Connector," Fault Tolerance.
    Apache Flink documentation, stable.
    <https://nightlies.apache.org/flink/flink-docs-stable/docs/connectors/datastream/kafka/>

[^sqs]:
    Amazon Web Services. "Amazon SQS visibility timeout." Amazon SQS Developer
    Guide.
    <https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html>

[^fifo]:
    Amazon Web Services. "Exactly-once processing in Amazon SQS." Amazon SQS
    Developer Guide.
    <https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/FIFO-queues-exactly-once-processing.html>

[^pg-insert]:
    PostgreSQL Global Development Group. "INSERT." PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/sql-insert.html>

[^pg-unique]:
    PostgreSQL Global Development Group. "Index Uniqueness Checks." PostgreSQL
    18 Documentation.
    <https://www.postgresql.org/docs/18/index-unique-checks.html>

[^resend]:
    Resend. "Idempotency Keys." Resend documentation.
    <https://resend.com/docs/dashboard/emails/idempotency-keys>
