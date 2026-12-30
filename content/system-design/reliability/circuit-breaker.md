---
title: Circuit Breaker
summary:
  A guard around calls to a dependency that stops making them once enough fail.
  Callers then fail fast instead of waiting on timeouts while the dependency is
  down.
type: concept
status: reviewed
tags: [availability, fault-tolerance, distributed-systems]
last-verified: 2026-12-30
aliases: [circuit breaker pattern, circuit breaking]
terms:
  Cascading failure: "#why-it-matters"
  Half-open state: "#half-open-and-probes"
  Fallback: "#when-the-breaker-is-open"
  Outlier detection: "#in-the-client-or-in-a-proxy"
  Client-side throttling: "#adaptive-throttling"
---

# Circuit Breaker

## TL;DR

- A circuit breaker wraps calls to one dependency and counts how they end. Once
  enough fail, it **opens**: calls fail at once, without touching the network.
- After a fixed time it goes **half-open** and lets a few probe calls through.
  If they succeed, it closes. If not, it opens again.
- It turns a slow failure into a fast one, so a dead dependency stops holding
  the caller's threads and connections. Held resources are how most cascading
  failures start.
- It costs tuning, and a decision for every call site about what to return when
  the breaker is open. If you set it badly, it trips on the caller's own errors
  or flaps.
- Reach for it on every remote call whose failure the caller can survive, or at
  least report quickly.

## Why it matters

