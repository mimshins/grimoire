---
title: Observability
summary:
  Being able to explain what a running system is doing from the metrics, logs,
  and traces it emits. That includes failures nobody predicted.
type: concept
status: reviewed
tags: [observability, monitoring, distributed-systems]
last-verified: 2026-12-30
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
- **Metrics** are cheap aggregated numbers, **logs** are detailed event records,
  and **traces** follow one request across services.
- Measure **rate, errors, duration** per service and **utilization, saturation,
  errors** per resource. Record latency as a histogram, never an average.
- A metric's cost grows with its label combinations (its **cardinality**), not
  with traffic. Ask per-user questions of events and traces.
- Page on **symptoms**, ideally the SLO burn rate. Link the signals with trace
  IDs, and keep the pipeline alive even when the system is not.

## Why it matters

A checkout service is slow for some customers. The dashboard shows average
latency at 120 ms, CPU at 40%, and no errors, because every graph answers a
question someone asked last year. Today's question is _which_ customers, on
_which_ path, since _when_. It needs data that was never recorded or was
averaged away. Distributed systems often fail in ways nobody listed. To debug
them, you need data that you can slice by a dimension you did not plan for. The
data must also be linked well enough to follow one request from symptom to
cause.

## How it works

### Observability and monitoring

_Monitoring_ means that you collect, process, aggregate, and display real-time
numbers about a system, such as query counts, error counts, and latencies. The
system can then tell you when it is broken[^sre-monitoring]. _Observability_
lets you understand a system from the outside. You can ask questions without
knowing its inner workings in advance. You can also handle novel problems (the
"unknown unknowns") and answer "why is this happening?"[^otel-primer]

Monitoring is the alarm, and observability is what you debug with once it rings.
To tell them apart, ask whether somebody knew the question before the failure.
"Are checkouts slow?" can be an alarm today. "Are the slow ones all from one
group of customers?" occurs to you during the incident. Both depend on
_instrumentation_: code that emits traces, metrics, and logs. It must be
complete enough that nobody has to add more to troubleshoot an
issue[^otel-primer].

### Metrics

A _metric_ is numeric data aggregated over time, such as error rate or request
rate[^otel-primer]. Three shapes cover most needs[^otel-metrics]:

- A **counter** only goes up (requests served).
- A **gauge** is a value read at a moment (the temperature of a CPU).
- A **histogram** sorts values, such as latencies, into buckets so that you can
  compute their distribution.

Metrics are cheap because a million requests become one number per label set at
each collection. That is also their limit: you cannot recover a dimension later
if you did not attach it as a label.

### Logs

