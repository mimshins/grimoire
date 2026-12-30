---
title: Batch Processing
summary:
  Running a job over a bounded input to produce one complete output. You judge
  it by throughput and finish time rather than by the latency of one record.
type: concept
status: reviewed
tags: [batch-processing, distributed-systems, fault-tolerance, partitioning]
last-verified: 2026-12-30
aliases: [batch job, batch jobs]
terms:
  MapReduce: "#mapreduce"
  Shuffle: "#the-shuffle"
  Combiner: "#the-shuffle"
  Speculative execution: "#stragglers-and-speculative-execution"
  Salting: "#data-skew"
  Broadcast join: "#data-skew"
  Backfill: "#idempotent-jobs-and-backfills"
requires:
  - ../core-concepts/sharding.md
---

# Batch Processing

## TL;DR

- A batch job reads an input that is fixed when it starts and writes one
  complete output. You judge it by its throughput and by whether it finishes
  before its deadline. The latency of any one record does not count.
- **MapReduce** is the canonical shape. You map records to key–value pairs,
  **shuffle** so each key reaches one reducer, and then reduce each key. The
  shuffle is the cost, because every map task sends data to every reducer
  through disk and network.
- The engine handles a failure by **re-running tasks**, and it handles a slow
  machine by running a backup copy. Both are safe only because tasks are
  deterministic and inputs are immutable.
- A job lasts as long as its slowest task, so one **skewed key** can hold it for
  hours. Combine before the shuffle, broadcast the small side, or salt.
- Make jobs **idempotent**. Each run owns an output partition, writes it aside,
  and publishes it atomically. Then retries and backfills are plain re-runs.

## Why it matters

Many questions need _all_ the data at once: last month's invoices, the search
index, yesterday's sales report, the features a model trains on. No one waits on
a single record, but the whole answer must exist by a deadline. Google built
MapReduce for this work. Its web-indexing input alone was more than 20
terabytes, and the library also ran machine learning, report extraction, and
graph computations[^mapreduce].

At that size, the arithmetic is the easy part. The hard parts look like this:

- A machine dies in the middle of the job.
- Another machine is slow.
- One key carries a third of the records.
- A retry writes rows twice.

Batch processing answers all of them with one property: **the input is bounded
and does not change**. So the job can finish, and if you run any part of it
again, you get the same result.

## How it works

### A job: bounded input, one output

The input is fixed when the job starts. It can be a day's files in an object
store such as [Amazon S3](../core-technologies/amazon-s3.md), or a snapshot of a
table. The job splits it into pieces, runs the same code on every piece in
parallel, combines the results, and writes them out. That shape covers a lot of
work:

