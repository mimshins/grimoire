---
title: Request Hedging
summary:
  Sending a second copy of a slow request to another replica and using whichever
  answers first. It cheaply cuts tail latency when replicas are slow for
  unrelated reasons.
type: concept
status: reviewed
tags: [latency, performance, fault-tolerance, distributed-systems]
last-verified: 2026-12-30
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

- A **hedged request** is a copy of a request that you send to a second replica
  once the first copy is late. The caller takes whichever answer comes first and
  cancels the other.
- It works because slowness is often an episode on one machine, such as a pause,
  a queue, or a compaction. It is often not a property of the request, so the
  second replica is usually fast.
- **Wait before hedging.** Sending the copy only after the p95 limits the extra
  load to about 5% and still cuts the p99 sharply. A delay below the median
  duplicates most requests.
- Hedge only requests that are safe to run twice, and only when replicas are
  slow for different reasons. Under overload, hedges add load exactly when the
  servers have none to spare, so cap them with a budget.
- A retry follows a failure. A hedge follows slowness, and it keeps the first
  copy running.

## Why it matters

Suppose a read lands on a replica in the middle of a
[garbage-collection pause](../../software-engineering/runtime-and-performance/garbage-collection.md#pauses).
It waits for the pause to end, though another replica with the same data would
have answered in a few milliseconds. Such episodes are why every service has a
[tail](./tail-latency.md#where-the-tail-comes-from). They are also why a request
that fans out to many servers is usually waiting on one of them
([amplification](./tail-latency.md#fan-out-amplifies-the-tail)).

A [timeout](./timeouts-and-retries.md#timeouts) and a retry help little. The
retry starts only when the timer fires, so a slow request pays the whole timeout
first. Sending every request to two replicas makes slow answers rare, but it
doubles the load. Hedging sits between the two. A Google benchmark read 1,000
keys spread over 100 servers. In it, hedging after 10 ms cost 2% more requests.
It cut the p99.9 for reading all 1,000 values from 1,800 ms to 74 ms[^tail].

## How it works

### Hedged requests

Dean and Barroso named this a _hedged request_. The client sends the request to
the replica it would normally choose. If no answer comes back after a short
delay, it sends the same request to a second replica. Then it uses whichever
result arrives first and cancels the rest[^tail].

```mermaid
sequenceDiagram
    accTitle: A hedged read
    accDescr: The client reads from replica A. When the hedge delay passes without an answer, it sends the same read to replica B. It takes B's answer and cancels the copy still running at A.
    participant C as Client
    participant A as Replica A
    participant B as Replica B
    C->>A: read key 42
    Note over C: hedge delay passes
    C->>B: read key 42
    B-->>C: value
    C->>A: cancel
```

_Figure: The client keeps waiting for the first copy while the hedge races it._

Replica A has just begun a pause of 300 ms, the hedge delay is 25 ms, and B
needs 10 ms. The client has its value after 25 + 10 = 35 ms, instead of more
than 300. A retry sent to B after a 200 ms timeout would have finished at 210
ms.

Now a request is slow only if the first copy is slow _and_ the hedge is slow
too. The hedge starts a delay _d_ later. When the two replicas' slowness is
independent, the chances multiply:

```text
P(request > T) = P(call > T) × P(call > T − d)
```

If 1 call in 100 is slower than _T_, and 2 in 100 are slower than _T_ − _d_, the
product is 0.01 × 0.02. That is 1 request in 5,000, instead of 1 in 100.

Independence is the whole condition. It holds when the cause is interference on
one machine, the common case[^tail], and fails when both replicas share it.

### Choosing the hedge delay

The _hedge delay_ sets the price. The client sends a hedge for every request
still running when the delay ends. So the extra load is the share of requests
slower than the delay. That is about 5% when the delay is the p95, and about
half when it is the median. Dean and Barroso propose a specific wait. Hold the
hedge until the first copy is out longer than the p95 of the expected latency
for that class of request. That limits the extra load to about 5% while it
substantially shortens the tail. A naive implementation, they note, typically
adds unacceptable load[^tail].

The delay also sets which percentiles move. A hedge sent after the p99 cannot
help the p99, because by the time it starts, the p99 request already waited that
long. It trims only the requests beyond it.

```figure
name: hedge-delay
alt:
  Two rows of 200 dots on a logarithmic latency axis, before and after hedging,
  each with p50, p99, and p99.9 markers. With a hedge at the p95, the slow dots
  past 100 ms move back to between 35 and 52 ms for 5.5% extra requests. With
  correlated slowness, they stay put. Near saturation, the hedges overload the
  servers.
hedge: p95
guide:
  - "**Each dot** is one of the same 200 requests, placed by its latency on a
    log axis. The top row is without hedging. The bottom row is the same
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
    switch to correlated, where the p99 stays at 303 ms. Then switch to near
    saturation, where the hedges push the servers past capacity."
```

_Figure: A hedge at the p95 cuts the p99 by a factor of eight for 5.5% more
requests. It does so only while replicas are slow for different reasons and the
servers have room._

In the figure's model (`scripts/experiments/request-hedging.ts`), a hedge at the
p99 costs 1.5% and leaves the 303 ms p99 where it was. A hedge at the median
sends 76% more requests, not 50%. This is because the hedges' own load lengthens
the queues and pushes more first copies past the delay.

Near saturation, that effect runs away. The servers start 75% busy, and a hedge
at the p95 should add 5%. But each hedge lengthens the queues, so more requests
pass the delay and send hedges too. The model settles only when 80% of requests
send a second copy. That asks for 75% × 1.8 = 135% of capacity, and the p99
climbs from 325 ms to about a second. Even that is flattering, because the model
computes the queues as if the servers were at most 98% busy. At 135%, a real
queue would keep growing.

### Tied requests

A hedge still lets two servers do the same work, during the window between
sending the copy and cancelling the loser. Waiting for the p95 caps that waste,
but it also limits the benefit to the slowest 5%. To hedge more aggressively at
the same cost, you need faster cancellation[^tail].

A common source of variance is time spent in a server's queue before the work
starts. Once a request is running, its finish time varies much less. So the
client places a _tied request_ in two servers' queues at once, and tags each
copy with the other server's identity. When one copy starts executing, its
server tells the other to drop or deprioritize its copy[^tail].

```mermaid
sequenceDiagram
    accTitle: A tied request
    accDescr: The client enqueues the same read at two servers, each tagged with the other. The server that starts first cancels the copy still queued at the other.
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

In the figure, A starts first. Give its queue 5 ms and B's 80 ms, and B drops a
copy that it never worked on. The client did not have to know which queue was
shorter. The tie protects only the time in the queue. If A pauses after it
starts, B's copy may already be gone, and nothing races A.

If both queues are empty, both servers can still start at once, because the
cancellations take one network delay to arrive. The client narrows that window
by sending the second copy after about two average network delays. In a data
center that is 1 ms or less[^tail]. Google's file system used tied requests for
BigTable reads that missed the cache. A large sort job ran on the same disks.
Under that load, a tie after 1 ms cut the p99 from 108 ms to 67 ms in that test.
That is close to the idle cluster without ties, and it raised disk use by less
than 1%[^tail].

Tied requests need the servers' cooperation, but a plain hedge needs only the
client's. A cheaper relative is to tag hedges as lower priority than first
copies, which reduces their overhead further[^tail].

### What hedging needs

- **Requests that are safe to run twice.** A hedge may execute on two servers.
  [gRPC](../core-concepts/api-design.md#three-styles-of-contract) asks you to
  enable hedging only for methods that tolerate that[^grpc]. The Cassandra Java
  driver never speculates on a query that you did not mark idempotent. The
  reason is that it cannot guarantee that only one node applies the
  mutation[^java-driver]. Reads are the natural fit. Dean and Barroso scope
  these techniques to operations that do not perform critical mutations[^tail].
  A write needs an
  [idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys)
  first.
- **Replicas that do not share the slow cause.** The techniques work only when
  what causes the variability does not tend to hit several replicas at
  once[^tail]. Two replicas behind the same overloaded switch, or a request that
  is expensive everywhere, gain nothing.
- **One deadline over every copy.** In gRPC, the call's deadline covers the
  whole chain of hedges. Once it passes, the call fails, whatever is in
  flight[^grpc]. See
  [deadline propagation](./timeouts-and-retries.md#deadline-propagation).
- **Cancellation that reaches the server**, or the losing copy's work is paid in
  full. The Cassandra Java driver's "cancel" only discards the late answer,
  since Cassandra cannot cancel a request in flight[^java-driver].

### Budgets and throttling

A hedge policy decides _when_ to hedge, and a _hedge budget_ decides how much.
gRPC counts hedges with the same per-server
[token bucket](./rate-limiting.md#token-bucket) as retries. Each failed call
takes a token, and each success returns `tokenRatio` tokens. Hedges stop while
the bucket is at or below half full, but gRPC always sends the first
copy[^grpc]. Only failures with a retryable or non-fatal status, or a server's
request not to retry, take tokens[^grpc]. So a dependency that is slow but still
answering drains nothing, and the throttle does not stop the hedges that a
brownout triggers. A cap on hedges as a share of requests fills that gap. It is
the same idea as a [retry budget](./timeouts-and-retries.md#retry-budgets).

### Hedges, retries, and speculative execution

A retry follows a failure, after the first attempt ends. A hedge follows
slowness, while the first attempt is still running. gRPC calls hedging "retrying
the original RPC before a failure is even received". It lets a method use a
retry policy or a hedging policy but not both, and it makes no further attempts
once every hedge fails[^grpc]. Batch engines answer slow tasks the same way, by
launching backup copies near the end of a stage. This is
[speculative execution](../data-and-storage/batch-processing.md#stragglers-and-speculative-execution).

## Trade-offs

- **Fixed or adaptive delay.** A fixed delay is predictable but goes stale when
  latency shifts. One that tracks a measured percentile adapts, but it can drift
  too high to fire. Cassandra warns that one unavailable host can push a p99
  policy past the point where it speculates as intended. It offers a hybrid,
  `MIN(99PERCENTILE,35MS)`, to guard against one slow host[^cassandra].
- **Hedge or send everything twice.** Duplicating every request improves mean
  latency only below a threshold load. Vulimiri and colleagues study the case
  where the client's cost of a copy is small. They conjecture that the threshold
  then lies between 25% and 50% utilization for any service-time distribution.
  It is 33% when service times are exponential, and it rises with their
  variance[^redundancy]. A delayed hedge spends a small fraction of that load.
- **Hedge or remove the variance.** Hedging tolerates slowness, while
  priorities, shorter queues, and tamed background work remove it
  ([cutting the tail](./tail-latency.md#cutting-the-tail)). Fix the source
  first, then hedge what still leaks through.

## Failure modes

- **Hedging a non-idempotent write.** Both replicas place the order, or the
  counter goes up twice. Of the four failures here, only this one leaves wrong
  data behind. Hedge reads, or writes with an idempotency key.
- **Hedges that double load during a brownout.** When every replica slows, most
  requests pass a fixed delay and each sends a copy. So a dependency already
  short of capacity gets nearly twice the requests. A failure-based throttle
  does not notice. Cap hedges with a budget and stop them when the dependency is
  slow everywhere. [Load shedding](./rate-limiting.md#load-shedding) sheds the
  excess.
- **A hedge delay below the median.** The client sends more than half the
  requests twice. The extra queueing raises the median that the hedge was meant
  to protect, in the figure above from 10.7 ms to 14.8 ms.
- **Cancellation that never reaches the server.** The client drops the late
  answer, but both servers do the full work. Load is higher than the hedge count
  suggests, and some clients pay a resource too. For example, the Cassandra Java
  driver cannot reuse a cancelled request's stream id until the late response
  arrives[^java-driver].

## In practice

- **gRPC** configures hedging per method in the service config with
  `maxAttempts`, `hedgingDelay`, and `nonFatalStatusCodes`. Copies go out one
  `hedgingDelay` apart up to `maxAttempts`. By default, gRPC treats values above
  5 as 5. A delay of `0s` sends all the copies at once. A non-fatal status sends
  the next copy at once, and any other error cancels the rest. Java, .NET, and
  Node implement the design, and Go and C-core implement it without
  hedging[^grpc].
- **Envoy** hedges with `hedge_on_per_try_timeout` in a route's hedge policy.
  When an attempt's per-try timeout fires, it sends a retry without resetting
  the first request and returns the first good response. It hedges only on that
  timeout, and needs a retry policy with a retry limit[^envoy-api][^envoy-arch].
- **[Cassandra](../core-technologies/cassandra.md)** coordinators may query
  replicas beyond what the consistency level needs when one is slow. You set
  this per table with `speculative_retry`, as a percentile, a fixed time, or
  `MIN`/`MAX` of the two. The default is `99PERCENTILE`, and the documentation
  warns that frequent extra reads can hurt cluster performance[^cassandra].
- **The Cassandra Java driver** hedges on the client, off by default. Its
  constant policy sets `max-executions` and a `delay`, and its documentation
  suggests a delay at a high percentile such as the p99.9, measured on a healthy
  cluster[^java-driver].

## Worked example

**The situation.** A product page reads each item's price from a key-value store
with three replicas per key. The read is a `GET` by key, so it is safe to send
twice. One read's latency follows the model in
`scripts/experiments/request-hedging.ts`, simulated over 100,000 reads. The
median is 11.2 ms and the p95 is 25.4 ms in that run. The p99 is 254 ms, and the
p99.9 is 597 ms in that run. The tail comes from slow episodes that hit 4% of
reads, independently on each replica, and the replicas run 30% busy. The goal is
a p99 under 50 ms. These are givens of the exercise, not measurements of a real
system.

**Step 1 — Pick the delay.** Hedge at the p95, 25 ms: a read still running then
goes to a second replica. Expect about 5% more reads. The simulation sends 5.3%,
a little more, because the hedges' own load lengthens the queues.

**Step 2 — Compute the gain.** A read is now slow only if both replicas are. The
p99 falls from 254 ms to 40.4 ms, inside the goal. The p99.9 falls from 597 ms
to 107 ms but stays high, because 0.17% of reads hit a slow episode on both
replicas. That is about 4% × 4%, more than the 0.1% that the p99.9 leaves out.

```chart
type: bar
title: Read latency at the tail
subtitle: 100,000 simulated reads. Hedge after 25 ms, the p95
unit: ms
labels: ["No hedge", "Hedge at the p95", "Hedge, slowness shared"]
series:
  - name: p99
    values: [254.3, 40.4, 254.7]
  - name: p99.9
    values: [597, 107, 597]
source: Simulation, `scripts/experiments/request-hedging.ts`.
```

_Figure: The same hedge and the same 5% of extra reads give a sixfold cut when
replicas are slow independently. They give nothing when the replicas share the
cause._

**Step 3 — Check the conditions.** Suppose both replicas shared the slow
episodes, for example behind one overloaded switch. Then the p99 would stay at
254.7 ms. And if the store cannot cancel a read in flight, each hedge is a full
read. The 5.3% already assumes that.

**Step 4 — Survive a brownout.** Suppose every read's service time triples. At
the same arrival rate, the replicas are 90% busy, and 98.6% of reads pass the
fixed 25 ms delay. Unchecked, hedges would ask for 178.8% of capacity. A budget
that allows hedges on at most 10% of reads holds it to 99.0%, which is saturated
but bounded. The dependency's own
[load shedding](./rate-limiting.md#load-shedding) does the rest.

**The result.** A hedge at the p95 takes the p99 from 254 ms to 40.4 ms for
about 5% more reads. A budget keeps it from doubling load in a brownout. It does
nothing for slowness both replicas share, and nothing for writes that are not
idempotent.

## In an interview

**Bring it up when** a read-heavy path has a long tail and replicas to spare.
Examples are a key-value lookup, a search shard, or a fan-out page. Bring it up
too when someone proposes a short timeout and a retry for latency.

**Say it in one breath:** "These reads are idempotent, and the replicas are slow
for unrelated reasons, so I'd hedge. If a read hasn't answered by the p95, send
it to a second replica and take the first answer. That's about 5% more reads for
a much shorter p99. A budget stops hedges from doubling load in a brownout."

**Then name the cost you are accepting:** you add load, and you duplicate work
when cancellation does not reach the server. Hedging also does not help when the
slowness is shared.

**Expect these follow-ups:**

- How do you pick the delay, and what happens when latency shifts?
- What if the request is a write?
- What happens to hedges when the backend is overloaded?
- How does this differ from a retry? From sending every request twice?

## Self-check

<details>
<summary>Why does a hedge sent at the p99 leave the p99 unchanged?</summary>

The request at the p99 already waited p99 milliseconds when the hedge starts, so
its finish time cannot be earlier than that. A hedge at the p99 helps only the
requests beyond it, such as the p99.9 and the maximum.

</details>

<details>
<summary>A service's slow reads are slow because the requested rows are large. Will hedging help?</summary>

No. The cause is the request, not the replica, so the second replica is just as
slow, and the hedge only adds load. Hedging needs slowness that is independent
across replicas, such as a pause or a queue on one machine.

</details>

<details>
<summary>gRPC throttles hedges with a token bucket. Why might it fail to stop hedges during a brownout?</summary>

Only failed calls with a retryable or non-fatal status, or pushback, take its
tokens. In a brownout the calls are slow but succeed, so successes keep the
bucket full while most calls pass the hedge delay. A cap on hedges as a share of
requests does stop them.

</details>

<details>
<summary>What does a tied request add over a hedged one, and what does it need?</summary>

It enqueues the copies at two servers at once, and the server that starts first
cancels the other's queued copy. Servers do little work twice, so copies can go
out much earlier. It needs servers that can message each other and act on the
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
