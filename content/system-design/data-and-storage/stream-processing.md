---
title: Stream Processing
summary:
  Computing continuously over input that never ends, emitting results as data
  arrives, and deciding in event time when a window is complete enough to
  report.
type: concept
status: draft
tags: [stream-processing, streams, distributed-systems, fault-tolerance]
last-verified: 2026-11-19
aliases: [streaming, stream processor, unbounded data processing]
terms:
  Event time: "#event-time-and-processing-time"
  Processing time: "#event-time-and-processing-time"
  Tumbling window: "#windows"
  Sliding window (streams): "#windows"
  Hopping window: "#windows"
  Session window: "#windows"
  Watermark: "#watermarks"
  Late data: "#late-data-allowed-lateness-and-updates"
  Allowed lateness: "#late-data-allowed-lateness-and-updates"
  Retraction: "#late-data-allowed-lateness-and-updates"
  Stream-table join: "#joins-over-streams"
  Lambda architecture: "#lambda-architecture"
  Kappa architecture: "#kappa-architecture"
requires:
  - ../core-concepts/message-queues.md
  - ./batch-processing.md
---

# Stream Processing

## TL;DR

- A stream processor runs one job forever over input that never ends, and emits
  results while data is still arriving: seconds behind, not a day.
- Events carry the time they happened (**event time**) and reach the processor
  later and out of order (**processing time**). Correct answers group by event
  time.
- A **watermark** is the processor's estimate that event time has passed a
  point; it decides when a window reports. Wait longer and results are complete
  but late; wait less and they are fast but miss **late data**.
- Counts, joins, and deduplication keep **state** per key. The engine can make
  that state exactly-once; the sink must be idempotent or transactional.
- Reach for it when results must be fresh, and keep a replayable log: every code
  fix means reprocessing.

## Why it matters

