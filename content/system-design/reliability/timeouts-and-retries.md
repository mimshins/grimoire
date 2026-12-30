---
title: Timeouts, Retries, and Jitter
summary:
  How a caller bounds its wait on a remote call and tries again. The goal is to
  keep a dependency's brief failure from becoming a flood that keeps it down.
type: concept
status: reviewed
tags: [fault-tolerance, availability, latency, idempotency, distributed-systems]
last-verified: 2026-12-30
aliases: [retries, backoff, exponential backoff with jitter]
terms:
  Timeout: "#timeouts"
  Deadline propagation: "#deadline-propagation"
  Exponential backoff: "#exponential-backoff"
  Jitter: "#jitter"
  Retry budget: "#retry-budgets"
  Retry amplification: "#retry-amplification"
requires:
  - ../core-concepts/api-design.md
---

# Timeouts, Retries, and Jitter

## TL;DR

- Every remote call gets a **timeout**, taken from the dependency's measured
  latency. One **deadline** also passes down the call chain, so that no hop
  outlives its caller.
- Retry only failures that may pass on a second try, and only operations that
  are safe to repeat.
- Wait longer after each failure (**exponential backoff**) and randomize the
  wait (**jitter**), or clients that failed together come back together.
- Cap retries per request and retry at one layer. Also hold retries to a small
  share of traffic with a **retry budget**, or they turn a brownout into an
  outage.

## Why it matters

A caller that waits holds a thread, a connection, memory, or a port. If enough
callers wait long enough, that resource runs out[^builders-library]. The SRE
book works through the cost. A frontend has 1,000 worker threads and serves
1,000 requests a second at 100 ms each, so 100 threads are busy. Then 5% of
requests start to hang. With a 100-second deadline, those 50 requests a second
would need 5,000 threads. The frontend can then complete only about 19.6% of its
requests, so a fault in 5% of traffic becomes an 80.4% error
rate[^sre-cascading]. With a 1-second deadline, the same hung requests would
hold only 50 × 1 = 50 of the 1,000 threads.

Retries are the other half. Most failures are partial or brief, so a second try
often succeeds[^builders-library]. But when the failure _is_ overload, retries
add load at the worst moment. They can hold the load high after the original
cause is gone[^builders-library].

## How it works

### Timeouts

A _timeout_ is the longest a caller will wait for a call to
finish[^builders-library]. Amazon's best practice is to set one on every remote
call, and generally on calls between processes on the same host. It covers both
the connection and the request[^builders-library]. Three kinds are worth keeping
apart:

- **Connect timeout** — how long to wait for a connection.
- **Request** (or read) **timeout** — how long to wait for the response.
- **Overall deadline** — when the whole operation, retries included, must end.
  gRPC's deadline spans every attempt of a call[^grpc-retry].

A timeout is a duration and a _deadline_ is a point in time. If you add the
timeout to the current time, one turns into the other[^grpc-deadlines]. Defaults
are not safe: gRPC sets no deadline unless the caller does, so a call can wait
effectively forever[^grpc-deadlines].

### Choosing a timeout

If the timeout is too long, resources stay held while the caller waits. If it is
too short, healthy requests fail and callers retry them. Then a small backend
slowdown can push every request into retries[^builders-library].

So derive the value. Choose the rate of false timeouts you accept, say 0.1%.
Then set the timeout at the matching percentile of the dependency's latency,
which is p99.9. At 1,000 calls a second, that choice gives up on about one
healthy call each second. Add room for callers across the internet. Add padding
too when p99.9 sits close to p50, because a small shift would then time out many
requests[^builders-library].

### Deadline propagation

If each hop chooses its own timeout, an inner hop can work on after its caller
is gone. _Deadline propagation_ sets one deadline at the top and hands each call
below it the time that remains. Suppose A gives itself 30 s and works 7 s before
it calls B, so B gets 23 s. If B works 4 s before it calls C, C gets 19
s[^sre-cascading].

