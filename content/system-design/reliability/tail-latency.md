---
title: Tail Latency
summary:
  The slowest few percent of requests — the p99 and beyond — and why fanning a
  request out to many servers turns a rare slow call into a common slow page.
type: concept
status: draft
tags: [latency, performance, distributed-systems]
last-verified: 2026-11-19
aliases: [latency tail, long-tail latency]
terms:
  Percentile: "#percentiles-not-averages"
  p99: "#percentiles-not-averages"
  Latency amplification: "#fan-out-amplifies-the-tail"
  Coordinated omission: "#coordinated-omission"
---

# Tail Latency

## TL;DR

- **Tail latency** is the slow end of the latency distribution: the p99, the
  p99.9, the maximum. An average hides it.
- Every server has a tail, from queueing, garbage collection, background work,
  shared hardware, and lost packets. Most of it is interference, not the request
  itself.
- **Fan-out amplifies it.** A request that waits for _N_ calls is slow if any
  one is: 1 − (1 − _p_)^_N_. One slow call in 100, over 100 calls, slows 63% of
  requests.
- **Measure it honestly:** merge histograms, never average percentiles, and
  load-test at a fixed rate so that stalls are not left out.
- **Cut it two ways:** remove variance at the source (priorities, short queues,
  tamed background work), and tolerate the rest (hedged requests, partial
  answers, sidelining slow machines).

## Why it matters

Users do not experience the mean. The Google SRE book shows a service whose
typical request takes about 50 ms while 5% take 20 times as long, and whose
average stays flat through a day in which the tail moves a lot[^sre-slo].

The tail matters more as systems grow, because a page is rarely one call: a
request that collects answers from many servers is as slow as the slowest. Dean
and Barroso measured a Google service whose leaves answer one request within 10
ms at the 99th percentile. Waiting for _all_ the leaves takes 140 ms at the same
percentile, and the last 5% of leaves account for half of it[^tail].

```chart
type: bar
title: Time until leaf requests finish, measured at the root
subtitle: A large fan-out service at Google
unit: ms
labels: ["50th percentile", "95th percentile", "99th percentile"]
series:
  - name: One random leaf
    values: [1, 5, 10]
  - name: 95% of leaves
    values: [12, 32, 70]
  - name: All leaves
    values: [40, 87, 140]
source: Dean and Barroso, "The Tail at Scale", CACM 2013, Table 1.
```

_Figure: The same leaves, read three ways. Waiting for all of them makes the p99
fourteen times worse than one leaf's p99._

## How it works

### Percentiles, not averages

The _p_-th _percentile_ of latency is the time under which _p_% of requests
finish. The p50 is the median; the **p99** is the time that one request in 100
exceeds; the p99.9, one in 1,000. The median shows the typical case; a high
percentile shows a plausible worst case[^sre-slo].

Latency is skewed by nature. Nothing finishes in less than zero time, but a
request can take far longer than usual, so the distribution has a short left
side and a long right one[^sre-slo]. The mean is pulled by a few huge values and
describes nobody.

### Where the tail comes from

The causes are rarely the request itself. Dean and Barroso list them[^tail]:

- **Shared resources.** Programs on one machine contend for cores, caches,
  memory bandwidth, and network; a cluster shares switches and file systems.
- **Background work.** A daemon that is cheap on average stalls requests for
  milliseconds when scheduled; log compaction and garbage collection cause
  periodic spikes.
- **Queueing.** Each layer of queues in servers and switches amplifies the
  variation it receives.
- **Hardware.** CPUs throttle when they run hot; SSD garbage collection can
  multiply read latency by 100; power-saving modes add a wake-up delay.

Add the network: a lost TCP segment repaired only when the retransmission timer
fires waits at least the timer's minimum — one second, in the standard's
recommendation — and the timer doubles on each further loss[^rfc6298].

These are episodes in time, not properties of a request, so a request that was
slow on one replica would usually have been fast on another. The remedies below
rely on that[^tail].

