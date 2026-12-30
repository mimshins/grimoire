---
title: RabbitMQ
summary:
  A message broker whose exchanges route each message into queues by rules,
  where consumers acknowledge messages one by one, with replicated queues and
  replayable streams.
type: technology
status: reviewed
tags: [messaging, queues, distributed-systems]
last-verified: 2026-12-30
covers: RabbitMQ 4.4.2
aliases: [AMQP broker]
terms:
  AMQP: "#exchanges-queues-and-bindings"
  Exchange (AMQP): "#exchanges-queues-and-bindings"
  Routing key: "#exchanges-queues-and-bindings"
  Publisher confirm: "#publishing-safely"
  Prefetch count: "#consuming"
  Quorum queue: "#quorum-queues-and-streams"
requires:
  - ../core-concepts/message-queues.md
---

# RabbitMQ

## TL;DR

- RabbitMQ is a [message broker](../core-concepts/message-queues.md). Producers
  publish to an _exchange_, and rules called _bindings_ decide which queues get
  the message.
- A _publisher confirm_ tells the producer that the broker has the message. An
  acknowledgement tells the broker that the consumer finished it. You need both,
  because neither covers the other.
- A _quorum queue_ keeps replicated copies and is the choice for data you cannot
  lose. A _classic queue_ lives on one node, and a _stream_ is a log that
  consumers can read again.
- Its hardest limits are long backlogs in queues and the need for a majority of
  replicas. When memory or disk runs low, the whole cluster stops accepting
  publishes.
- Reach for it when you need routing and per-message work distribution. For many
  readers of one history, look at a log such as [Kafka](./kafka.md).

## What it is

A service that sends work to other services has to know who wants each message.
If the sender holds that list, every new receiver means a code change. RabbitMQ
moves the list into the broker. The sender publishes a message with a label, and
the broker copies it into each queue whose rule matches the label. Consumers
then take messages from their own queue and acknowledge them one at a time. In
production the broker is usually a _cluster_, which is several servers, called
_nodes_, that act as one.

This entry assumes the ideas of
[queues, logs, and delivery guarantees](../core-concepts/message-queues.md). It
explains how RabbitMQ builds them. It describes version 4.4, as of
December 2026.

## How it works

### Exchanges, queues, and bindings

_AMQP_ (Advanced Message Queuing Protocol) names two different wire protocols
that RabbitMQ speaks natively. _AMQP 0-9-1_ is the older one, and it defines the
model below. _AMQP 1.0_ is a standard protocol that RabbitMQ has supported in
its core since 4.0, and recommends for new applications. The 1.0 specification
does not say what an address points to. So RabbitMQ maps 1.0 addresses such as
`/exchanges/:exchange/:routing-key` onto the same model. Both protocols share
port 5672[^amqp].

The model has three parts[^exchanges]:

- A _queue_ holds messages until a consumer takes them.
- An _exchange_ receives published messages and stores none of them. It is a
  named routing table.
- A _binding_ is a row in that table. It connects an exchange to a queue, a
  stream, or another exchange, usually with a _binding key_.

The producer attaches a _routing key_ to each message, a short string such as
`order.eu.paid`. The _exchange type_ decides how to compare it with the binding
keys[^exchanges]:

| Exchange type  | A binding matches when                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `direct`       | the routing key equals the binding key                                                                                               |
| `topic`        | the binding key fits as a pattern over dot-separated words, where `*` stands for exactly one word and `#` for zero or more           |
| `fanout`       | always, because the routing key is ignored                                                                                           |
| `headers`      | the message headers meet the binding's arguments                                                                                     |
| default (`""`) | it is a built-in `direct` exchange, and every queue is bound to it under its own name, so a publisher can address one queue directly |

```mermaid
flowchart TD
    accTitle: From a publish to the consumers
    accDescr: A producer publishes to a topic exchange. Its bindings copy the message into an email queue and an audit stream, each read by its own consumers.
    P[Producer] -->|order.eu.paid| X[Topic exchange]
    X -->|order.*.paid| Q1[Email queue]
    X -->|order.#| Q2[Audit stream]
    Q1 --> C1[Email workers]
    Q2 --> C2[Audit reader]
```

_Figure: The producer names an exchange and a key, and the bindings decide where
the copies go._

In `order.*.paid`, the `*` takes the word `eu`, so the email queue gets a copy.
Send `order.paid` instead, and there is no middle word to take. The email queue
gets nothing, while the audit stream still gets its copy, because `#` accepts
any number of words. The producer cannot see the difference.

