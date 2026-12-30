---
title: Flink
summary:
  A distributed engine that runs stateful computations over unbounded streams
  and keeps their state correct across failures by checkpointing it.
type: technology
status: reviewed
tags: [streams, stream-processing, fault-tolerance, distributed-systems]
last-verified: 2026-12-30
covers: Apache Flink 2.4
aliases: [Apache Flink]
terms:
  JobManager: "#the-runtime"
  TaskManager: "#the-runtime"
  Keyed state: "#keyed-state-and-state-backends"
  State backend: "#keyed-state-and-state-backends"
  Checkpoint barrier: "#checkpoints-and-barriers"
  Unaligned checkpoint: "#checkpoints-and-barriers"
  Savepoint: "#savepoints"
requires:
  - ../core-concepts/message-queues.md
---

# Flink

## TL;DR

- Flink is a distributed engine for long-running, stateful computations over
  streams that never end, such as counts, joins, windows, and rules.
- State lives on the worker that owns the key. A **checkpoint barrier** flows
  with the data, and each operator snapshots its state as it passes. Recovery
  restores the snapshots and replays the input from the offsets saved with them.
- "Exactly-once" describes Flink's state, not the outside world. A sink must be
  idempotent or transactional, or a recovery shows up as duplicates.
- Its hardest limit is operational. You run a cluster, state grows, checkpoints
  stall under back-pressure, and you upgrade through savepoints.
- Reach for it when a stream needs per-key state or event-time windows at scale.
  When it does not, a plain consumer with a database is enough.

## What it is