A [batch job](./batch-processing.md#a-job-bounded-input-one-output) reads input
that is fixed when it starts, so its output is as old as its interval plus its
run time. A fraud check or a live dashboard cannot wait for tonight's run. Tyler
Akidau defines a streaming system narrowly: an engine designed with infinite
data sets in mind[^s101]. Its input is typically a retained, partitioned log
such as a [Kafka](../core-technologies/kafka.md) topic, read from an offset and
[replayable](../core-concepts/message-queues.md#retention-and-replay); a stage
that falls behind builds a backlog there
([Back-pressure](../reliability/backpressure.md#credits-demand-and-pull)).

Infinite input changes the hard question. A batch job knows when it has read
everything; a stream processor never knows whether all the events of 12:00 to
12:01 have arrived, because a phone in airplane mode uploads hours of usage when
it lands[^s101]. The Dataflow paper's answer is to stop expecting the input to
become complete, and to make the trade between correctness, latency, and cost an
explicit choice[^dataflow]. This entry is the machinery for that choice.

## How it works

### Event time and processing time

_Event time_ is when the event happened, recorded by the system that produced
it. _Processing time_ is when the pipeline observes it, by its own
clock[^dataflow]. Event time never changes; processing time keeps moving, and
the gap varies with network congestion and partitions, shared CPUs, software,
and the data itself — a plane-load of phones leaving airplane mode at
once[^s101]. A partition that falls behind and catches up delivers minutes of
old events in one burst. The producer's clock can also be wrong; why machine
clocks disagree is
[Time, Clocks, and Ordering](../distributed-coordination/time-and-clocks.md).

Grouping by processing time is simple and always complete, since the processor
knows what it has seen, and it suits measuring the processor's own input, such
as a service's request rate. It reflects when events happened only if they
arrive in event-time order, which distributed sources rarely do[^s101]. And it
depends on arrival speed, so a replay gives a different answer; event-time
results come out the same on reprocessing once all data has
arrived[^flink-time].

### Windows

An unbounded stream is aggregated over _windows_, finite slices of event time,
usually per key. Three shapes cover most needs[^dataflow]:

- A _tumbling window_ (also called fixed) has one size and no overlap; every
  event falls in exactly one. Use it for per-minute or per-hour totals.
- A _sliding window_ has a size and a period, such as one hour starting every
  minute. When the period is shorter, windows overlap and an event falls in
  several. Use it for moving averages and "in the last _N_ minutes" rules. Kafka
  Streams calls this a _hopping window_ and keeps "sliding" for windows defined
  by differences between record timestamps[^kafka-dsl].
- A _session window_ groups one key's events separated by less than an
  inactivity gap, so its length depends on the data. Use it for user visits.

Overlap costs storage: Flink stores a copy of an element for every window it
belongs to, so a one-day window sliding every second is a bad idea. Sessions are
built by merging a window per event with its neighbors closer than the
gap[^flink-windows].

### Watermarks

A window over event time can report only when the processor believes its events
have arrived. A _watermark_ carries that belief: a bound on the event times
still to come, flowing with the data[^millwheel][^dataflow] — the processor's
notion of input completeness in event time[^s102]. When the watermark passes a
window's end, the window fires.

A _perfect_ watermark needs full knowledge of the input; then nothing is late.
Most sources allow only a _heuristic_ one, estimated from partitions, ordering,
or growth rates[^s102]. A common heuristic trails the highest event time seen by
a fixed bound[^flink-watermarks]. A heuristic errs both ways[^dataflow][^s102]:

- **Too fast**: it passes a window's end before all its events have arrived, and
  the window reports without them.
- **Too slow**: one slow input holds it back, and with it every window, even
  windows whose data is complete.

An operator with several inputs takes the minimum of their
watermarks[^flink-time], so one stalled partition stalls everything downstream.

```figure
name: watermark-windows
alt:
  Fifteen events with fixed event times arrive out of order. A watermark trails
  the newest event time by a chosen delay; when it passes a window's end, the
  window fires with the events it has, and later arrivals for it are dropped.
delay: 10
windows: tumbling
guide:
  - "**The top row** holds all fifteen events at their event time, 0 to 240 s:
    filled has arrived, dashed has not, crossed arrived too late and was
    dropped. The outlined square is the newest arrival."
  - "**Numbered lanes** are windows: dashed is open, solid has fired. The table
    gives when each fired, how long after its end (+), and what it counted."
  - "**The amber line** is the watermark, the newest event time minus the
    delay; **the dashed line** is now, in processing time. The watermark moves
    only when an event arrives, so the last windows stay open."
  - "Press **reset**, then **step**. With a **0 s** delay window 1 fires 6 s
    after its end with 5 of 7 events; with **60 s** it waits 91 s and counts all
    7. Then try sliding and session windows."
```

_Figure: The watermark delay is the dial between latency and completeness: a
short wait reports early and drops stragglers, a long one is complete and late.
Simplified: one key, no allowed lateness._

### Late data, allowed lateness, and updates

_Late data_ arrives after the watermark has passed its window's end, and by
default Flink drops it. A window given an _allowed lateness_ keeps its state
that much longer, and each late event fires it again with an updated result, so
downstream receives several results for one window and must treat the later ones
as updates. Anything later still can go to a side output[^flink-windows].
Allowed lateness is thus a garbage-collection horizon: once the watermark passes
a window's end plus the lateness, its state is deleted[^s102].

Underneath is a _trigger_, which decides when in processing time a window emits:
early, speculative results before the watermark, late ones after it. Each new
result can be a delta, a refined total that replaces the last, or a refined
total sent with a _retraction_ of the last. Retractions matter when results are
grouped again downstream, where an old and a new value for one window may land
on different keys and both be counted[^dataflow][^s102].

### Stateful operators

A filter needs no memory. A count, a join, a deduplication, or a fraud rule
keeps state per key. MillWheel kept it in a replicated store such as Bigtable —
window counters, join buffers[^millwheel]. Flink keeps it on the worker that
owns the key and checkpoints it, a mechanism that belongs to
[Flink](../core-technologies/flink.md#keyed-state-and-state-backends). Either
way the stream is partitioned so one instance sees every record of a key; Kafka
Streams requires it of both join inputs[^kafka-dsl]. Deduplication's state is
the set of IDs already seen, which grows with every new ID unless entries expire
— the job of a time-to-live on keyed state[^flink-state].

### Joins over streams

A _stream-stream join_ matches events from two streams by key, such as an ad
impression with its click. Both sides are unbounded, so Kafka Streams windows
every such join; otherwise its buffer would grow forever[^kafka-dsl]. A
_stream-table join_ enriches each event with a table's current row, such as an
order with the customer's profile. Only stream records produce output; table
updates only change state[^kafka-dsl]. The table often comes from a database by
[change data capture](./change-data-capture.md), so the lookup is local instead
of a remote query per event.

### Exactly-once, inside the engine

A crash replays input, so a naive processor counts some events twice; why no
broker fixes this alone is in
[delivery guarantees](../core-concepts/message-queues.md#delivery-guarantees).
An engine can make its own state exactly-once. MillWheel gave every record a
unique ID, stored it in the same atomic write as the state change, and discarded
retried duplicates; it saved produced records in that write too, so a restart
re-sent the same output rather than a new one[^millwheel]. Flink snapshots state
with the input offsets and rewinds both. Output that already left the engine
still repeats unless the sink is idempotent or transactional
([how a sink closes the gap](../core-technologies/flink.md#exactly-once-and-what-a-sink-must-add)).

## Trade-offs

- **Latency against completeness**, set by the watermark delay and the allowed
  lateness. A healthy pipeline's watermark can still trail real time by minutes,
  so waiting for it alone can be slower than a comparable Lambda
  pipeline[^dataflow]; early triggers report sooner and refine.
- **Streaming against batch.** Batch sees all its input and re-runs cheaply;
  streaming is fresh but carries state, watermarks, a job that never ends, and
  consumers that must accept results that change.

### Lambda architecture

Nathan Marz proposed two systems side by side: a batch layer that precomputes
views over all the data, and a real-time layer that covers the last few hours. A
query merges both, and the batch layer eventually overwrites whatever the
real-time layer got wrong[^marz]. Marz called it the Lambda architecture; Jay
Kreps names its cost: the same logic written twice, for two distributed
frameworks, which must agree[^kreps]. The Dataflow paper faults it on simplicity
for the same reason[^dataflow].

### Kappa architecture

Kreps's alternative keeps one stream job. Retain the input log as long as you
might need to reprocess, 30 days say. To change the logic, start a second copy
of the job from the start of the log into a new table, switch readers when it
catches up, and delete the old one; he offered the name Kappa
architecture[^kreps]. It needs a replayable log and event-time logic, so the
replay computes what the original run should have.

## Failure modes

- **Late data silently dropped.** With zero allowed lateness, a late event is
  discarded and nothing fails[^flink-windows]. Send late events to a side output
  and count them.
- **One idle partition stalls every window.** The watermark is a minimum over
  inputs, so a partition with no new events holds it back everywhere. Flink can
  mark an input idle after a timeout[^flink-watermarks].
- **State that never stops growing.** Unbounded keys, such as user or
  deduplication IDs, grow state forever without a time-to-live[^flink-state]; an
  unwindowed stream-stream join grows its buffer[^kafka-dsl]; a session for a
  key that never pauses, such as a bot, never closes.
- **Reprocessing gives a different answer.** Logic tied to processing time sees
  a replay arrive faster than the original did[^flink-time], so a bug fix moves
  numbers it was not meant to touch.
- **Skewed keys.** Every record of a key reaches one instance, so a hot key caps
  that work at one worker's speed
  ([in Flink](../core-technologies/flink.md#limits-and-failure-modes)); the
  remedies are those of [batch skew](./batch-processing.md#data-skew).

## In practice

- **Google's MillWheel** used a low watermark to tell a real dip in search
  queries from queries delayed on the wire, and made processing exactly-once
  because its revenue-processing users required it[^millwheel].
- **The Dataflow model** grew from MillWheel billing pipelines that had used the
  watermark as a completion signal with ad hoc late-data logic; one team left to
  build its own system. That motivated triggers and retractions[^dataflow].
- **LinkedIn** built its real-time processing on Kafka and Samza, the experience
  Kreps drew on[^kreps]. Event-sourced
  [projections](./cqrs-and-event-sourcing.md#projections-and-read-models) are
  stream processors over an event store.

## Worked example

**The situation.** A mobile game's live-operations dashboard shows matches
finished per minute in each of 40 regions, and the same counts feed a payout to
tournament organizers. These are givens of the exercise, not a real system: the
peak is 2,000 match events per second; 95% reach the topic within 5 seconds of
their event time, 99% within 25 seconds, 99.9% within 10 minutes; a phone can be
offline for 3 days. The dashboard must show a minute within 30 seconds of its
end; the payout must be exact.

**Step 1 — Use event time.** Count in one-minute tumbling windows by event time,
keyed by region. Processing-time windows would pile a reconnecting phone's
backlog into the minute it uploads, and a replay would change the numbers.

**Step 2 — Choose the watermark delay.** Trailing the newest event time by 25
seconds, a window fires about 25 seconds after its minute ends, plus the few
seconds the newest events take to arrive: inside the budget, with 99% of events
counted. A 5-second delay would report sooner with 95%; the 99.9% point would
take 10 minutes.

**Step 3 — Allow lateness, write updates.** Give each window 10 minutes of
allowed lateness. The 0.9% of events arriving between 25 seconds and 10 minutes
late is 2,000 × 0.009 = 18 per second, each refiring its window with a corrected
count. The sink upserts on `(region, minute)`, so a correction overwrites.

**Step 4 — Size the state.** A window lives until the watermark passes its end
plus the lateness: 60 + 25 + 600 = 685 seconds, so up to ⌈685 ÷ 60⌉ = 12 windows
per region are open, 40 × 12 = 480 counters in all.

**Step 5 — Check the failures.** At night one region's partition goes quiet and
would hold back every region's windows, so mark a partition idle after a minute
without events. Events more than 10 minutes late, 0.1% or 2 per second, go to a
side output instead of vanishing.

```mermaid
flowchart TD
    accTitle: The match-count pipeline
    accDescr: Match events are counted in one-minute windows per region; on-time and late firings upsert the dashboard, and events later than the allowed lateness go to a side output that a batch job folds into the payout.
    E[Match events topic] --> W[1-minute windows per region]
    W -->|on time and late firings| D[Dashboard, upsert]
    W -->|later than 10 min| S[Side output]
    D --> B[Batch job over the log]
    S --> B
    B --> P[Payout, final after 3 days]
```

_Figure: The stream meets the dashboard's budget; exactness for money comes from
a batch job that also sees what the stream gave up on._

**The result.** Event-time windows with a 25-second watermark delay and 10
minutes of allowed lateness put 99% of matches on the dashboard within about 30
seconds and 99.9% within 10 minutes, for 480 counters of state. What streaming
did not solve: a phone offline for 3 days, so the payout comes from a
[batch job](./batch-processing.md) over the retained log after 3 days.

## In an interview

**Bring it up when** results must be fresh — alerts, live counters, fraud rules
— or the design says "real-time analytics".

**Say it in one breath:** "I'd window by event time, let a watermark a few
seconds behind decide when each window reports, write late corrections as
upserts, and send anything later to a side output the daily batch reconciles."

**Then name the cost:** state to checkpoint and size, a latency-versus-
completeness dial someone must set, and output that is exactly-once only with an
idempotent or transactional sink.

**Expect these follow-ups:**

- What happens to an event that arrives an hour late?
- Counts doubled after a restart. Where did the duplicates come from?
- How do you fix a bug and recompute last week's results?

## Self-check

<details>
<summary>A dashboard counts orders per minute with processing-time windows. The consumer is down for ten minutes, then catches up. What does the chart show?</summary>

Ten empty minutes, then one minute holding ten minutes' worth of orders: the
backlog is counted when processed, not when placed. Event-time windows put each
order back in its own minute.

</details>

<details>
<summary>What does a watermark delay of 5 seconds buy over 60 seconds, and what does it cost?</summary>

Windows report about 55 seconds sooner, but every event more than 5 seconds
behind the newest is late: dropped, or an update if the window allows lateness.

</details>

<details>
<summary>Every window stopped firing, though most partitions are busy. What is the likeliest cause?</summary>

An input with no new events. The watermark is a minimum over inputs, so one idle
partition holds it at its last event time for the whole job. Mark idle inputs
after a timeout.

</details>

<details>
<summary>In a Kappa architecture, what does fixing a bug in last week's results take?</summary>

A log retained for at least a week, and a second copy of the fixed job reading
it from the start into a new table; readers switch when it catches up. It
reproduces the original only if the logic uses event time.

</details>

## Related

- [Batch Processing](./batch-processing.md) — the bounded counterpart, and the
  job that reconciles what a stream gave up on.
- [Message Queues and Streams](../core-concepts/message-queues.md) — the log a
  stream processor reads, and delivery guarantees in general.
- [Flink](../core-technologies/flink.md) — one engine's checkpoints, state
  backends, and savepoints.
- [Change Data Capture](./change-data-capture.md) — a database as a stream,
  often the table side of a join.
- [Time, Clocks, and Ordering](../distributed-coordination/time-and-clocks.md) —
  why timestamps from different machines disagree.
- [Back-pressure](../reliability/backpressure.md) — what a slow stage does to
  the stages before it.
- [CQRS and Event Sourcing](./cqrs-and-event-sourcing.md) — projections, which
  are stream processors over an event store.

## Sources

[^dataflow]:
    Akidau, Bradshaw, Chambers, Chernyak, Fernández-Moctezuma, Lax, McVeety,
    Mills, Perry, Schmidt, Whittle. "The Dataflow Model: A Practical Approach to
    Balancing Correctness, Latency, and Cost in Massive-Scale, Unbounded,
    Out-of-Order Data Processing." PVLDB 8(12), 2015.
    <https://www.vldb.org/pvldb/vol8/p1792-Akidau.pdf>

[^s101]:
    Akidau. "Streaming 101: The world beyond batch." O'Reilly Radar, 2015.
    <https://www.oreilly.com/radar/the-world-beyond-batch-streaming-101/>

[^s102]:
    Akidau. "Streaming 102: The world beyond batch." O'Reilly Radar, 2016.
    <https://www.oreilly.com/radar/the-world-beyond-batch-streaming-102/>

[^millwheel]:
    Akidau, Balikov, Bekiroğlu, Chernyak, Haberman, Lax, McVeety, Mills,
    Nordstrom, Whittle. "MillWheel: Fault-Tolerant Stream Processing at Internet
    Scale." PVLDB 6(11), 2013.
    <https://www.vldb.org/pvldb/vol6/p1033-akidau.pdf>

[^marz]:
    Marz. "How to beat the CAP theorem." Blog post, 2011.
    <http://nathanmarz.com/blog/how-to-beat-the-cap-theorem.html>

[^kreps]:
    Kreps. "Questioning the Lambda Architecture." O'Reilly Radar, 2014.
    <https://www.oreilly.com/radar/questioning-the-lambda-architecture/>

[^flink-time]:
    Apache Flink. "Timely Stream Processing." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/concepts/time/>

[^flink-watermarks]:
    Apache Flink. "Generating Watermarks." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/dev/datastream/event-time/generating_watermarks/>

[^flink-windows]:
    Apache Flink. "Windows." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/dev/datastream/operators/windows/>

[^flink-state]:
    Apache Flink. "Working with State." Apache Flink 2.3 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/dev/datastream/fault-tolerance/state/>

[^kafka-dsl]:
    Apache Kafka. "Streams DSL." Kafka Streams developer guide, Apache Kafka 4.4
    documentation.
    <https://kafka.apache.org/44/streams/developer-guide/dsl-api/>
