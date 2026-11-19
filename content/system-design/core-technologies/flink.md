---
title: Flink
summary:
  A distributed engine that runs stateful computations over unbounded streams
  and keeps their state correct across failures by checkpointing it.
type: technology
status: draft
tags: [streams, stream-processing, fault-tolerance, distributed-systems]
last-verified: 2026-11-19
covers: Apache Flink 2.3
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
  streams that never end: counts, joins, windows, rules.
- State lives on the worker that owns the key. A **checkpoint barrier** flows
  with the data, and each operator snapshots its state as it passes; recovery
  restores the snapshots and replays the input from the offsets saved with them.
- "Exactly-once" describes Flink's state, not the outside world: a sink must be
  idempotent or transactional, or a recovery shows up as duplicates.
- Its hardest limit is operational: a cluster to run, state that grows,
  checkpoints that stall under back-pressure, upgrades through savepoints.
- Reach for it when a stream needs per-key state or event-time windows at scale;
  a plain consumer with a database is enough when it does not.

## What it is

A consumer that counts payments per card needs memory. Keep the counts in the
process and a crash erases them. Keep them in a remote database and every event
costs a network round trip — and after a crash the consumer still cannot tell
whether the event in its hands had been counted: the
[at-least-once problem](../core-concepts/message-queues.md#delivery-guarantees).

Flink was built for that gap. It runs a program as a parallel dataflow, manages
its state, and promises that the state always looks as if every input record had
been applied exactly once, however often machines
fail[^carbone-bulletin][^flink-stateful]. It sits between a replayable log, such
as [Kafka](./kafka.md), and the stores or topics that receive its results.
[Batch](../data-and-storage/batch-processing.md) input runs on the same engine,
as a stream that ends[^flink-stateful].

## How it works

### A job is a dataflow graph

A Flink program declares sources, transformations, and sinks. The engine turns
it into a directed acyclic graph of _operators_ joined by streams. Each operator
runs as one or more parallel _subtasks_, and each stream is split into one
partition per producing subtask[^carbone-bulletin]. `keyBy` is the step that
makes state possible: it maps each record to a key and sends all records with
the same key to the same subtask, the way `GROUP BY` gathers rows. Programs are
written against the DataStream API, or in SQL that the engine translates into
the same kind of dataflow[^carbone-vldb].

### The runtime

Two kinds of process run a job[^flink-arch]. The **JobManager** schedules tasks,
reacts to failures, and coordinates checkpoints and recovery; a
high-availability setup keeps standbys. **TaskManagers** are the workers: JVMs
that run subtasks in threads and exchange the streams between them. Each offers
_task slots_, fixed shares of its managed memory. By default subtasks of
different operators of one job share a slot, so a job needs exactly as many
slots as its highest parallelism.

### Keyed state and state backends

_Keyed state_ is a key-value store embedded in the operator and partitioned
exactly like the stream: a subtask reads and writes only the state of the key of
the record in its hands. Every update is therefore local, consistent without a
transaction or a network call[^flink-stateful], which makes per-key work fast.

Keys are hashed into _key groups_, exactly as many as the job's _maximum
parallelism_. A key group is the unit Flink moves when a job is rescaled, and
one subtask owns all the state of each of its
groups[^flink-stateful][^carbone-vldb].

A _state backend_ decides where the state lives[^flink-backends].
`HashMapStateBackend`, the default, holds objects on the JVM heap, so the state
must fit in memory. `EmbeddedRocksDBStateBackend` holds serialized bytes in
RocksDB, an [LSM tree](../core-concepts/database-indexing.md#lsm-trees) on local
disk: disk limits the state instead, and every access pays for serialization —
an order of magnitude slower on average, by the documentation's estimate. It
offers incremental checkpoints, which record only what changed. An experimental
third, ForSt, keeps its files on remote storage[^flink-backends].

### Time, in brief

An operator can measure time by its machine's clock (_processing time_) or by
the timestamp each event carries (_event time_). Processing time depends on how
fast records arrive, so a replay can change the answer; event time, within the
limits of waiting for late events, does not[^flink-time]. Flink tracks event
time with watermarks: a `Watermark(t)` flows in the stream and declares that no
event with a timestamp at or before `t` should still arrive, and an operator
with several inputs takes the minimum of theirs[^flink-time]. An event-time
window fires when the watermark passes its end; a later event is dropped unless
the window was given an _allowed lateness_[^flink-windows]. The ideas belong to
[Stream Processing](../data-and-storage/stream-processing.md); why machine
clocks disagree, to
[Time and Clocks](../distributed-coordination/time-and-clocks.md#drift-skew-and-what-ntp-can-promise).

### Checkpoints and barriers

State on a worker's own machine dies with the worker. Flink's answer is a
_checkpoint_: a consistent snapshot of every operator's state plus the position
of every source in its input, taken without stopping the job[^flink-stateful].

1. The JobManager starts checkpoint _n_. Each source subtask records its
   position — for Kafka, an offset — and emits a _checkpoint barrier_.
2. The barrier travels with the records and never overtakes them. Everything
   ahead of it belongs to checkpoint _n_; everything behind it, to the next.
3. An operator that has received barrier _n_ on all its inputs snapshots its
   state and forwards the barrier; the snapshot is stored in the background.
4. When every sink has seen barrier _n_, the checkpoint is complete: a position
   per source and a snapshot per operator, all for one instant of the input.

An operator with several inputs — which includes every subtask after a `keyBy`,
fed by all the upstream subtasks — must _align_ them: once barrier _n_ arrives
on one input it stops reading that input until the others deliver it, or its
snapshot would mix records from both sides of the line. _Unaligned checkpoints_
let the barrier overtake buffered records and store them in the checkpoint
instead[^flink-stateful].

Recovery runs the picture backwards: Flink picks the latest completed
checkpoint, redeploys the dataflow, hands every operator its snapshot, and tells
every source to read again from its recorded position[^flink-stateful]. Later
records are processed a second time, against state that has never seen them. The
barrier spacing bounds the repeated work[^carbone-bulletin], so the checkpoint
interval trades steady overhead against replay[^flink-stateful].

```figure
name: checkpoint-barrier
alt:
  A source, a counting operator, and a sink over a log of twelve records. A
  checkpoint barrier moves one hop per step; after a crash the count and the
  source offset return to the checkpoint and some outputs are written twice.
guide:
  - "**Input** is the log. Filled cells have been read, so their edge is the
    source's offset; the colored strip tells key `a` from key `b`."
  - "**The three boxes** show what each stage holds now and, on the last line,
    what it saved for the newest checkpoint. Between them is the one item in
    flight: a square is a record, a tall bar is a barrier."
  - "**A tick labeled C1** above the log is the offset a checkpoint recorded:
    dashed while its barrier is travelling, solid once the sink has seen it."
  - "**Output** is what the sink wrote, under the record that caused it; a heavy
    outline and **×2** mean it was written twice. Dashed boxes have lost their
    memory in a crash. The sink is an external system and keeps its writes."
  - "Press **checkpoint**, **step** four times, then **crash** and **recover**:
    the count returns to the saved value and the source moves back. Step to the
    end. The final count matches a run with no crash; some outputs carry ×2."
```

_Figure: A crash costs a replay, not a wrong count: state and offset go back
together, and only the sink sees the repeat. Simplified: one subtask per
operator, so nothing aligns; one record per channel; instant snapshots._

### Savepoints

A _savepoint_ is a checkpoint a person asks for. It is not deleted when newer
checkpoints complete, and it is the supported way to stop a job and start a
changed one: new code, a new Flink version, a new
parallelism[^flink-stateful][^flink-savepoints]. Savepoints are always aligned,
and default to a canonical format that favors compatibility across versions,
schemas, and backends over speed[^flink-stateful][^flink-savepoints].

### Exactly-once, and what a sink must add

The guarantee covers what Flink owns. State and input position go back together,
so every record affects the state once. Output that already left for another
system is not rolled back: replayed records produce it again. Two kinds of sink
close the gap[^carbone-vldb]:

- An **idempotent sink** writes each result under a deterministic
  [key](../core-concepts/api-design.md#retries-and-idempotency-keys), so the
  replayed write overwrites the first.
- A **transactional sink** runs a
  [two-phase commit](../concurrency-and-transactions/distributed-transactions.md#two-phase-commit)
  against the checkpoint: it writes into an open transaction, prepares it when
  the barrier arrives, and commits once the checkpoint is complete. Flink's
  Kafka sink does this in its exactly-once mode, so readers of committed data
  see output once per checkpoint[^flink-kafka].

### Back-pressure

Subtasks hand records to each other through bounded buffer pools, so a slow
consumer pushes back on its producers, and they on theirs, up to the
sources[^carbone-bulletin]. Nothing is dropped: the backlog waits in the log.
See [Backpressure](../reliability/backpressure.md).

## What it is good at

- **Per-key aggregations and joins over streams.** Every record of a key reaches
  the subtask that holds its state, so an update is local[^flink-stateful].
- **Event-time windows with late data.** Watermarks decide when a window is
  complete; allowed lateness keeps it open for stragglers[^flink-windows].
- **Continuous ETL.** A job reads a replayable source, reshapes the records, and
  a transactional sink shows readers of committed data each result
  once[^flink-kafka].
- **Fraud and alerting rules.** A rule is state per key — the sequence of events
  seen so far — checked on every new event[^flink-stateful].

## Limits and failure modes

- **It is a cluster to run.** A JobManager, TaskManagers, durable storage for
  checkpoints, and jobs that never finish[^flink-arch][^flink-checkpointing].
- **State grows, and checkpoints grow with it.** A checkpoint that outlasts its
  timeout is discarded, and by default the first failed checkpoint makes the
  whole job fail over[^flink-checkpointing].
- **Back-pressure stalls checkpoints.** An aligned barrier waits behind every
  buffered record, so a slow operator can delay it past the timeout. Unaligned
  checkpoints remove the wait but are larger and cost more
  I/O[^flink-stateful][^flink-checkpointing].
- **Key skew.** All records of one key go to one subtask[^carbone-vldb], so a
  hot key is a hot subtask and more parallelism does not help: the
  [hot-shard problem](../core-concepts/sharding.md#hot-shards-and-skew).
- **Late events are dropped.** Allowed lateness defaults to zero; anything later
  is discarded unless the job routes it to a side output[^flink-windows].
- **Sinks leak the replay.** Appends to a sink that is neither idempotent nor
  transactional repeat after every recovery[^carbone-vldb]. A Kafka transaction
  left open past Kafka's transaction timeout — a long checkpoint plus a slow
  restart — expires, and its records are lost[^flink-kafka].
- **Changing a running job takes care.** State is matched to operators by ID, so
  give them explicit IDs; a savepoint with state for a removed operator will not
  restore unless told to skip it. Parallelism can change on
  restore[^flink-savepoints], but never past the number of key groups, the
  maximum parallelism[^flink-stateful]; set it with room to grow.

## Operating it

The 2.3 defaults, made for a first run[^flink-checkpointing][^flink-kafka]:

| Setting                       | Default         | What it decides                                   |
| ----------------------------- | --------------- | ------------------------------------------------- |
| Checkpoint interval           | none: disabled  | Without it, a failure loses all state             |
| Checkpoint storage            | JobManager heap | Production needs a durable file system            |
| Checkpoint timeout            | 10 min          | When a slow checkpoint is abandoned               |
| Tolerable failed checkpoints  | 0               | How many may fail in a row before the job does    |
| Unaligned checkpoints         | off             | Whether barriers may overtake buffered records    |
| Kafka sink delivery guarantee | `NONE`          | Whether output survives, repeats, or commits once |

## Choosing it

**Reach for it when** the computation keeps state per key that outgrows one
process, results must be right in event time, and a failure must not corrupt a
count. **Look elsewhere when** the job is smaller than the machinery:

| Instead of it                   | When                                                                                                                                                                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kafka Streams                   | Input and output are Kafka topics and a library inside your service beats a cluster: it runs wherever the application runs, backs its local state with changelog topics, and scales only up to the input's partition count[^kafka-streams]                     |
| Spark Structured Streaming      | The team already runs Spark and its SQL covers the job: the default engine runs micro-batches with a floor near 100 ms; Real-time Mode streams records in milliseconds but, in 4.3, supports only some stateful operators, not stream-stream joins[^spark-rtm] |
| A consumer group and a database | The work is stateless, or its state is already a row per key and the write can be an idempotent upsert: see [consumer groups](../core-concepts/message-queues.md#consumer-groups-and-rebalancing)                                                              |

## Worked example

**The situation.** A payments platform wants to block a card that makes more
than five payments inside one minute. Payments arrive on a Kafka topic with 32
partitions at a peak of 20,000 events per second, each with its own timestamp,
up to 30 seconds out of order. The cluster can process 40,000 events per second,
a checkpoint takes 5 seconds, and an alert is useful only if the blocking
service sees it within 20 seconds of its computation. These are givens of the
exercise, not a real system; the arithmetic is in
`scripts/experiments/flink.mjs`.

**Step 1 — Model the job.** Source → `keyBy(card)` → a one-minute tumbling
event-time window that counts → a filter for counts above five → sink, at
parallelism 32, one subtask per partition. The watermark trails the highest
timestamp seen by 30 seconds, and windows get 60 seconds of allowed lateness.

**Step 2 — Size the state.** A window's counters live from its start until the
watermark passes its end plus the lateness: 60 + 30 + 60 = 150 seconds, so at
most 3 windows are open at once. A window sees at most 20,000 × 60 = 1,200,000
payments, hence at most that many cards: 3,600,000 counters. At an assumed 100
bytes each that is 360 MB, about 11 MB per subtask: the heap backend is enough.

**Step 3 — Choose the checkpoint interval.** A crash replays everything since
the last completed checkpoint's offsets: at worst the interval plus the 5
seconds a checkpoint takes.

```chart
type: bar
title: Payments read again after a crash, worst case
subtitle: Thousands of records, by checkpoint interval, at 20,000 events per second
unit: k
labels: ["Every 10 s", "Every 30 s", "Every 60 s", "Every 300 s"]
series:
  - name: Records replayed
    values: [300, 700, 1300, 6100]
source: Arithmetic on the givens, `scripts/experiments/flink.mjs`.
```

_Figure: Replay grows in step with the interval, which makes the interval the
dial between checkpoint overhead and recovery work._

Choose 60 seconds: with 20,000 events per second of spare capacity, the job
clears the 1,300,000 replayed records in 65 seconds.

**Step 4 — Choose the sink.** A transactional Kafka sink commits alerts once per
checkpoint, so an alert could wait up to 65 seconds — over the 20-second budget.
Checkpointing every 10 seconds would bring that to 15, at six times the
checkpoints. Instead, write alerts at-least-once with the deterministic id
`(card, window start)`; the blocking service keys on it, so a repeat is a no-op.

**Step 5 — Check a failure.** A TaskManager dies 45 seconds after the last
completed checkpoint began. Flink restores every counter and rewinds all 32
partitions to the stored offsets: 45 × 20,000 = 900,000 payments are read again.
The counters end as if nothing had crashed; each alert of those 45 seconds is
raised again under the same id and changes nothing.

**Step 6 — Name what Flink did not solve.** A payment that arrives after the
watermark has passed its window's end by 60 seconds is dropped from the count;
route such events to a side output and audit them. The 30-second watermark delay
is a floor on detection time that only better-ordered input removes. And the
block itself happens in another system, safe only because it is idempotent.

**The result.** One job at parallelism 32 with about 360 MB of heap state, a
checkpoint a minute, and an idempotent consumer: a crash costs at most 1,300,000
replayed payments and no wrong count.

## In an interview

**Name it when** the design needs a continuous computation with memory — a
per-key count or join, a windowed aggregate, a rule over recent events — at a
rate or state size beyond one consumer process.

**Say it in one breath:** "I'll put a Flink job on the Kafka topic, key the
stream by card so each subtask holds its keys' state locally, and checkpoint
that state together with the source offsets, so a crash rewinds both and the
counts stay exact." **Then name the cost:** a cluster and its state to operate,
and output that is exactly-once only if the sink is idempotent or transactional.

**Expect these follow-ups:**

- What does exactly-once cover, and what does the sink see after a recovery?
- A downstream store slows down. What happens to checkpoints?
- How do you deploy a new version of the job without losing its state?
- Why not Kafka Streams, or a plain consumer with a database?

## Self-check

<details>
<summary>A job crashes 40 seconds after its last completed checkpoint began. Which records are processed twice, and why are the counts still right?</summary>

Everything the sources read after the offsets stored in that checkpoint: 40
seconds of input. The state went back to the same instant as the offsets, so it
has not seen those records, and applying them again applies them once.

</details>

<details>
<summary>A job appends its results to a table with plain inserts. What does a reader see after a recovery, and what are the two fixes?</summary>

Rows for the replayed span appear twice: the first writes were not rolled back
with the state. Make the write an upsert under a deterministic key, or use a
transactional sink and accept that results appear once per checkpoint.

</details>

<details>
<summary>Checkpoints began to time out when a downstream database slowed down. Explain the chain.</summary>

The slow sink fills its buffers, its producers block, and the back-pressure
spreads upstream. Aligned barriers queue behind the buffered records and reach
the sinks after the timeout; with zero tolerated failures the job restarts and
replays. Fix the bottleneck, or let unaligned barriers overtake the backlog.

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

## Sources

[^flink-stateful]:
    Apache Flink. "Stateful Stream Processing." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/concepts/stateful-stream-processing/>

[^flink-arch]:
    Apache Flink. "Flink Architecture." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/concepts/flink-architecture/>

[^flink-time]:
    Apache Flink. "Timely Stream Processing." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/concepts/time/>

[^flink-windows]:
    Apache Flink. "Windows." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/dev/datastream/operators/windows/>

[^flink-backends]:
    Apache Flink. "State Backends." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/ops/state/state_backends/>

[^flink-checkpointing]:
    Apache Flink. "Checkpointing." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/dev/datastream/fault-tolerance/checkpointing/>

[^flink-savepoints]:
    Apache Flink. "Savepoints." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/ops/state/savepoints/>

[^flink-kafka]:
    Apache Flink. "Apache Kafka Connector." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/connectors/datastream/kafka/>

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
