---
title: Kafka
summary:
  A replicated, partitioned log that many producers append to and many
  independent consumer groups read at their own pace, and can read again.
type: technology
status: reviewed
tags: [messaging, streams, replication, distributed-systems]
last-verified: 2026-12-30
covers: Apache Kafka 4.4
aliases: [Apache Kafka]
terms:
  In-sync replicas: "#replication-and-the-in-sync-set"
  ISR: "#replication-and-the-in-sync-set"
  High watermark: "#replication-and-the-in-sync-set"
  Eligible leader replicas: "#three-settings-decide-durability"
  KRaft: "#the-controller-and-kraft"
  Idempotent producer: "#the-producer"
  Consumer lag: "#the-consumer"
  Log compaction: "#retention-and-compaction"
requires:
  - ../core-concepts/message-queues.md
  - ../core-concepts/replication.md
---

# Kafka

## TL;DR

- Kafka is a
  [log](../core-concepts/message-queues.md#two-shapes-a-queue-and-a-log) that a
  cluster of brokers keeps. Topics split into partitions, and each partition is
  an append-only file copied to several brokers.
- It is fast because it only does cheap things: sequential appends, the page
  cache, batches kept whole from producer to consumer, and zero-copy sends.
- To judge durability, read `acks`, `min.insync.replicas`, and unclean leader
  election together. With the defaults, Kafka can acknowledge a record that has
  one copy.
- Order holds inside one partition only, the partition count never shrinks, and
  a consumer group's whole state is one offset per partition.
- Reach for it when several systems read the same events or must replay them.
  For a plain job queue, a managed queue is less to run.

## What it is

Its authors designed Kafka as one platform for all the real-time data feeds of a
large company. They call it "more akin to a database log than a traditional
messaging system"[^design]. The promise concerns a record acknowledged under the
right settings. Several brokers store it, in order within its partition. Any
number of independent consumer groups can read it until a retention rule removes
it[^design]. [Message Queues and Streams](../core-concepts/message-queues.md)
explains what a log is, and this entry explains how Kafka builds one.

## How it works

### Partitions on disk

A _topic_ is a named stream of records split into
[partitions](../core-concepts/message-queues.md#ordering-and-partitions). The
partition is the unit of order and of replication, and one member of a group
reads it at a time[^design]. On a broker it is a directory of _segment_
files[^design]. Appends go to the newest one, the _active segment_, and the
broker closes it when it reaches `segment.bytes`. A sparse _offset index_ sits
beside each segment, with an entry for roughly every 4,096 bytes of log. It lets
a read jump close to its offset[^topic-configs]. The broker updates nothing in
place[^design].

### Why files are fast

Four cheap choices[^design]:

- **Sequential I/O.** Appends and reads move linearly through files, the pattern
  disks and operating systems handle best.
- **The page cache.** A write lands in the operating system's page cache, and
  the operating system flushes it later. Consumers that keep up read from the
  same memory.
- **Batches end to end.** The broker appends the producer's batch as one unit.
  The batch keeps its format, compressed if it was, on disk and on the way to
  the consumer.
- **Zero-copy.** The bytes on disk are the bytes on the wire, so the broker
  hands a file range to the socket with `sendfile`. TLS turns this path off.

The price is that Kafka does not
[`fsync`](../data-and-storage/storage-engines.md#pages-buffers-and-the-log) each
write, so durability comes from replication, not from the disk[^design]. A
replica that loses power can lose its unflushed tail. The protocol keeps that
replica out of the ISR until it catches up again[^kip-966].

### Replication and the in-sync set

Each partition uses
[single-leader replication](../core-concepts/replication.md#single-leader-replication):
the _leader_ takes every write, and the _followers_ fetch from it just as a
consumer would[^design].

Kafka does not wait for a fixed majority. The leader tracks the replicas that
are alive and caught up, called the _in-sync replicas_ (ISR). The leader drops a
follower that stays behind for longer than `replica.lag.time.max.ms`, and the
follower rejoins once it catches up[^design]. A record is _committed_ when every
member of the current ISR has it. The offset below which everything is committed
is the partition's _high watermark_, and consumers get only records below
it[^design][^kip-966]. So _f_ + 1 replicas tolerate _f_ failures without losing
a committed record, where a majority quorum needs twice _f_ plus one[^design].

```mermaid
sequenceDiagram
    accTitle: One write with acks=all
    accDescr: The producer sends a batch to the partition leader. The followers fetch it, and their next fetch tells the leader that they hold it. The leader moves the high watermark past it, and only then acknowledges the producer.
    participant P as Producer
    participant L as Leader
    participant F as Followers
    P->>L: batch, offset 41
    F->>L: fetch from 41
    L-->>F: record 41
    F->>L: fetch from 42
    Note over L,F: high watermark 42
    L-->>P: acked, offset 41
```

_Figure: With `acks=all` the producer hears back only once the record is below
the high watermark. That is the same moment a consumer may first read it._

Until the followers fetch it, record 41 exists only on the leader. If the leader
dies there, the producer has heard nothing, so it knows that the send is in
doubt. With `acks=1` the reply would leave right after the first arrow. The same
crash would then lose a record that the producer believes is safe.

### Three settings decide durability

A shrinking ISR keeps the partition writable. It also means "every in-sync
replica" can be one broker. Three settings decide what happens then:

- **`acks`**, on the producer. `0` does not wait for a reply, `1` waits for the
  leader's own append, and `all` waits until every in-sync replica has the
  record[^producer-configs].
- **`min.insync.replicas`**, on the topic. While the ISR is smaller than this,
  the leader refuses an `acks=all` write with `NotEnoughReplicas`. The high
  watermark also stops moving, whatever `acks` says[^topic-configs].
- **`unclean.leader.election.enable`**, on the topic. The controller elects a
  new leader from the ISR, or from the eligible leader replicas described below.
  With neither, the partition stays offline until one of them returns. With the
  setting on, an out-of-sync replica may lead instead, and whatever it lacks is
  gone[^design][^topic-configs].

New clusters since 4.1 also track _eligible leader replicas_. These are the
replicas whose departure left the ISR below the minimum. The high watermark has
not moved since, so they hold every committed record and are safe to
elect[^upgrade][^kip-966]. The controller strikes off one that restarts after an
unclean shutdown, because it may have lost records[^kip-966].

```figure
name: isr-acks
alt:
  One partition as three replica logs, leader A and followers B and C, with
  rows showing which records were acknowledged and which survived a crash.
acks: "1"
min-isr: 1
guide:
  - "**Each row** is one replica's log, with its standing under the name. A
    **solid** cell is below the high watermark, a **dashed** cell above it."
  - "**acked?** is what the producer was told. **survives?** fills in after the
    crash, and an outlined **no** is an acknowledged record that is gone."
  - "Simplified: a stalled follower leaves the ISR at once, followers fetch
    only when asked, and the crashed leader never returns."
  - "Produce with `acks` 1 and crash the leader. Then reset, stall B and C, and
    produce with `acks` all: a minimum of 1 acknowledges, and 2 refuses."
```

_Figure: A record is safe only if `acks`, the minimum ISR, and the election rule
all say so. Any one of them can undo the other two._

The first run is the `acks=1` crash. Offset 2 is on A alone, B takes over
without it, and the rows read **acked?** yes, **survives?** no. In the second
run, `acks` is `all`, but the ISR has shrunk to A, so one copy again earns a
yes. Crash A now and the partition goes offline. Turn on unclean election and B
leads without offset 2. With a minimum of 2, the leader refuses the write, so
nobody is told yes.

### The controller and KRaft

The _controller_ decides who leads and who is in sync. It tracks live brokers
through heartbeats, elects a new leader from the ISR when one fails, and records
every ISR change in the cluster metadata[^design]. In _KRaft_ mode that metadata
lives on three or five controller nodes, and a majority of them must be
up[^kraft]. This is
[consensus](../distributed-coordination/consensus-and-raft.md), applied to
metadata and never to the records. Kafka 4.0 removed [ZooKeeper](./zookeeper.md)
mode, so KRaft is the only mode[^upgrade].

### The producer

A producer sends straight to each partition's leader[^design]. It picks the
partition by hashing the record's key. Without a key, it fills one partition's
batch and moves on. Records wait up to `linger.ms` or until `batch.size` bytes
gather, and the producer compresses each batch whole[^producer-configs].

The broker may have stored a send that timed out. The _idempotent producer_, on
by default, makes the retry safe. The broker gives each producer an id and drops
a sequence number that it already wrote[^design][^producer-configs].
_Transactions_ extend that to several partitions and to consumer offsets, which
gives [exactly-once](../core-concepts/message-queues.md#delivery-guarantees)
processing between Kafka's own topics[^design]. It holds for consumers set to
`read_committed`, which is not the default[^design]. The idempotent producer
alone covers only its own retries. A consumer can still receive a record twice
after a rebalance.

### The consumer

A consumer pulls. Each fetch names an offset, so a slow consumer falls behind
and nothing floods it[^design]. You get
[back-pressure](../reliability/backpressure.md#credits-demand-and-pull) by
design. The committed offsets of a
[consumer group](../core-concepts/message-queues.md#consumer-groups-and-rebalancing)
are themselves records in an internal topic[^design]. The word means two things
here: a committed _record_ is on every in-sync replica, and a committed _offset_
is one group's bookmark. _Consumer lag_ is the distance from a partition's log
end to that committed offset[^ops].

Consumer groups have two rebalance protocols. The _classic_ one is still the
client default[^consumer-configs]. The _consumer_ protocol (KIP-848,
production-ready since 4.0) assigns on the broker, incrementally, without the
classic one's group-wide synchronization barrier[^rebalance]. Share groups,
production-ready since 4.2, go further. In them, several consumers share a
partition and acknowledge records one by one[^upgrade].

### Retention and compaction

Records leave by rule, a whole segment at a time. Under the default `delete`
policy, a segment leaves when it is older than `retention.ms` or when the
partition outgrows `retention.bytes`. With tiered storage, which you enable per
topic, a broker's local retention can be shorter than the
topic's[^topic-configs].

_Log compaction_ (`cleanup.policy=compact`) keeps at least the last record for
every key, however old. A background cleaner recopies old segments and leaves
out each record that a later record with the same key replaced. A record with a
null value, called a tombstone, deletes its key. Offsets never change[^design].

## What it is good at

- **High-throughput event pipelines.** Appending batches to files costs the same
  at any log size[^design].
- **[Fan-out](../reliability/fan-out-and-fan-in.md#fan-out-through-a-broker) to
  many independent consumers.** A group's state is one offset per partition, and
  a record sits in the page cache once however many groups read it[^design].
- **Replay.** Reading removes nothing, so a consumer can rewind to an older
  offset and process the records again, for instance after a bug fix[^design].
- **The backbone for
  [change data capture](../data-and-storage/change-data-capture.md) and
  [stream processing](../data-and-storage/stream-processing.md).** A compacted
  topic restores the latest value of every key[^design].

## Limits and failure modes

- **Order stops at the partition.** Across partitions there is
  [no order at all](../core-concepts/message-queues.md#ordering-and-partitions).
- **The partition count only grows.** Kafka cannot reduce it. Adding partitions
  changes `hash(key) % partitions`, so a key's new records land in a different
  partition from its old ones. Kafka does not move existing data[^ops], so this
  is [resharding](../core-concepts/sharding.md#rebalancing-and-resharding)
  without the migration. An order's `cancelled` can then be handled while its
  `placed` still waits, unread, in the old partition.
- **A hot key overloads one partition**, and therefore one leader and one
  consumer per group[^design]. This is the
  [hot shard](../core-concepts/sharding.md#hot-shards-and-skew) problem.
- **Slow handlers cause rebalances.** A consumer that does not call `poll()`
  within `max.poll.interval.ms` is taken for dead, and the group rebalances to
  reassign its partitions[^consumer-configs].
- **Lag past retention.** Retention ignores who has read[^topic-configs]. When a
  group's offset points at deleted data, `auto.offset.reset` decides. Its
  default, `latest`, jumps to the end of the log[^consumer-configs]. The group
  then skips every record in between, even those that are still there.
- **Not a queue.** A consumer group's position is one integer per
  partition[^design]. So outside share groups there is no per-record
  acknowledgement, and one
  [poison message](../core-concepts/message-queues.md#poison-messages-and-dead-letter-queues)
  holds up its partition.
- **Heavy to run.** The usual durable topic has three replicas, so three
  brokers[^topic-configs], and critical deployments run three or five
  controllers apart from them[^kraft].

## Operating it

Defaults in 4.4[^producer-configs][^topic-configs][^consumer-configs]:

| Setting                           | Default            | Decides                                            |
| --------------------------------- | ------------------ | -------------------------------------------------- |
| `acks`, `enable.idempotence`      | `all`, `true`      | When a send counts as done, and if a retry is safe |
| `min.insync.replicas`             | 1                  | Copies an `acks=all` write must reach              |
| `unclean.leader.election.enable`  | `false`            | Stay offline, or elect a replica that lacks data   |
| `linger.ms`, `batch.size`         | 5 ms, 16,384 bytes | Latency traded for larger batches                  |
| `retention.ms`, `retention.bytes` | 7 days, no limit   | How long a consumer may fall behind                |
| `segment.bytes`                   | 1 GiB              | The step in which retention deletes                |
| `max.poll.interval.ms`            | 5 minutes          | How slow a consumer may be before it is dropped    |

## Choosing it

**Reach for it when** several independent systems consume the same events, order
per key matters, or someone will need to read the events again.

**Look elsewhere when** the work is independent jobs done once and forgotten:

| Instead of it                | When                                                                                                                                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A managed queue (Amazon SQS) | One application consumes and nobody replays. AWS hosts it. Each message stays hidden while one consumer works on it, and the consumer deletes messages one by one. A queue can delay delivery. Messages live 14 days at most[^sqs].                     |
| [RabbitMQ](./rabbitmq.md)    | Routing is the problem. Producers publish to exchanges, which route each message into queues by binding rules, and the broker removes a message when that message is acknowledged[^rabbitmq].                                                           |
| Redis Streams                | [Redis](./redis.md) is already there and the stream is small. A stream is an append-only log in one key, with consumer groups that track each unacknowledged entry. It is not partitioned, and it replicates asynchronously by default[^redis-streams]. |

## Worked example

**The situation.** A marketplace publishes an event for every change to an
order. Fulfilment, search, fraud scoring, and analytics each need all of them.
These are givens of the exercise, not measurements of a real system:

- 2,000 events per second on average and 5,000 at peak, 1 kB each
- one consumer instance handles 500 per second
- no acknowledged event may be lost when a broker fails

**Step 1 — Key and partition count.** Events of one order must stay in order, so
the key is the order id. At peak a group needs 5,000 ÷ 500 = 10 consumers, and a
group cannot use more consumers than partitions. You cannot lower the count, and
raising it re-routes keys. So choose it once, with headroom: 24.

**Step 2 — Durability.** Use replication factor 3 and `acks=all`, and raise
`min.insync.replicas` from its default to 2. With one broker down, the ISR has
two members and writes continue. With two down, the leader refuses writes. The
producer sees the error and can retry, and nothing is acknowledged on one copy.

```figure
name: isr-acks
alt: The same partition, starting with acks=all and min.insync.replicas 2.
acks: all
min-isr: 2
guide:
  - "Stall C and produce: A and B meet the minimum, so the write succeeds."
  - "Stall B as well and produce: the write is refused. Now crash the leader
    and read the **survives?** row."
```

_Figure: With these settings the partition gives up availability before it gives
up an acknowledged record._

After the refusal, B is out of the ISR but **eligible**, because it left when
the ISR fell below 2. So the crash elects B, and no acknowledged record is lost.

**Step 3 — Size the retention.** 2,000 × 1 kB is 2 MB/s, or 2 × 86,400 = 172.8
GB a day. The default seven days hold 1,209.6 GB per replica and 3,628.8 GB
across three, before compression. One partition takes 172.8 ÷ 24 = 7.2 GB a day,
close to seven 1 GiB segments, so retention deletes in steps of a few hours.

**Step 4 — Check a stalled group.** Fraud scoring is down for 60 hours. Its
backlog is 2,000 × 216,000 s = 432 million events, well inside seven days. Ten
consumers drain 5,000 − 2,000 = 3,000 events per second net, which takes 144,000
s, or 40 hours. Twenty-four, one per partition, drain 12,000 − 2,000 = 10,000
and need 12 hours.

**The result.** The design is one topic of 24 partitions keyed by order id, with
three replicas, `acks=all`, and a minimum ISR of 2. One broker can fail without
losing an acknowledged event, about 3.6 TB holds a week, and a 60-hour backlog
clears in 12 hours. Kafka did not solve two problems:

- the write to both the database and the topic, which needs a
  [transactional outbox](../concurrency-and-transactions/transactional-outbox.md#why-it-matters)
- the redelivery after a rebalance, which needs
  [idempotent consumers](../concurrency-and-transactions/transactional-outbox.md#at-least-once-and-the-inbox)

## In an interview

**Name it when** several systems consume the same events or someone must replay
something. Name it also when the design must absorb a high write rate in order
per key.

**Say it in one breath:** "Order events go to a Kafka topic keyed by order id,
three replicas, `acks=all` with a minimum ISR of two, so every consumer group
reads at its own pace and one broker can fail without losing an acknowledged
event."

**Then name the cost.** Order is per partition only, consumers see duplicates,
the partition count is hard to change, and you have a cluster to run.

**Expect these follow-ups:**

- How many partitions, and what happens when you add more later?
- The leader dies right after acknowledging. When is the record gone?
- How do you get exactly-once, and where does that guarantee stop?

## Self-check

<details>
<summary>A topic has three replicas and default settings, and producers use <code>acks=all</code>. Both followers drop out of the ISR, the leader acknowledges a write, then dies for good. What happened, and what prevents it?</summary>

The record is lost. `min.insync.replicas` defaults to 1, so "every in-sync
replica" meant the leader alone. If you set it to 2, the leader refuses the
write instead, and the producer still holds the record.

</details>

<details>
<summary>A producer using <code>acks=1</code> gets its acknowledgement, yet a consumer that is fully caught up does not receive the record. Why?</summary>

Consumers get only records below the high watermark, which are the ones every
in-sync replica has. With `acks=1` the leader replies before the followers
fetch. The record becomes visible once they have it.

</details>

<details>
<summary>A topic with 12 partitions, keyed by customer id, is raised to 24. What breaks and what does not?</summary>

Nothing already written moves, and each partition stays ordered. But
`hash(key) % 24` differs from `hash(key) % 12` for about half the keys. Those
customers' new records go to a new partition while older ones may still be
unread in the old one. So per-customer order breaks across the change.

</details>

<details>
<summary>A consumer group is stopped for ten days on a topic with default retention, then restarted with default consumer settings. What does it read?</summary>

It reads only records produced after it restarts. Retention deleted the segments
its committed offset pointed into. Kafka also discards the offsets of a group
that has been empty for seven days, by default[^broker-configs]. Either way, no
usable offset is left, and `auto.offset.reset=latest` moves the group to the end
of the log. Retention removed three days, and the group skips the seven still on
disk without an error.

</details>

## Related

- [Message Queues and Streams](../core-concepts/message-queues.md) — the log,
  consumer groups, and delivery guarantees that Kafka implements.
- [Replication](../core-concepts/replication.md) — the trade behind the ISR.
- [Sharding](../core-concepts/sharding.md) — partition keys and hot keys.
- [Consensus and Raft](../distributed-coordination/consensus-and-raft.md) — what
  the controller quorum runs, and the majority rule Kafka avoids for data.
- [Flink](./flink.md) — an engine for computing over the topics Kafka stores.
- [Design an Ad Click Aggregator](../interview-problems/ad-click-aggregator.md)
  — every click appended to Kafka before the visitor is redirected.

## Sources

[^design]:
    Apache Kafka. "Design." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/design/design/>

[^topic-configs]:
    Apache Kafka. "Topic Configs." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/configuration/topic-configs/>

[^producer-configs]:
    Apache Kafka. "Producer Configs." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/configuration/producer-configs/>

[^consumer-configs]:
    Apache Kafka. "Consumer and Share Consumer Configs." Kafka 4.4
    documentation, 2026.
    <https://kafka.apache.org/44/configuration/consumer-configs/>

[^broker-configs]:
    Apache Kafka. "Broker Configs." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/configuration/broker-configs/>

[^rebalance]:
    Apache Kafka. "Consumer Rebalance Protocol." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/operations/consumer-rebalance-protocol/>

[^kraft]:
    Apache Kafka. "KRaft." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/operations/kraft/>

[^upgrade]:
    Apache Kafka. "Upgrading." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/getting-started/upgrade/>

[^ops]:
    Apache Kafka. "Basic Kafka Operations." Kafka 4.4 documentation, 2026.
    <https://kafka.apache.org/44/operations/basic-kafka-operations/>

[^kip-966]:
    Calvin Liu. "KIP-966: Eligible Leader Replicas." Apache Kafka wiki, 2025.
    <https://cwiki.apache.org/confluence/display/KAFKA/KIP-966%3A+Eligible+Leader+Replicas>

[^sqs]:
    AWS. "What is Amazon Simple Queue Service?" Amazon SQS Developer
    Guide, 2026.
    <https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/welcome.html>

[^rabbitmq]:
    Broadcom. "AMQP 0-9-1 Model Explained." RabbitMQ documentation, 2026.
    <https://www.rabbitmq.com/tutorials/amqp-concepts>

[^redis-streams]:
    Redis. "Redis Streams." Redis documentation, 2026.
    <https://redis.io/docs/latest/develop/data-types/streams/>
