---
title: Request Hedging
summary:
  Sending a second copy of a slow request to another replica and using whichever
  answers first — a cheap cut to tail latency when replicas are slow for
  unrelated reasons.
type: concept
status: draft
tags: [latency, performance, fault-tolerance, distributed-systems]
last-verified: 2026-11-19
aliases: [hedged requests, hedging, backup requests]
terms:
  Hedged request: "#hedged-requests"
  Hedge delay: "#choosing-the-hedge-delay"
  Tied request: "#tied-requests"
  Hedge budget: "#budgets-and-throttling"
requires:
  - ./tail-latency.md
---

# Request Hedging

## TL;DR

- A **hedged request** is a copy of a request sent to a second replica once the
  first copy is late. The caller takes whichever answer comes first and cancels
  the other.
- It works because most slowness is an episode on one machine — a pause, a
  queue, a compaction — not a property of the request, so the second replica is
  usually fast.
- **Wait before hedging.** Sending the copy only after the p95 limits the extra
  load to about 5% and still cuts the p99 sharply. A delay below the median
  duplicates most requests.
- Hedge only requests that are safe to run twice, and only when replicas are
  slow for different reasons. Under overload, hedges add load exactly when the
  servers have none to spare, so cap them with a budget.
- A retry follows a failure; a hedge follows slowness, and keeps the first copy
  running.

## Why it matters

