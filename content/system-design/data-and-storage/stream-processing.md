---
title: Stream Processing
summary:
  Computing continuously over input that never ends and emitting results as data
  arrives. Event time decides when a window is complete enough to report.
type: concept
status: reviewed
tags: [stream-processing, streams, distributed-systems, fault-tolerance]
last-verified: 2026-12-30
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

- A stream processor runs one job forever over input that never ends. It emits
  results while data is still arriving, so they are seconds behind, not a day.
- Events carry the time they happened (**event time**) and reach the processor
  later and out of order (**processing time**). Correct answers group by event
  time.
- A **watermark** is the processor's estimate that event time has passed a
  point, and it decides when a window reports. If you wait longer, results are
  complete but late. If you wait less, they are fast but miss **late data**.
- Counts, joins, and deduplication keep **state** per key. The engine can make
  that state exactly-once, but the sink must be idempotent or transactional.
- Use it when results must be fresh, and keep a replayable log, because every
  code fix means reprocessing.

## Why it matters

A [batch job](./batch-processing.md#a-job-bounded-input-one-output) reads input
that is fixed when it starts, so its output is as old as its interval plus its
run time. A fraud check or a live dashboard cannot wait for tonight's run. Tyler
Akidau defines a streaming system narrowly, as an engine designed with infinite
data sets in mind[^s101]. Its input is typically a retained, partitioned log
such as a [Kafka](../core-technologies/kafka.md) topic, which the engine reads
from an offset and can
[replay](../core-concepts/message-queues.md#retention-and-replay). A stage that
falls behind builds a backlog there
([Back-pressure](../reliability/backpressure.md#credits-demand-and-pull)).

Infinite input changes the hard question. A batch job knows when it has read
everything. A stream processor never knows whether all the events of 12:00 to
12:01 have arrived. One reason is that a phone in airplane mode uploads hours of
usage when it lands[^s101]. The Dataflow paper's answer is to stop expecting the
input to become complete. Instead, you choose explicitly how to trade
correctness, latency, and cost[^dataflow]. This entry is the machinery for that
choice.

## How it works

### Event time and processing time

Mateo finishes a match at 12:00:40, on a train without a signal. His phone
uploads the event at 12:07. A processor that counts on arrival leaves 12:00 one
match short and gives 12:07 one too many.

_Event time_ is when the event happened, as the system that produced it recorded
it. _Processing time_ is when the pipeline observes it, by its own
clock[^dataflow]. Event time never changes, but processing time keeps moving.
The gap varies with network congestion and partitions, shared CPUs, software,
and the data itself. One example is a plane-load of phones that leave airplane
mode at once[^s101]. A partition that falls behind and catches up delivers
minutes of old events in one burst. The producer's clock can also be wrong. For
why machine clocks disagree, see
[Time, Clocks, and Ordering](../distributed-coordination/time-and-clocks.md).

Grouping by processing time is simple and always complete, since the processor
knows what it has seen. It suits measuring the processor's own input, such as a
service's request rate. It reflects when events happened only if they arrive in
event-time order, which distributed sources rarely do[^s101]. It also depends on
arrival speed, so a replay gives a different answer. Event-time results come out
the same on reprocessing once all data has arrived[^flink-time].

### Windows

A processor aggregates an unbounded stream over _windows_, which are finite
slices of event time, usually per key. Three shapes cover most needs[^dataflow]:

- A _tumbling window_ (also called fixed) has one size and no overlap, so every
  event falls in exactly one. Use it for per-minute or per-hour totals.
- A _sliding window_ has a size and a period, such as one hour starting every
  minute. When the period is shorter, windows overlap and an event falls in
  several. Use it for moving averages and "in the last _N_ minutes" rules. Kafka
  Streams calls this a _hopping window_ and keeps "sliding" for windows that
  differences between record timestamps define[^kafka-dsl].
- A _session window_ groups one key's events separated by less than an
  inactivity gap, so its length depends on the data. Use it for user visits.

Mateo's match at 12:00:40 falls in one tumbling window of a minute. Sliding
windows of five minutes that start every minute count it five times, from the
11:56 window to the 12:00 one.

Overlap costs storage. Flink stores a copy of an element for every window it
belongs to, so a one-day window sliding every second may be a bad idea. That
would be 86,400 copies of each element. A count or a sum can be updated as
events arrive, and then Flink stores one value per window instead. To build
sessions, Flink starts with a window per event and merges it with its neighbors
closer than the gap[^flink-windows].

### Watermarks

A window over event time can report only when the processor believes its events
have arrived. A _watermark_ carries that belief. It is a bound on the event
times still to come, and it flows with the data[^millwheel][^dataflow]. In other
words, it is the processor's notion of input completeness in event time[^s102].
When the watermark passes a window's end, the window fires.

A _perfect_ watermark needs full knowledge of the input, and then nothing is
late. Most sources allow only a _heuristic_ one, estimated from partitions,
ordering, or growth rates[^s102]. A common heuristic trails the highest event
time seen by a fixed bound[^flink-watermarks]. A heuristic errs both
ways[^dataflow][^s102]:

- **Too fast**: it passes a window's end before all its events have arrived, and
  the window reports without them.
- **Too slow**: one slow input holds it back. That holds back every window too,
  even windows whose data is complete.

An operator with several inputs takes the minimum of their
watermarks[^flink-time], so one stalled partition stalls everything downstream.

```figure
name: watermark-windows
alt:
  Fifteen events with fixed event times arrive out of order. A watermark trails
  the newest event time by a chosen delay. When it passes a window's end, the
  window fires with the events it has, and later arrivals for it are dropped.
delay: 10
windows: tumbling
guide:
  - "**The top row** holds all fifteen events at their event time, 0 to 240 s.
    Filled has arrived, dashed has not, and crossed arrived too late and was
    dropped. The outlined square is the newest arrival."
  - "**Numbered lanes** are windows: dashed is open, solid has fired. The table
    gives when each fired, how long after its end (+), and what it counted."
  - "**The amber line** is the watermark, the newest event time minus the
    delay. **The dashed line** is now, in processing time. The watermark moves
    only when an event arrives, so the last windows stay open."
  - "Press **reset**, then **step**. With a **0 s** delay window 1 fires 6 s
    after its end with 5 of 7 events. With **60 s** it waits 91 s and counts all
    7. Then try sliding and session windows."
```

_Figure: The watermark delay is the dial between latency and completeness. A
short wait reports early and drops stragglers, and a long one is complete and
late. Simplified: one key, no allowed lateness._

Follow window 1, from 0 to 60 s, at the opening delay of 10 s. The event of 47 s
arrives at 74 s, when the watermark is only at 53 s, so it counts. At 91 s the
event of 88 s moves the watermark to 78 s, and the window fires with 6 of its 7
events. The seventh, from 29 s, arrives at 112 s. Nothing at 91 s could tell the
processor that it was missing.

### Late data, allowed lateness, and updates

_Late data_ arrives after the watermark has passed its window's end, and by
default Flink drops it. You can give a window an _allowed lateness_, and then it
keeps its state that much longer. With the default event-time trigger, each late
event in that time fires it again with an updated result. So downstream receives
several results for one window and must treat the later ones as updates.
Anything later still can go to a side output[^flink-windows]. Allowed lateness
is thus a garbage-collection horizon. Once the watermark passes a window's end
plus the lateness, the engine deletes its state[^s102].

Underneath is a _trigger_, which decides when in processing time a window emits:
early, speculative results before the watermark, and late ones after it. Each
new result can take one of three forms:

- A delta.
- A refined total that replaces the last.
- A refined total sent with a _retraction_ of the last.

Retractions matter when a later stage groups the results again. There, an old
and a new value for one window may land on different keys, and both get
counted[^dataflow][^s102]. For example, a later stage counts the regions that
had each total. One region reports 99 matches for 12:00, then 100. Without a
retraction, that region counts under both totals.

### Stateful operators

A filter needs no memory. A count, a join, a deduplication, or a fraud rule
keeps state per key. MillWheel kept that state, such as window counters and join
buffers, in a replicated store such as Bigtable[^millwheel]. Flink keeps it on
the worker that owns the key and checkpoints it, and
[Flink](../core-technologies/flink.md#keyed-state-and-state-backends) covers
that mechanism. Either way, the engine partitions the stream so that one
instance sees every record of a key. Kafka Streams requires this of both join
inputs, except in joins with a global table or on a foreign key[^kafka-dsl].
Deduplication's state is the set of IDs already seen. It grows with every new ID
unless entries expire, and a time-to-live on keyed state does that
job[^flink-state].

### Joins over streams

A _stream-stream join_ matches events from two streams by key, such as an ad
impression with its click. Both sides are unbounded, so Kafka Streams windows
every such join. Otherwise its buffer would grow forever[^kafka-dsl]. A
_stream-table join_ enriches each event with a table's current row, such as an
order with the customer's profile. Only stream records produce output, and table
updates only change state[^kafka-dsl]. The table often comes from a database by
[change data capture](./change-data-capture.md), so the lookup is local instead
of a remote query per event.

### Exactly-once, inside the engine

A crash replays input, so a naive processor counts some events twice. Why no
broker fixes this alone is in
[delivery guarantees](../core-concepts/message-queues.md#delivery-guarantees).
An engine can make its own state exactly-once. MillWheel gave every record a
unique ID, stored it in the same atomic write as the state change, and discarded
retried duplicates. It saved produced records in that write too, so a restart
sent the same output again instead of a new one[^millwheel]. Flink snapshots
state with the input offsets and rewinds both. Output that already left the
engine still repeats unless the sink is idempotent or transactional
([how a sink closes the gap](../core-technologies/flink.md#exactly-once-and-what-a-sink-must-add)).

A dashboard and the job's last snapshot both say 41. An event raises the state
to 42, and the job sends "add 1". Then it crashes before the next snapshot. It
restores 41, replays the event, and correctly holds 42 again. But the dashboard
received "add 1" twice, so it shows 43. If the job sends "set to 42" instead,
the repeat changes nothing.

## Trade-offs

- **Latency against completeness.** The watermark delay and the allowed lateness
  set this trade. A healthy pipeline's watermark can still trail real time by
  minutes, so waiting for it alone can be slower than a comparable Lambda
  pipeline[^dataflow]. Early triggers report sooner and then refine the result.
- **Streaming against batch.** Batch sees all its input and re-runs cheaply.
  Streaming is fresh, but it brings state, watermarks, a job that never ends,
  and consumers that must accept results that change. Choose streaming when an
  answer loses its value within minutes. If tomorrow is soon enough, run the
  batch job.

### Lambda architecture

Nathan Marz proposed two systems side by side. A batch layer precomputes views
over all the data, and a real-time layer covers the last few hours. A query
merges both, and the batch layer eventually overwrites whatever the real-time
layer got wrong[^marz]. Marz called it the Lambda architecture. Jay Kreps names
its cost: you write the same logic twice, for two distributed frameworks, and
the two must agree[^kreps]. The Dataflow paper faults it on simplicity for the
same reason[^dataflow].

### Kappa architecture

Kreps's alternative keeps one stream job, and he offered the name Kappa
architecture for it[^kreps]. Retain the input log as long as you might need to
reprocess, say 30 days. To change the logic, do this:

- First, start a second copy of the job from the start of the log, writing into
  a new table.
- Then switch readers when it catches up.
- Last, delete the old one.

It needs a replayable log and event-time logic, so the replay computes what the
original run should have computed.

## Failure modes

- **Late data silently dropped.** With zero allowed lateness, the engine
  discards a late event and nothing fails[^flink-windows]. A stalled window is
  at least visible, but a count that is too low looks normal. Send late events
  to a side output and count them.
- **One idle partition stalls every window.** The watermark is a minimum over
  inputs, so a partition with no new events holds it back everywhere. Flink can
  mark an input idle after a timeout[^flink-watermarks].
- **State that never stops growing.** Unbounded keys, such as user or
  deduplication IDs, grow state forever without a time-to-live[^flink-state]. An
  unwindowed stream-stream join grows its buffer[^kafka-dsl]. A session for a
  key that never pauses, such as a bot, never closes.
- **Reprocessing gives a different answer.** Logic tied to processing time sees
  a replay arrive faster than the original did[^flink-time]. So a bug fix moves
  numbers it was not meant to touch.
- **Skewed keys.** Every record of a key reaches one instance, so a hot key caps
  that work at one worker's speed
  ([in Flink](../core-technologies/flink.md#limits-and-failure-modes)). The
  remedies are those of [batch skew](./batch-processing.md#data-skew).

## In practice

- **Google's MillWheel** used a low watermark. It told a real dip in search
  queries apart from queries delayed on the wire. It also made processing
  exactly-once because its revenue-processing users required it[^millwheel].
- **The Dataflow model** owes parts of its design to two MillWheel billing
  pipelines. The practice then was to use the watermark as a completion signal,
  with ad hoc late-data logic. One team left to build its own system, and
  stragglers held back the other team's watermark. Both problems motivated
  triggers and retractions[^dataflow].
- **LinkedIn** built its real-time processing on Kafka and Samza, the experience
  Kreps drew on[^kreps]. Event-sourced
  [projections](./cqrs-and-event-sourcing.md#projections-and-read-models) are
  stream processors over an event store.

## Worked example

**The situation.** A mobile game's live-operations dashboard shows matches
finished per minute in each of 40 regions, and the same counts feed a payout to
tournament organizers. These are givens of the exercise, not a real system:

- The peak is 2,000 match events per second.
- 95% of them reach the topic within 5 seconds of their event time, 99% within
  25 seconds, and 99.9% within 10 minutes.
- A phone can be offline for 3 days.

The dashboard must show a minute within 30 seconds of its end, and the payout
must be exact.

**Step 1 — Use event time.** Count in one-minute tumbling windows by event time,
keyed by region. Processing-time windows would pile a reconnecting phone's
backlog into the minute it uploads, and a replay would change the numbers.

**Step 2 — Choose the watermark delay.** Let the watermark trail the newest
event time by 25 seconds. A window then fires about 25 seconds after its minute
ends, plus the few seconds the newest events take to arrive. That is inside the
budget, with at least 99% of events counted. A 5-second delay would report
sooner but promise only 95%, and the 99.9% point would take 10 minutes.

**Step 3 — Allow lateness, write updates.** Give each window 10 minutes of
allowed lateness. The 0.9% of events that arrive between 25 seconds and 10
minutes late come to 2,000 × 0.009 = 18 per second. Each one that finds its
window already fired makes it fire again with a corrected count. The sink
upserts on `(region, minute)`, so a correction overwrites.

**Step 4 — Size the state.** A window lives until the watermark passes its end
plus the lateness: 60 + 25 + 600 = 685 seconds. So up to ⌈685 ÷ 60⌉ = 12 windows
per region are open, 40 × 12 = 480 counters in all.

**Step 5 — Check the failures.** At night one region's partition goes quiet, and
it would hold back every region's windows. So mark a partition idle after a
minute without events. No window fires in that minute, so one can report about
60 + 25 = 85 seconds after its end and miss the budget. A shorter timeout
narrows that gap, but it also gives up on partitions that are only slow. Events
that arrive after their window's state is gone go to a side output instead of
vanishing. They are at most 0.1% of events, or 2 per second.

```mermaid
flowchart TD
    accTitle: The match-count pipeline
    accDescr: Match events are counted in one-minute windows per region. On-time and late firings upsert the dashboard. Events later than the allowed lateness go to a side output. A batch job reads the same topic and computes the payout after 3 days.
    E[Match events topic] --> W[1-minute windows per region]
    W -->|on time and<br/>late firings| D[Dashboard, upsert]
    W -->|later than<br/>10 min| S[Side output]
    E --> B[Batch job over the log]
    B --> P[Payout, final after 3 days]
```

_Figure: The stream meets the dashboard's budget. Exactness for money comes from
a batch job that also sees what the stream gave up on._

**The result.** The design uses event-time windows with a 25-second watermark
delay and 10 minutes of allowed lateness. It puts at least 99% of a minute's
matches on the dashboard within about 30 seconds of its end, for 480 counters of
state. At least 99.9% are there within about 10 minutes. The exception is the
minute in which a partition falls quiet. Streaming did not solve the phone that
is offline for 3 days. So the payout comes from a
[batch job](./batch-processing.md) over the retained log after 3 days.

## In an interview

**Bring it up when** results must be fresh, as with alerts, live counters, and
fraud rules, or when the design says "real-time analytics".

**Say it in one breath:** "I'd window by event time, let a watermark about 25
seconds behind decide when each window reports, and write late corrections as
upserts. Anything later goes to a side output, and a batch job over the log
computes the exact totals."

**Then name the cost:** state to checkpoint and size, and a latency-versus-
completeness dial that someone must set. Also, output is exactly-once only with
an idempotent or transactional sink.

**Expect these follow-ups:**

- What happens to an event that arrives an hour late?
- Counts doubled after a restart. Where did the duplicates come from?
- How do you fix a bug and recompute last week's results?

## Self-check

<details>
<summary>A dashboard counts orders per minute with processing-time windows. The consumer is down for ten minutes, then catches up. What does the chart show?</summary>

The chart shows ten empty minutes, then one minute holding ten minutes' worth of
orders. The processor counts the backlog when it processes it, not when the
customers placed the orders. Event-time windows put each order back in its own
minute.

</details>

<details>
<summary>What does a watermark delay of 5 seconds buy over 60 seconds, and what does it cost?</summary>

Windows report about 55 seconds sooner. But an event more than 5 seconds behind
the newest can now find that its window has already fired. The window drops it,
or it becomes an update if the window allows lateness.

</details>

<details>
<summary>Every window stopped firing, though most partitions are busy. What is the likeliest cause?</summary>

An input with no new events. The watermark is a minimum over inputs, so one idle
partition holds it at its last event time for the whole job. Mark idle inputs
after a timeout.

</details>

<details>
<summary>In a Kappa architecture, what does fixing a bug in last week's results take?</summary>

It takes a log that still holds all of last week's events. It also takes a
second copy of the job, with the fix, that reads the log from the start into a
new table. Readers switch when it catches up. It reproduces the original only if
the logic uses event time.

</details>

## Related

- [Batch Processing](./batch-processing.md) — the bounded counterpart, and the
  job that reconciles what a stream gave up on.
- [Design an Ad Click Aggregator](../interview-problems/ad-click-aggregator.md)
  — a stream job for the dashboard, and a batch recount for the bill.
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
    <https://nathanmarz.com/blog/how-to-beat-the-cap-theorem.html>

[^kreps]:
    Kreps. "Questioning the Lambda Architecture." O'Reilly Radar, 2014.
    <https://www.oreilly.com/radar/questioning-the-lambda-architecture/>

[^flink-time]:
    Apache Flink. "Timely Stream Processing." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/concepts/time/>

[^flink-watermarks]:
    Apache Flink. "Generating Watermarks." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/datastream/event-time/generating_watermarks/>

[^flink-windows]:
    Apache Flink. "Windows." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/datastream/operators/windows/>

[^flink-state]:
    Apache Flink. "Working with State." Apache Flink 2.4 documentation.
    <https://nightlies.apache.org/flink/flink-docs-release-2.4/docs/dev/datastream/fault-tolerance/state/>

[^kafka-dsl]:
    Apache Kafka. "Streams DSL." Kafka Streams developer guide, Apache Kafka 4.4
    documentation.
    <https://kafka.apache.org/44/streams/developer-guide/dsl-api/>