### Fan-out amplifies the tail

A request _fans out_ when it sends sub-requests to many servers in parallel —
shards of an index, services behind a page — and _fans in_ when it waits for
their answers. If each call is slow with probability _p_, independently, the
request escapes only if all _N_ calls are fast:

```text
P(request is slow) = 1 − (1 − p)^N
```

With one slow call in 100 and a fan-out of 100, that is 63%. Even one slow call
in 10,000, across 2,000 servers, slows almost one request in five[^tail]. This
is _latency amplification_: a rare event per server becomes the common case per
request. The general patterns of fan-out live in
[Fan-out and Fan-in](./fan-out-and-fan-in.md).

```figure
name: fan-out-tail
alt:
  Latency histograms of one backend call and of a user request that waits for
  the slowest of N calls, with percentiles, and the share of requests with at
  least one slow call, counted and from the formula 1 − (1 − p)^N.
calls: 10
slow: 1
guide:
  - "**The left histogram** is one backend call: most calls take about 10 ms,
    and a few — the share you pick — land in the slow rows below the dashed
    line, over 100 ms."
  - "**The right histogram** is one user request, which waits for the slowest
    of its N calls. The line under each histogram gives its percentiles."
  - "**The two bars at the bottom** are the share of user requests that hit at
    least one slow call: counted over 10,000 simulated requests, and computed
    from the formula."
  - "Try 1% slow calls and slide N from 1 to 100: the user request's median
    climbs from 10 ms to 155 ms, and the counted share follows the formula up
    to about 63%."
```

_Figure: The backend never changes. Only the number of calls per request does —
and that alone moves the user's median into the backend's tail._

### Measuring it: histograms