A read that lands on a replica in the middle of a garbage-collection pause waits
for the pause to end, though another replica holding the same data would have
answered in a few milliseconds. Such episodes are why every service has a
[tail](./tail-latency.md#where-the-tail-comes-from), and why a request that fans
out to many servers is usually waiting on one of them
([amplification](./tail-latency.md#fan-out-amplifies-the-tail)).

A [timeout](./timeouts-and-retries.md#timeouts) and a retry help little: the
retry starts only when the timer fires, so a slow request pays the whole timeout
first. Sending every request to two replicas makes slow answers rare but doubles
the load. Hedging sits between the two. In a Google benchmark that read 1,000
keys spread over 100 servers, hedging after 10 ms cut the p99.9 from 1,800 ms to
74 ms for 2% more requests[^tail].

## How it works

### Hedged requests

In what Dean and Barroso named a _hedged request_, the client sends the request
to the replica it would normally choose. If no answer has come back after a
short delay, it sends the same request to a second replica, uses whichever
result arrives first, and cancels the rest[^tail].

```mermaid
sequenceDiagram
    accTitle: A hedged read
    accDescr: The client reads from replica A; when the hedge delay passes without an answer, it sends the same read to replica B, takes B's answer, and cancels the copy still running at A.
    participant C as Client
    participant A as Replica A
    participant B as Replica B
    C->>A: read key 42
    Note over C: hedge delay passes
    C->>B: read key 42
    B-->>C: value
    C->>A: cancel
```

_Figure: The first copy is never abandoned; the hedge races it._

A request is now slow only if the first copy is slow _and_ the hedge, started a
delay _d_ later, is slow too. When the two replicas' slowness is independent,
the chances multiply:

```text
P(request > T) = P(call > T) × P(call > T − d)
```

Independence is the whole condition. It holds when the cause is interference on
one machine, the common case[^tail], and fails when both replicas share it.

### Choosing the hedge delay

The _hedge delay_ sets the price. A hedge is sent for every request still
running when the delay ends, so the extra load is the share of requests slower
than the delay: about 5% when the delay is the p95, about half when it is the
median. Dean and Barroso propose waiting until the first copy has been out for
longer than the p95 of the expected latency for that class of request, which
limits the extra load to about 5% while substantially shortening the tail. A
naive implementation, they note, typically adds unacceptable load[^tail].

The delay also sets which percentiles move. A hedge sent after the p99 cannot
help the p99: by the time it starts, the p99 request has already waited that
long. It trims only the requests beyond it.

```figure
name: hedge-delay
alt:
  Two rows of 200 dots on a logarithmic latency axis, before and after hedging,
  each with p50, p99, and p99.9 markers. With a hedge at the p95, the slow dots
  past 100 ms move back to about 30 ms for 5.5% extra requests; with correlated
  slowness they stay put; near saturation the hedges overload the servers.
hedge: p95
guide:
  - "**Each dot** is one of the same 200 requests, placed by its latency on a
    log axis. The top row is without hedging; the bottom row is the same
    requests with a hedge."
  - "**A hollow dot** sent a second copy. The **dashed line** is the hedge
    delay: every request still running there sends one."
  - "**The markers** under each row are its p50, p99, and p99.9. With 200
    requests, the p99.9 is the slowest one. The row titles count the requests
    sent, hedges included."
  - "**Replicas: correlated** gives the second replica the same slow episode
    as the first. **Load: near saturation** runs the servers 75% busy, where
    the extra requests lengthen every queue."
  - "Try the p95: 11 extra requests take the p99 from 303 ms to 36.4 ms. Then
    switch to correlated — the p99 stays at 303 ms — and to near saturation,
    where the hedges push the servers past capacity."
```

_Figure: A hedge at the p95 cuts the p99 by a factor of eight for 5.5% more
requests — but only while replicas are slow for different reasons and the
servers have room._

In the figure's model (`scripts/experiments/request-hedging.mjs`), a hedge at
the p99 costs 1.5% and leaves the p99 at 303 ms. A hedge at the median sends 76%
more requests, not 50%: the hedges' own load lengthens the queues and pushes
more first copies past the delay.

### Tied requests

A hedge still lets two servers do the same work: the window between sending the
copy and cancelling the loser. Waiting for the p95 caps that waste, but also
limits the benefit to the slowest 5%. Hedging more aggressively at the same cost
needs faster cancellation[^tail].

A common source of variance is time spent in a server's queue before the work
starts; once a request is running, its finish time varies much less. So a _tied
request_ is placed in two servers' queues at once, each copy tagged with the
other server's identity. When one copy starts executing, its server tells the
other to drop or deprioritize its copy[^tail].

```mermaid
sequenceDiagram
    accTitle: A tied request
    accDescr: The client enqueues the same read at two servers, each tagged with the other; the server that starts first cancels the copy still queued at the other.
    participant C as Client
    participant A as Server A
    participant B as Server B
    C->>A: read, tied to B
    C->>B: read, tied to A
    Note over A: starts executing
    A->>B: cancel your copy
    A-->>C: value
```

_Figure: Cancellation happens between servers, when work starts, not at the
client, when an answer arrives._

Both servers can still start at once if both queues are empty, during the one
network delay the cancellations are in flight. The client narrows that window by
sending the second copy after about two average network delays — 1 ms or less in
a data center[^tail]. Google's file system used tied requests for BigTable reads
that missed the cache: with a large sort job running on the same disks, a tie
after 1 ms cut the p99 from 108 ms to 67 ms, close to the idle cluster without
ties, and raised disk use by less than 1%[^tail].

Tied requests need the servers' cooperation; a plain hedge needs only the
client's. A cheaper relative is to tag hedges as lower priority than first
copies, which reduces their overhead further[^tail].

### What hedging needs

- **Requests that are safe to run twice.** A hedge may execute on two servers.
  [gRPC](../core-concepts/api-design.md#three-styles-of-contract) asks that
  hedging be enabled only for methods that tolerate that[^grpc]; the Cassandra
  Java driver never speculates on a query not marked idempotent, because it
  cannot guarantee only one node applies the mutation[^java-driver]. Reads are
  the natural fit; Dean and Barroso scope these techniques to operations that do
  not perform critical mutations[^tail]. A write needs an
  [idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys)
  first.
- **Replicas that do not share the slow cause.** The techniques work only when
  what causes the variability does not tend to hit several replicas at
  once[^tail]. Two replicas behind the same overloaded switch, or a request that
  is expensive everywhere, gain nothing.
- **One deadline over every copy.** In gRPC, the call's deadline covers the
  whole chain of hedges; once it passes, the call fails whatever is in
  flight[^grpc]. See
  [deadline propagation](./timeouts-and-retries.md#deadline-propagation).
- **Cancellation that reaches the server**, or the losing copy's work is paid in
  full. The Cassandra Java driver's "cancel" only discards the late answer,
  since Cassandra cannot cancel a request in flight[^java-driver].

### Budgets and throttling

A hedge policy decides _when_ to hedge; a _hedge budget_ decides how much. gRPC
counts hedges with the same per-server
[token bucket](./rate-limiting.md#token-bucket) as retries: each failed call
takes a token, each success returns `tokenRatio` tokens, and hedges stop while
the bucket is at or below half full. The first copy is always sent[^grpc]. Only
failures with a retryable or non-fatal status, or a server's request not to
retry, take tokens[^grpc]. So a dependency that is slow but still answering
drains nothing, and the throttle does not stop the hedges a brownout triggers.
That gap is filled by a cap on hedges as a share of requests, the same idea as a
[retry budget](./timeouts-and-retries.md#retry-budgets).

### Hedges, retries, and speculative execution

A retry follows a failure, after the first attempt has ended; a hedge follows
slowness, while the first attempt is still running. gRPC calls hedging "retrying
the original RPC before a failure is even received", lets a method use a retry
policy or a hedging policy but not both, and makes no further attempts once
every hedge has failed[^grpc]. Batch engines answer slow tasks the same way, by
launching backup copies near the end of a stage:
[speculative execution](../data-and-storage/batch-processing.md#stragglers-and-speculative-execution).

## Trade-offs

- **Fixed or adaptive delay.** A fixed delay is predictable but goes stale when
  latency shifts; one that tracks a measured percentile adapts but can drift too
  high to fire — Cassandra warns that one unavailable host can push a p99 policy
  past the point where it speculates as intended. It offers a hybrid,
  `MIN(99PERCENTILE,35MS)`, to guard against one slow host[^cassandra].
- **Hedge or send everything twice.** Duplicating every request improves mean
  latency only below a threshold load. When the client's cost of a copy is
  small, Vulimiri and colleagues conjecture the threshold lies between 25% and
  50% utilization for any service-time distribution — 33% when service times are
  exponential — and rises with their variance[^redundancy]. A delayed hedge
  spends a small fraction of that load.
- **Hedge or remove the variance.** Hedging tolerates slowness; priorities,
  shorter queues, and tamed background work remove it
  ([cutting the tail](./tail-latency.md#cutting-the-tail)). Fix the source
  first, then hedge what still leaks through.

## Failure modes

- **Hedging a non-idempotent write.** The order is placed on both replicas, or
  the counter goes up twice. Hedge reads, or writes with an idempotency key.
- **Hedges that double load during a brownout.** When every replica slows, most
  requests pass a fixed delay and each sends a copy, so a dependency already
  short of capacity gets nearly twice the requests. A failure-based throttle
  does not notice. Cap hedges with a budget and stop them when the dependency is
  slow everywhere; shedding the excess is
  [load shedding](./rate-limiting.md#load-shedding)'s job.
- **A hedge delay below the median.** More than half the requests are sent
  twice, and the extra queueing raises the median the hedge was meant to protect
  — in the figure above, from 10.7 ms to 14.8 ms.
- **Cancellation that never reaches the server.** The client drops the late
  answer, but both servers do the full work. Load is higher than the hedge count
  suggests, and some clients pay a resource too: the Cassandra Java driver
  cannot reuse a cancelled request's stream id until the late response
  arrives[^java-driver].

## In practice

- **gRPC** configures hedging per method in the service config with
  `maxAttempts`, `hedgingDelay`, and `nonFatalStatusCodes`. Copies go out one
  `hedgingDelay` apart up to `maxAttempts`, with values above 5 treated as 5,
  and a delay of `0s` sends them all at once. A non-fatal status sends the next
  copy at once; any other error cancels the rest. The design is implemented in
  Java, .NET, and Node, and in Go and C-core without hedging[^grpc].
- **Envoy** hedges with `hedge_on_per_try_timeout` in a route's hedge policy:
  when an attempt's per-try timeout fires, it sends a retry without resetting
  the first request and returns the first good response. It hedges only on that
  timeout, and needs a retry policy with a retry limit[^envoy-api][^envoy-arch].
- **[Cassandra](../core-technologies/cassandra.md)** coordinators may query
  replicas beyond what the consistency level needs when one is slow, set per
  table by `speculative_retry` as a percentile, a fixed time, or `MIN`/`MAX` of
  the two. The default is `99PERCENTILE`, and the documentation warns that
  frequent extra reads can hurt cluster performance[^cassandra].
- **The Cassandra Java driver** hedges on the client, off by default. Its
  constant policy sets `max-executions` and a `delay`, and its documentation
  suggests a delay at a high percentile such as the p99.9, measured on a healthy
  cluster[^java-driver].

## Worked example

**The situation.** A product page reads each item's price from a key-value store
with three replicas per key. The read is a `GET` by key, so it is safe to send
twice. One read's latency follows the model in
`scripts/experiments/request-hedging.mjs`, simulated over 100,000 reads: a
median of 11.2 ms, a p95 of 25.4 ms, a p99 of 254 ms, and a p99.9 of 597 ms. The
tail comes from slow episodes that hit 4% of reads, independently on each
replica, and the replicas run 30% busy. The goal is a p99 under 50 ms. These are
givens of the exercise, not measurements of a real system.

**Step 1 — Pick the delay.** Hedge at the p95, 25 ms: a read still running then
goes to a second replica. Expect about 5% more reads. The simulation sends 5.3%,
a little more, because the hedges' own load lengthens the queues.

**Step 2 — Compute the gain.** A read is now slow only if both replicas are. The
p99 falls from 254 ms to 40.4 ms, inside the goal. The p99.9 falls from 597 ms
to 107 ms but stays high: 0.17% of reads hit a slow episode on both replicas —
about 4% × 4% — which is more than the 0.1% the p99.9 leaves out.

```chart
type: bar
title: Read latency at the tail
subtitle: 100,000 simulated reads; hedge after 25 ms, the p95
unit: ms
labels: ["No hedge", "Hedge at the p95", "Hedge, slowness shared"]
series:
  - name: p99
    values: [254.3, 40.4, 254.7]
  - name: p99.9
    values: [597, 107, 597]
source: Simulation, `scripts/experiments/request-hedging.mjs`.
```

_Figure: The same hedge, the same 5% of extra reads: worth a sixfold cut when
replicas are slow independently, and nothing when they share the cause._

**Step 3 — Check the conditions.** If the slow episodes were shared — both
replicas behind one overloaded switch — the p99 would stay at 254.7 ms. And if
the store cannot cancel a read in flight, each hedge is a full read; the 5.3%
already assumes that.

**Step 4 — Survive a brownout.** Suppose every read becomes three times slower.
At the same arrival rate, the replicas are 90% busy, and 96.1% of reads pass the
fixed 25 ms delay. Unchecked, hedges would ask for 176.5% of capacity. A budget
that allows hedges on at most 10% of reads holds it to 99.0% — saturated but
bounded — and the dependency's own
[load shedding](./rate-limiting.md#load-shedding) does the rest.

**The result.** A hedge at the p95 takes the p99 from 254 ms to 40.4 ms for
about 5% more reads, and a budget keeps it from doubling load in a brownout. It
does nothing for slowness both replicas share, and nothing for writes that are
not idempotent.

## In an interview

**Bring it up when** a read-heavy path has a long tail and replicas to spare — a
key-value lookup, a search shard, a fan-out page — or when someone proposes a
short timeout and a retry for latency.

**Say it in one breath:** "These reads are idempotent and the replicas are slow
for unrelated reasons, so I'd hedge: if a read hasn't answered by the p95, send
it to a second replica and take the first answer. That's about 5% more reads for
a much shorter p99, with a budget so hedges can't double load in a brownout."

**Then name the cost you are accepting:** extra load, duplicate work when
cancellation does not reach the server, and no help when the slowness is shared.

**Expect these follow-ups:**

- How do you pick the delay, and what happens when latency shifts?
- What if the request is a write?
- What happens to hedges when the backend is overloaded?
- How does this differ from a retry? From sending every request twice?

## Self-check

<details>
<summary>Why does a hedge sent at the p99 leave the p99 unchanged?</summary>

The request at the p99 has already waited p99 milliseconds when the hedge
starts, so its finish time cannot be earlier than that. A hedge at the p99 helps
only the requests beyond it — the p99.9 and the maximum.

</details>

<details>
<summary>A service's slow reads are slow because the requested rows are large. Will hedging help?</summary>

No. The cause is the request, not the replica, so the second replica is just as
slow, and the hedge only adds load. Hedging needs slowness that is independent
across replicas — a pause or a queue on one machine.

</details>

<details>
<summary>gRPC throttles hedges with a token bucket. Why might it fail to stop hedges during a brownout?</summary>

Its tokens are taken only by failed calls with a retryable or non-fatal status,
or by pushback. In a brownout the calls are slow but succeed, so successes keep
the bucket full while most calls pass the hedge delay. A cap on hedges as a
share of requests does stop them.

</details>

<details>
<summary>What does a tied request add over a hedged one, and what does it need?</summary>

It enqueues the copies at two servers at once, and the server that starts first
cancels the other's queued copy. Little work is done twice, so copies can go out
much earlier. It needs servers that can message each other and act on the
cancellation.

</details>

## Related

- [Tail Latency](./tail-latency.md) — the problem hedging solves, and how to
  measure it.
- [Timeouts, Retries, and Jitter](./timeouts-and-retries.md) — the response to
  failure, and the retry budgets hedge budgets copy.
- [Fan-out and Fan-in](./fan-out-and-fan-in.md) — the request shape that makes
  per-call tails matter.
- [Rate Limiting and Load Shedding](./rate-limiting.md) — what protects a
  dependency when hedges and retries arrive at the worst time.
- [API Design](../core-concepts/api-design.md) — idempotency, the precondition
  for sending anything twice.
- [Batch Processing](../data-and-storage/batch-processing.md) — speculative
  execution, the same idea for stragglers.

## Sources

[^tail]:
    Dean, Barroso. "The Tail at Scale." Communications of the ACM 56(2),
    74–80, 2013. <https://doi.org/10.1145/2408776.2408794>

[^grpc]:
    Eisen, Noah; Gribkoff, Eric. "gRPC Retry Design" (proposal A6). gRPC
    proposals, last updated 2024.
    <https://github.com/grpc/proposal/blob/master/A6-client-retries.md>

[^envoy-api]:
    Envoy Project. "HTTP route components: HedgePolicy." Envoy 1.40
    documentation.
    <https://www.envoyproxy.io/docs/envoy/v1.40.0/api-v3/config/route/v3/route_components.proto>

[^envoy-arch]:
    Envoy Project. "HTTP routing: Request hedging." Envoy 1.40 documentation.
    <https://www.envoyproxy.io/docs/envoy/v1.40.0/intro/arch_overview/http/http_routing>

[^cassandra]:
    Apache Cassandra. "Data Definition: Speculative retry options." Cassandra
    5.0 documentation.
    <https://cassandra.apache.org/doc/5.0/cassandra/developing/cql/ddl.html>

[^java-driver]:
    Apache Cassandra. "Speculative Execution." Java Driver for Apache Cassandra
    4.19.0 manual.
    <https://apache.github.io/cassandra-java-driver/4.19.0/core/speculative_execution/>

[^redundancy]:
    Vulimiri, Godfrey, Mittal, Sherry, Ratnasamy, Shenker. "Low Latency via
    Redundancy." arXiv:1306.3707, 2013. <https://arxiv.org/abs/1306.3707>