- ETL, which means cleaning and joining raw data into tables.
- Reports and billing runs.
- [Derived data](./polyglot-persistence.md#system-of-record-and-derived-data)
  such as a search index or model features.
- Backfills of old outputs.

### MapReduce

In MapReduce, the programmer writes two functions[^mapreduce]. **Map** takes one
input record and emits intermediate key–value pairs. **Reduce** takes one key
with every value emitted for it, and produces that key's output. To count sales
by city, map emits `(city, 1)` per sale and reduce sums the ones.

The library does the rest[^mapreduce]. It splits the input into _M_ pieces of 16
to 64 MB and runs a map task on each. A map task divides its output into _R_
regions with a partitioning function and writes them to its local disk. By
default, that function is
[a hash of the key](../core-concepts/sharding.md#three-ways-to-map-a-key-to-a-shard).
Then each of the _R_ reduce tasks does four things, in order:

- It fetches its region from every map task.
- It sorts the data by key, so that equal keys sit together.
- It calls reduce once per key.
- It writes one output file.

```figure
name: map-shuffle-reduce
alt:
  A sales-count job with twelve records, four map tasks, and three reduce
  tasks. Stepping through map, shuffle, and reduce moves each record to the
  reducer that owns its city. With skew on, one reducer receives eight of the
  twelve records and sets the job time. Failing a task re-runs only that task.
guide:
  - "**Each token** is one sale, labeled with its city. A map task files it
    under row R1, R2, or R3: the reduce task whose header lists that city."
  - "**The cells under a reducer** are its load, one per record received. **The
    job-time row** counts ticks: a task spends one per record, and a phase
    lasts as long as its slowest task. Outlined cells are repeated work."
  - "**A box marked “twice”**, outlined in red, failed and ran again."
  - "Turn on **skew** and step to reduce: R1 gets 8 of 12 records and sets the
    job time. Then fail M2 or R2 and see that nothing else repeats."
```

_Figure: The shuffle sends each key to one reducer, so the busiest reducer sets
the job time. A failure repeats only the task that was lost._

Follow the AMS sales with skew on. They sit in all four map outputs, and the
shuffle brings all seven to R1, together with one DEL sale. R2 and R3 finish
after 2 ticks of reduce, but the job takes 3 ticks of map plus 8 of reduce.
Without skew, each reducer gets 4 records and the total falls from 11 ticks
to 7.

### The shuffle

The all-to-all step between map and reduce is the _shuffle_. It makes a group-by
or a join possible across machines, and it is where the cost is. Map tasks write
records to disk, and reducers fetch them over the network. Each of _R_ reducers
reads from each of _M_ map tasks. Then each reducer sorts what it receives. It
sorts externally when the data does not fit in memory[^mapreduce]. The shuffle
is also a barrier. A reducer needs every value for its keys, so the step needs
data from all parent partitions before it can proceed[^rdd].

The cheapest shuffle is a smaller one. A reduce such as a sum, a count, or a max
is commutative and associative. In that case, a _combiner_ can run it on each
map task's output first. So a map task that saw a word a thousand times sends
one partial count instead of a thousand pairs[^mapreduce]. In the skewed figure,
each map task would send one AMS count. R1 would then receive four partial
counts and the DEL sale, so 5 records instead of 8.

### Moving computation to the data

If map tasks read their input over the network, that would be a second shuffle.
So the MapReduce master schedules each map task on a machine that holds a
replica of its input, or on a machine near one. Most input then comes from local
disk[^mapreduce]. Spark schedules by data locality the same way[^rdd].

### Dataflow engines

A real pipeline is many MapReduce jobs in a chain. Each job writes its whole
output to a replicated file system, and the next job reads it from there. That
replication, disk I/O, and serialization can dominate the running time[^rdd].

Spark, built on _resilient distributed datasets_ (RDDs), plans the pipeline as
one graph instead[^rdd]. Datasets can stay in memory between steps. When the
program asks for a result, the scheduler builds a DAG of _stages_. Steps that
need no other partition's data, such as a map then a filter, run together in one
stage, record by record. A stage ends only where a shuffle is necessary. On
logistic regression, later iterations ran 25.3 times faster than on Hadoop's
MapReduce on 100 machines[^rdd]. The shuffle stays, though. Spark still writes
shuffle data on the sending side, as MapReduce does, to simplify recovery from
failures[^rdd].

### Re-running failed tasks

A batch engine does not repair a failure. It repeats work. When a MapReduce
worker dies, its in-progress tasks go back to the queue. So do its _completed_
map tasks, because their output was on its disk. Completed reduce tasks stay
done, because their output is in the global file system[^mapreduce]. Killing 200
of 1,746 worker processes during a 1 TB sort made the job only 5%
slower[^mapreduce].

This is correct under two conditions:

- **Tasks are deterministic.** Then the distributed run produces the same output
  as a fault-free sequential one[^mapreduce].
- **Inputs are immutable.** A Spark dataset is read-only and records the steps
  that derived it, which is its _lineage_. So Spark can recompute a lost
  partition from its parents without rolling back the rest of the job[^rdd].

A task that reads the clock breaks the first condition, and so does an unseeded
random number. Suppose each map task assigns its sales at random to group A,
which R1 counts, or group B, which R2 counts. M2 puts a sale in group A, and R1
fetches it. M2's worker then dies before R2 fetches from it. The second run puts
the same sale in group B, so R2 counts it again, and no task reports an error.

A job that reads a table while something still writes to it breaks the second
condition.

### Stragglers and speculative execution

A machine can be slow without being dead, and then nothing triggers a re-run.
MapReduce's authors give the example of a bad disk whose correctable errors slow
reads from 30 MB/s to 1 MB/s[^mapreduce]. At those speeds, a 64 MB piece takes
about 64 seconds to read instead of about 2. The authors also hit a bug that
disabled processor caches and slowed work over a hundred times[^mapreduce]. A
machine that takes unusually long on one of the last tasks is a _straggler_.

The fix is _speculative execution_: near the end of a phase, start
[backup copies](../reliability/request-hedging.md) of the tasks still running,
and take whichever copy finishes first. It costs a few percent more
resources[^mapreduce], and immutable inputs keep the two copies from
interfering[^rdd]. Spark has it as `spark.speculation`, off by default. When you
turn it on, a task becomes a candidate on two conditions. It is three times
slower than the median, and 90% of its stage is done[^spark-config].

```chart
type: bar
title: Time to sort 1 TB with MapReduce
subtitle: About 1,800 machines; one run of each condition
unit: s
labels: ["Normal run", "Backup tasks disabled", "200 of 1,746 workers killed"]
series:
  - name: Elapsed time
    values: [891, 1283, 933]
source: Dean and Ghemawat, OSDI 2004, sections 5.3 to 5.5.
```

_Figure: In this run, five stragglers with no backups cost 44%, while 200 dead
workers cost 5%[^mapreduce]._

Speculation does not help with skew, because a backup of an overloaded reducer
gets the same records and takes as long. For slow outliers in serving systems,
see [tail latency](../reliability/tail-latency.md).

### Data skew

A partitioning function spreads _keys_ evenly, not _records_. Every record of a
key goes to one reducer. So a key with a third of the data puts a third of the
work on one task, and the job waits for it[^datafusion]. (Skew in a stored
database is [hot shards](../core-concepts/sharding.md#hot-shards-and-skew).) You
have four ways to deal with it:

- **Combine first** when the reduce allows it. A hot key then arrives as one
  partial result per map task.
- **Broadcast join.** When one side of a join fits in memory, copy it to every
  task and join locally. The job never shuffles the large side[^datafusion].
  Spark does this by default for a table of up to 10 MB[^spark-tuning].
- **Salting.** Add a random number from 1 to _N_ to each row on the skewed side.
  Copy the other side _N_ times (once per number), and join on key plus number.
  The hot key spreads over up to _N_ tasks, but you pay by shuffling _N_ copies
  of one side. Google's Data Fusion guidance is _N_ of 20 or less in most
  situations. It allows salting for inner and left outer joins, but not for full
  outer joins[^datafusion]. With _N_ = 10, 7 million AMS sales split into AMS-1
  to AMS-10, about 700,000 each. In return, every row of the city table is sent
  ten times.
- **Let the engine split it.** Spark's adaptive execution splits a sort-merge
  join partition that is more than five times the median size (and over a byte
  threshold)[^spark-tuning].

### Writing output: partitions and atomic commit

The simplest sales job writes straight to its final location. R1 and R2 have
finished, and R3 has not, when the report job starts. The report shows no sales
for Cairo or Frankfurt, and nothing in the two files says that a third file is
missing.

A downstream job must never read half an output. In MapReduce, a task writes to
a private temporary file, and a finished reduce task renames it to its final
name. If two copies finish, the file system's atomic rename leaves exactly one
copy's data[^mapreduce]. There is no atomic commit across several files of one
task[^mapreduce].

The same holds for a whole job. Treat it like a database
[transaction](../core-concepts/transactions.md) and never leave incomplete data
in HDFS or S3[^airflow-bp]. In practice:

- First, partition the output by what a run owns, usually a date such as
  `sales/day=2026-11-18/`.
- Then write the partition to a staging location unique to the attempt.
- Last, publish it in one atomic step: a rename on a file system, or a swap of
  the partition's location in a
  [table catalog](./data-lakes.md#a-table-format-on-top).

Readers then see the old partition or the new one, never a mix.

### Idempotent jobs and backfills

Schedulers retry, so a job must produce the same outcome however often it runs.
Airflow's example is to replace an `INSERT`, which duplicates rows on a re-run,
with an upsert[^airflow-bp]. The general idea is
[idempotency](../core-concepts/api-design.md#retries-and-idempotency-keys), and
for a batch job its simplest form is **overwrite, never append**.

Each run must also know which data it owns. A job that asks the clock for
"yesterday" processes the wrong day when someone re-runs it a week later.
Airflow gives a scheduled run a data interval. With a data-interval timetable, a
daily run's logical date marks the start of the day it covers, and the run
starts once that day is over. You have to ask for this since Airflow 3. By
default a `@daily` run now has an empty interval, and its logical date is the
moment it fires[^airflow-runs].

A _backfill_ runs the job once per past interval, for example every day of last
month[^airflow-dags]. With partitioned, overwriting runs, a backfill is the same
job, run for old dates.

### Scheduling: a DAG of jobs

Jobs consume each other's outputs, so a pipeline is a directed acyclic graph, in
which a job runs when everything upstream has published. An Airflow DAG holds
the tasks, their dependencies, and a
[schedule](../distributed-coordination/job-scheduling.md#missed-and-overlapping-runs)[^airflow-dags].
A failure blocks only what is downstream, and a backfill re-runs a sub-graph for
a range of dates.

## Trade-offs

- **Freshness for throughput.** An output is as old as its interval plus the run
  time. In exchange, the job sees all its input at once, sorts and joins freely,
  and can run again from scratch. [Stream processing](./stream-processing.md)
  chooses the opposite. It gives results in seconds over input that never ends,
  but you must checkpoint its state and decide when a window is complete. Choose
  batch when nobody would act on a fresher answer.
- **MapReduce or a dataflow engine.** Writing to replicated storage between
  steps is slow, but it makes every step a restart point. Keeping data in memory
  is fast, but the engine must recompute a lost partition from lineage. Behind a
  shuffle, one failed node can force much of the job to re-run, so long
  pipelines still checkpoint[^rdd].
- **Task size.** When there are many more tasks than machines, load balances
  better and a dead machine's work spreads out. The price is that the master
  tracks state per map–reduce pair[^mapreduce]. For 1,000 map tasks and 100
  reduce tasks, that is 100,000 pairs.

## Failure modes

- **Double writes on retry.** A job that appends runs twice after a timeout, and
  every total doubles. Overwrite the run's partition, or upsert on a
  key[^airflow-bp].
- **One skewed key runs for hours.** Every task finishes in minutes except the
  one that holds the hot key, so progress sits at 99%. Combine, broadcast, or
  salt, and watch per-task input sizes as well as the job's total.
- **A job reads a partial output.** A downstream job starts while an upstream
  one is still writing, or after it crashed. It computes on incomplete data and
  reports no error. Publish atomically, and trigger on the publish instead of
  the clock.
- **The job misses late input.** The daily job runs at 01:00, and some of
  yesterday's events arrive at 03:00. The job succeeds and is silently wrong.
  Re-run recent intervals for as long as data can be late, and finalize only
  after that.

## In practice

- **Google's web indexing** became a sequence of five to ten MapReduce jobs over
  more than 20 TB. One phase shrank from about 3,800 lines of C++ to about
  700[^mapreduce].
- Chained MapReduce served iterative algorithms and interactive queries poorly,
  and **Spark** was built for them[^rdd]. Its adaptive execution, on by default
  since 3.2.0, re-plans joins from runtime statistics[^spark-tuning].

## Worked example

**The situation.** A metered cloud service bills daily. These are givens of the
exercise, not a real system. There are 1.2 billion usage events a day from
50,000 customers, as files in an object store, and the largest customer produces
30% of them. A nightly job starts at 01:00 and must publish one line per
customer per day before invoicing at 06:00. It runs 1,000 map tasks and 100
reduce tasks, and a reduce task handles 2 million records a minute. Some clients
upload up to 48 hours late.

**Step 1 — Shape the job.** Map emits `(customer, units × unit price)`, and
reduce sums per customer. The price list is a few megabytes (another given). So
the job broadcasts it to every map task and joins it there, with no shuffle of
its own.

**Step 2 — Check the skew.** Spread evenly, each reduce task would get 1.2
billion ÷ 100 = 12 million records: 6 minutes. But the largest customer's 360
million records all go to one task, and they alone take 180 minutes. The other
840 million spread over all 100 tasks, about 8.4 million each. So the other 99
tasks finish in about 4 minutes. The job takes about three hours, nearly all of
it one task.

**Step 3 — Combine before the shuffle.** A sum is commutative and associative,
so each map task sums per customer before it sends. That is at most one record
per customer per map task, 50,000 × 1,000 = 50 million in all. Each reduce task
gets about 500,000, which takes 15 seconds. The largest customer arrives as at
most 1,000 partial sums. You would need salting only if reduce needed every row,
for example to join each event to a dataset too large to broadcast.

**Step 4 — Publish atomically, re-run late days.** The job writes
`usage/day=2026-11-18/` under a staging prefix and swaps it into the catalog in
one step. So a retry rewrites the day instead of doubling it. Day D is the day
that just ended. Each night the job also re-runs day D-2 to pick up late
uploads. That day ended 49 hours earlier, so nothing more can arrive and its
lines become final.

```mermaid
flowchart TD
    accTitle: The nightly billing pipeline
    accDescr: Usage events and the broadcast price list feed the daily job, which publishes the day partition. Invoicing waits on that publish. A re-run of day D-2 picks up late events and makes those lines final.
    E[Usage events, day D] --> U[Daily usage job]
    P[Price list, broadcast] --> U
    U --> W[Publish day D]
    W --> I[Invoice job, draft lines]
    L[Late events, day D-2] --> R[Re-run day D-2]
    R --> F[Final lines, day D-2]
```

_Figure: Invoicing waits for the publish instead of the clock. A re-run of the
same job closes out the day that can no longer change._

**The result.** Combining before the shuffle cuts the reduce phase from three
hours to seconds, and overwriting partitioned runs make retries and late-data
re-runs safe. Batch did not solve everything. A line is final only two days
after its day ends, and a spend alert within minutes needs a
[stream processor](./stream-processing.md) beside this job.

## In an interview

**Bring it up when** the question needs something computed over all the data,
and no one needs it within seconds. Typical cases are a daily report, a nightly
leaderboard, an index,
[recommendations](../../ai-engineering/machine-learning-systems/recommender-systems.md),
and billing.

**Say it in one breath:** "I'd run a daily batch job over the day's files:
partition by key, combine before the shuffle, write the day's partition to
staging and swap it in atomically, so retries and backfills are just re-runs."

**Then name the cost you are accepting:** results are hours old, and late data
needs a re-run window.

**Expect these follow-ups:**

- One key has a third of the data. What happens, and what do you do?
- A worker dies halfway. What is lost and what is re-run?
- How does the downstream job know the output is complete?
- When is yesterday's report final, if yesterday's data is still arriving?

## Self-check

<details>
<summary>Why does MapReduce re-run a completed map task when its worker dies, but not a completed reduce task?</summary>

A map task's output waits on its worker's local disk until reducers fetch it, so
it dies with the worker. A reduce task's output is already in the replicated
global file system.

</details>

<details>
<summary>199 of 200 reduce tasks finish in five minutes, and one runs for two hours. Will speculative execution fix it?</summary>

It helps only if the machine is the problem. If the task holds a hot key, a
backup copy gets the same records and takes the same two hours. Change the
distribution instead: combine, broadcast, or salt.

</details>

<details>
<summary>Why must tasks be deterministic for re-execution to be safe?</summary>

Recovery assumes that a re-run produces what the lost run would have produced. A
task that depends on the clock or an unseeded random number can produce
different records on retry. Then reducers that read different attempts combine
outputs that never belonged together.

</details>

<details>
<summary>Why is a dataflow engine faster than a chain of MapReduce jobs?</summary>

The chain writes every intermediate result to replicated storage and reads it
back. A dataflow engine plans the whole graph, runs steps that need no shuffle
as a pipeline inside one stage, and keeps data in memory. So it pays mainly at
the shuffles.

</details>

## Related

- [Stream processing](./stream-processing.md) — the same computations over input
  that never ends, when hours of delay are too many.
- [OLTP vs OLAP](./oltp-vs-olap.md) — the analytical stores batch jobs feed.
- [Change data capture](./change-data-capture.md) — turning a database's changes
  into input for jobs like these.
- [Amazon S3](../core-technologies/amazon-s3.md) — where batch input and output
  usually live.
- [Flink](../core-technologies/flink.md) — a dataflow engine built for streams.
- [Sharding](../core-concepts/sharding.md) — partitioning by key in a database,
  and hot shards, the stored form of skew.
- [Request Hedging](../reliability/request-hedging.md) — backup requests, the
  serving-side counterpart of speculative execution.
- [Design an Ad Click Aggregator](../interview-problems/ad-click-aggregator.md)
  — a daily batch recount that sets the bill, beside a stream job.
- [Design a Video Streaming Service](../interview-problems/video-streaming.md) —
  parallel transcoding that restarts slow tasks as batch engines do.

## Sources

[^mapreduce]:
    Dean, Ghemawat. "MapReduce: Simplified Data Processing on Large Clusters."
    OSDI 2004.
    <https://www.usenix.org/legacy/events/osdi04/tech/full_papers/dean/dean.pdf>

[^rdd]:
    Zaharia, Chowdhury, Das, Dave, Ma, McCauley, Franklin, Shenker, Stoica.
    "Resilient Distributed Datasets: A Fault-Tolerant Abstraction for In-Memory
    Cluster Computing." NSDI 2012.
    <https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf>

[^spark-config]:
    Apache Spark. "Spark Configuration." Spark 4.3.0 documentation.
    <https://spark.apache.org/docs/latest/configuration.html>

[^spark-tuning]:
    Apache Spark. "Performance Tuning." Spark SQL, Spark 4.3.0 documentation.
    <https://spark.apache.org/docs/latest/sql-performance-tuning.html>

[^datafusion]:
    Google Cloud. "Parallel processing for JOIN operations." Cloud Data Fusion
    documentation.
    <https://docs.cloud.google.com/data-fusion/docs/concepts/parallel-processing-join-operations>

[^airflow-dags]:
    Apache Airflow. "Dags." Airflow documentation.
    <https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dags.html>

[^airflow-runs]:
    Apache Airflow. "Dag Runs." Airflow documentation, 2026.
    <https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dag-run.html>

[^airflow-bp]:
    Apache Airflow. "Best Practices." Airflow documentation.
    <https://airflow.apache.org/docs/apache-airflow/stable/best-practices.html>