```mermaid
sequenceDiagram
    accTitle: A deadline passed down a call chain
    accDescr: The edge sets a 2-second deadline. Each service subtracts the time it has spent and passes on what remains. When the time is gone, every hop stops together.
    participant E as Edge
    participant O as Orders
    participant I as Inventory
    participant D as Database
    E->>O: get order, 2000 ms left
    Note over O: 300 ms of its own work
    O->>I: reserve stock, 1700 ms left
    Note over I: 200 ms in a queue
    I->>D: query, 1500 ms left
    Note over D: slow, no answer in time
    I-->>O: deadline exceeded
    O-->>E: deadline exceeded
    Note over D: query cancelled
```

_Figure: Each hop receives only the time that is left. So every hop gives up at
the same moment instead of working for a caller that is gone._

The query starts 500 ms after the edge's call, so it gets 1,500 ms. If Inventory
used a fixed 2,000 ms instead, the query could run until 2,500 ms. For the last
500 ms, the database would work on an answer that nobody can receive.

gRPC propagates deadlines by default in Java and Go, and on request in C++. It
sends them as a remaining time, so the servers' clocks need not agree. gRPC
cancels the call when the deadline passes, but the application must stop the
handler's work itself[^grpc-deadlines]. Work that finishes after the client gave
up earns nothing[^sre-cascading].

### Which failures to retry

