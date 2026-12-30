---
title: Tail Latency
summary:
  The slowest few percent of requests, at the p99 and beyond. Fanning a request
  out to many servers turns a rare slow call into a common slow page.
type: concept
status: reviewed
tags: [latency, performance, distributed-systems]
last-verified: 2026-12-30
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
  shared hardware, and lost packets. It often comes from interference rather
  than from the request itself.
- **Fan-out amplifies it.** A request that waits for _N_ calls is slow if any
  one of them is: 1 − (1 − _p_)^_N_. With one slow call in 100 and 100 calls,
  63% of requests are slow.
- **Measure it honestly:** merge histograms and never average percentiles. Also
  load-test at a fixed rate, so that the test does not leave out stalls.
- **Cut it two ways:**
  - Remove variance at the source, with priorities, short queues, and tamed
    background work.
  - Tolerate the rest, with hedged requests, partial answers, and sidelining of
    slow machines.

## Why it matters

Users do not experience the mean. The Google SRE book shows a service whose
typical request takes about 50 ms, while 5% of requests take 20 times as long.
Its average stays flat through a day in which the tail moves a lot[^sre-slo].

The tail matters more as systems grow, because a page is rarely one call. A
request that collects answers from many servers is as slow as the slowest one.
Dean and Barroso measured a Google service whose leaves answer one request
within 10 ms at the 99th percentile. Waiting for _all_ the leaves takes 140 ms
at the same percentile, and the last 5% of leaves account for half of it[^tail].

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
finish. The p50 is the median. The **p99** is the time that one request in 100
exceeds, and for the p99.9 it is one in 1,000. The median shows the typical
case, while a high percentile shows a plausible worst case[^sre-slo].

Latency is skewed by nature. Nothing finishes in less than zero time, but a
request can take far longer than usual. So the distribution has a short left
side and a long right one[^sre-slo].

A few huge values pull the mean, so the mean describes nobody. Of 100 requests,
let 95 take 50 ms and 5 take 1,000 ms. The mean is (95 × 50 + 5 × 1,000) ÷ 100 =
97.5 ms, and not one request took that long. The p50 is 50 ms and the p99 is
1,000 ms, and both are times that somebody waited.

### Where the tail comes from

The cause is often not the request itself. Dean and Barroso list common
ones[^tail]:

- **Shared resources.** Programs on one machine contend for cores, caches,
  memory bandwidth, and network. A cluster also shares switches and file
  systems.