A queue gets one copy of a message, even when two of its bindings
match[^topic-tutorial]. Several consumers on that queue share its messages,
while several queues each get their own copy. So
[publish-subscribe](../core-concepts/message-queues.md#two-shapes-a-queue-and-a-log)
means one queue for each subscribing service.

```figure
name: exchange-routing
alt:
  A topic, direct, or fanout exchange with three queues named billing,
  shipping, and audit. You edit each queue's binding keys and publish a routing
  key, and each queue shows the copies it received.
guide:
  - "**Binding keys** are the three boxes named after the queues. Separate two
    keys with a comma."
  - "**A solid frame** marks a queue that received the last message. A dashed
    frame marks one that did not."
  - "**copies** counts what each queue holds. Nothing consumes here, so the
    counts only grow until you press reset."
  - "**mandatory** changes what happens to a message that matches nothing."
  - "Publish `order.paid`, then switch to `direct` and publish again. The `#`
    binding stops matching, because a direct exchange reads it as plain text."
```

_Figure: The same key and the same bindings reach different queues under each
exchange type._

On `topic`, `order.paid` reaches all three queues. On `direct`, audit drops out.
Stay on `direct` and publish `order.refunded`: no queue matches, and the
publisher gets no error. Back on `topic`, the same key reaches audit alone. So a
catch-all binding can hide the fact that no other queue wanted the message.

### Publishing safely

A _channel_ is a session inside one network connection, and clients do their
work on channels. A write to the socket proves nothing, because the broker may
never receive it. A _publisher confirm_ closes that gap. You put the channel in
confirm mode, and the broker sends `basic.ack` for each message it has taken
responsibility for[^confirms]:

- A routable message is confirmed when every queue it was routed to has accepted
  it. A persistent message in a durable queue is on disk by then. A quorum queue
  confirms once a majority of its replicas have it[^confirms]. A stream is
  weaker about disks, as a later section explains.
- A `basic.nack` means the broker did not take the message, and you may publish
  it again. The cause can be an internal error[^confirms], or a full queue that
  is set to refuse new messages[^quorum].
- **A message that matches no queue is still confirmed.** By default the broker
  discards it[^confirms][^publishers].

The third rule surprises people. A publisher that sets the _mandatory_ flag gets
the message back before the confirm. An _alternate exchange_ can catch such
messages instead[^publishers]. Under AMQP 1.0, the broker answers with the
`released` outcome[^amqp].

A confirm is only as strong as the queue behind it. A classic queue has one
copy, so a lost disk loses the message. A _durable_ queue survives a restart,
and a _persistent_ message is one that the publisher marks to be kept. A classic
queue throws away unmarked messages at a restart, even when it is durable, and a
queue that is not durable is deleted[^queues]. Quorum queues are always durable
and keep every message on disk[^quorum]. A length limit or an expiry time can
still remove a confirmed message[^quorum].

Waiting for each confirm in turn is slow, so publish many and handle confirms as
they arrive. Under constant load, a confirm for a persistent message can take a
few hundred milliseconds, because the broker writes to disk in
batches[^confirms]. A lost confirm leads you to publish twice. So consumers need
to be [idempotent](../core-concepts/api-design.md#retries-and-idempotency-keys),
which means a repeat does no extra harm.

### Consuming

A confirm says that the broker has the message, and nothing about whether anyone
did the work. That is the acknowledgement's job.

A consumer subscribes to a queue, and the broker pushes messages to it. In
_automatic_ mode the broker forgets a message as soon as it sends it, so a
consumer crash loses it. In _manual_ mode the consumer answers[^confirms]:

- `basic.ack`: done, delete it.
- `basic.reject` or `basic.nack` with requeue: put it back.
- The same two without requeue: send it to a
  [dead-letter](../core-concepts/message-queues.md#poison-messages-and-dead-letter-queues)
  exchange if the queue has one, and otherwise discard it.

When a channel or connection closes, the broker requeues everything it had not
acknowledged, and marks those messages as redelivered[^confirms].

Consider a worker that sends the email for order 512 and crashes before its
`basic.ack`. The broker knows only that the acknowledgement is missing, so it
gives the message to another worker, and the customer gets two emails. If the
worker acknowledged first and crashed before sending, the customer would get
none. A repeat can be made harmless and a lost email cannot, so acknowledge
after the work.

Push delivery needs a brake, or the broker sends a slow consumer more than it
can hold. The _prefetch count_ is that brake: the largest number of
unacknowledged messages the broker lets be in flight. At the limit, delivery
stops until an acknowledgement frees a slot. So it works as
[credit-based back-pressure](../reliability/backpressure.md#credits-demand-and-pull).
A value of 0 means no limit, although a quorum queue stops at 2,000, so set it
yourself[^confirms]. Prefetch is the AMQP 0-9-1 name. An AMQP 1.0 consumer
controls the flow by granting the broker credit[^amqp].

A higher prefetch raises throughput, because the next message is already
waiting. It also leaves more messages to redo after a crash. The documentation
says values from 100 to 300 usually give the best throughput, and that 1 is the
most conservative[^confirms]. That range suits short tasks. For a task that
takes seconds, use a small value. With a prefetch of 100 and a task of 2 s, one
consumer can hold 200 s of work while its neighbor sits idle. A small value
leaves that work in the queue, where the idle consumer can take it.

### Quorum queues and streams

RabbitMQ 4 has three structures, chosen when you declare them with the
`x-queue-type` argument. A policy cannot change the type later[^quorum].

| Type    | Copies                                | Reading a message             | Use it for                   |
| ------- | ------------------------------------- | ----------------------------- | ---------------------------- |
| Classic | one node, not replicated[^quorum]     | removes it on acknowledgement | temporary or losable data    |
| Quorum  | replicated, three by default[^quorum] | removes it on acknowledgement | work you must not lose       |
| Stream  | replicated, every node[^streams]      | removes nothing               | replay and very many readers |

A _quorum queue_ uses the
[Raft](../distributed-coordination/consensus-and-raft.md) consensus protocol.
One replica is the leader, which takes every operation, and the others follow. A
write counts once a majority has it, so three replicas survive the loss of one
node, and five survive two[^quorum]. _Mirrored_ classic queues, the older way to
replicate, were removed in 4.0. Classic is still the default type[^quorum].

Quorum queues also handle
[poison messages](../core-concepts/message-queues.md#poison-messages-and-dead-letter-queues).
They count failed deliveries. When the count passes the limit, 20 by default,
they dead-letter or drop the message. Since 4.3, a `basic.nack` with requeue
does not count, while a `basic.reject` does[^quorum]. So reject a message that
failed, or it can loop forever. Without a dead-letter exchange, the message over
the limit is gone[^quorum].

A _stream_ is an append-only
[log](../core-concepts/message-queues.md#two-shapes-a-queue-and-a-log). Each
consumer chooses where to start: the first message, the next one, an offset, or
a time. Messages leave only when a size or age limit removes a whole segment
file. With no limit the stream grows until the disk is full[^streams]. A _super
stream_ splits one stream into partitions. A stream can be bound to an exchange
like any queue[^streams].

Streams and quorum queues differ in one guarantee that is easy to miss. Both
confirm after a majority of replicas. A quorum queue also forces the data to
disk first, with a call named
[`fsync`](../data-and-storage/storage-engines.md#pages-buffers-and-the-log). A
stream leaves that to the operating system. So servers that lose power together
can lose confirmed stream data[^streams].

## What it is good at

- **Routing to changing sets of receivers.** A new service declares its own
  queue and binding, and the producer does not change[^exchanges].
- **Work distribution with uneven tasks.** Each message is acknowledged alone,
  so one slow task does not hold back the progress of the tasks behind it. A log
  that stores one position per partition has that problem, although Kafka's
  share groups also acknowledge each record[^kafka]. A requeued message can go
  to another consumer[^confirms].
- **Features per message.** Quorum queues offer strict priorities and a back-off
  before redelivery since 4.3. Version 4.4 adds delayed delivery, so a producer
  can set a future time without a plugin[^quorum].

## Limits and failure modes

### Order with several consumers

A queue hands out messages in the order they arrived. That order breaks in
processing as soon as two consumers work in parallel, and a requeue or a
priority changes it too[^queues]. _Single active consumer_ lets only one
consumer receive at a time, and another takes over if it dies[^queues]. It keeps
order and caps throughput at one consumer. For order per customer or per order
id, split the messages over several queues with a _modulus-hash exchange_. Then
give each queue a single active consumer[^queues]. That exchange picks the queue
by hashing the routing key and ignores binding keys. So the routing key must be
the id whose order matters, and adding a queue moves most ids[^modulus]. This is
[partitioning by key](../core-concepts/message-queues.md#ordering-and-partitions)
built from queues.

### Long queues

Queues are designed to stay close to empty, and they can perform worse with
millions of messages[^streams]. Classic and quorum queues move messages to disk
on their own[^queues]. A quorum queue keeps at least 32 bytes of memory per
message, whatever its size, which is about 1 MB per 30,000 messages. The
documentation steers backlogs of five million and more toward streams[^quorum].
Set a maximum length. The default overflow rule drops the oldest messages, even
confirmed ones, and `reject-publish` refuses new ones instead[^quorum].

### Memory and disk alarms

Each node watches its memory and its free disk. By default the memory alarm
rises when the node uses about 60% of the RAM. The disk alarm rises when less
than 50 MB is free[^memory][^disk]. Either alarm on one node blocks publishing
across the whole cluster[^memory][^disk].

Only connections that publish are blocked[^memory], and the broker stops reading
them[^publishers]. So a consumer that shares a connection with a publisher
cannot send acknowledgements, which are what would free memory. Use separate
connections, so that consumers keep draining while publishers wait. In
containers, set the memory limit as an absolute value, because the node may not
detect the container's limit[^memory]. The 50 MB disk floor is small, and the
documentation suggests a limit about as large as the RAM[^disk].

### Network partitions

A _network partition_ cuts nodes off from each other while they keep running.
Quorum queues, stream coordination, and the metadata store all use
Raft[^partitions]. The metadata store records exchanges, queues, bindings, and
users, and since 4.3 it is always _Khepri_[^metadata]. The side with a majority
elects a leader and continues, usually within seconds. The minority side cannot
publish to a quorum queue or change the metadata. Stream consumers there can
still read data already on their node[^partitions].

Two nodes therefore tolerate no failure, and three tolerate one[^partitions].
Version 4.3 removed the older store, Mnesia, and with it the partition handling
strategies such as `pause_minority` and `autoheal`. A 4.4 node accepts the old
`cluster_partition_handling` key and ignores it[^partitions].

### Other surprises

- **A stuck consumer.** A quorum queue takes back a delivery that stays
  unacknowledged for 30 minutes. With AMQP 0-9-1 it also cancels the consumer or
  closes its channel[^consumers].
- **Silent loss in dead-lettering.** By default, a quorum queue moves dead
  letters _at most once_, so they can be lost on the way. The at-least-once
  strategy needs the `reject-publish` overflow rule[^quorum].

## Operating it

| Setting                    | Default                              | Decides                                            |
| -------------------------- | ------------------------------------ | -------------------------------------------------- |
| Queue type                 | classic[^quorum]                     | Whether a node failure loses messages              |
| Publisher confirms         | off[^confirms]                       | Whether the producer learns that a publish failed  |
| Prefetch count             | no limit, or 2,000 on a quorum queue | Work in flight per consumer[^confirms]             |
| `delivery-limit`           | 20[^quorum]                          | When a failing message is dropped or dead-lettered |
| `consumer_timeout`         | 30 min[^consumers]                   | How long a delivery may stay unacknowledged        |
| `vm_memory_high_watermark` | 0.6[^memory]                         | When publishing stops for memory                   |
| `disk_free_limit`          | 50 MB[^disk]                         | When publishing stops for disk                     |

Apply queue limits and dead-letter settings with _policies_, which are rules
matched on queue names that you can change while the broker runs[^queues].

## Choosing it

**Reach for it when** your messages are jobs for particular services. It also
fits when routing rules change often, or each job needs its own acknowledgement,
retry, or priority.

**Look elsewhere when** many consumers need the same long history, or you do not
want to run a broker. The three common choices differ in mechanism:

| Question             | RabbitMQ                                | Kafka[^kafka]                            | Amazon SQS[^sqs]                                 |
| -------------------- | --------------------------------------- | ---------------------------------------- | ------------------------------------------------ |
| Who routes           | the exchange, by bindings               | the producer picks a topic and partition | you send to a named queue                        |
| What consuming does  | removes it (queues)                     | moves an offset or acks it, and it stays | hides it for a timeout, then you delete it       |
| Order                | per queue, lost with parallel consumers | per partition, in consumer groups        | best effort, or per message group in FIFO queues |
| Who runs the servers | you, or a hosting provider              | you, or a hosting provider               | AWS                                              |

Streams give RabbitMQ a log of its own, so the gap with Kafka is narrower than
the table's first column suggests[^streams]. SQS has no exchange, so fan-out to
several queues needs another service in front of it. A hosted queue is less to
run, and it ties you to one provider.

## Worked example

**The situation.** A shop publishes an event for every change to an order. The
givens of this exercise are:

- 300 events per second, of which 100 are `paid` and 10 are `cancelled`
- 2 kB per event, with routing keys such as `order.eu.paid`
- an email takes 200 ms to send and a warehouse request takes 50 ms
- the audit team wants seven days of history
- no confirmed job may be lost when one server fails

**Step 1 — Route it.** Use one topic exchange. The email queue binds
`order.*.paid` and `order.*.cancelled`. The warehouse queue binds
`order.*.paid`. An audit stream binds `order.#`. A new consumer later adds a
queue and a binding, and checkout does not change.

**Step 2 — Choose the types.** Email and warehouse are jobs that must not be
lost, so they are quorum queues on a three-node cluster. Each gets a dead-letter
exchange and queue. Audit reads history, so it is a stream. It takes 300 × 2 kB
× 86,400 = 51.84 GB a day, so seven days are 362.88 GB per replica and 1,088.64
GB across three.

**Step 3 — Size the consumers.** The email queue gets 110 messages per second,
and 110 × 0.2 s = 22 are in progress at once. Use 30 consumers that process one
message each. The warehouse needs 100 × 0.05 = 5, so use 8. With a 200 ms task,
a short round trip to the broker is a small share of the time. So a prefetch of
2 is enough, and a crash repeats at most two messages.

**Step 4 — Publish safely.** Checkout writes the order and an
[outbox](../concurrency-and-transactions/transactional-outbox.md) row in one
transaction. A relay publishes the row and marks it sent only after a confirm.
The `mandatory` flag would not catch a missing email binding here, because the
audit stream matches every order key. So test the bindings before each release.

**Step 5 — Handle failure.** Workers acknowledge after the work, so a crash
means a repeat. The warehouse stores the event id under a unique constraint, and
the email provider receives it as an idempotency key. A worker that hits an
error sends `basic.reject` with requeue. Delayed retry is off by default, so
turn it on from 1 s to 30 s. The waits are then 1 s, 2 s, 3 s, and so
on[^quorum]. The 20 retries add up to 210 s of waiting. The next failure moves
the message to the dead-letter queue, which has an alarm. Turn on at-least-once
dead-lettering for both job queues, so that the move does not lose it. It needs
the `reject-publish` overflow rule, so a full job queue then refuses new
events[^quorum].

**Step 6 — Check an outage.** The warehouse consumers stop for an hour. The
queue grows by 100 × 3,600 = 360,000 messages, which is 720 MB per replica and
about 12 MB of memory for the queue index. Eight consumers return at 160 per
second against 100 arriving, so the backlog takes 100 minutes to clear. Sixteen
consumers clear it in about 27 minutes. The email queue and the audit stream are
unaffected.

**Step 7 — Check the order.** A `cancelled` email can overtake its `paid` email,
because 30 consumers work in parallel. Single active consumer would fix that,
but one consumer sends 5 emails per second against 110 arriving. So either the
email states the order's current status, or email jobs take another route. The
relay sends them to a modulus-hash exchange with the order id as the routing
key, in place of the two topic bindings[^modulus]. With one active consumer per
queue, 22 queues leave no spare capacity, so use more, such as 32. The delayed
retry of step 5 still lets a later email pass one that failed.

**The result.** One exchange feeds two quorum queues and one stream. One server
can fail without losing a confirmed event in the quorum queues. With 16
consumers, the backlog of an hour's outage clears in under half an hour.
RabbitMQ did not solve the duplicates or the write to the database and the
broker together. Your application does both.

## In an interview

**Name it when** work must reach different services by rules, or each job needs
its own acknowledgement and retry.

**Say it in one breath:** "Checkout publishes to a topic exchange and waits for
confirms. Each service has its own quorum queue, and its consumers acknowledge
after the work and ignore repeats."

**Then name the cost.** Delivery is at-least-once, order breaks with parallel
consumers, a long backlog is a warning sign, and someone runs the cluster.

**Expect these follow-ups:**

- What happens to a message that no binding matches?
- How does the broker stop a slow consumer from being flooded?
- A node dies right after a confirm. Where is the message?
- How would you keep order per customer?

## Self-check

<details>
<summary>A publisher gets a confirm, yet no consumer ever receives the message. Name a cause that involves no failure.</summary>

No binding matched the routing key. The broker confirms an unroutable message
and discards it. The mandatory flag or an alternate exchange makes it visible.

</details>

<details>
<summary>Why does raising the prefetch count from 1 to 300 speed up short tasks but hurt long ones?</summary>

With a high count, the next messages are already at the consumer, so it does not
wait for a round trip. For long tasks the round trip hardly matters. The
prefetched messages wait behind a busy consumer while others sit idle, and they
all repeat if it crashes.

</details>

<details>
<summary>A three-node cluster loses its network link between one node and the other two. What can each side do with a quorum queue?</summary>

The two-node side has a majority, so it elects a leader if needed and continues.
The lone node cannot confirm publishes or record acknowledgements for that
queue, because it cannot reach a majority. It catches up after the link returns.

</details>

<details>
<summary>A consumer returns a bad message with <code>basic.nack</code> and requeue on a quorum queue in 4.4. What happens after 20 tries?</summary>

Nothing special. Since 4.3 a nack does not count toward the delivery limit, so
the message can loop forever. Use `basic.reject` for a failure.

</details>

## Related

- [Message Queues and Streams](../core-concepts/message-queues.md) — queue and
  log shapes, delivery guarantees, and dead letters.
- [Kafka](./kafka.md) — a partitioned log, for many readers of one history.
- [Back-pressure](../reliability/backpressure.md) — the idea behind prefetch and
  publisher blocking.
- [Transactional Outbox](../concurrency-and-transactions/transactional-outbox.md)
  — publishing together with a database write.

## Sources

[^exchanges]:
    Broadcom. "Exchanges." RabbitMQ 4.4 documentation. Accessed December 2026.
    <https://www.rabbitmq.com/docs/exchanges>

[^topic-tutorial]:
    Broadcom. "Topics." RabbitMQ tutorial 5. Accessed December 2026.
    <https://www.rabbitmq.com/tutorials/tutorial-five-python>

[^publishers]:
    Broadcom. "Publishers." RabbitMQ 4.4 documentation. Accessed December 2026.
    <https://www.rabbitmq.com/docs/publishers>

[^confirms]:
    Broadcom. "Consumer Acknowledgements and Publisher Confirms." RabbitMQ 4.4
    documentation. Accessed December 2026.
    <https://www.rabbitmq.com/docs/confirms>

[^queues]:
    Broadcom. "Queues." RabbitMQ 4.4 documentation. Accessed December 2026.
    <https://www.rabbitmq.com/docs/queues>

[^consumers]:
    Broadcom. "Consumers." RabbitMQ 4.4 documentation. Accessed December 2026.
    <https://www.rabbitmq.com/docs/consumers>

[^quorum]:
    Broadcom. "Quorum Queues." RabbitMQ 4.4 documentation. Accessed
    December 2026. <https://www.rabbitmq.com/docs/quorum-queues>

[^streams]:
    Broadcom. "Streams and Superstreams." RabbitMQ 4.4 documentation. Accessed
    December 2026. <https://www.rabbitmq.com/docs/streams>

[^amqp]:
    Broadcom. "AMQP 1.0." RabbitMQ 4.4 documentation. Accessed December 2026.
    <https://www.rabbitmq.com/docs/amqp>

[^memory]:
    Broadcom. "Memory Alarms." RabbitMQ 4.4 documentation. Accessed
    December 2026. <https://www.rabbitmq.com/docs/memory>

[^disk]:
    Broadcom. "Free Disk Space Alarms." RabbitMQ 4.4 documentation. Accessed
    December 2026. <https://www.rabbitmq.com/docs/disk-alarms>

[^partitions]:
    Broadcom. "Clustering and Network Partitions." RabbitMQ 4.4 documentation.
    Accessed December 2026. <https://www.rabbitmq.com/docs/partitions>

[^modulus]:
    Broadcom. "Modulus Hash Exchange." RabbitMQ 4.4 documentation. Accessed
    December 2026. <https://www.rabbitmq.com/docs/modulus-hash-exchange>

[^metadata]:
    Broadcom. "Metadata store." RabbitMQ 4.4 documentation. Accessed
    December 2026. <https://www.rabbitmq.com/docs/metadata-store>

[^kafka]:
    Apache Software Foundation. "Design." Apache Kafka 4.4 documentation.
    Accessed December 2026. <https://kafka.apache.org/44/design/design/>

[^sqs]:
    AWS. "Amazon SQS queue types." Amazon SQS Developer Guide. Accessed
    December 2026.
    <https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-queue-types.html>