A consumer that counts payments per card needs memory. Keep the counts in the
process and a crash erases them. Keep them in a remote database and every event
costs a network round trip. After a crash, the consumer also cannot tell whether
it already counted the event in its hands. This is the
[at-least-once problem](../core-concepts/message-queues.md#delivery-guarantees).

Flink fills that gap. It runs a program as a parallel dataflow and manages its
state. Its promise needs checkpoints switched on and an input it can replay. The
state then looks as if Flink applied every input record exactly once, however
often machines fail[^carbone-bulletin][^flink-stateful]. It sits between a
replayable log, such as [Kafka](./kafka.md), and the stores or topics that
receive its results. [Batch](../data-and-storage/batch-processing.md) input runs
on the same engine, as a stream that ends[^flink-stateful].

## How it works

### A job is a dataflow graph

A Flink program declares sources, transformations, and sinks. The engine turns
it into a directed acyclic graph of _operators_ joined by streams. Each operator
runs as one or more parallel _subtasks_, and each stream has one partition per
producing subtask[^carbone-bulletin]. `keyBy` is the step that makes state
possible. It maps each record to a key and sends all records with the same key
to the same subtask, the way `GROUP BY` gathers rows. You write programs against
the DataStream API, or in SQL that the engine translates into the same kind of
dataflow[^carbone-vldb].

### The runtime

Two kinds of process run a job[^flink-arch]. The **JobManager** schedules tasks,
reacts to failures, and coordinates checkpoints and recovery, and a
high-availability setup keeps standbys. **TaskManagers** are the workers. They
are JVMs that run subtasks in threads and exchange the streams between them.
Each offers _task slots_, which are fixed shares of its managed memory. By
default, subtasks of different operators of one job share a slot. So a job needs
exactly as many slots as its highest parallelism.

### Keyed state and state backends

_Keyed state_ is a key-value store embedded in the operator and partitioned
exactly like the stream. A subtask reads and writes only the state of the key of
the record in its hands. Every update is therefore local and consistent without
a transaction or a network call[^flink-stateful], so per-key work is fast.

Flink hashes keys into _key groups_, exactly as many as the job's _maximum
parallelism_. A key group is the unit Flink moves when you rescale a job, and
one subtask owns all the state of each of its
groups[^flink-stateful][^carbone-vldb].

A _state backend_ decides where the state lives[^flink-backends].
`HashMapStateBackend`, the default, holds objects on the JVM heap, so the state
must fit in memory. `EmbeddedRocksDBStateBackend` holds serialized bytes in
RocksDB, an [LSM tree](../data-and-storage/storage-engines.md#writing-in-order)
on local disk. Disk then limits the state instead, and every access pays for
serialization. By the documentation's estimate, that is an order of magnitude
slower on average. This backend offers incremental checkpoints, which record
only what changed. An experimental third backend, ForSt, keeps its files on
remote storage[^flink-backends].

### Time, in brief

Flink tracks event time with watermarks that flow in the stream. A
`Watermark(t)` declares that no event with a timestamp at or before `t` should
still arrive[^flink-time]. For event time against processing time, when windows
fire, and what happens to late events, see
[Stream Processing](../data-and-storage/stream-processing.md#watermarks). For
why machine clocks disagree, see
[Time and Clocks](../distributed-coordination/time-and-clocks.md#drift-skew-and-what-ntp-can-promise).

### Checkpoints and barriers

State on a worker's own machine dies with the worker. Flink's answer is a
_checkpoint_. It is a consistent snapshot of every operator's state plus the
position of every source in its input, taken without stopping the
job[^flink-stateful].

1. The JobManager starts checkpoint _n_. Each source subtask records its
   position (for Kafka, an offset) and emits a _checkpoint barrier_.
2. The barrier travels with the records and never overtakes them. Records ahead
   of it belong to checkpoint _n_, and records behind it belong to the next.
3. An operator that received barrier _n_ on all its inputs snapshots its state
   and forwards the barrier. It stores the snapshot in the background.
4. When every sink has seen barrier _n_ and every snapshot is stored, the
   checkpoint is complete. It holds a position per source and a snapshot per
   operator, all for the same instant of the input.

An operator with several inputs must _align_ them. That includes every subtask
after a `keyBy`, which all the upstream subtasks feed. Once barrier _n_ arrives
on one input, the operator stops reading that input until the others deliver the
barrier. Otherwise its snapshot would mix records from both sides of the line.

Here is what that mix would do to a job that blocks a card after more than five
payments. Card 4417 makes five payments, and its counter has two inputs:

1. Input 1 delivers three payments and then barrier 8. Input 2 still has one
   payment in front of its own barrier.
2. The operator does not wait. It reads the fifth payment, which is behind the
   barrier on input 1, and then the one on input 2. The snapshot says 5, but
   only four payments were ahead of the barriers.
3. The job crashes after checkpoint 8 completes. The counter returns to 5, and
   input 1 replays the fifth payment.

The count is now 6, and an honest customer is blocked. With alignment, the
snapshot says 4 and the replay makes it 5.

_Unaligned checkpoints_ let the barrier overtake buffered records and store them
in the checkpoint instead[^flink-stateful].

Recovery runs the picture backwards. Flink picks the latest completed
checkpoint, redeploys the dataflow, hands every operator its snapshot, and tells
every source to read again from its recorded position[^flink-stateful]. It then
processes the later records a second time, against state that never saw them.
The barrier spacing bounds the repeated work[^carbone-bulletin], so the
checkpoint interval trades steady overhead against replay[^flink-stateful].

```figure
name: checkpoint-barrier
alt:
  A source, a counting operator, and a sink over a log of twelve records. A
  checkpoint barrier moves one hop per step. After a crash the count and the
  source offset return to the checkpoint, and some outputs are written twice.
guide:
  - "**Input** is the log. Filled cells have been read, so their edge is the
    source's offset. The colored strip tells key `a` from key `b`."
  - "**The three boxes** show what each stage holds now and, on the last line,
    what it saved for the newest checkpoint. Between them is the one item in
    flight: a square is a record, a tall bar is a barrier."
  - "**A tick labeled C1** above the log is the offset a checkpoint recorded. It
    is dashed while its barrier is travelling, and solid once the sink has seen
    it."
  - "**Output** is what the sink wrote, under the record that caused it. A heavy
    outline and **×2** mean it was written twice. Dashed boxes have lost their
    memory in a crash. The sink is an external system and keeps its writes."
  - "Press **checkpoint**, **step** four times, then **crash** and **recover**:
    the count returns to the saved value and the source moves back. Step to the
    end. The final count matches a run with no crash, and some outputs carry
    ×2."
```

_Figure: A crash costs a replay, not a wrong count, because state and offset go
back together and only the sink sees the repeat. Simplified: one subtask per
operator, so nothing aligns, one record per channel, and instant snapshots._

Follow those steps from the opening state, and the source has read offsets 0 to
7 when the job crashes. Recovery returns it to offset 4 and the count to
`a=3 b=1`. Offsets 4 to 7 are read again, but only 4 and 5 get the ×2. Records 6
and 7 were lost before they reached the sink, so their repeat is invisible
outside.

### Savepoints

A _savepoint_ is a checkpoint a person asks for. Flink does not delete it when
newer checkpoints complete. You use it to stop a job and start a changed one,
with new code, a new Flink version, or a new
parallelism[^flink-stateful][^flink-savepoints]. Savepoints are always aligned.
By default they use a canonical format that favors compatibility across
versions, schemas, and backends over speed[^flink-stateful][^flink-savepoints].

### Exactly-once, and what a sink must add

The guarantee
[stops at the engine's edge](../data-and-storage/stream-processing.md#exactly-once-inside-the-engine).
On replay, the job produces again any output that already left for another
system. Two kinds of sink close the gap[^carbone-vldb]:

- An **idempotent sink** writes each result under a deterministic
  [key](../core-concepts/api-design.md#retries-and-idempotency-keys), so the
  replayed write overwrites the first.
- A **transactional sink** runs a
  [two-phase commit](../concurrency-and-transactions/distributed-transactions.md#two-phase-commit)
  against the checkpoint. It writes into an open transaction, prepares it when
  the barrier arrives, and commits once the checkpoint is complete. Flink's
  Kafka sink does this in its exactly-once mode, so readers of committed data
  see output once per checkpoint[^flink-kafka].

The idempotent write is visible at once, and the transactional one only after
the checkpoint. So prefer the first when each result has a natural key. Choose
the second when the output is an append and its readers can wait.

### Back-pressure

Subtasks hand records to each other through bounded buffer pools. So a slow
consumer pushes back on its producers, and they on theirs, up to the
sources[^carbone-bulletin]. Flink drops nothing, and the backlog waits in the
log. See [Backpressure](../reliability/backpressure.md#credits-demand-and-pull).

## What it is good at

- **Per-key aggregations and joins over streams.** Every record of a key reaches
  the subtask that holds its state, so an update is local[^flink-stateful].
- **Event-time windows with late data.** Watermarks decide when a window is
  complete, and allowed lateness keeps it open for stragglers[^flink-windows].
- **Continuous ETL.** A job reads a replayable source, reshapes the records, and
  a transactional sink shows readers of committed data each result
  once[^flink-kafka].
- **Fraud and alerting rules.** A rule is state per key, such as the sequence of
  events seen so far, and Flink checks it on every new event[^flink-stateful].

## Limits and failure modes

- **It is a cluster to run.** A JobManager, TaskManagers, durable storage for
  checkpoints, and jobs that never finish[^flink-arch][^flink-checkpointing].
- **State grows, and checkpoints grow with it.** Flink discards a checkpoint
  that outlasts its timeout. By default, the first failed checkpoint makes the
  whole job fail over[^flink-checkpointing].
- **Back-pressure stalls checkpoints.** An aligned barrier waits behind every
  buffered record, so a slow operator can delay it past the timeout. Unaligned
  checkpoints remove the wait but are larger and cost more
  I/O[^flink-stateful][^flink-checkpointing].
- **Key skew.** All records of one key go to one subtask[^carbone-vldb], so a
  hot key is a hot subtask and more parallelism does not help. This is the
  [hot-shard problem](../core-concepts/sharding.md#hot-shards-and-skew).
- **Late events are dropped.** Allowed lateness defaults to zero. Once the
  watermark passes a window's end plus that allowance, Flink discards the
  window's later events. Only a side output keeps them[^flink-windows]. The job
  looks healthy, and its counts are too low.
- **Sinks leak the replay.** Appends to a sink that is neither idempotent nor
  transactional repeat after every recovery[^carbone-vldb]. A long checkpoint
  plus a slow restart can leave a Kafka transaction open past Kafka's
  transaction timeout. That transaction expires, and its records are
  lost[^flink-kafka].
- **Changing a running job takes care.** Flink matches state to operators by ID,
  so give them explicit IDs. A savepoint with state for a removed operator will
  not restore unless you tell Flink to skip it. Parallelism can change on
  restore[^flink-savepoints], but never past the number of key groups, which is
  the maximum parallelism[^flink-stateful]. Set it with room to grow.

## Operating it

The 2.4 defaults, made for a first run[^flink-checkpointing][^flink-kafka]:

| Setting                       | Default         | What it decides                                   |
| ----------------------------- | --------------- | ------------------------------------------------- |
| Checkpoint interval           | none: disabled  | Without it, a failure loses all state             |
| Checkpoint storage            | JobManager heap | Production needs a durable file system            |
| Checkpoint timeout            | 10 min          | When a slow checkpoint is abandoned               |
| Tolerable failed checkpoints  | 0               | How many may fail in a row before the job does    |
| Unaligned checkpoints         | off             | Whether barriers may overtake buffered records    |
| Kafka sink delivery guarantee | `NONE`          | Whether output survives, repeats, or commits once |

## Choosing it

**Reach for it when** all three of these are true:

- the computation keeps state per key that outgrows one process
- results must be right in event time
- a failure must not corrupt a count

**Look elsewhere when** the job is smaller than the machinery:

| Instead of it                   | When                                                                                                                                                                                                                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kafka Streams                   | Input and output are Kafka topics and a library inside your service beats a cluster. It runs wherever the application runs. It backs its local state with changelog topics, and it scales only up to the input's partition count[^kafka-streams]                              |
| Spark Structured Streaming      | The team already runs Spark and its SQL covers the job. The default engine runs micro-batches with a floor near 100 ms. Real-time Mode streams records in milliseconds but, in 4.3, supports only some stateful operators. Stream-stream joins are not among them[^spark-rtm] |
| A consumer group and a database | The work is stateless, or its state is already a row per key and the write can be an idempotent upsert. See [consumer groups](../core-concepts/message-queues.md#consumer-groups-and-rebalancing)                                                                             |

## Worked example

**The situation.** A payments platform wants to block a card that makes more
than five payments inside one clock minute. These are givens of the exercise,
not a real system:

- Payments arrive on a Kafka topic with 32 partitions at a peak of 20,000 events
  per second.
- Each payment has its own timestamp and can be up to 30 seconds out of order.
- The cluster can process 40,000 events per second.
- A checkpoint takes 5 seconds.
- An alert is useful only if the blocking service sees it within 20 seconds of
  its computation.

The arithmetic is in `scripts/experiments/flink.ts`.

**Step 1 — Model the job.** Source → `keyBy(card)` → a one-minute tumbling
event-time window that counts → a filter for counts above five → sink. Flink
aligns these windows with the clock by default[^flink-windows]. The job runs at
parallelism 32, with one subtask per partition. The watermark trails the highest
timestamp seen by 30 seconds, and windows get 60 seconds of allowed lateness.

**Step 2 — Size the state.** A window's counters live from its start until the
watermark passes its end plus the lateness. That is 60 + 30 + 60 = 150 seconds,
so at most 3 windows are open at once. A window sees at most 20,000 × 60 =
1,200,000 payments, and therefore at most that many cards, which gives 3,600,000
counters. At an assumed 100 bytes each, that is 360 MB, or about 11 MB per
subtask. So the heap backend is enough.

**Step 3 — Choose the checkpoint interval.** A crash replays everything since
the last completed checkpoint's offsets. At worst that is the interval plus the
5 seconds a checkpoint takes.

```chart
type: bar
title: Payments read again after a crash, worst case
subtitle: Thousands of records, by checkpoint interval, at 20,000 events per second
unit: k
labels: ["Every 10 s", "Every 30 s", "Every 60 s", "Every 300 s"]
series:
  - name: Records replayed
    values: [300, 700, 1300, 6100]
source: Arithmetic on the givens, `scripts/experiments/flink.ts`.
```

_Figure: Replay grows in step with the interval, which makes the interval the
dial between checkpoint overhead and recovery work._

Choose 60 seconds: with 20,000 events per second of spare capacity, the job
clears the 1,300,000 replayed records in 65 seconds.

**Step 4 — Choose the sink.** A transactional Kafka sink commits alerts once per
checkpoint, so an alert could wait up to 65 seconds, which is over the 20-second
budget. Checkpointing every 10 seconds would bring that to 15, at six times the
checkpoints. Instead, write alerts at-least-once with the deterministic id
`(card, window start)`. The blocking service keys on it, so a repeat is a no-op.

**Step 5 — Check a failure.** A TaskManager dies 45 seconds after the last
completed checkpoint began. Flink restores every counter and rewinds all 32
partitions to the stored offsets, so the job reads 45 × 20,000 = 900,000
payments again. The counters end as if nothing had crashed. The job raises each
alert of those 45 seconds again under the same id, which changes nothing.

**Step 6 — Name what Flink did not solve.** The count drops a payment that
arrives after the watermark passed its window's end by 60 seconds. Route such
events to a side output and audit them. The rule itself has a gap: three
payments at 12:00:50 and three at 12:01:10 fall in two windows, so no alert
fires. Overlapping
[sliding windows](../data-and-storage/stream-processing.md#windows) can catch
such a burst, at the price of more state. By default a window fires only when
the watermark passes its end, so the 30-second delay adds to every detection. A
custom trigger that fires on the sixth payment removes that
wait[^flink-windows]. It is safe because the count only grows. The block itself
also happens in another system, and it is safe only because it is idempotent.

**The result.** One job runs at parallelism 32 with about 360 MB of heap state,
a checkpoint a minute, and an idempotent consumer. A crash costs at most
1,300,000 replayed payments and no wrong count.

## In an interview

**Name it when** the design needs a continuous computation with memory at a rate
or state size beyond one consumer process. Examples are a per-key count or join,
a windowed aggregate, and a rule over recent events.

**Say it in one breath:** "I'll put a Flink job on the Kafka topic, key the
stream by card so each subtask holds its keys' state locally, and checkpoint
that state together with the source offsets, so a crash rewinds both and the
counts stay exact."

**Then name the cost.** You have a cluster and its state to operate, and output
is exactly-once only if the sink is idempotent or transactional.

**Expect these follow-ups:**

- What does exactly-once cover, and what does the sink see after a recovery?
- A downstream store slows down. What happens to checkpoints?
- How do you deploy a new version of the job without losing its state?
- Why not Kafka Streams, or a plain consumer with a database?

## Self-check

<details>
<summary>A job crashes 40 seconds after its last completed checkpoint began. Which records are processed twice, and why are the counts still right?</summary>

The job reads again everything the sources read after the offsets stored in that
checkpoint, which is 40 seconds of input. The state went back to the same
instant as the offsets, so it has not seen those records. Applying them again
applies them once.

</details>

<details>
<summary>A job appends its results to a table with plain inserts. What does a reader see after a recovery, and what are the two fixes?</summary>

Rows for the replayed span appear twice, because the recovery did not roll back
the first writes with the state. Make the write an upsert under a deterministic
key, or use a transactional sink and accept that results appear once per
checkpoint.

</details>

<details>
<summary>Checkpoints began to time out when a downstream database slowed down. Explain the chain.</summary>

The slow sink fills its buffers, its producers block, and the back-pressure
spreads upstream. Aligned barriers queue behind the buffered records and reach
the sinks after the timeout. With zero tolerated failures, the job then restarts
and replays. Fix the bottleneck, or let unaligned barriers overtake the backlog.

</details>

<details>
<summary>Why does adding subtasks not help with one very hot key?</summary>

`keyBy` sends every record of a key to the single subtask that owns its state,
so the hot key's work cannot be split. More subtasks spread the other keys
thinner and leave the hot one where it was.

</details>

## Related

- [Message Queues and Streams](../core-concepts/message-queues.md) — the log
  Flink reads, and the delivery guarantees its checkpoints build on.
- [Stream Processing](../data-and-storage/stream-processing.md) — windows,
  watermarks, and late data as ideas, independent of Flink.
- [Kafka](./kafka.md) — the usual source and sink, and the transactions the
  exactly-once sink relies on.
- [Design an Ad Click Aggregator](../interview-problems/ad-click-aggregator.md)
  — dropping duplicate clicks and counting them in event-time windows.

## Sources

[^flink-stateful]:
    Apache Flink. "Stateful Stream Processing." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/concepts/stateful-stream-processing/>

[^flink-arch]:
    Apache Flink. "Flink Architecture." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/concepts/flink-architecture/>

[^flink-time]:
    Apache Flink. "Timely Stream Processing." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/concepts/time/>

[^flink-windows]:
    Apache Flink. "Windows." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/datastream/operators/windows/>

[^flink-backends]:
    Apache Flink. "State Backends." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/ops/state/state_backends/>

[^flink-checkpointing]:
    Apache Flink. "Checkpointing." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/datastream/fault-tolerance/checkpointing/>

[^flink-savepoints]:
    Apache Flink. "Savepoints." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/ops/state/savepoints/>

[^flink-kafka]:
    Apache Flink. "Apache Kafka Connector." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/connectors/datastream/kafka/>

[^carbone-bulletin]:
    Carbone, Katsifodimos, Ewen, Markl, Haridi, Tzoumas. "Apache Flink: Stream
    and Batch Processing in a Single Engine." IEEE Data Engineering Bulletin
    38(4), 2015. <http://sites.computer.org/debull/A15dec/p28.pdf>

[^carbone-vldb]:
    Carbone, Ewen, Fóra, Haridi, Richter, Tzoumas. "State Management in Apache
    Flink: Consistent Stateful Distributed Stream Processing." PVLDB
    10(12), 2017. <https://www.vldb.org/pvldb/vol10/p1718-carbone.pdf>

[^kafka-streams]:
    Apache Kafka. "Kafka Streams: Architecture." Apache Kafka 4.4 documentation.
    <https://kafka.apache.org/44/streams/architecture/>

[^spark-rtm]:
    Apache Spark. "Structured Streaming Programming Guide: Real-time Mode."
    Apache Spark 4.3.0 documentation.
    <https://spark.apache.org/docs/4.3.0/streaming/real-time-mode.html>