- **Background work.** A daemon that is cheap on average stalls requests for
  milliseconds when the machine schedules it. Log compaction and
  [garbage collection](../../software-engineering/runtime-and-performance/garbage-collection.md#pauses)
  cause periodic spikes.
- **Queueing.** Each layer of queues in servers and switches amplifies the
  variation it receives.
- **Hardware.** CPUs throttle when they run hot, and SSD garbage collection can
  multiply read latency by 100. Power-saving modes add a wake-up delay.

The network adds one more. Sometimes only the retransmission timer repairs a
lost TCP segment. That segment then waits at least the timer's minimum, which is
one second in the standard's recommendation, and the timer doubles on each
further loss[^rfc6298].

These are episodes in time rather than properties of a request. So a request
that was slow on one replica would often have been fast on another, and hedging,
below, relies on that[^tail].

### Fan-out amplifies the tail

A request _fans out_ when it sends sub-requests to many servers in parallel.
These may be the shards of an index or the services behind a page. It _fans in_
when it waits for their answers. Suppose that each call is slow with probability
_p_, independently of the others. With one slow call in 100, a request that
makes two calls is fast 0.99 × 0.99 ≈ 98% of the time. Each further call
multiplies by 0.99 again, because the request escapes only if all _N_ calls are
fast:

```text
P(request is slow) = 1 − (1 − p)^N
```

With one slow call in 100 and a fan-out of 100, that is 63%. Even one slow call
in 10,000, across 2,000 servers, slows almost one request in five[^tail]. This
is _latency amplification_: an event that is rare for each server becomes the
common case for each request. The general patterns of fan-out live in
[Fan-out and Fan-in](./fan-out-and-fan-in.md).

```figure
name: fan-out-tail
alt:
  Latency histograms, with percentiles, of one backend call and of a user request
  that waits for the slowest of N calls. It also shows the share of requests with
  at least one slow call, counted and from the formula 1 − (1 − p)^N.
calls: 10
slow: 1
guide:
  - "**The first histogram** is one backend call. Most calls take about 10 ms,
    and a few (the share you pick) land in the slow rows below the dashed line,
    over 100 ms."
  - "**The second histogram** is one user request, which waits for the slowest
    of its N calls. The line under each histogram gives its percentiles."
  - "**The two bars at the bottom** are the share of user requests that hit at
    least one slow call. One is counted over 10,000 simulated requests, and the
    other is computed from the formula."
  - "Try 1% slow calls and slide N from 1 to 100. The user request's median
    climbs from 10 ms to 155 ms, and the counted share follows the formula up
    to about 63%."
```

_Figure: The backend never changes, and only the number of calls per request
does. That alone moves the user's median into the backend's tail._

Watch the user's median as you slide _N_ at 1% slow calls. It creeps up for a
long time and then jumps from about 40 ms to 100 ms. The jump comes at _N_ = 69,
because 0.99^69 is just under one half. From there on, most requests contain a
slow call, so the typical request is a slow one.

### Measuring it: histograms

You cannot average percentiles, because the mean of ten hosts' p99s is not the
cluster's p99[^prom]. One host serves 9,900 requests, and each takes 20 ms.
Another serves 100, and each takes 2,000 ms. The average of the two p99s is
1,010 ms, a time that nobody waited. The cluster's p99 is 20 ms, because 99% of
all 10,000 requests took no longer.

What you can combine is a **histogram**, which counts the requests in each
latency bucket. Add the buckets from every host and read the percentile from the
sum. That is why Prometheus recommends
[histograms](../operations/observability.md#latency-histograms-not-summaries)
whenever you must combine results from many instances[^prom].

Buckets have to span microseconds to seconds without losing precision at either
end. HdrHistogram does this with exponentially sized buckets. You can configure
it for 1 µs to one hour at three significant digits. It then records every value
within 0.1%, in a fixed footprint of about 185 KB, at constant cost per
value[^hdr].

### Coordinated omission

A common load generator sends a request on a connection, waits for the reply,
then sends the next. When the server stalls, the generator stalls with it. The
requests that it _would_ have sent during the stall never go out, so nobody
measures them. Gil Tene calls this _coordinated omission_: the tester cooperates
with the server to avoid measuring exactly the slow periods[^wrk2].

The HdrHistogram documentation gives the size of the error. A system answers in
1 ms, sampled every 10 ms for 100 seconds, then freezes for 100 seconds. The raw
record holds 10,000 fast samples and a single slow one, the request that was
waiting during the freeze. So it shows about 99.99% of samples at 1 ms or below.
Had samples kept arriving every 10 ms, another 10,000 would have landed in the
freeze, which is half of them all. So only about 50% of requests were actually
fast[^hdr].

The fix is to time each request from when the tester _should_ have sent it. wrk2
sends at a constant rate and does exactly that. With a 1.4-second stall, its p99
was 200 times the uncorrected one[^wrk2]. HdrHistogram can back-fill the missing
samples when you know the expected interval[^hdr].

### Cutting the tail

**Reduce variance at the source.** Dean and Barroso's list[^tail]:

- **Service classes and shallow queues.** Serve requests that a user waits on
  before batch work. Also keep low-level queues short, so that the priority
  decision happens where it still counts. Google's file servers keep few
  operations in the operating system's disk queue and hold their own priority
  queue instead.
- **Break up long requests.** A few expensive requests in front of many cheap
  ones delay all of them. This is the queueing form of the
  [head-of-line blocking](../core-concepts/networking-essentials.md#tcp-and-udp)
  that TCP shows. If you slice long work into steps, short requests can
  interleave.
- **Tame background work.** Throttle it, split it into small pieces, and run it
  when load is low. In a large fan-out, it can even help to run it on all
  machines at once. Then one brief window is slow, instead of some machine
  always being slow.

**Tolerate what remains.** You cannot engineer variation away in shared systems,
so the second family works around it[^tail]:

- **Hedged and tied requests.** Send a second copy to another replica once the
  first is late, and use whichever answers first. If you wait until the p95
  before you hedge, the extra load stays at about 5%. One Google benchmark read
  1,000 keys spread over 100 servers. There, a hedge after 10 ms cut the p99.9
  from 1,800 ms to 74 ms for reading all 1,000 values, for 2% more requests. The
  mechanics are in [Request Hedging](./request-hedging.md).
- **Micro-partitions and selective replication.** Give each machine many small
  [partitions](../core-concepts/sharding.md), say 20, so that load moves in 5%
  steps when a machine slows. Add extra copies of the hot ones, so that their
  load spreads without moving data.
- **Latency-induced probation.**
  [Stop sending traffic](./circuit-breaker.md#in-the-client-or-in-a-proxy) to a
  slow machine, keep sending it shadow requests, and bring it back when it
  recovers. Removing capacity under load can improve latency.
- **Good-enough results.**
  [Answer once enough leaves have replied](./fan-out-and-fan-in.md#keeping-it-bounded).
  In Google's search, the chance that one particular leaf holds the best result
  is under one in 1,000. So a page that skips a very slow leaf rarely loses
  anything.

Batch jobs have the same problem, where the slow tasks are called _stragglers_.
They answer it the same way, by
[speculative execution](../data-and-storage/batch-processing.md#stragglers-and-speculative-execution).

### Timeouts and SLOs

You state a
[latency objective](../operations/slos-and-error-budgets.md#choosing-slis) at a
percentile, for example "99% of Get calls complete in under 100 ms". Sometimes
you set several targets to pin down the curve's shape[^sre-slo]. Budgets and
alerting belong to
[SLOs and Error Budgets](../operations/slos-and-error-budgets.md).

A timeout below a dependency's p99 fails more than one call in 100 that would
have succeeded. The retry after it then adds load just when the dependency is
slowest. So take each call's timeout from the dependency's measured distribution
and the caller's deadline:
[Timeouts, Retries, and Jitter](./timeouts-and-retries.md#choosing-a-timeout).

## Trade-offs

**Tolerating the tail costs capacity or completeness.** Hedging spends extra
requests, good-enough answers drop data, and probation removes a server. Each
one needs a limit, such as a hedge threshold or a minimum share of leaves.
Without it, the technique adds load at the worst moment.

**Reducing variance at the source** costs nothing per request. However, it means
that you own the scheduler, the queues, and the background jobs. Where you do,
start there, and hedge what still leaks through.

**Higher percentiles cost more to watch.** A p99.9 rests on the slowest 0.1% of
a window, so a quiet service needs long windows before it means anything. Amazon
did a cost-benefit analysis and settled on the 99.9th rather than a higher
percentile[^dynamo].

## Failure modes

- **Averages on the dashboard.** The mean holds steady while the tail moves, and
  users find the incident first[^sre-slo]. Plot p50, p99, and p99.9.
- **Per-host percentiles under fan-out.** Every host meets a 100 ms p99, and
  every host is green. Yet a request that touches 50 of them exceeds 100 ms
  39.5% of the time. Measure at the caller, end to end.
- **[Load tests](../operations/autoscaling.md#load-tests) with coordinated
  omission.** A closed-loop tester reports a calm p99 while real users, who do
  not wait politely, see seconds. Test at a fixed rate and time each request
  from its intended send[^wrk2].
- **Fixing the mean, worsening the tail.** Batching amortizes overhead per item,
  but an item that waits for its batch pays the wait.
  [Kafka](../core-technologies/kafka.md#the-producer)'s `linger.ms` makes the
  trade explicit: a 50 ms linger can add up to 50 ms to a record sent when the
  system is quiet. Kafka 4.0 still raised the default from 0 to 5 ms, since
  bigger batches usually leave producer latency the same or lower[^kafka]. So
  judge a batching change by its percentiles, not its throughput.

## In practice

- **Google's search systems** fan requests out to many leaves and use several of
  the techniques above. In a BigTable benchmark, tied requests to a second
  file-system replica cut a read's p99.9 from 98 ms to 61 ms on a mostly idle
  cluster. The cost was under 1% more disk use[^tail].
- **Amazon's services** state latency agreements at the 99.9th percentile. One
  example is 300 ms for 99.9% of requests at a peak of 500 requests per second.
  Amazon does this because a target on the mean or median misses the customers
  with the most expensive requests. One page may call more than 150
  services[^dynamo].

## Worked example

**The situation.** A search page fans out to 50 index shards in parallel and
renders when every shard answers. The objective is that 99% of pages render in
under 200 ms. A fixed-rate load test timed each request from its scheduled send.
Its histograms, summed across all shard hosts, say this about one shard call:

- It finishes within 50 ms 95% of the time.
- It exceeds 150 ms 0.8% of the time.
- It exceeds 200 ms 0.5% of the time.

Slow calls on different shards and replicas are independent. These are givens of
the exercise, not measurements of a real system.

**Step 1 — Do the fan-out arithmetic.** A page is slow if any shard is, so
`1 − (1 − 0.005)^50` = 22.2% of pages exceed 200 ms. The objective allows 1%. To
meet it, each shard may exceed 200 ms on at most `1 − 0.99^(1/50)` = 0.020% of
calls. In other words, 200 ms has to be the shard's p99.98. Had the team given
each shard a p99 target of 200 ms, 39.5% of pages would miss.

**Step 2 — Try a good-enough answer.** Render once 49 of 50 shards answer. Now a
page is slow only if two or more shards are, which happens to 2.6% of pages.
That is better but still over budget, and every page loses its slowest shard's
results.

**Step 3 — Hedge at the shard's p95.** If a shard call does not answer within 50
ms, send the same query to another replica of that shard and take the first
answer. The call is now over 200 ms only in one case. The first copy exceeds 200
ms, _and_ the hedge, started 50 ms late, exceeds 150 ms. The chance of that is
0.5% × 0.8% = 0.004%. Pages over 200 ms fall to 0.2%. Hedges fire on the 5% of
calls still running at 50 ms, so shard load rises by about 5%.

```chart
type: bar
title: Pages slower than 200 ms
subtitle: 50 shards, 0.5% of shard calls over 200 ms. The objective allows 1%
unit: "%"
labels: ["No mitigation", "Answer with 49 of 50", "Hedge at 50 ms"]
series:
  - name: Pages over 200 ms
    values: [22.2, 2.6, 0.2]
source:
  Computed in `scripts/experiments/tail-latency.ts` from the givens of the
  exercise.
```

_Figure: Only the hedge brings the page inside the objective, and it does so by
spending about 5% more shard capacity._

**Step 4 — Check what breaks it.** The 0.004% rests on independence. Suppose
both replicas share the cause of the slowness, such as a top-of-rack switch, or
a compaction that runs on every replica at once. Then primary and hedge are slow
together, and the page stays at 22.2%. Also watch the 5%. If shards run hot, the
extra load lengthens their queues, so the hedge threshold should rise with
utilization.

**The result.** Hedging each shard call at its p95 takes slow pages from 22.2%
to 0.2% for about 5% more shard load. It does not fix slowness that the replicas
share. It also does not fix a shard that is slow for every request because its
data is hot. That shard needs selective replication or less variance at the
source.

## In an interview

**Bring it up when** a design fans out. Examples are a feed assembled from many
services, a search over shards, and a page with a dozen dependencies. Bring it
up too when someone states a latency target as an average.

**Say it in one breath:** "This request waits for 50 shards, so the page is as
slow as the slowest one. A 1% tail per shard becomes a 40% tail per page. I'll
target the p99 end to end and measure it with merged histograms. I'll also hedge
shard calls that pass their p95, which costs about 5% more load."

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
host served. So a host with 1% of the traffic and a terrible tail moves the
average p99 a lot and the true p99 much less. Export a histogram from each host,
add the buckets, and read the p99 from the sum.

</details>

<details>
<summary>A load test reports a p99 of 12 ms, yet users see multi-second stalls. What measurement mistake is likely, and how do you fix it?</summary>

Coordinated omission. The tester waits for each reply before it sends the next
request. So during a stall it sends nothing and records one slow sample instead
of hundreds. Send at a fixed rate and time each request from its scheduled send
time, or correct the histogram with the expected interval.

</details>

<details>
<summary>Why does hedging after the p95 cost only about 5% more load, and when does it fail to help?</summary>

Only the 5% of calls still running at the p95 get a second copy. It works
because slowness is often interference on one machine at one moment, so the
second replica is usually fast. It fails when both copies share the cause. For
example, both replicas sit behind the same overloaded switch, or the request
itself is expensive everywhere.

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
    Apache Kafka. "Producer configs: linger.ms." Kafka 4.4 documentation.
    <https://kafka.apache.org/44/configuration/producer-configs/>
