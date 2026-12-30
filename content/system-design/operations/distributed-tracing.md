---
title: Distributed Tracing
summary:
  Recording one request's path through every service it touches as a tree of
  timed spans. It shows you where the time went and where the request failed.
type: concept
status: reviewed
tags: [observability, latency, distributed-systems]
last-verified: 2026-12-30
aliases: [tracing, request tracing]
terms:
  Trace: "#traces-and-spans"
  Span: "#traces-and-spans"
  Dapper: "#why-it-matters"
  Context propagation: "#context-propagation"
  Trace Context (W3C): "#context-propagation"
  traceparent: "#context-propagation"
  Span link: "#async-work-and-span-links"
  Head-based sampling: "#head-and-tail-sampling"
  Tail-based sampling: "#head-and-tail-sampling"
  Critical path: "#reading-a-trace"
---

# Distributed Tracing

## TL;DR

- A _trace_ is one request's record across every service it touched. It is a
  tree of _spans_, each a timed unit of work that names its parent.
- The tree exists only because every hop forwards the trace ID and the caller's
  span ID. In HTTP, the W3C `traceparent` header carries them. A hop that drops
  it splits off an orphan trace.
- Read a trace for its **critical path**, the chain of dependent work that set
  the end-to-end time. Also look for gaps where a span had no children.
- Traces are sampled. **Head** sampling decides at the root, so it is cheap but
  blind. **Tail** sampling decides after the trace ends and keeps the slow and
  failed ones, at the price of recording and buffering every span.
- Use it when a request crosses several services and the question is "which hop
  made this one slow, or made it fail?"

## Why it matters

A checkout passes through a gateway and five
[services](../../software-engineering/architecture/microservices.md). Its 99th
percentile doubles. Each service's dashboards look normal. Each service's logs
hold its own slice of thousands of requests, and nothing says which lines belong
to the slow ones.

Google described this situation when it published **Dapper** in 2010. An
engineer who sees only end-to-end latency knows that there is a problem, but not
which service causes it. Services change weekly, each belongs to another team,
and machines are shared[^dapper]. Dapper records the work that every process
does for one request, and ties it together with identifiers. It had to be
deployed everywhere and left on all the time. That set three design goals: low
overhead, transparency to application programmers, and scale[^dapper].
OpenTelemetry's spans keep the same model[^otel-traces].

Metrics and logs belong to [Observability](./observability.md). A trace is the
signal that answers for a single request.

## How it works

### Traces and spans

A _span_ is one unit of work, and it holds these fields[^otel-traces]:

- a name, and start and end times,
- its own span ID and its parent's span ID (empty for the root),
- _attributes_, which are key-value metadata,
- _events_, which are timestamped points inside it,
- _links_ and a status.

A _trace_ is every span that shares one trace ID, and the parent IDs arrange
them into a tree[^otel-traces]. In Dapper a typical trace has one span per RPC,
and each tier adds a level of depth[^dapper].

A span's _kind_ tells the backend how to stitch it[^otel-traces]:

- client: a call out,
- server: the call in,
- producer: work queued for later,
- consumer: the processing of that work,
- internal.

Use an event rather than an attribute when the moment matters, not only the
value[^otel-traces].

### Context propagation

A callee can name its parent only if the caller tells it. The caller sends the
trace ID and its own span ID with the request. The callee then starts a span
with that parent in the same trace[^otel-propagation]. This _context
propagation_ happens in two places. Between processes, the context travels in
request metadata. Inside a process, Dapper kept it in thread-local storage. Its
callback library carried the creator's context onto whichever thread ran the
callback[^dapper].

For HTTP, the **W3C Trace Context** Recommendation fixes that metadata, so a
trace survives when it crosses between tools from different vendors[^w3c]:

```text
traceparent: 00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01
tracestate: congo=t61rcWkgMzE
```