**Could a second attempt succeed?** HTTP separates client errors from server
errors. A client error usually fails again if you resend the request unchanged,
while a server error may not. Eventual consistency blurs that line,
though[^builders-library]. `503` (temporary overload) and `429` (too many
requests) both say "later". They may carry `Retry-After`, which says how long to
wait[^rfc9110][^rfc6585], and that beats any computed backoff.
[Rate limiting](./rate-limiting.md#telling-the-client) explains why servers send
`429`. For a status-by-status reading, see
[API Design](../core-concepts/api-design.md#errors-and-rate-limits).

**Is it safe to do twice?** A timeout does not mean the side effect did not
happen[^builders-library]. A shop asks for a charge of €80. The payment service
makes the charge, and then its reply is lost. The shop sees only a timeout, the
same as if the request had never arrived. If it sends the charge again, and the
payment service takes it for a new one, the customer pays €160.

HTTP lets a client repeat idempotent methods such as `PUT` after a lost
response. It also says that a client should not automatically retry a
non-idempotent one. The exceptions are when it knows that the effect is
idempotent, or that the first request was never applied[^rfc9110]. For a `POST`
that charges something, the answer is an
[idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys).

### Exponential backoff

A client that retries at once sends at full rate into a server that is already
failing. _Exponential backoff_ multiplies the wait after each failure, and a cap
stops the wait from growing without bound[^builders-library]:

```text
wait(n) = min(cap, base × 2ⁿ)      n = 0 before the first retry
```

With a 100 ms base the waits are 100, 200, 400 ms, and so on. Once the wait hits
the cap, every client retries at the capped rate, so backoff needs a retry limit
as well[^builders-library]. Backoff alone also does not break up a crowd. In
Marc Brooker's simulation of clients contending for one record, it still sent
calls in clusters, with quiet gaps between them[^brooker-jitter].

### Jitter

_Jitter_ randomizes the wait, so clients that failed at the same moment spread
out instead of returning together[^builders-library]. Brooker's post compares
three forms[^brooker-jitter]. The block below writes them as the simulator
published with the post does[^backoff-sim].

```text
exp           = min(cap, base × 2ⁿ)
full jitter   = random(0, exp)
equal jitter  = exp / 2 + random(0, exp / 2)
decorrelated  = min(cap, random(base, previous wait × 3))
```

With 100 contending clients, jitter cut the calls by more than half. Full jitter
did the least work, decorrelated finished slightly sooner, and equal jitter took
much longer[^brooker-jitter].

With a 100 ms base and a high cap, the third wait has `exp` = 400 ms. Full
jitter picks from 0 to 400 ms, and equal jitter from 200 to 400 ms. Decorrelated
jitter looks at the previous wait instead. If that was 150 ms, it picks from 100
to 450 ms.

The figure models an outage with 20 clients, whose requests all fail when a
server goes down at second 0. Once the server is back, it serves five requests a
second and rejects the rest. The model rounds each wait up to whole seconds.

```figure
name: retry-storm
alt:
  Requests reaching a server each second for 40 seconds after an outage, against
  a capacity of five a second. Without jitter, retries arrive in spikes of up to
  twenty. With full jitter, they spread out near the capacity line.
strategy: exponential
retries: 4
outage: 8
guide:
  - "**Each column** is one second: how many requests reached the server then."
  - "**Solid blocks** were served. **Outlined blocks** failed: the server was
    down, or had already served five that second. **The line** is capacity, and
    **the shaded band** is the outage."
  - "**Backoff** is the wait after a failure. It is one second, a fixed four, or
    a doubling 2, 4, then 8 seconds. It can also be a random wait up to that
    doubling value."
  - "Try exponential, then exponential + full jitter, and watch the spikes of
    twenty flatten into columns at the capacity line."
```

_Figure: Without jitter, clients that failed together retry together, and the
recovering server rejects most of each spike. Jitter spreads the same clients
across the seconds._

With an 8 s outage and 4 retries, the model
(`scripts/experiments/timeouts-and-retries.ts`) ends four ways:

- With no backoff, the clients spend every retry in the first 5 s, and all 20
  fail.
- A fixed 4 s wait brings all 20 back at 8 s, and 15 succeed.
- Exponential backoff brings them back together at 14 s and 22 s, and 10
  succeed.
- Full jitter never sends more than 5 in a second after recovery, and all 20
  succeed by 15 s.

The fixed wait beats exponential backoff here. Without jitter, each joint return
gets five clients served, however long the gap before it was. The fixed wait
fits three returns after the recovery, and exponential backoff fits only two.

### Retry budgets

Backoff spaces retries out without limiting them, so you need two caps. **Per
request**, cap the attempts. Google allows up to three before the failure goes
back to the caller[^sre-overload]. gRPC's `maxAttempts` counts the original
call, and by default gRPC treats values above 5 as 5[^grpc-retry].

**Per client**, keep a _retry budget_, so that retries can be only a small share
of what the client sends. Google retries only while retries are under 10% of a
client's requests. Suppose that the server rejects most requests. A limit of
three attempts per request alone then lets load grow to just under three times.
The budget holds it to about 1.1 times[^sre-overload].

gRPC builds this as a token bucket per server name. Each call that fails with a
retryable status takes a token, and each success returns `tokenRatio` tokens.
Retries stop while the bucket is at or below half full[^grpc-retry].

### Retry amplification

When every layer retries, the layers multiply. Suppose that each of _n_ layers
makes _a_ attempts, which is one plus its retries. The bottom then sees _aⁿ_
attempts per request at the top. That is _retry amplification_.

Amazon's example is a five-deep stack with three tries per layer, which puts 243
times the load on a failing database[^builders-library]. Google's example is
three layers of 4 attempts, which makes 64 per user action[^sre-cascading]. The
fix is to retry at one point in the stack[^builders-library] and have every
other layer pass the failure up. Some gateways retry by default, and
[API Gateway](../core-technologies/api-gateway.md#limits-and-failure-modes)
counts the cost.

## Trade-offs

- **Retries trade server work for availability:** cheap when failures are rare,
  harmful when they come from overload[^builders-library].
- **Retry or stop calling.** A [circuit breaker](./circuit-breaker.md) stops
  calls past an error threshold. Amazon finds that breakers can be hard to test
  and can add time to recovery, and limits retries with a local token bucket
  instead[^builders-library].
- **Wait or ask twice.** [Request hedging](./request-hedging.md#hedged-requests)
  sends a second copy after a short delay instead of waiting for a timeout. It
  targets [tail latency](./tail-latency.md), not failure.

## Failure modes

- **A retry storm turns a brownout into an outage.** Calls time out, every
  caller retries, and the added load keeps the dependency down after the first
  cause is gone[^builders-library]. You can spot it when requests to the
  dependency rise while user traffic is flat.
- **A timeout longer than the caller's.** A gives B 10 s, but B calls C with a
  fixed 20 s. So C works on a request that A abandoned long ago[^sre-cascading].
- **Retrying a non-idempotent write.** A timed-out charge may have gone through,
  and the retry charges again.
- **Synchronized retries.** Without jitter, clients that failed together compute
  the same waits and return as one spike.
- **A timeout shorter than the normal tail.** It fails healthy requests, and
  retries add their load. In one Amazon system a timeout of about 20 ms fired
  after deployments, because the timer included the setup of a new secure
  connection[^builders-library].

## In practice

- **gRPC** jitters each backoff by ±20%. A server can also push back with
  `grpc-retry-pushback-ms` metadata, which tells the client to retry after a
  delay, or not at all[^grpc-retry].
- **AWS SDKs** describe a standard mode with these defaults:
  - 3 attempts, or 4 for DynamoDB
  - a full-jitter wait of `random(0, 1) × min(20 s, base × 2^retry)`, with a 50
    ms base for transient errors (25 ms for DynamoDB) and 1 s for throttling
  - a token-bucket retry quota that never delays a first attempt

  The reference marks this as the 2026 behavior, opt-in for now[^aws-sdk-retry].

## Worked example

**The situation.** A checkout service calls a payment service to place a hold on
a card. These are givens of the exercise, not measurements of a real system:

- The app gives a checkout 3,000 ms. Checkout spends up to 300 ms before the
  payment call and needs 200 ms after it.
- Payment latency over the last week: p50 60 ms, p99 250 ms, p99.9 600 ms.
- Peak traffic is 1,000 checkouts a second.
- Today the app retries twice, the gateway once, and checkout twice, without
  jitter.

**Step 1 — Choose the per-attempt timeout.** Accept 0.1% false timeouts, which
means p99.9, or 600 ms. It is far from p50, so add only 100 ms for drift, for a
total of 700 ms.

**Step 2 — Fit the attempts inside the deadline.** Payments gets what is left:
3,000 − 300 − 200 = 2,500 ms. With full jitter on a 100 ms base, the waits
before the two retries are at most 100 and 200 ms. Three attempts take at most
700 + 100 + 700 + 200 + 700 = 2,400 ms, which fits. Each attempt's timeout is
the smaller of 700 ms and the time left.

**Step 3 — Decide what to retry.** Retry connection failures, timeouts, `503`,
and `429` when its `Retry-After` fits in the time left. Do not retry a decline
or a malformed request, because the answer will not change. A hold is a write,
so checkout creates one idempotency key per checkout and sends it with every
attempt.

**Step 4 — Retry at one layer.** In an outage, today's policy makes 3 × 2 × 3 =
18 attempts per tap. Checkout holds the key and the deadline, so it keeps its
two retries. The gateway and the app retry none.

**Step 5 — Add a budget.** Two retries still triple the load in an outage, so
checkout keeps a 10% retry budget.

```chart
type: bar
title: Requests a second reaching the payment service
subtitle:
  1,000 checkouts a second. In a brownout, 30% of attempts fail, independently.
  In an outage, every attempt fails.
labels:
  - "No retries"
  - "Checkout 2"
  - "App 2, gateway 1, checkout 2"
  - "Checkout 2, 10% budget"
series:
  - name: Brownout
    values: [1000, 1390, 1429, 1100]
  - name: Outage
    values: [1000, 3000, 18000, 1100]
source: Arithmetic, `scripts/experiments/timeouts-and-retries.ts`.
```

_Figure: In a brownout, retries cost about 40% extra wherever they sit. In an
outage, retries at every layer multiply to eighteen times the traffic, and only
the budget holds load near normal in both._

**The result.** The new policy has these parts:

- a 700 ms timeout inside a 2,500 ms deadline
- two jittered retries, in checkout only
- an idempotency key
- a 10% budget

It keeps payment traffic at or under 1,100 requests a second, against 18,000
before. Two problems remain. A long outage still fails every checkout, after a
wait of up to 2.4 s. Failing fast is a
[circuit breaker](./circuit-breaker.md#when-the-breaker-is-open) question.
Payments must also still protect itself with [rate limiting](./rate-limiting.md)
from callers that ignore these rules.

## In an interview

**Bring it up when** one service calls another synchronously, especially in a
chain, or when asked what happens if a dependency is slow or down.

**Say it in one breath:** "Every call gets a timeout from the dependency's
p99.9, and the edge sets one deadline that each hop passes down. Only idempotent
calls retry, at one layer, with capped exponential backoff and full jitter,
under a retry budget of about ten percent."

**Then name the cost you are accepting:** retries add load and latency. A tight
timeout also fails some healthy requests, and every retried write needs an
idempotency key.

**Expect these follow-ups:**

- How did you pick that timeout value?
- The dependency is down for a minute. What happens when it comes back?
- Which layer retries, and why only one?

## Self-check

<details>
<summary>A gives B a 10-second deadline. B calls C with a fixed 20-second timeout. What goes wrong?</summary>

C can still be working, and B still holding a thread, after A gives up, and all
of that work is wasted. B should pass C what is left of A's deadline.

</details>

<details>
<summary>Why does exponential backoff without jitter not stop a retry storm?</summary>

Clients that failed together compute the same waits and come back together.
Backoff moves the spikes farther apart but does not flatten them. Jitter gives
each client a different wait.

</details>

<details>
<summary>Four layers each make three attempts and the database is down. How many attempts reach it per user request?</summary>

3⁴ = 81. Retry at one layer, usually the one that holds the idempotency key and
the deadline, and let the others pass the failure up at once.

</details>

<details>
<summary>gRPC throttling uses a token ratio of 0.1. Roughly what sustained failure rate turns retries off?</summary>

About one call in eleven. A failure removes a token and a success returns a
tenth of one, so the bucket holds steady at ten successes per failure. If calls
fail more often than that for long enough, the bucket drains to half, where
retries stop.

</details>

## Related

- [Circuit Breaker](./circuit-breaker.md) — stop calling instead of retrying.
- [Rate Limiting and Load Shedding](./rate-limiting.md) — the sender of `429`.
- [Thundering Herd](./thundering-herd.md) — synchronized crowds beyond retries.
- [Tail Latency](./tail-latency.md) — why the p99.9 that sets a timeout matters.
- [Request Hedging](./request-hedging.md) — a second copy instead of a timeout.
- [API Design](../core-concepts/api-design.md#retries-and-idempotency-keys) —
  idempotency keys make a write safe to retry.
- [API Gateway](../core-technologies/api-gateway.md) — gateway retry defaults.
- [Message Queues and Streams](../core-concepts/message-queues.md#delivery-guarantees)
  — retrying work outside the request.
- [Should Services Call Each Other or Publish Events?](../interview-problems/service-to-service-calls.md)
  — deadlines and idempotency keys along a chain of calls that charges a card.

## Sources

[^builders-library]:
    Brooker, Marc. "Timeouts, retries, and backoff with jitter." Amazon
    Builders' Library, 2019.
    <https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter>

[^brooker-jitter]:
    Brooker, Marc. "Exponential Backoff and Jitter." AWS Architecture
    Blog, 2015.
    <https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/>

[^backoff-sim]:
    Amazon Web Services. "aws-arch-backoff-simulator" (`backoff_simulator.py`),
    the simulator for the post above. GitHub, 2015.
    <https://github.com/aws-samples/aws-arch-backoff-simulator>

[^grpc-deadlines]:
    gRPC Authors. "Deadlines." gRPC documentation, 2025.
    <https://grpc.io/docs/guides/deadlines/>

[^grpc-retry]:
    Eisen, Noah; Gribkoff, Eric. "gRPC Retry Design" (proposal A6). gRPC
    proposals, last updated 2024.
    <https://github.com/grpc/proposal/blob/master/A6-client-retries.md>

[^sre-overload]:
    Forero Cuervo, Alejandro. "Handling Overload." In Beyer et al., _Site
    Reliability Engineering_, chapter 21. O'Reilly, 2016.
    <https://sre.google/sre-book/handling-overload/>

[^sre-cascading]:
    Ulrich, Mike. "Addressing Cascading Failures." In Beyer et al., _Site
    Reliability Engineering_, chapter 22. O'Reilly, 2016.
    <https://sre.google/sre-book/addressing-cascading-failures/>

[^rfc9110]:
    Fielding, Nottingham, Reschke. "HTTP Semantics." RFC 9110, IETF, 2022.
    Sections 9.2.2, 10.2.3, and 15.6.4. <https://www.rfc-editor.org/rfc/rfc9110>

[^rfc6585]:
    Nottingham, Fielding. "Additional HTTP Status Codes." RFC 6585, IETF, 2012.
    Section 4. <https://www.rfc-editor.org/rfc/rfc6585>

[^aws-sdk-retry]:
    Amazon Web Services. "Retry behavior." AWS SDKs and Tools Reference
    Guide, 2026.
    <https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html>
