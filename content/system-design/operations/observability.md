---
title: Observability
summary:
  Being able to explain what a running system is doing — including failures
  nobody predicted — from the metrics, logs, and traces it emits.
type: concept
status: draft
tags: [observability, monitoring, distributed-systems]
last-verified: 2026-11-19
aliases: [o11y]
terms:
  Monitoring: "#observability-and-monitoring"
  Metrics: "#metrics"
  Structured logging: "#logs"
  Cardinality: "#cardinality"
  Wide event: "#cardinality"
  RED method: "#red-use-and-the-golden-signals"
  USE method: "#red-use-and-the-golden-signals"
  Golden signals: "#red-use-and-the-golden-signals"
  Exemplar: "#correlation-trace-ids-and-exemplars"
  OpenTelemetry: "#opentelemetry"
  Symptom-based alerting: "#alerting-on-symptoms"
---

# Observability

## TL;DR

- **Observability** is being able to answer a new question about a running
  system from the data it already emits, including a failure nobody predicted.
  **Monitoring** watches for the failures you did predict.
- **Metrics** are cheap aggregated numbers; **logs** are detailed event records;
  **traces** follow one request across services.
- Measure **rate, errors, duration** per service and **utilization, saturation,
  errors** per resource. Record latency as a histogram, never an average.
- A metric's cost grows with its label combinations — its **cardinality** — not
  with traffic. Per-user questions belong in events and traces.
- Page on **symptoms**, ideally the SLO burn rate. Link the signals with trace
  IDs, and keep the pipeline alive when the system is not.

## Why it matters

A checkout service is slow for some customers. The dashboard shows average
latency at 120 ms, CPU at 40%, and no errors: every graph answers a question
someone asked last year. Today's — _which_ customers, on _which_ path, since
_when_ — needs data that was never recorded or was averaged away. Distributed
systems often fail in ways nobody listed, and debugging them takes data you can
slice by a dimension you did not plan for, linked well enough to follow one
request from symptom to cause.

## How it works

### Observability and monitoring

_Monitoring_ is collecting, processing, aggregating, and displaying real-time
numbers about a system — query counts, error counts, latencies — so that it can
tell you when it is broken[^sre-monitoring]. _Observability_ lets you understand
a system from the outside: ask questions without knowing its inner workings in
advance, handle novel problems — the "unknown unknowns" — and answer "why is
this happening?"[^otel-primer] Monitoring is the alarm; observability is what
you debug with once it rings. Both depend on _instrumentation_: code that emits
traces, metrics, and logs, complete enough that nobody has to add more to
troubleshoot an issue[^otel-primer].

### Metrics

A _metric_ is numeric data aggregated over time — error rate, request
rate[^otel-primer]. Three shapes cover most needs[^otel-metrics]: a **counter**
only goes up (requests served); a **gauge** is a value read at a moment (queue
length); a **histogram** sorts values, such as latencies, into buckets so their
distribution can be computed. Metrics are cheap because a million requests
become one number per label set at each collection. That is also their limit: a
dimension you did not attach as a label cannot be recovered later.

### Logs

