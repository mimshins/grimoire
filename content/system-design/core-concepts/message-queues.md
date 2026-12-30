---
title: Message Queues and Streams
summary:
  A broker between services holds messages until consumers are ready. Work
  survives crashes and bursts, at the price of delay, duplicates, and one more
  system to run.
type: concept
status: reviewed
tags: [messaging, queues, streams, distributed-systems]
last-verified: 2026-12-30
aliases: [message queue, message broker, event stream]
terms:
  Publish-subscribe: "#two-shapes-a-queue-and-a-log"
  Competing consumers: "#two-shapes-a-queue-and-a-log"
  Visibility timeout: "#acknowledgements-and-redelivery"
  At-most-once delivery: "#delivery-guarantees"
  At-least-once delivery: "#delivery-guarantees"
  Exactly-once delivery: "#delivery-guarantees"
  Consumer group: "#consumer-groups-and-rebalancing"
  Poison message: "#poison-messages-and-dead-letter-queues"
  Dead-letter queue: "#poison-messages-and-dead-letter-queues"
requires:
  - ./api-design.md
---

# Message Queues and Streams

## TL;DR

- A _broker_ stores messages between services until a consumer takes them. The
  sender does not wait, so a slow or dead receiver no longer fails the sender.
- Brokers come in two shapes. A **queue** hands each message to one consumer and
  deletes it once acknowledged. A **log** (a stream) keeps an ordered,
  replayable sequence that every consumer group reads at its own offset.
- The guarantee depends on when the consumer acknowledges. If it acknowledges
  before processing, a crash loses the message (at-most-once). If it
  acknowledges after processing, a crash repeats it (at-least-once).
  "Exactly-once" is at-least-once delivery plus processing that is safe to
  repeat.
- Order holds only inside one partition. Partitioning by key keeps each key's
  messages in order and lets the partitions run in parallel.
- The price: work finishes later, a backlog can grow quietly, and there is one
  more system to run and to debug through.

## Why it matters

A checkout takes a payment, then has to send an email, tell the warehouse and
record the sale. The direct design calls all three before it answers the
customer, and that goes wrong in three ways. A broker removes each one with the
same move: checkout writes a message and returns.

- **Everything must be up at once.** Suppose each service is up 99.9% of the
  time and fails independently. Then all three are up together 0.999³ = 99.7% of
  the time, and a dead email service fails a payment. Behind a broker, a
  consumer can crash and catch up when it returns. This is _decoupling in
  time_[^kreps-log].
- **The burst goes straight through.** Each service must be sized for the peak
  or shed work during it. A broker absorbs the burst, and consumers drain it at
  their own pace. This is _load levelling_, which trades delay for
  availability[^aws-backlog].