`traceparent` holds the version (`00`), a 16-byte trace ID, the caller's 8-byte
span ID as the _parent ID_, and flags. All-zero IDs are invalid. The only flag
is _sampled_, which means that the caller may have recorded the request[^w3c].
`tracestate` carries up to 32 vendor key-value pairs and must not contain
[personal data](../security/personal-data.md#what-counts-as-personal)[^w3c]. A
service that receives `traceparent` must send it on its outgoing requests, and
may replace the parent ID with its own. A service that receives none starts a
new trace[^w3c]. OpenTelemetry's default propagator uses these
headers[^otel-propagation].

```mermaid
sequenceDiagram
    accTitle: Trace context crossing HTTP and a queue
    accDescr: Gateway and checkout pass the trace ID and their own span ID in a traceparent header. Checkout puts its context on a message, and the worker that consumes it starts a new trace linked back to it.
    participant G as Gateway
    participant C as Checkout
    participant P as Payment
    participant Q as Queue
    participant W as Email worker
    G->>C: traceparent T, g1
    C->>P: traceparent T, c1
    C-)Q: OrderPlaced, T and c2
    Q-)W: 40 s later
    Note over W: trace U, link to c2
```

_Figure: Calls carry the context in a header and grow one tree. Queued work
starts its own trace and links back._

Payment receives trace T with `c1` as the parent ID, so its span hangs under
checkout's call. Checkout also puts T and `c2` on the message. The worker picks
that up 40 seconds later, when the customer has long had an answer. If its spans
joined T, a checkout of under a second would look 40 seconds long. So the worker
starts trace U, and the link to `c2` still leads back to the order.

Propagation breaks wherever something does not carry the context:

- a communication library that nobody instrumented (Dapper names raw TCP
  sockets),
- control flow that the tracer cannot follow[^dapper],
- a
  [thread pool](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md)
  that does not copy the context to its workers,
- a hop that drops unknown headers.

A [service mesh](./sidecar.md#the-service-mesh) does not remove the duty. Its
proxies emit spans for every call, but the application must still copy the
headers from each incoming request onto the outgoing requests it causes[^istio].

### Async work and span links

A consumer may run long after the producer's span ended. A batch consumer also
handles messages from many traces at once, but a span has only one parent.
OpenTelemetry's messaging conventions attach a _creation context_ to each
message. The consumer's span _links_ to the creation context of every message it
handled. For a single message it may take that context as its parent
instead[^otel-messaging]. A link records cause without parentage. For the queue
itself, see [Message Queues](../core-concepts/message-queues.md).

### Instrumentation

_Zero-code_ instrumentation is typically an agent that adds tracing calls to
libraries, through bytecode manipulation, monkey patching, or eBPF. HTTP calls,
database queries, and queue operations then produce spans, but your own code
typically produces none[^otel-zero-code]. With _code-based_ instrumentation, you
call the tracing API to wrap the steps that matter to you. A library can depend
on the API alone, which does nothing until an application installs the
SDK[^otel-instr]. You can use both kinds at the same time[^otel-instr].

### Head and tail sampling

Recording every request is expensive. Dapper first kept one trace in 1,024
everywhere. It then began to move to a target number of traces per second, and
recorded the probability with each trace[^dapper]. Even so, it generated more
than a terabyte of traces a day[^dapper].

**Head-based sampling** decides at the start, usually from the trace ID and a
target percentage, so it keeps whole traces with no missing
spans[^otel-sampling]. The sampled flag carries the verdict downstream[^w3c].
This is simple and cheap, but the decision comes before anything has happened.
So it cannot promise to keep the traces with errors[^otel-sampling]. A checkout
arrives, and the gateway decides from its trace ID to drop it. Two seconds later
the bank call fails, and nobody recorded the request that support will ask
about.

**Tail-based sampling** decides after it sees all or most of a trace. So it can
keep every trace with an error, every trace over a latency threshold, or those
that touch a [new deployment](./deployment-strategies.md)[^otel-sampling]. The
price is state. The OpenTelemetry Collector's tail sampler holds spans in
memory, by default for 30 seconds and up to 50,000 traces. Every span of a trace
must reach the same instance, so a first tier routes spans by trace
ID[^otel-tail]. The samplers themselves can need dozens or hundreds of nodes.
Some systems use head sampling first, then tail sampling on what is
left[^otel-sampling].

### Reading a trace

A trace is drawn as a waterfall. Each span is one bar, placed at its start time,
as long as its duration, and nested under its parent.

The **critical path** is the longest chain of dependent work from the start of
the request to its end. Only work on this path can shorten the request[^crisp].
Find it from the end. Take the child that returned last, then the child that
returned before that one started, and go down into each[^crisp]. A span that ran
in parallel and finished early is off the path, so making it faster saves
nothing. Under wide fan-out, the slowest of many children sets the time
([Tail Latency](../reliability/tail-latency.md#fan-out-amplifies-the-tail)).

A **gap** is time inside a span with no child under it. It is either the span's
own work or waiting that nobody recorded: for a thread, a connection, a lock, or
an uninstrumented call. A request may be slow only because others were queued
ahead of it. The trace shows this only if the application records the
queue[^dapper]. A staircase of short, identical child spans is the
[N+1 problem](../data-and-storage/n-plus-one.md#between-services).

**Clock skew** distorts all of this, because a span's timestamps come from
different machines. If payment's clock runs 5 ms behind checkout's, payment's
span can start before the call that caused it. Dapper bounds a server span with
the fact that a request is sent before it is received[^dapper]. At Uber, more
than half of traces showed sequential sibling calls that overlapped by up to 1.7
ms because of clock drift. The analysis attributed the critical path wrongly
until it tolerated small overlaps[^crisp]
([Time and Clocks](../distributed-coordination/time-and-clocks.md#drift-skew-and-what-ntp-can-promise)).

```figure
name: trace-waterfall
alt:
  A waterfall of the eight spans in one 420 ms checkout request across six
  services. Toggles show the critical path and drop a trace header. A strip of
  fifty traces shows which ones each sampling policy keeps.
guide:
  - "**Each row** is a span: service and duration on top, operation below. Its
    bar starts at the span's start and is as long as its duration."
  - "**CP** and a filled bar mark the critical path. Hollow bars ran in
    parallel and did not set the request's time."
  - "**A dashed hole** in a bar is time with no child span: own work,
    queueing, or a call nobody instrumented."
  - "**OR** and a dashed outline mark spans that lost the header and now form
    a separate trace with no parent."
  - "**The strip** is fifty traces, height by duration. The dashed line is
    1 s, and the small square marks a failure. Filled bars are kept, hollow ones
    dropped."
  - "Try head 10%, then tail, and count the slow bars that stay filled. Then
    drop the header with the critical path on."
```

_Figure: Only the spans on the critical path set the request's time, and a
dropped header or a head-sampling decision can hide them._

Turn on the critical path and read `checkout` from its end. `payment`, which
took 202 ms, returned last. Before it started, the last child to return was
`pricing`, and before that `cart`. `inventory` ran beside `pricing` and finished
52 ms earlier, so even an instant `inventory` would not shorten the 420 ms
request.

Between `pricing` and `payment` is a hole of 26 ms with no child span. Now drop
the header. The hole grows to 240 ms, and this trace no longer shows that
`payment` was the slow part.

## Trade-offs

Dapper measured what recording costs on a web search cluster at fixed sampling
rates (error ±2.5% on latency, ±0.15% on throughput)[^dapper]:

| Traces recorded | Average latency | Average throughput |
| --------------- | --------------- | ------------------ |
| Every request   | +16.3%          | −1.48%             |
| 1 in 4          | +6.38%          | −0.30%             |
| 1 in 16         | +2.12%          | −0.08%             |
| 1 in 1,024      | −0.20%          | −0.06%             |

That is one system in 2010, so take the shape from it, not the numbers. Tail
sampling records and ships every request. It therefore pays the top row's kind
of cost and saves only storage downstream.

Head sampling is cheap, stateless, and enough for aggregate questions, because a
pattern that appears once in a busy service appears thousands of times[^dapper].
Tail sampling answers questions about rare requests and needs a stateful tier.
So start with head sampling, and pay for the tail when people ask about single
requests that were slow or failed. Zero-code instrumentation gives breadth on
day one but sees only library calls. Code-based spans name the business steps,
but every team has to keep that code.

## Failure modes

- **Orphan traces.** A hop drops the context, and everything below it starts a
  new trace with no parent. The original shows a long gap, and the orphan shows
  work with no cause. Alert on parentless server spans in internal-only
  services.
- **The slow request was sampled out.** At 10%, head sampling misses all three
  of three slow requests 0.9³ ≈ 73% of the time. Keep slow and failed traces
  with tail sampling, and
  [log trace IDs](./observability.md#correlation-trace-ids-and-exemplars).
- **Overhead in hot loops.** Dapper measured 176 ns to create and end a span on
  2010 hardware[^dapper]. So one span per row of a million-row loop adds 176 ms.
  Span the loop and put the count in an attribute.
- **A child starts before its parent.** Clock skew shifts spans, so analysis
  must tolerate it rather than trust raw timestamps[^crisp].
- **Traces that lead nowhere.** A trace says which span was slow, not why. The
  explanation is hard to find without trace and span IDs in the logs, which
  OpenTelemetry SDKs can inject[^otel-propagation].
- **Secrets in attributes.** Payloads may hold data that engineers who read
  traces must not see, so Dapper records method names but no payloads[^dapper].
  Outgoing context can also reveal internal structure, so strip it at the
  edge[^otel-propagation].

## In practice

- **Google** made the Dapper daemon part of every machine image and estimates
  that nearly every production process can be traced[^dapper].
- **Uber** computes critical paths over Jaeger traces for about 40,000 endpoints
  with a tool called CRISP. One investigation processed 100,000 traces, about
  200 GB[^crisp].

## Worked example

**The situation.** The shop from the figure averages 1,000 requests per second
across its six services. A request makes 12 spans, and a stored span takes 400
bytes. Of the requests, 0.2% take over 1 s and 0.1% fail. The budget is 100 GB
of spans a day, kept 7 days. These are givens of the exercise. Support often
asks why one particular order was slow.

**Step 1 — Size the stream.** 1,000 × 12 = 12,000 spans/s. Then × 400 bytes =
4.8 MB/s, and × 86,400 s = 414.7 GB a day, 2.9 TB a week. That is four times the
budget.

**Step 2 — Try head sampling at 20%.** It stores 82.9 GB a day, which is inside
the budget. Of 172,800 slow requests a day, it keeps 34,560, which is plenty for
aggregates. But the order that support asks about has only a one-in-five chance
of having a trace.

**Step 3 — Switch to tail sampling.** Keep every trace over 1 s, every error,
and 10% of the rest. That is 0.3% + 10% × 99.7% = 10.27% of traces, or 42.6 GB a
day. It keeps every slow and failed request, in half the storage.

```chart
type: bar
title: Trace storage per day, by sampling policy
subtitle: 1,000 requests/s, 12 spans each, 400 bytes per span. Budget 100 GB
unit: GB
labels: ["Keep every trace", "Head 20%", "Tail: slow + errors + 10%"]
series:
  - name: Stored per day
    values: [414.7, 82.9, 42.6]
source:
  Arithmetic on the givens, `scripts/experiments/distributed-tracing.ts`.
```

_Figure: Tail sampling stores the least and still keeps every slow trace._

**Step 4 — Pay for the tail.** Every span is now recorded and exported. The
collectors receive 4.8 MB/s, against 0.96 MB/s under head sampling at 20%. With
the default 30-second wait, the samplers hold 360,000 spans, which is 144 MB
serialized and more in memory. A first tier must also route spans by trace
ID[^otel-tail]. Size both tiers for the daily peak, not this average.

**Step 5 — Check a failure.** A new payment client stops sending `traceparent`.
Payment's spans now form their own traces, and the sampler judges them apart. A
slow checkout is kept with a 240 ms hole where payment was (toggle the header in
the figure). Payment only receives internal calls, so an alert on its parentless
server spans catches the break.

**The result.** Tail sampling keeps the slow and failed traces plus 10% of the
rest, and it fits the budget at 42.6 GB a day. It does not say _why_ a span was
slow (a lock, a pause, or a queue). So traces must lead into logs and
[profiles](../../software-engineering/runtime-and-performance/profiling.md#profiling-in-production)
by ID. The 90% of normal requests that it drops also still have no trace when
someone asks.

## In an interview

**Bring it up when** a request crosses several services and the interviewer asks
about debugging latency or failures, or about what breaks a latency SLO.

**Say it in one breath:** "Every service propagates the W3C traceparent header,
so each request becomes one trace. I'd sample at the tail to keep every error
and every slow request, and read the critical path to see which hop to fix."

**Then name the cost you are accepting:** you record and ship every span to a
stateful sampling tier. You also propagate context through every library, pool,
and queue.

**Expect these follow-ups:**

- How does a trace survive a message queue or a batch consumer?
- What does tracing every request cost, and how would you cut it?
- A span shows 200 ms with no children. What could it be?
- How do you keep personal data out of span attributes?

## Self-check

<details>
<summary>A span lasts 300 ms: 20 ms of its own work, then two parallel children of 50 ms and 280 ms. Which child do you optimize, and how much can you save?</summary>

Optimize the 280 ms child. The 50 ms one is off the critical path, so speeding
it up saves nothing. Removing the 280 ms child entirely saves 230 ms at most.
The reason is that the 20 ms of own work plus the 50 ms child then become the
critical path.

</details>

<details>
<summary>Why does head sampling keep whole traces rather than scattered spans?</summary>

The root makes the decision once, from the trace ID, and it travels in the
sampled flag of `traceparent`. Every service follows the same verdict, so a
trace is recorded everywhere or nowhere.

</details>

<details>
<summary>Tail sampling discards most traces. Why does it not cut cost on the services?</summary>

It decides after a trace ends, so every service must record and export every
span for the sampler to judge. It saves storage downstream, not recording or
network cost upstream.

</details>

<details>
<summary>A consumer handles a batch of 100 messages from 100 requests. Why can it not continue each request's trace?</summary>

A span has one parent, and the batch belongs to 100 traces. So the consumer's
span links to each message's creation context instead, which records the cause
without a parent.

</details>

## Related

- [Observability](./observability.md) — metrics, logs, and how traces join them.
- [Tail Latency](../reliability/tail-latency.md) — the slow percentiles a trace
  is most often asked to explain.
- [Fan-out and Fan-in](../reliability/fan-out-and-fan-in.md) — why one slow
  child sets the request's time.
- [Time, Clocks, and Ordering](../distributed-coordination/time-and-clocks.md) —
  why timestamps from two hosts disagree.
- [Message Queues and Streams](../core-concepts/message-queues.md) — the hop
  where context rides on the message.
- [The N+1 Problem](../data-and-storage/n-plus-one.md) — a staircase of spans.
- [Sidecar Pattern](./sidecar.md) — a proxy that emits spans for its service.
- [LLM Observability](../../ai-engineering/evaluation-and-safety/llm-observability.md)
  — traces of model calls and agent runs, and the text inside them.

## Sources

[^dapper]:
    Sigelman, Barroso, Burrows, Stephenson, Plakal, Beaver, Jaspan, Shanbhag.
    "Dapper, a Large-Scale Distributed Systems Tracing Infrastructure." Google
    Technical Report dapper-2010-1, 2010.
    <https://research.google/pubs/dapper-a-large-scale-distributed-systems-tracing-infrastructure/>

[^w3c]:
    Kanzhelev, McLean, Reitbauer, Drutu, Molnar, Shkuro (editors). "Trace
    Context." W3C Recommendation, 23 November 2021.
    <https://www.w3.org/TR/trace-context-1/>

[^otel-traces]:
    OpenTelemetry. "Traces." OpenTelemetry documentation, 2026.
    <https://opentelemetry.io/docs/concepts/signals/traces/>

[^otel-propagation]:
    OpenTelemetry. "Context propagation." OpenTelemetry documentation, 2026.
    <https://opentelemetry.io/docs/concepts/context-propagation/>

[^otel-instr]:
    OpenTelemetry. "Instrumentation." OpenTelemetry documentation, 2026.
    <https://opentelemetry.io/docs/concepts/instrumentation/>

[^otel-zero-code]:
    OpenTelemetry. "Zero-code." OpenTelemetry documentation, 2025.
    <https://opentelemetry.io/docs/concepts/instrumentation/zero-code/>

[^otel-sampling]:
    OpenTelemetry. "Sampling." OpenTelemetry documentation, 2025.
    <https://opentelemetry.io/docs/concepts/sampling/>

[^otel-tail]:
    OpenTelemetry Collector Contrib. "Tail Sampling Processor." README, 2026.
    <https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/main/processor/tailsamplingprocessor>

[^otel-messaging]:
    OpenTelemetry. "Semantic conventions for messaging spans." Semantic
    Conventions 1.46.0 (status: development), 2026.
    <https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/>

[^istio]:
    Istio. "Distributed Tracing: Overview." Istio documentation, 2026.
    <https://istio.io/latest/docs/tasks/observability/distributed-tracing/overview/>

[^crisp]:
    Zhang, Ramanathan, Raj, Parwal, Sherwood, Chabbi. "CRISP: Critical Path
    Analysis of Large-Scale Microservice Architectures." USENIX ATC 2022.
    <https://www.usenix.org/conference/atc22/presentation/zhang-zhizhou>