A _log_ is a timestamped record emitted by a component. It is not necessarily
tied to a request, and on its own it usually lacks context; it becomes far more
useful when it carries the IDs of the
[trace and span](./distributed-tracing.md#traces-and-spans) it belongs
to[^otel-primer]. _Structured logging_ writes each record as typed fields with a
stable schema — `{"level":"error","route":"/pay","trace_id":"4bf9…"}` — so a
program can filter, group, and join on any field without parsing prose. The cost
is volume: storage and ingestion grow with traffic.

### Traces and profiles

A _trace_ follows one request through the services it touches, as a tree of
_spans_ — one per unit of work, each with timings and attributes such as
`http.request.method`[^otel-primer]. Propagation and sampling belong to
[Distributed Tracing](./distributed-tracing.md). A fourth signal, still under
development in OpenTelemetry, is the _profile_: a recording of resource use at
the level of code[^otel-signals].

### RED, USE, and the golden signals

Three checklists answer "what should I measure first?"

- **The golden signals** — latency, traffic, errors, saturation — are the four
  that Google's SRE book would keep for a user-facing system. Track failed
  requests' latency separately, and count a 200 with wrong content, or a
  response slower than promised, as an error[^sre-monitoring].
- **RED** — rate, errors, duration — for every service. Tom Wilkie built it
  because USE fits hardware, not services; the same three numbers everywhere let
  on-call engineers read code they did not write[^red].
- **USE** — for every resource, check _utilization_ (time busy), _saturation_
  (work queued that it cannot yet serve), and _errors_. Brendan Gregg reports it
  solves about 80% of server issues with 5% of the effort, as a first
  pass[^use].

RED watches the users of a service, USE the machines under it[^red]. Rising
latency is often the first sign of saturation[^sre-monitoring]; for a queue,
saturation is the backlog, such as Kafka's
[consumer lag](../core-technologies/kafka.md#the-consumer).

### Cardinality

Every unique combination of label values is its own _time series_, and the
number of combinations a metric reports is its _cardinality_. Memory in the
process and in the store grows with it — not with traffic, unlike logs — so a
label with unbounded values, such as a user ID or a raw URL path, can grow
memory without bound[^otel-metrics]. Labels multiply: `method` (5 values) ×
`status` (6) × `endpoint` (40) is 1,200 series; add `user_id` (100,000) and the
bound is 120 million. Grafana Mimir budgets 2.5 GB of ingester memory per
300,000 in-memory series and keeps three copies of each by default[^mimir] —
about 25 KB per active series. The OpenTelemetry metrics SDK defends the
process: past 2,000 combinations per metric, by default, new ones fold into one
overflow point marked `otel.metric.overflow=true`. Totals stay right; the new
labels are lost[^otel-metrics].

```figure
name: label-cardinality
alt:
  One metric with selectable labels. The number of time series is the product of
  the label sizes; ticking user_id moves it from thousands to hundreds of
  millions, while events per day depend only on requests per second.
labels: method status endpoint
rps: 1000
guide:
  - "**Each checkbox** attaches a label; its number is how many values it takes."
  - "**The series bar** is the product of the chosen label sizes, on a log scale
    — the most series the metric can create. Past the dashed line at 2,000 it
    turns amber and reads over the limit: the OpenTelemetry SDK folds new
    combinations into an overflow point. Memory prices each series at 25 KB."
  - "**The events bar** is one wide event per request for a day, at an assumed
    1 KB each."
  - "Try ticking user_id, then changing requests per second: series follow
    labels and ignore traffic; events do the opposite."
```

_Figure: A label multiplies a metric's series by its number of values, whatever
the traffic. An event carries the same field for the cost of one more column._

So ask per-user questions of other data. A _wide event_ is one structured record
per request with every field you might slice by — user, endpoint, build,
duration, trace ID — whose cost follows traffic, so `user_id` is one more field.
Keep low-cardinality aggregates in metrics, for alerts and dashboards, and
per-request detail in events and traces, for debugging.

### Latency: histograms, not summaries

Averages hide the tail: a service averaging 100 ms at 1,000 requests a second
can easily have 1% of requests taking five seconds[^sre-monitoring] — see
[Tail Latency](../reliability/tail-latency.md#percentiles-not-averages).
Prometheus offers two types for percentiles[^prom-hist]. A **summary** computes
chosen quantiles inside the process: accurate, but not aggregatable across
instances and fixed to the quantiles and window chosen up front. A **histogram**
counts observations into buckets: any percentile at query time, buckets that add
across instances, precision limited by bucket width, and — in the classic form —
one series per bucket plus a `_sum` and a `_count`. A service runs on many
instances, so latency is a histogram; why merging needs one is in
[Tail Latency](../reliability/tail-latency.md#measuring-it-histograms).

### Correlation: trace IDs and exemplars

The signals pay off when you can move between them:

- **Trace IDs in logs.** Each log record written while handling a request
  carries its trace and span IDs, so one ID gathers the story from every
  service[^otel-primer].
- **Exemplars.** An _exemplar_ attaches a reference to data outside the metric —
  most commonly a trace ID — to a metric point. In OpenMetrics each histogram
  bucket can hold one, so the slow bucket points at an actual slow
  request[^openmetrics].

Logs and traces grow with traffic, so a busy system may keep a sample — say
every error and slow request, plus a fraction of the rest. A dropped request
cannot be looked up later; trace sampling is covered in
[Distributed Tracing](./distributed-tracing.md#head-and-tail-sampling).

### OpenTelemetry

OpenTelemetry is an open-source, vendor-neutral framework for generating,
collecting, and exporting telemetry; storage and visualization are left to other
tools. It provides a specification, per-language APIs and SDKs, automatic
instrumentation, semantic conventions that fix attribute names, a protocol
(OTLP), and the **Collector**, a proxy that receives, processes, and exports
telemetry. A CNCF project born from the merger of OpenTracing and OpenCensus, it
lets you own your data without vendor lock-in[^otel]. Its signals are traces,
metrics, logs, and baggage, the context passed between them[^otel-signals].

### Alerting on symptoms

A page should say _what is broken_ — "requests are failing" — not _why_ — "a
database refuses connections." Google's SRE book wants every page actionable,
urgent, and needing thought, not a robotic response — a person can react with
urgency only a few times a day — so it alerts on symptoms, and on causes only
when definite and imminent[^sre-monitoring].

With an [SLO](./slos-and-error-budgets.md), the best symptom is the
[_burn rate_](./slos-and-error-budgets.md#alerting-on-burn-rate): how fast the
error budget is spent, where 1 uses exactly the budget over the window. The SRE
workbook suggests paging when 2% of a 30-day budget goes in one hour (burn rate
14.4) or 5% in six hours (6), and a ticket for 10% in three days
(1)[^sre-alerting].

## Trade-offs

| Signal       | Cost grows with       | Good at                          | Blind to                         |
| ------------ | --------------------- | -------------------------------- | -------------------------------- |
| Metrics      | Label combinations    | Alerts, trends, long retention   | Any dimension not attached       |
| Logs, events | Traffic × record size | Detail, any field after the fact | What was sampled out, not logged |
| Traces       | Traffic × spans kept  | Where time goes across services  | Work outside the traced request  |

- **Aggregate early or late.** Metrics fix the questions at write time and are
  cheap to keep; events keep raw facts and decide at query time, for a storage
  bill that tracks traffic.
- **White-box and black-box.** Instrumentation sees inside, even problems masked
  by retries; a probe that acts as a user sees only what users
  see[^sre-monitoring] — [Health Checks](./health-checks.md) are the simplest.

## Failure modes

- **Alert fatigue.** Pages on causes — CPU at 90%, one replica down — fire when
  users feel nothing. Alerts rarely read or acted on become noise, and a person
  answers only a few pages a day with real urgency[^sre-monitoring].
- **Cardinality explosion.** A deploy adds a request ID or raw path as a label,
  the series count jumps by orders of magnitude, and the store runs out of
  memory — or the SDK quietly folds the label into overflow[^otel-metrics]. Cap
  labels in review and alert on series count.
- **Logs without request IDs.** Each service logs the error, but nothing joins
  the lines for one request, so an engineer matches timestamps and
  guesses[^otel-primer].
- **Averages hiding the tail.** Mean latency looks healthy while 1% of users
  wait seconds[^sre-monitoring].
- **Dashboards nobody reads.** Walls of graphs from past incidents bury the few
  that matter. The SRE book's rule: a signal in no dashboard and no alert is a
  candidate for removal, and dashboards start from the golden
  signals[^sre-monitoring].
- **A pipeline that fails with the system.** Telemetry sharing a network,
  cluster, or region with what it watches goes dark in the same outage. In AWS's
  December 2021 us-east-1 event, congestion on an internal network cut operators
  off from real-time monitoring and slowed the diagnosis; they fell back on
  logs[^aws-2021].

## In practice

- **Google's SRE teams** page on symptoms, build dashboards on the golden
  signals, and avoid any setup that needs someone to watch a screen for
  problems[^sre-monitoring].
- **In the same AWS event**, customers' CloudWatch data was delayed and some was
  never captured, so they struggled to see the impact on their own
  applications[^aws-2021].

## Worked example

**The situation.** A checkout API runs on 30 pods at 2,000 requests a second.
Its latency histogram has labels `method` (5 values), `status` (6), and
`endpoint` (40), with 10 buckets. Some customers report slow checkouts; the p99
graph is flat. An engineer proposes adding `user_id` (100,000 customers). These
are givens of the exercise, not a real system; the numbers come from
`scripts/experiments/observability.mjs`.

**Step 1 — Count what exists.** Each pod reports 5 × 6 × 40 = 1,200 label sets.
A classic histogram with 10 buckets is 12 series per set — the buckets, `_sum`,
and `_count`[^prom-hist] — so 14,400 series per pod and 432,000 across 30 pods:
about 10.8 GB in the store at 25 KB each[^mimir].

**Step 2 — Price the proposal.** With `user_id` the bound is 43.2 billion
series, about 1.08 PB. Fewer exist in practice — a series appears only when its
combination is seen — but the count grows with every customer. Nor would it
work: a pod at about 67 requests a second (2,000 ÷ 30) meets 2,000 combinations
within a minute or two, and past that the SDK by default folds new ones into
overflow, losing `user_id`[^otel-metrics].

**Step 3 — Ask events instead.** Emit one wide event per request with `user_id`,
`endpoint`, `status`, `duration_ms`, and `trace_id`: 172.8 million a day, about
173 GB at an assumed 1 KB each. Keep every error and every request over one
second — given as 0.5% of traffic, 864,000 events — and 1 in 20 of the rest:
9.46 million events, about 9.46 GB a day. Grouping the slow ones by `user_id`
answers the question in one query.

**Step 4 — Page on the symptom, then follow the links.** Page on the checkout
SLO's burn rate — 14.4 over an hour, 6 over six hours[^sre-alerting] — not on
pod CPU, a cause that may not move when one group of customers is slow. Slow
histogram buckets carry exemplars[^openmetrics], so the trail runs from graph to
trace to events.

```mermaid
sequenceDiagram
    accTitle: From a page to a cause
        accDescr: Paged on a burn rate, the on-call engineer follows an exemplar from the latency histogram to a slow trace, then groups slow events by customer.
    participant O as On-call
    participant H as Histogram
    participant T as Trace store
    participant E as Event store
    Note over O: paged, burn rate 14.4
    O->>H: open the p99 panel
    H-->>O: exemplar trace_id in slow bucket
    O->>T: fetch that trace
    T-->>O: slow span on one endpoint
    O->>E: slow events by user_id
    E-->>O: one customer group stands out
```

_Figure: Each store answers one question; trace IDs carry the engineer from each
to the next._

**Step 5 — Name what this did not solve.** A sampled-out request — a normal
checkout a customer remembers as slow — cannot be looked up. And the event
pipeline is now on the incident path: if it shares a cluster or network with
checkout it can fail in the same outage[^aws-2021], so it needs its own capacity
and its own alert.

**The result.** The metric stays at 432,000 series and 10.8 GB, the per-customer
question is answered from about 9.46 GB of events a day, and pages fire on what
customers feel — at the cost of a second pipeline to run.

## In an interview

**Bring it up when** asked how you would know the design works, or when one
service's failure shows up in another.

**Say it in one breath:** "Every service exports RED metrics as histograms with
a few bounded labels, logs and traces carry the trace ID, and we page on SLO
burn rate; anything per-user goes into sampled events, not metric labels."

**Then name the cost you are accepting:** a telemetry pipeline that costs real
money, grows with traffic, and must stay up when the system does not.

**Expect these follow-ups:**

- Why not put `user_id` on the latency metric?
- How do you merge p99 latency across 30 instances?
- What pages, and what only opens a ticket?
- What can you see when the region your monitoring runs in goes down?

## Self-check

<details>
<summary>A metric has labels with 5, 6, and 40 values. You add one with 4 values. What happens to its cost, and does doubling traffic change it?</summary>

Series are the product of label sizes, so 1,200 become 4,800 — four times the
memory. Doubling traffic changes nothing: metric cost follows distinct
combinations, not volume. Log and event volume would double.

</details>

<details>
<summary>Why is CPU at 90% a poor page, and what should page instead?</summary>

It is a cause, not a symptom: users may feel nothing, so the page is often not
actionable and wears out the person who gets it. Page on what users feel —
errors or latency against the SLO, as a burn rate — and use CPU to diagnose.

</details>

<details>
<summary>Ten instances each export a summary with a p99. How do you get the service's p99?</summary>

You cannot: summary quantiles do not aggregate, and averaging them is wrong.
Export a histogram, add the buckets across instances, and compute the percentile
from the sum.

</details>

<details>
<summary>How does an exemplar differ from adding trace_id as a metric label?</summary>

A label creates a series per trace ID — unbounded cardinality. An exemplar is a
reference stored beside a metric point, at most one per histogram bucket, so it
links metric to trace without creating series.

</details>

## Related

- [Distributed Tracing](./distributed-tracing.md) — following one request across
  services: propagation and sampling.
- [SLOs and Error Budgets](./slos-and-error-budgets.md) — the targets behind
  burn-rate alerts.
- [Health Checks](./health-checks.md) — the simplest outside-in probe.
- [Tail Latency](../reliability/tail-latency.md) — why percentiles matter and
  how to measure them honestly.
- [Kafka](../core-technologies/kafka.md) — consumer lag, the backlog metric of a
  log-based queue.

## Sources

[^otel-primer]:
    OpenTelemetry Authors. "Observability primer." OpenTelemetry documentation.
    <https://opentelemetry.io/docs/concepts/observability-primer/>

[^otel]:
    OpenTelemetry Authors. "What is OpenTelemetry?" OpenTelemetry documentation.
    <https://opentelemetry.io/docs/what-is-opentelemetry/>

[^otel-signals]:
    OpenTelemetry Authors. "Signals." OpenTelemetry documentation.
    <https://opentelemetry.io/docs/concepts/signals/>

[^otel-metrics]:
    OpenTelemetry Authors. "Metrics." OpenTelemetry documentation.
    <https://opentelemetry.io/docs/concepts/signals/metrics/>

[^sre-monitoring]:
    Ewaschuk, R. "Monitoring Distributed Systems." In Beyer, Jones, Petoff,
    Murphy (eds.), _Site Reliability Engineering_, O'Reilly, 2016.
    <https://sre.google/sre-book/monitoring-distributed-systems/>

[^sre-alerting]:
    Thurgood, S., et al. "Alerting on SLOs." In _The Site Reliability Workbook_,
    O'Reilly, 2018. <https://sre.google/workbook/alerting-on-slos/>

[^use]:
    Gregg, B. "The USE Method." brendangregg.com.
    <https://www.brendangregg.com/usemethod.html>

[^red]:
    Dam, J. "The RED Method: How to Instrument Your Services." Grafana Labs
    blog, 2018. Reports Tom Wilkie's GrafanaCon EU talk.
    <https://grafana.com/blog/2018/08/02/the-red-method-how-to-instrument-your-services/>

[^prom-hist]:
    Prometheus Authors. "Histograms and summaries." Prometheus documentation.
    <https://prometheus.io/docs/practices/histograms/>

[^mimir]:
    Grafana Labs. "Planning Grafana Mimir capacity." Grafana Mimir
    documentation.
    <https://grafana.com/docs/mimir/latest/manage/run-production-environment/planning-capacity/>

[^openmetrics]:
    Prometheus Authors. "OpenMetrics 1.0." Specification.
    <https://prometheus.io/docs/specs/om/open_metrics_spec/>

[^aws-2021]:
    Amazon Web Services. "Summary of the AWS Service Event in the Northern
    Virginia (US-EAST-1) Region." December 10, 2021.
    <https://aws.amazon.com/message/12721/>