- **Every new listener changes the caller.** Behind a broker, the producer does
  not know who consumes, so you can add consumers without touching the producer.
  This is
  [fan-out](../reliability/fan-out-and-fan-in.md#two-shapes)[^kreps-log].

## How it works

### Producers, brokers, and consumers

A _producer_ sends a message to a named destination on the _broker_. The broker
stores it — usually on several machines, see [Replication](./replication.md) —
and confirms. A _consumer_ later receives the message, does the work, and tells
the broker it is done.

When a send times out, the broker may or may not have stored the message, so a
producer that retries can store it twice. Some brokers remove those copies by
[numbering each producer's messages](../core-technologies/kafka.md#the-producer)[^kafka-design].
The rest of this entry is about the harder half, between broker and consumer.

### Two shapes: a queue and a log

A **queue** holds messages until they are consumed. Several consumers may read
one queue (_competing consumers_), and each message goes to only one of
them[^eip-competing], so adding consumers adds throughput. The broker tracks
every message: handed out, acknowledged, then deleted[^kafka-design].

A **log** is an append-only, totally ordered sequence of records, each numbered
by its position[^kreps-log]. Kafka calls that number the
_offset_[^kafka-design]. Reading removes nothing. Consumers that share one job
form a _consumer group_. A record goes to one member of each group, and every
group reads the whole log independently[^kafka-paper]. A group's entire state is
the offset of the next record to read in each partition[^kafka-design]. Records
leave when a retention rule says so, not when a consumer reads
them[^kafka-intro].

```mermaid
flowchart TD
    accTitle: A queue and a log
    accDescr: In a queue, the producer's messages are shared out. Each goes to a single worker and is then deleted. In a log, records stay in order, and two consumer groups each read all of them at their own offset.
    P1[Producer] --> Q["Queue: m3, m2, m1"]
    Q -- m1 --> W1[Worker 1]
    Q -- m2 --> W2[Worker 2]
    W1 ~~~ P2[Producer]
    W2 ~~~ P2
    P2 --> L["Log: offsets 0 to 9"]
    L -- every record --> G1["Email group at offset 9"]
    L -- every record --> G2["Analytics group at offset 4"]
```

_Figure: A queue divides the messages among its consumers. A log shows all of
them to every group, and each group remembers how far it read._

In the queue, Worker 1 takes `m1`, and after its acknowledgement nobody else can
read it. In the log, the email group has read five records that analytics has
not, and they are still there. One question separates the shapes: does anybody
need the message after the first consumer finishes with it?

A queue-shaped broker gets fan-out through _publish-subscribe_: each subscriber
receives its own copy of every message[^eip-competing].

### Acknowledgements and redelivery

The broker cannot see whether the consumer did the work, and only the consumer
knows. So the consumer says so with an _acknowledgement_ (ack), and until one
arrives the broker keeps the message. When the broker decides that the consumer
failed, it delivers the message again. Brokers decide that in one of two ways.

- **The connection closes.** [RabbitMQ](../core-technologies/rabbitmq.md) puts
  every unacknowledged delivery back on the queue when the consumer's channel or
  connection closes[^rabbitmq-acks].
- **Time runs out.** Amazon SQS hides a received message from other consumers
  for a _visibility timeout_, 30 seconds by default. If no consumer deletes the
  message in that time, it becomes visible again, and any consumer may receive
  it[^sqs-visibility]. If a worker takes a message at 12:00:00 and dies five
  seconds later, the message stays hidden until 12:00:30. The timeout is a lease
  on the message (see
  [Leases and Fencing](../distributed-coordination/leases-and-fencing.md)). A
  scheduler's
  [job claim](../distributed-coordination/job-scheduling.md#claiming-a-job)
  works the same way.

On a log, the acknowledgement is the group saving (_committing_) its offset.
That one number covers every record before it[^kafka-design].

### Delivery guarantees

A system promises its consumer one of three things:

- _At-most-once_: a message may be lost, but the broker never delivers it again.
- _At-least-once_: a message is never lost, but the broker may deliver it again.
- _Exactly-once_: the consumer processes it once and only once.

The first two are the same code with two lines swapped. If you acknowledge and
then process, a crash between the steps loses the message. If you process and
then acknowledge, a crash between the steps repeats it[^kafka-design].

```figure
name: delivery-outcomes
alt:
  A ledger of five messages. Each row shows the consumer's two steps on the
  first delivery, and a second delivery when the broker got no acknowledgement.
  It also shows whether the message ended up lost, processed once, or processed
  twice.
guide:
  - "**Delivery 1** shows the consumer's two steps in the order it ran them. A
    red **✕ crash** cell is where it died. A dashed, empty cell never ran."
  - "**Delivery 2** is filled only when the broker got no acknowledgement and
    sent the message again. The restarted consumer does not crash again."
  - "**A filled square** under outcome is one run of the work: none is a lost
    message, two is a duplicate."
  - "Deliver with **after processing** and a crash **between the steps**. Then
    do it again with **skip duplicates** on, so the consumer remembers ids. The
    second delivery still happens, but the work runs once."
```

_Figure: The order of two steps is the whole difference between losing a message
and repeating it. No order gives exactly one run on its own._

The figure opens with two messages delivered, and the consumer crashed between
its steps both times. `m1` was acknowledged first, so the broker had already
dropped it, and its row ends in "lost". `m2` was processed first, so the broker
sent it again, and the work ran twice. If each was a confirmation email, one
customer gets nothing and the other gets two copies. A repeat can be made
harmless, but nothing brings `m1` back. So process first whenever a loss
matters.

No broker can deliver exactly-once processing alone, because a crash after the
work and before the acknowledgement looks to it like no work at all. Systems
that advertise [exactly-once](../interview-problems/process-exactly-once.md)
deliver at-least-once and make the repeat harmless, in one of two
ways[^kafka-design]:

- **Idempotent processing.** The message carries a unique id or a primary key,
  so a repeat overwrites the same record, or the consumer recognizes and skips
  it. This is an [idempotency key](./api-design.md#retries-and-idempotency-keys)
  on a message instead of a request. The table of processed ids is the
  [inbox](../concurrency-and-transactions/transactional-outbox.md#at-least-once-and-the-inbox).
- **Transactional processing.** The consumer stores its position in the same
  place as its output and in the same [transaction](./transactions.md), so both
  move or neither does. Kafka does this for read-process-write between its own
  topics[^kafka-design].

A side effect outside that transaction, such as an email or a card charge, is
covered only if its receiver is idempotent too.

### Ordering and partitions

One consumer reading one queue sees messages in order and is a throughput
ceiling. Competing consumers lift the ceiling and lose the order. A customer
pays for order 1042 and cancels it a minute later. During a backlog, two workers
take the two messages together, and `cancelled` finishes first. The warehouse
then handles `paid` last and packs an order that nobody wants.

A log keeps both by splitting a topic into _partitions_, each an ordered log of
its own. The producer picks the partition from a key, so records with the same
key land in the same partition. Consumers always read a partition in the order
it was written[^kafka-intro]. With the order id as the key, `paid` for order
1042 is read before its `cancelled`. Across partitions there is no order at
all[^kafka-paper]. That trades one total order for many small ones that run in
parallel. It is the same decision as
[choosing a shard key](./sharding.md#choosing-a-shard-key), with the same
[skew problem](./sharding.md#hot-shards-and-skew).

### Consumer groups and rebalancing

Inside a group, exactly one consumer at a time reads each partition, which is
what keeps its order. The partition count therefore caps how many consumers can
share the work, so you create topics with many more partitions than
consumers[^kafka-paper].

When a consumer joins, leaves or crashes, the group _rebalances_: it reassigns
partitions among its members. A consumer that takes over a partition starts from
the last committed offset. So it processes again whatever the previous owner
processed after that commit[^kafka-paper]. If the old owner had finished records
0 to 7 but last committed offset 5, the new one repeats records 5, 6, and 7.
Routine deploys can cause reassignments too[^kafka-design].

### Poison messages and dead-letter queues

A _poison message_ is one the consumer can never process: it is malformed, or it
trips a bug. On its own, at-least-once delivery keeps redelivering it. Where the
system keeps order, the messages behind it wait until it is
gone[^sqs-visibility].

The usual answer is to count deliveries and, past a limit, move the message to a
_dead-letter queue_ (DLQ). This is a separate queue where the message waits for
a person[^sqs-dlq]. It has two costs. Skipping a message breaks the order for
whatever came after it[^sqs-dlq]. And a DLQ reports a failure only after the
retries run out, so it needs an alarm and cannot be the only
signal[^aws-backlog].

### Retention and replay

A queue forgets a message once the consumer acknowledges it. A log keeps records
for a configured time, no matter who read them, and consumers can read them as
often as needed[^kafka-intro]. The Kafka paper gives seven days as typical. It
also names the benefit: a consumer can rewind to an older offset and process the
records again, for instance after fixing a bug[^kafka-paper].

Computing over a log continuously is
[stream processing](../data-and-storage/stream-processing.md). Feeding a log
from a database's own changes is
[change data capture](../data-and-storage/change-data-capture.md). Each is a
topic of its own.

## Trade-offs

- **Delay.** A queue-based system has two modes. It is fast while there is no
  backlog. Once arrivals outrun processing, the delay keeps growing and takes a
  long time to work off[^aws-backlog].
- **Another system to run.** A producer can hand work off only while the broker
  is up, so the broker's availability becomes the producer's[^aws-backlog].
- **Harder debugging.** A failed call returns an error to someone who is
  waiting. A failed message fails later, somewhere else, with no caller to tell,
  so following it takes
  [trace ids carried in the messages](../operations/distributed-tracing.md#async-work-and-span-links)[^aws-backlog].

Between the two shapes, choose a queue for independent jobs that you do once and
forget, where more throughput is just more consumers. Choose a log in any of
these cases:

- Several systems read the same
  [events](../../software-engineering/architecture/event-driven-architecture.md#commands-and-events).
- Order per key matters.
- Someone will want to read the events again.

The alternative to both is a direct call. Keep it when the caller needs the
answer to continue, or when the work is quick and its failure should fail the
request. And a queue only absorbs load. When the backlog must not grow, you have
to slow the producers down, which is
[back-pressure](../reliability/backpressure.md), a topic of its own.

## Failure modes

- **A backlog that cannot be cleared.** Processing stops while messages keep
  arriving, and the work finishes too late to be useful. Measure the age of the
  messages in the queue, not only their count[^aws-backlog].
- **A timeout shorter than the work.** The visibility timeout expires while the
  first consumer is still busy, a second one receives the message, and both
  finish[^sqs-visibility]. Extend the timeout while working.
- **A hot key.** All of one key's messages share a partition and so one
  consumer. That partition lags while the others sit idle.
- **Lag past retention.** A log deletes by age, no matter who read the records.
  So a group that falls behind by more than the retention window loses unread
  records. The other three make work late or repeat it, but this one loses it.

## In practice

- **Kafka** was built at LinkedIn to carry log data to online and offline
  consumers[^kafka-paper]. It is a partitioned log, and by default it guarantees
  at-least-once delivery[^kafka-design].
- **RabbitMQ** calls its automatic acknowledgement mode unsafe, because a
  message counts as delivered the moment the broker sends it[^rabbitmq-acks].
- **The shapes are converging.** Kafka's share groups let consumers of a log
  acknowledge records one by one and count delivery attempts. That is a queue's
  behavior on top of a log[^kafka-design].

## Worked example

**The situation.** A shop's checkout must trigger three things for every paid
order: a confirmation email, a pick request to the warehouse, and a row for
analytics. Orders arrive at 50 per second and jump to 400 per second for the ten
minutes of a sale. A worker handles 25 messages per second, an order event is 1
kB, and an email may be up to five minutes late. The email provider ignores a
request whose idempotency key it has already seen. These are the givens of the
exercise, not measurements of a real system.

**Step 1 — Level the load.** If checkout calls the email service directly, you
must size it for the peak: 400 ÷ 25 = 16 workers, where the base rate needs 2.
Behind a broker, the worker count decides how late the work is, not whether it
survives.

```chart
type: line
title: Messages waiting during a ten-minute sale
subtitle: Arrivals rise from 50 to 400 per second from minute 5 to minute 15. One point every 5 minutes
unit: k
labels: [0, 5, 10, 15, 20, 25, 30, 35, 40]
xLabel: Minute
series:
  - name: 6 workers
    values: [0, 0, 75, 150, 120, 90, 60, 30, 0]
  - name: 12 workers
    values: [0, 0, 30, 60, 0, 0, 0, 0, 0]
source: Simulation, `scripts/experiments/message-queues.ts`.
```

_Figure: Both pools survive the sale. Twelve workers clear it in 4 minutes
instead of 25._

Six workers handle 150 messages per second, so during the sale another 250 per
second pile up. After 600 seconds the backlog is 150,000 messages, and the
unluckiest order waits 150,000 ÷ 150 = 1,000 seconds. With twelve, the backlog
peaks at 60,000 and the longest wait is 200 seconds. That is inside the
five-minute limit, with four fewer workers than the direct design.

**Step 2 — Choose the shape.** Three consumers need every order, and analytics
wants to recompute after a bug. That is a log with three consumer groups. The
base rate is 4,320,000 events a day, so a week of retention is 30.2 GB per copy.

**Step 3 — Choose the key and the partitions.** Consumers must handle an order's
events (paid, then cancelled) in order, but different orders are independent. So
the key is the order id. With 12 consumers per group, 24 partitions give each
consumer two, and the group can double without repartitioning.

**Step 4 — Choose the guarantee.** A lost email is worse than a repeated one, so
consumers commit after processing: at-least-once. A consumer that commits every
50 messages can repeat up to 50 after a crash. The warehouse consumer inserts
the event id under a unique constraint in the same transaction as the pick
request. A repeat then fails the insert, and the consumer skips it. No
transaction covers the email provider, so that consumer sends the event id as an
idempotency key.

**Step 5 — Check a failure.** One order has an address that makes the email
template throw every time. Its partition stops, so 4.2% of orders get no email,
and at the base rate it falls behind by 2.1 messages per second. After three
attempts the consumer publishes the event to a dead-letter topic and commits
past it. An alarm fires on the first message there.

**Step 6 — Name what the broker did not solve.** Checkout writes the order to
its database and then publishes the event. A crash between the two leaves an
order with no event, and the
[transactional outbox](../concurrency-and-transactions/transactional-outbox.md)
pattern exists for that gap. And if the warehouse cannot fulfil an order that is
already paid, something has to undo the payment across services. That is the
[saga](../concurrency-and-transactions/saga.md) pattern's job.

**The result.** The design is a 24-partition log keyed by order id, with 12
workers per group that commit after processing and deduplicate by event id. The
sale's backlog peaks at 60,000 and clears 4 minutes after the sale ends. Once
checkout has published an event, its email is not silently lost, and the
provider drops any repeat.

## In an interview

**Bring it up when:**

- work can finish after the response (emails, thumbnails, feed fan-out)
- a burst would overrun something downstream
- several systems need the same event

**Say it in one breath:** "I'll put a queue between checkout and the email
worker, so checkout answers as soon as the order is stored. Delivery is
at-least-once, so the worker deduplicates on the order id."

**Then name the cost you are accepting:** the work now happens eventually. So
you owe a number for how late is acceptable, an alarm on message age, and a
dead-letter queue.

**Expect these follow-ups:**

- The consumer crashes halfway through a message. What happens to it?
- Do you need ordering? By what key, and what does that do to parallelism?
- Queue or log, and why?
- How do you publish the message atomically with the database write?

## Self-check

<details>
<summary>A consumer acknowledges each message as soon as it receives it, then does the work. Which guarantee is that, and what does a crash cost?</summary>

At-most-once. The broker drops the message at the acknowledgement, so a crash
before the work finishes loses it, and nothing will deliver it again.

</details>

<details>
<summary>Why can a broker not give exactly-once processing for "send an email" by itself?</summary>

Suppose the consumer sends the email and crashes before the acknowledgement. To
the broker, that looks like a crash before the email, so it must redeliver or
risk a loss. Only the receiver can make the repeat harmless, by recognizing the
message's id.

</details>

<details>
<summary>A topic has 8 partitions and its consumer group has 12 members. How many do work?</summary>

Eight. One member of a group reads a partition at a time, so four members get
nothing. More throughput needs more partitions, not more consumers.

</details>

<details>
<summary>What do you give up by sending a poison message to a dead-letter queue?</summary>

You give up order for whatever follows it under the same key, because consumers
process later messages while the skipped one waits. In exchange, the rest of the
partition moves again.

</details>

## Related

- [API Design](./api-design.md#retries-and-idempotency-keys) — idempotency keys,
  the tool that makes a redelivered message harmless.
- [Sharding](./sharding.md) — choosing a partition key is choosing a shard key,
  hot keys included.
- [Transactions](./transactions.md) — the atomic write that stores a consumer's
  output and its progress together.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — what
  a visibility timeout is, and what to do about a consumer that outlives it.
- [Kafka](../core-technologies/kafka.md) — the partitioned log in detail:
  replication, producers, consumer lag, and retention.
- [Transactional Outbox](../concurrency-and-transactions/transactional-outbox.md)
  — publishing a message atomically with the database write that caused it.
- [Back-pressure](../reliability/backpressure.md) — slowing producers down when
  a backlog must not grow without bound.
- [Stream Processing](../data-and-storage/stream-processing.md) — computing over
  a log continuously: windows, event time, and state.
- [Design a Notification System](../interview-problems/notification-system.md) —
  a queue per channel and priority, with retries and a dead-letter queue.

## Sources

[^kreps-log]:
    Kreps. "The Log: What every software engineer should know about real-time
    data's unifying abstraction." LinkedIn Engineering, 2013.
    <https://www.linkedin.com/blog/engineering/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying>

[^kafka-paper]:
    Kreps, Narkhede, Rao. "Kafka: a Distributed Messaging System for Log
    Processing." NetDB workshop, 2011.
    <https://www.microsoft.com/en-us/research/wp-content/uploads/2017/09/Kafka.pdf>

[^kafka-design]:
    Apache Software Foundation. "Design." Apache Kafka 4.4 documentation.
    <https://kafka.apache.org/44/design/design/>

[^kafka-intro]:
    Apache Software Foundation. "Introduction." Apache Kafka 4.4 documentation.
    <https://kafka.apache.org/44/getting-started/introduction/>

[^eip-competing]:
    Hohpe, Woolf. "Competing Consumers." Enterprise Integration Patterns,
    Addison-Wesley, 2003.
    <https://www.enterpriseintegrationpatterns.com/patterns/messaging/CompetingConsumers.html>

[^rabbitmq-acks]:
    RabbitMQ. "Consumer Acknowledgements and Publisher Confirms." RabbitMQ
    documentation. <https://www.rabbitmq.com/docs/confirms>

[^sqs-visibility]:
    AWS. "Amazon SQS visibility timeout." Amazon SQS Developer Guide.
    <https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html>

[^sqs-dlq]:
    AWS. "Using dead-letter queues in Amazon SQS." Amazon SQS Developer Guide.
    <https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html>

[^aws-backlog]:
    Yanacek. "Avoiding insurmountable queue backlogs." Amazon Builders'
    Library, 2019.
    <https://builder.aws.com/content/3EuRcgkTP1MI0c7zM8W6HL3WIqA/avoiding-insurmountable-queue-backlogs>