A remote call can fail in two ways: quickly, with an error, or slowly, by not
answering until a [timeout](./timeouts-and-retries.md#timeouts) fires. The slow
way is worse. Each waiting call holds a thread, a connection, and memory in the
caller. A checkout service with 200 threads gets 250 requests a second, and each
one asks a recommendations service first. When that service hangs, each request
holds its thread for a 1 s timeout. The threads run out in less than a second,
and checkouts fail, although the payments service that they call next is
healthy.

Martin Fowler describes the result: many callers waiting on an unresponsive
supplier run out of critical resources, and the failure cascades across
systems[^fowler]. Requests that never needed the dependency fail too, for want
of a free thread.

That is a _cascading failure_: a failure that grows through positive feedback,
where one part failing makes the others more likely to fail[^sre-cascading]. The
hung dependency takes down its caller, whose own callers now wait on it.

The circuit breaker is the standard defense, and Fowler credits Michael Nygard's
book _Release It!_ with making it popular[^fowler]. Its job is narrow: notice
that a dependency is failing, and stop waiting on it.

## How it works

### Three states

A breaker sits between the caller and the dependency and is always in one of
three states[^fowler][^resilience4j]:

- **Closed.** Calls go through. The breaker records whether each one succeeded.
- **Open.** The breaker rejects calls at once with an error, and it sends
  nothing.
- **Half-open.** After the open duration, a limited number of trial calls go
  through. Their outcome decides the next state.

```mermaid
stateDiagram-v2
    accTitle: The states of a circuit breaker
    accDescr: A closed breaker opens when failures cross the threshold. After the open duration it becomes half-open and sends probes. Probes that succeed close it. Probes that fail open it again.
    [*] --> Closed
    Closed --> Open: failures cross the threshold
    Open --> HalfOpen: open duration ends
    HalfOpen --> Closed: probes succeed
    HalfOpen --> Open: probes fail
```

_Figure: The breaker never closes on a timer alone. The timer only lets it test
the dependency with real calls, and their outcome closes it._

### The trip condition

The simplest trip condition counts **consecutive failures**: Fowler's example
breaker opens after five, and any success resets the count[^fowler]. Envoy's
outlier detection uses the same idea per host, by default after five consecutive
5xx responses[^envoy-outlier-config].

One success among many failures resets a consecutive count. A dependency that
fails four calls, answers one, and repeats this fails 80% of its calls. The
count reaches four and starts again, so a breaker set to five never opens. The
common alternative is a **failure rate over a sliding window**. Resilience4j
records the outcomes of the last _N_ calls (a count-based window) or of the last
_N_ seconds (a time-based one). It opens when the failure rate reaches a
threshold, which is 50% by default[^resilience4j].

A rate needs a sample. Resilience4j computes no rate until it records a
**minimum number of calls**. For example, with a minimum of 10, nine failures
out of nine do not trip it[^resilience4j]. Without a minimum, two failures in
the first three calls after a restart would open the breaker on noise.

### What counts as a failure

Count the results that say the dependency is unwell. These are **timeouts,
refused connections, and resets**, where it did not answer, and **5xx
responses**, where it answered that it failed. Do **not** count 4xx. A 400 or a
404 says that the caller's request was bad, or asked for nothing that exists.
The dependency is working, and an open breaker would block every good request
too. Fowler draws the same line: some errors are normal failures for the calling
logic, and should not trip the circuit[^fowler].

Defaults differ. Envoy's consecutive-5xx detection counts 5xx responses and
local errors such as timeouts and resets[^envoy-outlier]. Resilience4j counts
**every exception**, unless you give it lists of recorded and ignored
exceptions[^resilience4j]. Resilience4j can also open on **slow calls**, when
the share of calls slower than a set duration crosses its own threshold. That
way it backs off before the dependency stops answering at all[^resilience4j].

### Half-open and probes

An open breaker waits for its **open duration**, which is 60 s by default in
Resilience4j, and then becomes half-open[^resilience4j]. In the _half-open
state_, a fixed number of calls go through as **probes** (10 by default), and
the breaker still rejects further calls. If the probes' failure rate is below
the threshold, the breaker closes. Otherwise it opens again[^resilience4j].
Probes are real requests, so the breaker learns whether the dependency serves
the caller's traffic, not whether some
[health endpoint](../operations/health-checks.md#the-healthz-livez-and-readyz-endpoints)
answers.

```figure
name: breaker-timeline
alt:
  32 requests, one per tick, to a dependency down from tick 6 to 19. Three time
  out before the breaker opens, and the rest fail fast. Probes at ticks 13, 18,
  and 23 test the dependency, and the breaker closes at 23. Five requests wait
  on a timeout, against fourteen without a breaker.
guide:
  - "**The dependency row** shows a block on every tick the dependency is down."
  - "**In the calls row**, a tall block is a request that waited for its
    timeout, which is the expensive outcome. A short filled square succeeded. A
    hollow square failed fast, because the open breaker rejected it."
  - "**A square in the probe row** marks a probe sent in half-open. **The
    breaker trace** sits at the level of its state."
  - "**The tally** counts seconds spent waiting on timeouts, at 1 s each, with
    the breaker and without."
  - "Try a 25% threshold, a 4-call window, and a 2-tick outage: the breaker
    opens on a blip. Then set the open duration to 8 and watch recovery come
    late."
```

_Figure: The breaker cannot avoid the timeouts that trip it, or one per failed
probe. Everything between is cheap, and the open duration decides how late it
notices recovery._

The requests at ticks 6, 7, and 8 time out, which is half of the six-call
window, so the breaker opens. The probes at 13 and 18 also time out. The
dependency is back at tick 20, but the breaker still rejects the requests at 20,
21, and 22. Those three rejections are the price of nine timeouts avoided.

### When the breaker is open

An open breaker returns an error at once. The design decision is what the caller
does with that error, and this is the _fallback_:

- **Fail fast.** Return the error up the stack when you can do nothing useful
  without the dependency. Charging a card is an example.
- **Serve something cached or default.** Fowler's example is stale data that is
  good enough to display[^fowler].
- **Defer the work.** Fowler's other example:
  [queue](../core-concepts/message-queues.md) a card authorization to process
  later[^fowler].
- **Degrade the feature.** Render the page without the panel that needed the
  dependency. Google's SRE book calls this serving lower-quality, cheaper
  results[^sre-cascading].

### One breaker per what

A breaker's scope decides what one failure can block. **Per dependency** is the
usual default. **Per endpoint** splits it further, so a broken search endpoint
does not block a healthy profile endpoint. **Per host** is finer still. Envoy's
outlier detection tracks each upstream host and removes only the failing ones
from
[load balancing](../networking-and-security/load-balancing.md#health-and-membership)[^envoy-outlier].
Finer scopes isolate better, but each breaker sees less traffic, so it takes
longer to reach its minimum number of calls.

### In the client or in a proxy

A breaker can live in the caller's code, as a library, or in a
[sidecar](../operations/sidecar.md) or proxy beside it.

- **A library** such as Resilience4j wraps a function call. So it can tell
  business errors from failures, and it can run any fallback that the code can
  express[^resilience4j]. But every service, in every language, has to adopt it.
- **A proxy** such as Envoy enforces limits at the network level, without each
  application configuring and coding them[^envoy-cb]. It sees only connections
  and status codes, so its fallback is an error response.

Envoy has two mechanisms with breaker-like names. **Circuit breaking** caps
connections, pending requests, and retries per upstream cluster, with 1,024
connections by default. It is a concurrency limit, and the
[API gateway](../core-technologies/api-gateway.md#limits-and-failure-modes)
entry covers it[^envoy-cb]. **_Outlier detection_** is the one close to the
state machine. It ejects a failing host for a while and returns it
automatically, without half-open probes. It is a form of passive
[health checking](../operations/health-checks.md#trade-offs)[^envoy-outlier]. To
tell them apart, ask what each one counts. Circuit breaking counts what is open
or pending now, and outlier detection counts how past calls ended.

## Trade-offs

A breaker buys fast failure and relief for the dependency. You pay for it in
three places:

- **Lost requests during recovery.** While open, the breaker rejects calls that
  would have succeeded. A longer open duration shields a struggling dependency
  longer and notices its recovery later.
- **Tuning per dependency.** Threshold, window, minimum, and open duration
  depend on traffic and the normal error rate. A low-traffic dependency may
  never reach a minimum of 100 calls in a useful window.
- **A fallback to build and test** for every call site — a path that rarely runs
  in production.

That price buys the most where waiting calls could use up the caller's threads.
A dependency that you call a few times an hour fills the window too slowly, so
there the timeout does the protecting.

It works beside its neighbors rather than replacing them.
[Timeouts and retries](./timeouts-and-retries.md) decide how long one call waits
and whether it tries again, while the breaker decides whether to call at all. A
[bulkhead](./bulkhead.md#one-pool-per-dependency) caps how many calls to one
dependency run at once, protecting the caller in the seconds _before_ the
breaker trips. [Load shedding](./rate-limiting.md#load-shedding) and
[back-pressure](./backpressure.md) protect the dependency from the server's
side.

### Adaptive throttling

A breaker is binary: it sends everything or almost nothing. Google's SRE book
describes a smoother alternative, _client-side throttling_ by adaptive
throttling[^sre-overload]. Each client tracks two counts over the last two
minutes: the requests that it attempted, and the ones that the backend accepted.
It then rejects new requests locally with probability
`max(0, (requests − K × accepts) / (requests + 1))`. Set the multiplier _K_
to 2. A client with 100 requests and 90 accepts gets a negative number, so it
rejects nothing. With 20 accepts it gets (100 − 40) ÷ 101, so it rejects about
59%. At this _K_, the book reports that even under heavy overload, backends
reject about one request for each one that they process[^sre-overload]. There is
no open state to wait out, because the share sent rises as soon as accepts do.

## Failure modes

- **Tripping on the caller's own bad requests.** A deploy of the caller sends
  malformed requests, and the dependency answers 400. A breaker that counts
  every exception, which is Resilience4j's default, then opens and blocks the
  good requests too[^resilience4j]. Record only timeouts, connection errors, and
  5xx.
- **Flapping.** The threshold sits near the normal error rate, or the window is
  small, so the breaker opens and closes every few seconds. Use a minimum number
  of calls and several probes. Envoy lengthens repeated ejections to the base
  time times the number of ejections in a row, up to a cap[^envoy-outlier].
- **One shared breaker, one bad endpoint.** One slow endpoint fills the window
  with failures and opens the breaker for every endpoint. Split the breaker
  where endpoints fail independently.
- **Synchronized probes.** Every instance sees the same outage, so every breaker
  trips in the same second, probes at the same moment, and closes together. That
  returns the whole fleet's traffic at once, which is a
  [thundering herd](./thundering-herd.md#synchronized-clients). Envoy offers
  jitter on ejection times for exactly this reason[^envoy-outlier-config].
- **A fallback that overloads another service.** "Call B when A is down" sends B
  traffic that it never sees normally. The SRE book's warning applies: the code
  path that you never use is the one that often does not work, so exercise it
  regularly[^sre-cascading].
- **Hiding the outage.** Fast failures are cheap and quiet: the dependency sees
  no traffic, latency looks normal, and a good fallback hides the gap from
  users. Log every state change and [alert](../operations/observability.md) when
  a breaker trips[^fowler].

## In practice

- **Resilience4j** defaults to a count window of 100 calls and a minimum of 100.
  It also adds a forced-open state that rejects every call until you reset the
  breaker or change its state[^resilience4j].
- **Envoy outlier detection** ejects a host after 5 consecutive 5xx by default.
  The ejection lasts 30 s times the host's number of ejections in a row, capped
  at 300 s. It ejects at most 10% of a cluster's hosts[^envoy-outlier-config].
  That cap means that it routes around bad hosts, but it does not stop traffic
  to a dependency that is down everywhere.

## Worked example

**The situation.** A checkout service runs on 10 instances. Each receives 250
requests a second and has 200 worker threads. Every checkout calls a
recommendations service (normally 20 ms, 99.9% of answers within 80 ms) and then
a payments service (normally 100 ms). Recommendations is optional, because the
page works without it. These are givens of the exercise, not a real system.
Recommendations is about to hang for five minutes.

**Step 1 — See the cascade.** Normally a request holds a thread for about 120
ms, so 250 × 0.12 = 30 threads are busy. With a 1 s timeout and recommendations
hanging, recommendation calls alone hold 250 threads, and payments needs 25
more. The pool of 200 runs out within the second, and checkout fails although
payments is healthy.

**Step 2 — Add a breaker, and see what it cannot do.** Use one breaker for
recommendations. Its settings are a window of the last 50 calls, a minimum of
50, a 50% threshold, 10 s open, and 5 probes. The breaker records a failure only
when its timeout fires. So the first failure lands at 1 s, and the breaker trips
at 1.096 s. By then 250 calls would be waiting, more than the pool has threads,
so the breaker alone does not save it.

**Step 3 — Shorten the timeout so the breaker can act.** Recommendations answers
within 80 ms almost always, so a 250 ms timeout leaves room. To choose that
value, see [timeouts](./timeouts-and-retries.md#choosing-a-timeout). Now the
worst moment holds 63 recommendation calls plus at most 25 payment calls. That
is 88 threads, inside the pool, and the breaker trips at 0.346 s.

| Five-minute outage, one instance | Peak calls waiting | Calls that waited for a timeout | Thread-seconds waiting |
| -------------------------------- | -----------------: | ------------------------------: | ---------------------: |
| 1 s timeout, no breaker          |                250 |                          75,000 |                 75,000 |
| 1 s timeout, breaker             |                250 |                             409 |                    409 |
| 250 ms timeout, no breaker       |                 63 |                          75,000 |                 18,750 |
| 250 ms timeout, breaker          |                 63 |                             232 |                     58 |

Numbers from `scripts/experiments/circuit-breaker.ts`, which simulates the
settings above at one call every 4 ms. It counts recommendation calls only, and
it does not stop at 200 threads.

**Step 4 — Decide the fallback.** Render the page without the recommendations
panel, or with a short list compiled into checkout. Do not choose "ask the
search service instead". Ten instances at 250 calls a second would send search
2,500 calls a second that it never sees normally.

**Step 5 — Check recovery.** The breaker opened 30 times during the outage and
sent 150 probes. Recommendations recovered at 300 s, and checkout's breaker
closed at 308.156 s. That delay of 8.2 s is the price of a 10 s open duration.
With Resilience4j's 60 s default, the breaker could close up to a minute after
recovery. All ten instances trip within the same 0.35 s, so they also probe and
close together. Add [jitter](./timeouts-and-retries.md#jitter) to the open
duration, so that the 2,500 calls a second return gradually.

**Step 6 — Make it visible.** Alert when the breaker opens, and count fast
failures as checkout errors. Otherwise, the outage shows as _fewer_ errors.

**The result.** A 250 ms timeout and a per-dependency breaker turn a five-minute
outage from 75,000 waiting calls into 232, with checkout working throughout. The
breaker does nothing for payments. With no fallback, a payments outage still
fails checkout. It fails quickly instead of slowly, but it fails.

## In an interview

**Bring it up when** a service calls another synchronously and the question is
what happens when that dependency slows down or dies.

**Say it in one breath:** "I'd put a circuit breaker per downstream dependency.
Once half the calls in a window fail, it opens, and we fail fast or serve a
fallback. After a while it lets a few probes through to see if it's back."

**Then name the cost:** a fallback per call site, tuning per dependency, and
rejected calls that would have succeeded while it waits to probe.

**Expect these follow-ups:**

- What counts as a failure? (Timeouts and 5xx, not 4xx.)
- What do you return when it is open, and which calls have no fallback?
- How does it interact with timeouts and retries? Which acts first?
- A hundred instances trip at once. What happens when they close?

## Self-check

<details>
<summary>The timeout is 2 s. Why can no breaker stop the first 2 s of pile-up?</summary>

The breaker records a call as failed only when its timeout fires. For the first
2 s after the dependency hangs, every call is still waiting, so the breaker has
seen no failure and stays closed. A shorter timeout or a bulkhead limits that
window, and the breaker helps only after it.

</details>

<details>
<summary>Why probe with real calls in half-open, instead of closing when a health endpoint answers?</summary>

A health endpoint can answer while real requests still fail, for example when
the database behind the service is broken. Real calls test the path that the
caller uses. A limited number of probes keeps a barely recovered dependency from
getting the full load at once.

</details>

<details>
<summary>How does adaptive client-side throttling differ from a breaker?</summary>

It has no open state. It keeps sending a share of requests and rejects the rest
locally, with a probability that grows as the backend accepts less. It recovers
as soon as the backend's accepts rise, with no open duration to wait out, but it
never stops traffic completely.

</details>

<details>
<summary>During an incident, a dependency's dashboard shows fewer errors than usual. How could a breaker cause that?</summary>

Its callers' breakers are open, so calls never reach it, and with no requests it
has no errors. The failure shows only on the callers' side, as fast failures.
That is why breaker state changes need logs and alerts of their own.

</details>

## Related

- [Timeouts, Retries, and Jitter](./timeouts-and-retries.md) — sets how fast the
  breaker notices.
- [Bulkhead](./bulkhead.md) — protects the caller before the breaker trips.
- [Rate Limiting and Load Shedding](./rate-limiting.md) — the server refusing
  work, instead of the client holding back.
- [Back-pressure](./backpressure.md) — slowing callers down, not cutting them
  off.
- [API Gateway](../core-technologies/api-gateway.md) — Envoy's circuit breaking
  in a request path.
- [Health Checks](../operations/health-checks.md) — the active kind, beside a
  breaker's passive detection.
- [Sidecar Pattern](../operations/sidecar.md) — the breaker in a proxy instead
  of the code.
- [Failover](../distributed-coordination/failover.md) — the other answer to a
  failed component: replace it instead of avoiding it.
- [Design a Notification System](../interview-problems/notification-system.md) —
  a breaker per delivery provider, which moves senders to a second one.

## Sources

[^fowler]:
    Fowler, Martin. "CircuitBreaker." martinfowler.com bliki, 2014.
    <https://martinfowler.com/bliki/CircuitBreaker.html>

[^resilience4j]:
    Resilience4j. "CircuitBreaker." Resilience4j documentation.
    <https://resilience4j.readme.io/docs/circuitbreaker>

[^envoy-outlier]:
    Envoy Project. "Outlier detection." Envoy 1.40.2 documentation, 2026.
    <https://www.envoyproxy.io/docs/envoy/v1.40.2/intro/arch_overview/upstream/outlier>

[^envoy-outlier-config]:
    Envoy Project. "Outlier detection (proto)." Envoy 1.40.2 API
    reference, 2026.
    <https://www.envoyproxy.io/docs/envoy/v1.40.2/api-v3/config/cluster/v3/outlier_detection.proto>

[^envoy-cb]:
    Envoy Project. "Circuit breaking." Envoy 1.40.2 documentation, 2026.
    <https://www.envoyproxy.io/docs/envoy/v1.40.2/intro/arch_overview/upstream/circuit_breaking>

[^sre-cascading]:
    Ulrich, Mike. "Addressing Cascading Failures." In Beyer, Jones, Petoff,
    Murphy (eds.), _Site Reliability Engineering_, O'Reilly, 2016.
    <https://sre.google/sre-book/addressing-cascading-failures/>

[^sre-overload]:
    Forero Cuervo, Alejandro. "Handling Overload." In Beyer, Jones, Petoff,
    Murphy (eds.), _Site Reliability Engineering_, O'Reilly, 2016.
    <https://sre.google/sre-book/handling-overload/>
