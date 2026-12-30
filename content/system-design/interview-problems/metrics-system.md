---
title: Design a Metrics and Alerting System
summary:
  Collect numbers from 20,000 servers, graph them, and page someone when they go
  wrong. Where old data lives and how alerts treat silence decide the design.
type: problem
status: reviewed
tags: [observability, monitoring, time-series, distributed-systems]
last-verified: 2026-12-30
requires:
  - ../operations/observability.md
---

# Design a Metrics and Alerting System

## TL;DR

- Keep **recent samples in memory** for alerts and fresh graphs. Write finished
  two-hour blocks to **object storage**, and keep hourly summaries for old data.
- The deciding requirement is one searchable view of 20 million series with 13
  months of history. That history is cheap to keep in object storage.
- **A label with endless values** can add millions of series, so set limits
  before the data reaches memory.
- **Silence is not health.** Write a separate rule for missing data, and let an
  outside service notice when the alerting itself stops.
- With a few teams, short history, and no cross-team questions, run one
  time-series server per team instead. It is far less to operate.

## The problem

"Design a system that collects measurements from many thousands of servers,
stores them, draws graphs, and sends alerts."

A _metric_ is a number that describes a running system, such as requests served
or disk space used. Each server reports many of them, over and over. Engineers
draw them as graphs, and write rules that _page_ somebody, which means waking
the person on duty, when a number looks wrong.
[Observability](../operations/observability.md#metrics) covers what to measure.
This page designs the machine that carries the numbers.

The hard part is that three needs pull apart. Writes never stop and far
outnumber reads. Alerts need data seconds old, while
[capacity planning](../operations/autoscaling.md) needs last year's. And the
system must work during an outage, when everything it watches is misbehaving.

### What a time series is

A _sample_ is one measurement: a time and a number. A _time series_ is the list
of samples for one thing, in time order. Its name is a metric name plus
_labels_, which are name and value pairs, such as
`http_requests_total{server="web-17", status="500"}`. Change any label value and
you have a different series, so a graph of "all errors" adds several together.

The number of distinct series is called
[_cardinality_](../operations/observability.md#cardinality). Each series costs
memory, an index entry, and disk, however rarely it changes. So the danger is a
label whose values never stop appearing, such as a user ID or a request ID. The
Prometheus project, a widely used open-source metrics system, warns against
exactly those[^naming].

### Pull or push

- **Pull.** The collector asks each server for its current values on a timer,
  for example every 15 seconds. This is called a _scrape_. It needs a list of
  what should exist, from
  [service discovery](../distributed-coordination/service-discovery.md), and it
  must be able to open a connection to every server. In return, it sets its own
  pace, and a server that does not answer is noticed at once. Prometheus pulls,
  and its authors give that last point as one advantage, while calling the
  choice a minor point[^faq].
- **Push.** Each server sends its values to the collector. No list is needed to
  collect, only outbound connections, and a job that lives for two seconds can
  report before it exits. But silence is ambiguous, because a dead server and a
  removed one look the same, and senders can flood the collector unless it
  limits them. Google moved its Monarch system from pull to push, and reports
  that push made it sturdier and simpler[^monarch].

Both work. This design runs a small _agent_ on every server, which pulls from
the local programs and pushes the samples onward.

### The alert path, shared by all three

An _alert rule_ is a query with a condition, run on a timer. For example: "the
share of failed checkout requests is above 2%", checked every 15 seconds.

One bad reading should not wake anyone. So a rule can require the condition to
hold for a while. In Prometheus this is the `for` setting. The alert is
_pending_ during the wait and _firing_ afterwards[^rules].

The hard part is that the rule sees only the samples that have **arrived**.

- **Late data.** A sample for 12:00:00 may land at 12:00:20. A rule that looks
  at "now" then judges an incomplete picture. You can tell the rule to evaluate
  a moment slightly in the past. Prometheus calls this a query offset[^offset].
  Google's Monarch goes further and drops writes that come too late, so that
  alerts stay timely[^monarch].
- **Missing data.** A dead server produces no samples, so "error rate above 2%"
  matches nothing. An alert that was firing then resolves, although things got
  worse. Prometheus marks a series as ended when a scrape no longer returns it.
  A query otherwise takes the newest sample up to 5 minutes old[^query], so a
  sender that dies silently can look alive for that long.

The second case needs its own rule, such as "this server did not answer". A
collector that pulls can write that as `up == 0`, where `up` records whether
each scrape worked[^rules]. When a small program on the server pushes instead,
it dies with the server and reports nothing at all. The rule must then compare
the servers that report with the list from service discovery. A setting that
keeps an alert firing for some minutes after the condition clears also helps
against gaps[^rules]. Try both below.

```figure
name: alert-timeline
alt:
  Ten minutes of one alert rule, one column per 30 seconds. When the server dies
  during a fault, the threshold alert resolves although nothing was fixed. A
  second rule for missing data keeps someone informed.
scenario: dies
guide:
  - "**server** is the truth: a dot is healthy, a triangle is a high error
    rate, a cross is dead. **rule sees** is the newest sample that arrived."
  - "**alert** shows p while the rule waits and F while it fires. **no data** is
    a second rule for when nothing arrives."
  - "A simplified simulation: the rule runs every 30 seconds, and a dead server
    leaves no sample at once, as under pull."
  - "Try adding the no data rule. Then pick one bad minute and set the wait
    to 0."
```

_Figure: A threshold rule cannot tell a fixed server from a silent one._

The figure opens on a server that starts failing at minute 2 and dies at
minute 5. The alert waits one minute and pages at 3:00. At 5:00 it resolves,
which is the moment when things got worse. Add the no data rule, and that one
pages at 6:00. Now remove it and keep the alert firing for 5 minutes instead.
The false resolve only moves to 10:00, just past the edge of the figure. Nothing
says that the server is dead.

A firing rule is still not a notification. Suppose a network switch fails and
500 servers become unreachable at once. Sending 500 messages hides the one fact
that matters. So an _alert router_, such as Prometheus Alertmanager, sits
between the rules and the people[^am]. It does three things, and
[Design a Notification System](./notification-system.md) covers delivery:

- **Grouping** puts alerts that share chosen labels, such as the data center and
  rule name, into one message. By default it waits 30 seconds for the group to
  fill. It sends changes every 5 minutes, and repeats an unchanged group every 4
  hours[^amconfig].
- **Inhibition** mutes some alerts while a bigger one fires. "Data center
  unreachable" silences the per-server alerts inside it.
- **Silencing** mutes chosen alerts for a planned period, such as maintenance.

The router must not be a single machine. Alertmanager runs as a cluster, and
each sender sends every alert to all members, with no load balancer[^am].

## Requirements

**It must:** collect samples from every server, draw graphs (including across
teams), evaluate alert rules, notify the right person, and keep history for
capacity planning.

**How well.** These are givens of the exercise:

- 20,000 servers, each exposing 1,000 series, sampled every 15 seconds.
- 100 teams share the system.
- A real fault pages within 3 minutes.
- Full detail is kept for 30 days, and summaries for 13 months, so this month
  can be compared with the same month last year.
- Losing any one machine loses no alerting.
- One team's mistake must not take down another team's monitoring.

**Out of scope:** logs and traces, the screen that draws graphs, and automatic
anomaly detection.

**Assumptions,** each worth saying aloud:

- _Losing a few samples is acceptable._ A graph with one missing point still
  shows the trend. This suits monitoring, but it would not suit billing.
- _Recent data is read far more than old data._ People mostly debug what is
  happening now. Facebook found that at least 85% of queries to its metrics
  store asked about the past 26 hours[^gorilla].

## Estimates

**How much arrives?** 20,000 servers × 1,000 series = 20 million series. Each
gives one sample per 15 seconds, so 20,000,000 ÷ 15 ≈ 1.33 million samples a
second, or 115 billion a day. These numbers and those below come from
`scripts/experiments/metrics-system.ts`.

_Decides:_ a general database row per sample is too costly at 115 billion rows a
day. One large machine might cope, since Prometheus says a server can run tens
of millions of series[^faq]. But losing it would lose all alerting, so the
requirements rule out a single shared server.

### How small a sample can get

A sample written plainly is 8 bytes of time and 8 bytes of value, so 1.84 TB a
day. Time series compress very well because neighbors look alike. The _Gorilla_
method, from Facebook's in-memory metrics database, does two things[^gorilla]:

1. **Times.** Samples arrive on a regular beat. So store how much the gap
   _changed_ since the last gap. Samples at second 0, 15, 30, and 46 have gaps
   of 15, 15, and 16, so the changes to store are 0 and 1. An unchanged
   15-second beat costs one bit.
2. **Values.** Compare each number's bits with the previous number's, using XOR,
   which marks the bits that differ. An identical value costs one bit.
   Otherwise, store only the stretch of bits that differs, plus its position.

The smallest possible sample is therefore 2 bits, plus a header for each block.
The script applies these rules to one two-hour block of made-up series:

| What the series looks like          | Bytes per sample, on time | 1 in 10 a second late |
| ----------------------------------- | ------------------------- | --------------------- |
| A value that never changes          | 0.29                      | 0.54                  |
| A counter rising by the same step   | 2.28                      | 2.53                  |
| A counter rising by uneven steps    | 2.38                      | 2.63                  |
| A percentage with changing decimals | 6.65                      | 6.91                  |

On its own production data, Facebook reported an average of 1.37
bytes[^gorilla]. Prometheus says 1 to 2[^storage]. Your mix decides, so we plan
with **2 bytes** and would measure early. If noisy decimals dominate, the disk
bill can triple.

_Decides:_ 115 billion × 2 bytes ≈ 230 GB a day.

**How much memory?** Writing and recent reads happen in memory. We allow 8 KB
per active series for its labels, index, and newest samples, a planning figure
to measure. 20 million × 8 KB = 160 GB for one copy.

**How much history?** A _rollup_ replaces many samples with a few numbers per
interval. We keep five: count, sum, minimum, maximum, and last value. For a
counter, which only rises until a restart, the fifth number is the total rise
with restarts corrected. Storing only an average would erase the spike you are
looking for.

A _percentile_, such as the p99 that 99% of requests stay under, cannot be
rebuilt from these numbers. Averaging the p99 of several servers or intervals
also gives a
[wrong answer](../reliability/tail-latency.md#percentiles-not-averages). One
server answers 9,900 requests in 20 ms each. Another answers 100 requests in
1,000 ms each. Of all 10,000 requests, 99% took 20 ms, so 20 ms is the real p99.
The average of the two p99 values is 510 ms, which no request took. So latency
is collected as a _histogram_, a count of requests in each latency range. Each
count is a series, which rolls up and adds like any counter.

| Data             | Kept for | Size per copy |
| ---------------- | -------- | ------------- |
| Full detail      | 30 days  | 6.9 TB        |
| 5-minute rollups | 90 days  | 5.2 TB        |
| 1-hour rollups   | 395 days | 1.9 TB        |
| **Total**        |          | **14 TB**     |

_Decides:_ rollups pay off, because full detail for 395 days is 91 TB. They also
make long graphs quick. Over 395 days, 200 series are 455 million raw points or
1.9 million hourly ones, and a screen is only about a thousand pixels wide.
Still, treat 14 TB as optimistic. Thanos, which adds object storage to
Prometheus, reports rolled-up blocks nearly as large as raw ones[^thanos].

## Three solutions

All three store a sample the same way. They append it to its series in memory.
They also record it in a _write-ahead log_, a file on disk that only grows.
After a crash, the process rereads the log to rebuild memory. Every two hours
they write the samples in memory out as a _block_. A block is a set of files
that never changes, with an index from labels to series. Prometheus works this
way[^storage], and
[Storage Engines](../data-and-storage/storage-engines.md#writing-in-order)
explains the idea.

### Solution 1 — One time-series server for each team

Each team runs its own metrics server, such as a Prometheus server. **A sample's
path:** the server asks service discovery what belongs to the team, and scrapes
each program every 15 seconds. It appends the samples to memory and to the log,
and writes a block to local disk every two hours.

**A query** reads the newest data from memory and older data from blocks on the
same disk. **An alert** is a query run by the same process, so it needs no
network beyond the scrape.

Run **two identical servers** per team, in different _zones_, which are data
centers that fail independently. They scrape the same targets independently, so
one can die without anyone noticing. Both send their alerts to a shared router
cluster, which removes the duplicates[^faq].

```mermaid
flowchart TD
    accTitle: One time-series server for each team
    accDescr: Two identical servers per team scrape the same programs and both send alerts to a shared alert router, which notifies the team.
    T[Team's programs] --> A[Server copy A]
    T --> B[Server copy B]
    A -->|alerts| R[Router cluster]
    B -->|alerts| R
    R --> P[Person on call]
```

_Figure: The two copies share nothing before the router, so one can fail alone._

**Sizing.** An average team has 200,000 series: about 1.6 GB of series memory
and 13,300 samples a second. 15 days of disk is 35 GB.

- **Good at:** simplicity and independence. Alerting depends on one process and
  its targets. A team that floods its own server hurts nobody else.
- **Costs:** 200 servers to look after, and no single place to ask a question.
  "Which services slowed down at 12:00?" means visiting 100 servers. The default
  retention is 15 days, and local storage is not replicated[^storage]. So 13
  months means about 910 GB of full-detail disk on each server.
- **Breaks when:** one team outgrows one machine, or a question spans teams.
  People then split a team across servers, or copy summaries into a second level
  of server. That is Solution 2, built by hand.

### Solution 2 — One central store, sharded and replicated

In Solution 1, a question about every service meant visiting 100 servers. Now
all teams write to one cluster, and one query can answer it. _Sharding_ means
splitting the series across machines so that each holds a part.
[Replication](../core-concepts/replication.md) means keeping copies of each part
on other machines. [Sharding](../core-concepts/sharding.md) and replication
together give capacity and survival.

**A sample's path:**

1. The agent on a server scrapes its programs and sends a batch. A batch sent
   twice carries the same times and values, so the store ignores the repeat.
2. A _distributor_, a stateless front door, checks the sender's team and its
   limits. Stateless means it keeps nothing, so any copy can take any request.
3. It hashes the series name and all its labels to choose three storage nodes.
   Hashing only the metric name would pile a popular metric onto three of them.
   [Consistent hashing](../core-concepts/consistent-hashing.md) means that a new
   node moves only some series.
4. It writes to all three and reports success when two answer. So one slow or
   dead node does not stop writes.

**A query** goes to a _query node_, which asks every storage node, because the
matching series could be on any of them. It drops the duplicate copies and adds
up the rest. **Alert rules** run in separate _rule evaluators_, which query the
same way. Run two of each evaluator, so the router drops the duplicate alerts.
Storage nodes make their own rollups.

```mermaid
flowchart TD
    accTitle: One central sharded and replicated store
    accDescr: Agents send samples to distributors, which write each series to three storage nodes. Query nodes and rule evaluators read from the storage nodes, and alerts go to a router.
    A[Agents] --> D[Distributors]
    D -->|3 copies| S[(Storage nodes)]
    Q[Query nodes] --> S
    E[Rule evaluators] --> Q
    E -->|alerts| R[Alert router]
```

_Figure: One view across all teams, with all history on the nodes' own disks._

When a storage node restarts, it has missed some samples, so its copy of
`http_requests_total` for `web-17` has a gap. The two other nodes that hold the
series have those samples. A graph shows no gap, because the query node asks
everyone and merges the copies. Writes need two of the three nodes, so with only
one left, writes to that series fail.

**Sizing.** Memory is 160 GB × 3 = 480 GB. Disk is 14 TB × 3 = 42 TB. With, for
example, 15 nodes, each needs 32 GB for series and 2.8 TB of disk.

**Limits matter now,** because a shared store lets one team hurt all. Say a
checkout service handles 1,000 requests a second and someone adds `request_id`
as a label. That makes 1,000 new series a second, or 7.2 million in one two-hour
block. It is 36% on top of the whole fleet's 20 million, and 58 GB more memory
per copy. So the distributor caps each team's active series and rejects new ones
past the cap, while existing series keep flowing.

The cap must also allow for _churn_. If a label holds an instance name, a full
deploy adds 20 million series, so memory can reach 320 GB per copy for a while.

A limit that fails a whole scrape, as Prometheus's `sample_limit`
does[^promconfig], would blind every alert on that target.

- **Good at:** one place to ask anything, growth by adding nodes, and no loss
  when a node dies.
- **Costs:** all history sits on 42 TB of fast disk. Adding nodes means moving
  data. A stateful cluster needs people who know it.
- **Breaks when:** a heavy query, such as a year-long graph over thousands of
  series, competes with incoming writes and alert rules on the same nodes.

### Solution 3 — Recent data in memory, old blocks on object storage

This design splits the storage nodes' jobs. _Object storage_, such as
[Amazon S3](../core-technologies/amazon-s3.md) or an equivalent, is a service
that keeps large files cheaply and makes its own copies. It is slower than a
local disk, but blocks never change, so it suits them well.

**A sample's path:**

1. Agents send batches to distributors, which apply limits as before.
2. _Ingesters_ keep recent samples in memory and a
   [write-ahead log](../data-and-storage/storage-engines.md#pages-buffers-and-the-log),
   three copies of each series.
3. Every two hours each ingester uploads its block to object storage.
4. A _compactor_, a background job, merges small blocks, removes the duplicate
   copies, builds rollups, and deletes expired data.

**A query** is split by time. The _query nodes_ ask ingesters for the last
hours, and read older blocks from object storage through an index. Ingesters
keep an uploaded block for a while, so there is no gap between the two[^mimir].
A long graph automatically uses the hourly rollups.

**An alert rule** looks at recent minutes, so it reads only ingesters. Object
storage can be slow or down, and pages still arrive. This is deliberate:
Google's Monarch keeps monitoring data in memory partly so that alerting does
not depend on storage systems that it monitors[^monarch].

```mermaid
flowchart TD
    accTitle: Recent data in memory and old blocks in object storage
    accDescr: Agents write through distributors to ingesters, which upload blocks to object storage. A compactor rewrites those blocks. Query nodes read both, while rule evaluators ask only for recent data and send alerts to a router.
    A[Agents] --> D[Distributors]
    D --> I[Ingesters, in memory]
    I -->|2-hour blocks| O[(Object storage)]
    C[Compactor] <--> O
    Q[Query nodes] --> I
    Q --> O
    E[Rule evaluators] -->|recent only| Q
    E -->|alerts| R[Alert router]
```

_Figure: The alerting path goes through memory and never needs the old data._

- **Good at:** long history at about 14 TB of objects, adding query capacity
  without moving data, and keeping alerts away from slow storage.
- **Costs:** the most moving parts. A query for old data waits on the network.
- **Breaks when:** the compactor stops for weeks. Small blocks pile up, long
  queries slow down, and expired data is not deleted[^thanos]. Ingesters still
  run out of memory if limits are missing.

## Comparison

| Requirement                    | 1. Server per team          | 2. Sharded central store   | 3. Memory and object storage    |
| ------------------------------ | --------------------------- | -------------------------- | ------------------------------- |
| One view across 100 teams      | No                          | Yes                        | Yes                             |
| Page within 3 minutes          | Yes, shortest path          | Yes                        | Yes, from memory                |
| Lose one machine               | The twin carries on         | Two of three copies remain | Two of three copies remain      |
| One team's bad label           | Hurts only that team        | Contained by limits        | Contained by limits             |
| 13 months of history           | Possible, on unshared disks | 42 TB of node disks        | 14 TB in object storage         |
| Grow past today                | Split servers by hand       | Add nodes and move data    | Add stateless or ingester nodes |
| Work for the team that runs it | Small per server, 200 times | A stateful cluster         | The most components             |

## Recommendation

**Pick Solution 3.** Two requirements decide it together. Teams need one view,
which rules out Solution 1. The 13 months of history then favors keeping old
blocks in object storage over growing 42 TB of node disks. Write load decides
nothing, because Solution 2 handles it.

**Choose differently when:**

- **Teams never query each other's data and weeks of history are enough.** Run
  Solution 1. Its alerts depend on the fewest parts.
- **You cannot use object storage, or full history is only 30 days.** Run
  Solution 2. Without the long tail, its disks are about 21 TB across three
  copies.
- **Sites must alert when cut off.** Run a store per region[^monarch].

### One sample, from server to page

A checkout service starts failing at 03:00:00, badly enough that the first new
sample is over the 2% threshold. Take the worst wait at each step:

1. **03:00:15.** The agent scrapes the program's error counter and pushes it to
   a distributor, which passes it to three ingesters.
2. **03:01:00.** The rule reads data as it was 30 seconds ago, to allow for late
   arrivals, and runs every 15 seconds. It now sees the errors and is pending.
3. **03:02:00.** The condition has held for the 60-second wait, so the rule
   fires and sends the alert to the router.
4. **03:02:30.** The router has waited 30 seconds for related alerts, so it
   sends one message to the paging service.
5. **By 03:03:00.** The phone of the person
   [on call](../../software-engineering/working-in-a-team/incident-response.md#being-on-call)
   rings, if delivery takes no more than 30 seconds.

A longer `for` would break the 3-minute target. Also, a later alert that joins
the same group can wait 5 minutes, while somebody is already on the case.

## Failure modes

- **A series explosion.** The cap rejects a team's new series. Alert on the
  rejection count, or nobody learns why data is missing.
- **A zone is lost.** Spread the three copies of each series, the routers, and
  the evaluators over three zones[^zones]. Survivors need spare capacity.
- **Agents cannot reach the store.** Agents keep unsent samples on disk and
  retry. A Prometheus sender loses what is still unsent after 2 hours[^remote].
  Rules see nothing meanwhile, so "most servers stopped reporting" must page.
- **The monitoring itself dies.** A silent system sends no alerts, and that
  looks like a good day. So keep one rule that **always fires**. An outside
  service expects its message regularly and pages when it stops[^watchdog]. This
  is a _dead man's switch_. Run it on other hardware, ideally another provider,
  and also probe the public service from outside. Google runs a separate, older
  and proven version of Monarch to monitor the other deployments[^monarch].

## In an interview

**Open with:** How many series? How fast must an alert arrive? How much history?
Does anyone query across teams?

**Say it in one breath:** "Agents push to distributors that limit series.
Ingesters keep recent data in replicated memory and upload blocks to object
storage. Rules read recent data, and an outside switch watches it all."

**Expect these follow-ups:**

- _How do you get a p99 latency across servers?_ Store histograms, which are
  counts per latency range, and add them. See
  [Tail Latency](../reliability/tail-latency.md#measuring-it-histograms).

## Self-check

<details>
<summary>A team wants a user_id label "just for one dashboard". What do you say?</summary>

Each user adds new series, so memory grows with the number of users. Put
per-user questions in logs, and keep metric labels to short, fixed lists.

</details>

<details>
<summary>The alert said resolved, but the service is still broken. How?</summary>

The series stopped arriving, so the rule matched nothing. Add a rule for missing
data, and consider keeping the alert firing for a few minutes after the
condition clears.

</details>

<details>
<summary>Your hourly rollup stores only the average. What can you no longer see?</summary>

A short spike. One minute at 100% in an idle hour averages under 2%. Keeping the
maximum and minimum preserves it, for a few more numbers per interval.

</details>

## Related

- [Observability](../operations/observability.md) — what to measure, and why
  labels cost what they do.
- [SLOs and Error Budgets](../operations/slos-and-error-budgets.md) — which
  alerts deserve a page.
- [Service Discovery](../distributed-coordination/service-discovery.md) — how a
  collector knows what should exist.
- [Design a Live Dashboard](../../frontend-engineering/interview-problems/live-dashboard.md)
  — the browser side of this system.

## Sources

[^gorilla]:
    Pelkonen, T., et al. "Gorilla: A Fast, Scalable, In-Memory Time Series
    Database." PVLDB 8(12), 2015.
    <https://www.vldb.org/pvldb/vol8/p1816-teller.pdf>

[^monarch]:
    Adams, C., et al. "Monarch: Google's Planet-Scale In-Memory Time Series
    Database." PVLDB 13(12), 2020.
    <https://www.vldb.org/pvldb/vol13/p3181-adams.pdf>

[^naming]:
    Prometheus Authors. "Metric and label naming." Prometheus documentation.
    Accessed December 2026. <https://prometheus.io/docs/practices/naming/>

[^faq]:
    Prometheus Authors. "Frequently asked questions." Prometheus documentation.
    Accessed December 2026. <https://prometheus.io/docs/introduction/faq/>

[^storage]:
    Prometheus Authors. "Storage." Prometheus documentation. Accessed
    December 2026. <https://prometheus.io/docs/prometheus/latest/storage/>

[^rules]:
    Prometheus Authors. "Alerting rules." Prometheus documentation. Accessed
    December 2026.
    <https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/>

[^offset]:
    Prometheus Authors. "Defining recording rules", rule query offset.
    Prometheus documentation. Accessed December 2026.
    <https://prometheus.io/docs/prometheus/latest/configuration/recording_rules/>

[^query]:
    Prometheus Authors. "Querying basics", staleness. Prometheus documentation.
    Accessed December 2026.
    <https://prometheus.io/docs/prometheus/latest/querying/basics/>

[^promconfig]:
    Prometheus Authors. "Configuration." Prometheus documentation. Accessed
    December 2026.
    <https://prometheus.io/docs/prometheus/latest/configuration/configuration/>

[^amconfig]:
    Prometheus Authors. "Alertmanager configuration." Prometheus documentation.
    Accessed December 2026.
    <https://prometheus.io/docs/alerting/latest/configuration/>

[^am]:
    Prometheus Authors. "Alertmanager." Prometheus documentation. Accessed
    December 2026. <https://prometheus.io/docs/alerting/latest/alertmanager/>

[^thanos]:
    Thanos Authors. "Compactor." Thanos documentation. Accessed December 2026.
    <https://thanos.io/tip/components/compact.md/>

[^mimir]:
    Grafana Labs. "About ingest storage architecture." Grafana Mimir
    documentation. Accessed December 2026.
    <https://grafana.com/docs/mimir/latest/get-started/about-grafana-mimir-architecture/about-ingest-storage-architecture/>

[^watchdog]:
    Prometheus Operator. "Watchdog." Runbooks. Accessed December 2026.
    <https://runbooks.prometheus-operator.dev/runbooks/general/watchdog/>

[^zones]:
    Grafana Labs. "Configure Grafana Mimir zone-aware replication." Grafana
    Mimir documentation. Accessed December 2026.
    <https://grafana.com/docs/mimir/latest/configure/configure-zone-aware-replication/>

[^remote]:
    Prometheus Authors. "Remote write tuning." Prometheus documentation.
    Accessed December 2026. <https://prometheus.io/docs/practices/remote_write/>