Percentiles cannot be averaged: the mean of ten hosts' p99s is not the cluster's
p99[^prom]. What can be combined is a **histogram** — counts of requests per
latency bucket. Add the buckets from every host and read the percentile from the
sum, which is why Prometheus recommends
[histograms](../operations/observability.md#latency-histograms-not-summaries)
whenever results from many instances must be combined[^prom].

Buckets have to span microseconds to seconds without losing precision at either
end. HdrHistogram does this with exponentially sized buckets: configured for 1
µs to one hour at three significant digits, every value is recorded within 0.1%,
in a fixed footprint of about 185 KB, at constant cost per value[^hdr].

### Coordinated omission

A common load generator sends a request on a connection, waits for the reply,
then sends the next. When the server stalls, the generator stalls with it, and
the requests that _would_ have been sent during the stall are never sent and
never measured. Gil Tene calls this _coordinated omission_: the tester
cooperates with the server to avoid measuring exactly the slow periods[^wrk2].

The HdrHistogram documentation gives the size of the error. A system answers in
1 ms, sampled every 10 ms for 100 seconds, then freezes for 100 seconds. The raw
record shows about 99.99% of samples at 1 ms or below. Had samples kept arriving
every 10 ms, half of them would have landed in the freeze: only about 50% of
requests were actually fast[^hdr].

The fix is to time each request from when it _should_ have been sent. wrk2 sends
at a constant rate and does exactly that; with a 1.4-second stall, its p99 was
200 times the uncorrected one[^wrk2]. HdrHistogram can back-fill the missing
samples when the expected interval is known[^hdr].

### Cutting the tail

**Reduce variance at the source.** Dean and Barroso's list[^tail]:

- **Service classes and shallow queues.** Serve requests a user waits on before
  batch work, and keep low-level queues short so that the priority decision is
  made where it still counts. Google's file servers keep few operations in the
  operating system's disk queue and hold their own priority queue instead.
- **Break up long requests.** A few expensive requests in front of many cheap
  ones delay all of them — the queueing form of the
  [head-of-line blocking](../core-concepts/networking-essentials.md#tcp-and-udp)
  that TCP shows. Slicing long work into steps lets short requests interleave.
- **Tame background work.** Throttle it, split it into small pieces, and run it
  when load is low. In a large fan-out, it can even help to run it on all
  machines at once, so that one brief window is slow instead of some machine
  always being slow.

**Tolerate what remains.** Variation cannot be engineered away in shared
systems, so the second family works around it[^tail]:

- **Hedged and tied requests.** Send a second copy to another replica once the
  first is late, and use whichever answers first. Waiting until the p95 before
  hedging limits the extra load to about 5%. In one Google benchmark that read
  1,000 keys spread over 100 servers, a hedge after 10 ms cut the p99.9 from
  1,800 ms to 74 ms for 2% more requests. The mechanics are in
  [Request Hedging](./request-hedging.md).
- **Micro-partitions and selective replication.** Give each machine many small
  [partitions](../core-concepts/sharding.md) — say 20 — so load moves in 5%
  steps when a machine slows; add extra copies of the hot ones so their load
  spreads without moving data.
- **Latency-induced probation.**
  [Stop sending traffic](./circuit-breaker.md#in-the-client-or-in-a-proxy) to a
  slow machine, keep sending it shadow requests, and bring it back when it
  recovers. Removing capacity under load can improve latency.
- **Good-enough results.**
  [Answer once enough leaves have replied](./fan-out-and-fan-in.md#keeping-it-bounded).
  In Google's search, the chance that one particular leaf holds the best result
  is under one in 1,000, so a page that skips a very slow leaf rarely loses
  anything.

Batch jobs face the same problem as _stragglers_ and answer it the same way, by
[speculative execution](../data-and-storage/batch-processing.md#stragglers-and-speculative-execution).

### Timeouts and SLOs

A [latency objective](../operations/slos-and-error-budgets.md#choosing-slis) is
stated at a percentile — "99% of Get calls complete in under 100 ms" — sometimes
with several targets to pin down the curve's shape[^sre-slo]. Budgets and
alerting belong to
[SLOs and Error Budgets](../operations/slos-and-error-budgets.md).

A timeout set below a dependency's p99 fails one call in 100 that would have
succeeded, and the retry after it adds load just when the dependency is slowest.
Per-call timeouts come from the dependency's measured distribution and the
caller's deadline:
[Timeouts, Retries, and Jitter](./timeouts-and-retries.md#choosing-a-timeout).

## Trade-offs

**Tolerating the tail costs capacity or completeness.** Hedging spends extra
requests, good-enough answers drop data, probation removes a server. Each needs
a limit — a hedge threshold, a minimum share of leaves — or it adds load at the
worst moment. **Reducing variance at the source** costs nothing per request but
means owning the scheduler, the queues, and the background jobs; most systems do
that first and hedge what still leaks through.

**Higher percentiles cost more to watch.** A p99.9 rests on the slowest 0.1% of
a window, so a quiet service needs long windows before it means anything. Amazon
settled on the 99.9th rather than a higher percentile after a cost-benefit
analysis[^dynamo].

## Failure modes

- **Averages on the dashboard.** The mean holds steady while the tail moves, and
  users find the incident first[^sre-slo]. Plot p50, p99, and p99.9.
- **Per-host percentiles under fan-out.** Every host meets a 100 ms p99, and
  every host is green. A request that touches 50 of them exceeds 100 ms 39.5% of
  the time. Measure at the caller, end to end.
- **Load tests with coordinated omission.** A closed-loop tester reports a calm
  p99 while real users, who do not wait politely, see seconds. Test at a fixed
  rate and time from the intended send[^wrk2].
- **Fixing the mean, worsening the tail.** Batching amortizes overhead per item,
  but an item that waits for its batch pays the wait.
  [Kafka](../core-technologies/kafka.md#the-producer)'s `linger.ms` makes the
  trade explicit: a 50 ms linger can add up to 50 ms to a record sent when the
  system is quiet. Kafka 4.0 still raised the default from 0 to 5 ms, since
  bigger batches usually leave producer latency the same or lower[^kafka] — so
  judge a batching change by its percentiles, not its throughput.

## In practice

- **Google search and BigTable** fan requests out to many leaves and use the
  techniques above. Tied requests to a second file-system replica cut a BigTable
  read's p99.9 from 98 ms to 61 ms on an idle cluster, for under 1% more disk
  use[^tail].
- **Amazon's services** state latency agreements at the 99.9th percentile — for
  example, 300 ms for 99.9% of requests at a peak of 500 requests per second —
  because a target on the mean or median misses the customers with the most
  expensive requests. One page may call more than 150 services[^dynamo].

## Worked example

**The situation.** A search page fans out to 50 index shards in parallel and
renders when every shard has answered. The objective is that 99% of pages render
in under 200 ms. Histograms summed across all shard hosts, under a fixed-rate
load test that timed each request from its scheduled send, say that one shard
call finishes within 50 ms 95% of the time, exceeds 150 ms 0.8% of the time, and
exceeds 200 ms 0.5% of the time; slow calls on different shards and replicas are
independent. These are givens of the exercise, not measurements of a real
system.

**Step 1 — Do the fan-out arithmetic.** A page is slow if any shard is:
`1 − (1 − 0.005)^50` = 22.2% of pages exceed 200 ms. The objective allows 1%. To
meet it, each shard may exceed 200 ms on at most `1 − 0.99^(1/50)` = 0.020% of
calls: 200 ms has to be the shard's p99.98. Had the team given each shard a p99
target of 200 ms, 39.5% of pages would miss.

**Step 2 — Try a good-enough answer.** Render once 49 of 50 shards have
answered. Now a page is slow only if two or more shards are: 2.6% of pages.
Better, still over budget, and some pages lose results.

**Step 3 — Hedge at the shard's p95.** If a shard call has not answered within
50 ms, send the same query to another replica of that shard and take the first
answer. The call now exceeds 200 ms only if the first copy exceeds 200 ms _and_
the hedge, started 50 ms late, exceeds 150 ms: 0.5% × 0.8% = 0.004%. Pages over
200 ms fall to 0.2%. Hedges fire on the 5% of calls still running at 50 ms, so
shard load rises by about 5%.

```chart
type: bar
title: Pages slower than 200 ms
subtitle: 50 shards, 0.5% of shard calls over 200 ms; the objective allows 1%
unit: "%"
labels: ["No mitigation", "Answer with 49 of 50", "Hedge at 50 ms"]
series:
  - name: Pages over 200 ms
    values: [22.2, 2.6, 0.2]
source:
  Computed in `scripts/experiments/tail-latency.mjs` from the givens of the
  exercise.
```

_Figure: Only the hedge brings the page inside the objective, and it does so by
spending about 5% more shard capacity._

**Step 4 — Check what breaks it.** The 0.004% rests on independence. If the
slowness comes from something both replicas share — a top-of-rack switch, a
compaction running on every replica at once — primary and hedge are slow
together and the page stays at 22.2%. And watch the 5%: if shards run hot, the
extra load lengthens their queues, so the hedge threshold should rise with
utilization.

**The result.** Hedging each shard call at its p95 takes slow pages from 22.2%
to 0.2% for about 5% more shard load. It does not fix slowness the replicas
share, or a shard that is slow for every request because its data is hot — that
needs selective replication or less variance at the source.

## In an interview

**Bring it up when** a design fans out — a feed assembled from many services, a
search over shards, a page with a dozen dependencies — or when someone states a
latency target as an average.

**Say it in one breath:** "This request waits for 50 shards, so the page is as
slow as the slowest one: a 1% tail per shard becomes a 40% tail per page. I'll
target the p99 end to end, measure it with merged histograms, and hedge shard
calls that pass their p95, which costs about 5% more load."

**Then name the cost you are accepting:** extra load from hedges, and no help
when replicas are slow for the same reason.

**Expect these follow-ups:**

- Why not put a short timeout on every shard call? (It turns slowness into
  failure, and its retries arrive when the shard is busiest.)
- How would you compute the cluster's p99 from per-host metrics?
- How do you keep hedges from overloading a struggling backend?
- Which sources of variance would you remove first, before hedging?

## Self-check

<details>
<summary>Each of 20 backends has a p99 of 50 ms. A request calls all 20 in parallel. Roughly what share of requests exceeds 50 ms?</summary>

About 18%. A request is fast only if all 20 calls are, which happens with
probability 0.99^20 ≈ 0.82. So 50 ms, each backend's p99, is only about the
request's p82.

</details>

<details>
<summary>Ten hosts each report their p99. Why is the average of those numbers not the cluster's p99, and what should be reported instead?</summary>

Percentiles do not combine linearly. The average ignores how much traffic each
host served: a host with 1% of the traffic and a terrible tail moves the average
p99 a lot and the true p99 much less. Export a histogram from each host, add the
buckets, and read the p99 from the sum.

</details>

<details>
<summary>A load test reports a p99 of 12 ms, yet users see multi-second stalls. What measurement mistake is likely, and how do you fix it?</summary>

Coordinated omission. The tester waits for each reply before sending the next
request, so during a stall it sends nothing and records one slow sample instead
of hundreds. Send at a fixed rate and time each request from when it was
scheduled to be sent, or correct the histogram with the expected interval.

</details>

<details>
<summary>Why does hedging after the p95 cost only about 5% more load, and when does it fail to help?</summary>

Only the 5% of calls still running at the p95 get a second copy. It works
because most slowness is interference on one machine at one moment, so the
second replica is usually fast. It fails when the cause is shared — both
replicas behind the same overloaded switch, or the request itself is expensive
everywhere.

</details>

## Related

- [Request Hedging](./request-hedging.md) — the main tool for the tail.
- [Fan-out and Fan-in](./fan-out-and-fan-in.md) — the shape that amplifies it.
- [Timeouts, Retries, and Jitter](./timeouts-and-retries.md) — deadlines that
  respect the tail.
- [SLOs and Error Budgets](../operations/slos-and-error-budgets.md) — percentile
  targets as objectives.
- [Observability](../operations/observability.md) — collecting the histograms.
- [Numbers to Know](../core-concepts/numbers-to-know.md) — the typical latencies
  the tail departs from.
- [Batch Processing](../data-and-storage/batch-processing.md) — stragglers and
  speculative execution.

## Sources

[^tail]:
    Dean, Barroso. "The Tail at Scale." Communications of the ACM 56(2), 2013.
    <https://doi.org/10.1145/2408776.2408794>

[^sre-slo]:
    Jones, Wilkes, Murphy, Smith. "Service Level Objectives." In _Site
    Reliability Engineering_, O'Reilly, 2016.
    <https://sre.google/sre-book/service-level-objectives/>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^rfc6298]:
    Paxson, Allman, Chu, Sargent. "Computing TCP's Retransmission Timer." RFC
    6298, IETF, 2011. <https://www.rfc-editor.org/rfc/rfc6298>

[^prom]:
    Prometheus. "Histograms and summaries."
    <https://prometheus.io/docs/practices/histograms/>

[^hdr]:
    Tene. "HdrHistogram: A High Dynamic Range (HDR) Histogram." README of the
    Java implementation. <https://github.com/HdrHistogram/HdrHistogram>

[^wrk2]:
    Tene. "wrk2: a HTTP benchmarking tool based mostly on wrk." README,
    including "A note about wrk2's latency measurement technique," 2014.
    <https://github.com/giltene/wrk2>

[^kafka]:
    Apache Kafka. "Producer configs: linger.ms." Kafka 4.1 documentation.
    <https://kafka.apache.org/41/generated/producer_config.html>