A _log_ is a timestamped record that a component emits. It is not necessarily
tied to a request, and on its own it usually lacks context. It becomes far more
useful when it carries the IDs of the
[trace and span](./distributed-tracing.md#traces-and-spans) it belongs
to[^otel-primer]. _Structured logging_ writes each record as typed fields with a
stable schema, such as `{"level":"error","route":"/pay","trace_id":"4bf9…"}`. A
program can then filter, group, and join on any field without parsing prose. The
cost is volume, because storage and ingestion grow with traffic.

### Traces and profiles

A _trace_ follows one request through the services it touches, as a tree of
_spans_. There is one span per unit of work, each with timings and attributes
such as `http.request.method`[^otel-primer]. For propagation and sampling, see
[Distributed Tracing](./distributed-tracing.md). Another signal, still under
development in OpenTelemetry, is the
[_profile_](../../software-engineering/runtime-and-performance/profiling.md#profiling-in-production):
a recording of resource use at the level of code[^otel-signals].

### RED, USE, and the golden signals

Three checklists answer "what should I measure first?"

- **The golden signals** are latency, traffic, errors, and saturation. Google's
  SRE book would keep these four for a user-facing system. Track the latency of
  failed requests separately. Count a 200 with wrong content, or a response
  slower than promised, as an error[^sre-monitoring].
- **RED** is rate, errors, and duration, for every service. Tom Wilkie built it
  because USE fits hardware, not services. With the same three numbers
  everywhere, engineers can be on call for code they did not write[^red].
- **USE** applies to every resource: check _utilization_ (time busy),
  _saturation_ (work queued that it cannot yet serve), and _errors_. Brendan
  Gregg reports that, as a first pass, it solves about 80% of server issues with
  5% of the effort[^use].

RED watches the users of a service, and USE watches the machines under it[^red].
Rising latency is often the first sign of saturation[^sre-monitoring]. For a
queue, saturation is the backlog, such as Kafka's
[consumer lag](../core-technologies/kafka.md#the-consumer).

### Cardinality

Every unique combination of label values is its own _time series_, and the
number of combinations a metric reports is its _cardinality_. Memory in the
process and in the store grows with it, not with traffic as logs do. So a label
with unbounded values, such as a user ID or a raw URL path, can grow memory
without bound[^otel-metrics]. Labels multiply: `method` (5 values) × `status`
(6) × `endpoint` (40) is 1,200 series. Add `user_id` (100,000) and the bound is
120 million.

Grafana Mimir budgets 2.5 GB of ingester memory per 300,000 in-memory series and
keeps three copies of each by default[^mimir]. That is about 25 KB per active
series. The OpenTelemetry metrics SDK defends the process. By default, past
2,000 combinations per metric, it folds new ones into one overflow point marked
`otel.metric.overflow=true`. Totals stay right, but a folded measurement loses
all its labels, even the ones with few values[^otel-metrics].

```figure
name: label-cardinality
alt:
  One metric with selectable labels. The number of time series is the product of
  the label sizes. Ticking user_id moves it from thousands to hundreds of
  millions, while events per day depend only on requests per second.
labels: method status endpoint
rps: 1000
guide:
  - "**Each checkbox** attaches a label. Its number is how many values it takes."
  - "**The series bar** is the product of the chosen label sizes, on a log
    scale. That is the most series the metric can create. Past the dashed line
    at 2,000 it turns amber and reads over the limit. There the OpenTelemetry
    SDK folds new combinations into an overflow point. Memory prices each series
    at 25 KB."
  - "**The events bar** is one wide event per request for a day, at an assumed
    1 KB each."
  - "Try ticking user_id, then changing requests per second. Series follow
    labels and ignore traffic, and events do the opposite."
```

_Figure: A label multiplies a metric's series by its number of values, whatever
the traffic. An event carries the same field for the cost of one more column._

The figure opens with the three labels from above, so it shows 1,200 series and
30 MB of memory. Tick `user_id`, and the same metric can reach 120 million
series and 3 TB, while the events bar does not move. Untick it and raise the
traffic tenfold. Now the events grow from 86.4 GB to 864 GB a day, and the
series stay at 1,200.

So ask per-user questions of other data. A _wide event_ is one structured record
per request with every field you might slice by, such as user, endpoint, build,
duration, and trace ID. Its cost follows traffic, so `user_id` is just one more
field. Keep low-cardinality aggregates in metrics, for alerts and dashboards.
Keep per-request detail in events and traces, for debugging.

### Latency: histograms, not summaries

Averages hide the tail. A service that averages 100 ms at 1,000 requests a
second can easily have 1% of requests taking five seconds[^sre-monitoring] (see
[Tail Latency](../reliability/tail-latency.md#percentiles-not-averages)). Those
requests add 1% × 5,000 = 50 ms to the average, so about 50 ms is left for the
other 99%. An average of 100 ms describes neither group. Prometheus offers two
types for percentiles[^prom-hist]:

- A **summary** computes chosen quantiles inside the process. It is usually
  accurate, but you cannot aggregate it across instances, and it is fixed to the
  quantiles and window that you chose up front.
- A **histogram** counts observations into buckets. You can ask for any
  percentile at query time, with precision limited by bucket width. In the
  classic form, it has one series per bucket plus a `_sum` and a `_count`.

A service runs on many instances, so record latency as a histogram: see
[why only buckets merge](../reliability/tail-latency.md#measuring-it-histograms).
Picture one pod that served 900 requests in 0.1 s each, and a second that served
100 in 2 s each. The average of the two p99 values is 1.05 seconds. But the
slowest 1% of all 1,000 requests came from the second pod, so the real p99 is
two seconds. Bucket counts show this, because you can add them.

### Correlation: trace IDs and exemplars

The signals pay off when you can move between them:

- **Trace IDs in logs.** Each log record written while handling a request
  carries its trace and span IDs, so one ID gathers the story from every
  service[^otel-primer].
- **Exemplars.** An _exemplar_ attaches a reference to data outside the metric,
  often a trace ID, to a metric point. In OpenMetrics each histogram bucket can
  hold one, so the slow bucket points at an actual slow request[^openmetrics].

Logs and traces grow with traffic, so a busy system may keep only a sample. An
example is every error and slow request plus a fraction of the rest. You cannot
look up a dropped request later. For trace sampling, see
[Distributed Tracing](./distributed-tracing.md#head-and-tail-sampling).

### OpenTelemetry

OpenTelemetry is an open-source, vendor-neutral framework for generating,
collecting, and exporting telemetry. It leaves storage and visualization to
other tools. It provides:

- a specification, and APIs and SDKs for each language,
- automatic instrumentation,
- semantic conventions that fix attribute names,
- a protocol (OTLP),
- the **Collector**, a proxy that receives, processes, and exports telemetry.

It is a CNCF project that came from the merger of OpenTracing and OpenCensus,
and it lets you own your data without vendor lock-in[^otel]. Its signals are
traces, metrics, logs, and baggage, which is the context passed between
them[^otel-signals].

### Alerting on symptoms

A page should say _what is broken_, such as "requests are failing". It should
not say _why_, such as "a database refuses connections." Google's SRE book wants
every page to be actionable and urgent, and to need thought rather than a
robotic response. A person can react with urgency only a few times a day. So the
book says to page on symptoms, and on causes only when they are definite and
imminent[^sre-monitoring]. One of 30 checkout pods dies at 03:00, and the other
29 carry its load. A page would wake Tomas, the engineer on call, for something
that no customer noticed. If 3% of checkouts fail, he should get up, whatever
the cause is.

With an [SLO](./slos-and-error-budgets.md), the best symptom is the
[_burn rate_](./slos-and-error-budgets.md#alerting-on-burn-rate), which is how
fast you are spending the error budget. To learn which rates page and which only
open a ticket, see
[multiwindow alerts](./slos-and-error-budgets.md#multiwindow-multi-burn-rate-alerts).

## Trade-offs

| Signal       | Cost grows with       | Good at                          | Blind to                         |
| ------------ | --------------------- | -------------------------------- | -------------------------------- |
| Metrics      | Label combinations    | Alerts, trends, long retention   | Any dimension not attached       |
| Logs, events | Traffic × record size | Detail, any field after the fact | What was sampled out, not logged |
| Traces       | Traffic × spans kept  | Where time goes across services  | Work outside the traced request  |

- **Aggregate early or late.** Metrics fix the questions at write time and are
  cheap to keep. Events keep raw facts and let you decide at query time, but the
  storage bill tracks traffic. Use a metric for a question that you will ask
  every minute, and events for one that names a customer or a request.
- **White-box and black-box.** Instrumentation sees inside, even problems that
  retries mask. A probe that acts as a user sees only what users
  see[^sre-monitoring]. [Health Checks](./health-checks.md) are the simplest
  such probe.

## Failure modes

- **[Alert fatigue](../../software-engineering/working-in-a-team/incident-response.md#being-on-call).**
  Pages on causes, such as CPU at 90% or one replica down, fire when users feel
  nothing. Alerts that nobody reads or acts on become noise, and a person
  answers only a few pages a day with real urgency[^sre-monitoring].
- **Cardinality explosion.** A deploy adds a request ID or raw path as a label,
  and the series count jumps by orders of magnitude. Then the store runs out of
  memory, or the SDK quietly folds the label into overflow[^otel-metrics]. Cap
  labels in review and alert on series count.
- **Logs without request IDs.** Each service logs the error, but nothing joins
  the lines for one request, so an engineer matches timestamps and
  guesses[^otel-primer].
- **Averages hiding the tail.** Mean latency looks healthy while 1% of users
  wait seconds[^sre-monitoring].
- **Dashboards nobody reads.** Walls of graphs from past incidents bury the few
  that matter. By the SRE book's rule, a signal that appears in no dashboard and
  no alert is a candidate for removal. The book's dashboards normally include
  some form of the golden signals[^sre-monitoring].
- **A pipeline that fails with the system.** Telemetry that shares a network,
  cluster, or region with what it watches goes dark in the same outage. In AWS's
  December 2021 us-east-1 event, congestion on an internal network impaired the
  operators' real-time monitoring data and slowed the diagnosis. They fell back
  on logs[^aws-2021].

## In practice

- **Google's SRE teams** page mainly on symptoms, normally put some form of the
  golden signals on dashboards, and avoid any setup that needs someone to watch
  a screen for problems[^sre-monitoring].
- **In the same AWS event**, customers' CloudWatch data was delayed, and a small
  amount was never captured. So they struggled to see the impact on their own
  applications[^aws-2021].

## Worked example

**The situation.** A checkout API runs on 30 pods at 2,000 requests a second.
Its latency histogram has labels `method` (5 values), `status` (6), and
`endpoint` (40), with 10 buckets. Some customers report slow checkouts, but the
p99 graph is flat. An engineer proposes adding `user_id` (100,000 customers).
These are givens of the exercise, not a real system. The numbers come from
`scripts/experiments/observability.ts`.

**Step 1 — Count what exists.** Each pod reports 5 × 6 × 40 = 1,200 label sets.
A classic histogram with 10 buckets, counting the last one (`+Inf`), is 12
series per set: the buckets, `_sum`, and `_count`[^prom-hist]. That gives 14,400
series per pod and 432,000 across 30 pods, about 10.8 GB in the store at 25 KB
each[^mimir].

**Step 2 — Price the proposal.** With `user_id` the bound is 43.2 billion
series, about 1.08 PB. Fewer exist in practice, because a series appears only
when its combination is seen, but the count grows with every customer. It would
not work either. A pod at about 67 requests a second (2,000 ÷ 30) meets 2,000
combinations within a minute or two. Past that, the SDK by default folds new
ones into overflow and loses all their labels, `user_id`
included[^otel-metrics].

**Step 3 — Ask events instead.** Emit one wide event per request with `user_id`,
`endpoint`, `status`, `duration_ms`, and `trace_id`. That is 172.8 million a
day, about 173 GB at an assumed 1 KB each. Keep every error and every request
over one second (given as 0.5% of traffic, 864,000 events), plus 1 in 20 of the
rest. That makes 9.46 million events, about 9.46 GB a day. To answer the
question, group the slow ones by `user_id` in one query.

**Step 4 — Page on the symptom, then follow the links.** Page on the checkout
SLO's burn rate (14.4 over an hour, 6 over six hours)[^sre-alerting]. Do not
page on pod CPU, which is a cause and may not move when one group of customers
is slow. Slow histogram buckets carry exemplars[^openmetrics], so the trail runs
from graph to trace to events.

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

_Figure: Each store answers one question. A trace ID leads from the histogram to
the trace, and the slow endpoint leads from there to the events._

**Step 5 — Name what this did not solve.** You cannot look up a sampled-out
request, such as a normal checkout that a customer remembers as slow. The event
pipeline is also now on the incident path. If it shares a cluster or network
with checkout, it can fail in the same outage[^aws-2021]. So it needs its own
capacity and its own alert.

**The result.** The metric stays at 432,000 series and 10.8 GB. About 9.46 GB of
events a day answers the per-customer question, and pages fire on what customers
feel. The cost is a second pipeline to run.

## In an interview

**Bring it up when** asked how you would know the design works, or when one
service's failure shows up in another.

**Say it in one breath:** "Every service exports RED metrics as histograms with
a few bounded labels. Logs and traces carry the trace ID, and we page on SLO
burn rate. Anything per-user goes into sampled events, not metric labels."

**Then name the cost you are accepting:** a telemetry pipeline. It costs real
money, grows with traffic, and must stay up when the system does not.

**Expect these follow-ups:**

- Why not put `user_id` on the latency metric?
- How do you merge p99 latency across 30 instances?
- What pages, and what only opens a ticket?
- What can you see when the region your monitoring runs in goes down?

## Self-check

<details>
<summary>A metric has labels with 5, 6, and 40 values. You add one with 4 values. What happens to its cost, and does doubling traffic change it?</summary>

Series are the product of label sizes, so 1,200 become 4,800, which takes four
times the memory. Doubling traffic changes nothing, because metric cost follows
distinct combinations, not volume. Log and event volume would double.

</details>

<details>
<summary>Why is CPU at 90% a poor page, and what should page instead?</summary>

It is a cause, not a symptom. Users may feel nothing, so the page is often not
actionable and wears out the person who gets it. Page on what users feel, which
is errors or latency against the SLO as a burn rate, and use CPU to diagnose.

</details>

<details>
<summary>Ten instances each export a summary with a p99. How do you get the service's p99?</summary>

You cannot: summary quantiles do not aggregate, and averaging them is wrong.
Export a histogram, add the buckets across instances, and compute the percentile
from the sum.

</details>

<details>
<summary>How does an exemplar differ from adding trace_id as a metric label?</summary>

A label creates a series per trace ID, which is unbounded cardinality. An
exemplar is a reference stored beside a metric point, at most one per histogram
bucket, so it links metric to trace without creating series.

</details>

## Related

- [Distributed Tracing](./distributed-tracing.md) — following one request across
  services: propagation and sampling.
- [SLOs and Error Budgets](./slos-and-error-budgets.md) — the targets behind
  burn-rate alerts.
- [Health Checks](./health-checks.md) — the simplest outside-in probe.
- [Design a Metrics and Alerting System](../interview-problems/metrics-system.md)
  — how to store the metrics and run the alerts at scale.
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
    <https://grafana.com/blog/the-red-method-how-to-instrument-your-services/>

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
