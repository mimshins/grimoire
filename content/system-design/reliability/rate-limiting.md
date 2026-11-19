---
title: Rate Limiting and Load Shedding
summary:
  Two ways a service refuses work on purpose — a rate limit holds each caller to
  its quota, and load shedding protects the server's own capacity under
  overload.
type: concept
status: draft
tags: [availability, fault-tolerance, api, distributed-systems]
last-verified: 2026-11-19
aliases: [throttling, rate limiter]
terms:
  Rate limit: "#rate-limits-and-quotas"
  Quota: "#rate-limits-and-quotas"
  Token bucket: "#token-bucket"
  Leaky bucket: "#leaky-bucket"
  Fixed window: "#fixed-window"
  Sliding window log: "#sliding-window-log"
  Sliding window counter: "#sliding-window-counter"
  Load shedding: "#load-shedding"
---

# Rate Limiting and Load Shedding

## TL;DR

- A **rate limit** holds one caller to its quota — for fairness, against abuse,
  and to bound cost. **Load shedding** watches the server instead: when it
  cannot finish everything in time, it turns away the work that matters least.
- A **token bucket** allows a steady rate plus a saved-up burst. A **fixed
  window** is the cheapest counter but lets twice the limit through across a
  boundary; **sliding windows** close that gap for memory or approximation.
- Across servers, a shared store counts exactly at a round trip per request;
  local counts synced now and then are fast but approximate.
- Shed early, cheaply, by priority, and by how long a request has waited. Tell
  callers why: `429` is "you", `503` is "us".

## Why it matters

A service has a fixed capacity, and nothing stops its callers from asking for
more. Stripe lists the cases: one user's spike, a misbehaving script,
low-priority traffic crowding out critical traffic, and an internal failure that
leaves too little capacity for the normal load[^stripe].

Without a limit, overload does not degrade gracefully: requests queue, latency
passes the clients' [timeouts](./timeouts-and-retries.md#timeouts), and the
server works on answers nobody awaits. Amazon calls what is left _goodput_ —
requests answered without error and fast enough to use — and treats availability
falling toward zero as load rises as a sign of missing load shedding[^aws-shed].

## How it works

### Rate limits and quotas

A _quota_ is what a caller is allowed: "100 requests per second per API key", or
"4,000 CPU-seconds per second for this customer"[^sre-overload]. A _rate limit_
enforces it: count the caller's requests and refuse the ones over the quota. It
decides by **who is asking**. Load shedding decides by **how the server is
doing** — in Stripe's words, a load shedder acts on the state of the whole
system rather than on the user making the request[^stripe].

### Token bucket

Each caller has a bucket that holds up to _b_ tokens and refills at _r_ tokens
per second. A request takes one token; an empty bucket means reject. Stripe
limits each user's request rate this way[^stripe]. Over time a caller gets _r_
per second, and after a quiet spell it can spend _b_ at once — at most _b_ + _r_
in any one second. The state is a count and a timestamp; the refill is computed
from the elapsed time when the next request arrives.

### Leaky bucket

- **As a meter**, a counter rises by one per request and drains at the allowed
  rate; a request that would overflow the capacity is rejected[^cloudflare].
  This is the token bucket seen from the other side.
- **As a queue**, excess requests wait and leave at a steady rate. NGINX delays
  requests over the rate so they are processed at that rate, rejects them once
  more than `burst` are waiting, and with `nodelay` passes the burst without
  delaying it while still limiting[^nginx]. The backend sees smooth traffic; the
  caller pays the wait in latency.

### Fixed window

Cut time into windows and keep one counter per caller per window: increment on
each request, reject past the limit, start again at zero when the next window
opens. Redis documents it as one key per caller per second, incremented with
`INCR` and given an expiry so old windows delete themselves[^redis-incr].

The flaw is the reset, which lets regular spikes through[^cloudflare]: with a
limit of _L_, a caller sends _L_ at the end of one window and _L_ more at the
start of the next — 2_L_ in a moment.

### Sliding window log

Keep the timestamp of every request in the last window; on each request, drop
the old ones and count the rest. The count is exact at every instant, so there
is no boundary to exploit. The price grows with the limit: a caller allowed
5,000 requests an hour means up to 5,000 timestamps read on every
check[^cloudflare]. A Redis sorted set is the usual store
([Redis](../core-technologies/redis.md#what-it-is-good-at)).

### Sliding window counter

Keep only the counters for the current and the previous fixed window, and weight
the previous one by how much of it the last full window still covers.
Cloudflare's example: 42 requests in the previous minute, 18 in the current one,
15 seconds in — an estimate of 42 × 45/60 + 18 = 49.5. It assumes the previous
window's requests were spread evenly, yet on 400 million requests from 270,000
sources only 0.003% were wrongly allowed or limited[^cloudflare].

```figure
name: rate-limit-timeline
alt:
  A ten-second timeline of 40 requests with a burst around the five-second mark.
  Each request is drawn above the axis if the chosen algorithm let it through
  and below if it was rejected; a line beneath traces the limiter's state, and a
  dashed bracket marks the busiest one-second span.
guide:
  - "**Each column** is a quarter second. A **filled square above the line** was
    let through; an **outlined square below** was rejected."
  - "**The dashed bracket** is the busiest one-second span. **The band** is the
    limiter's state; the dotted line is where it starts rejecting."
  - "Try **fixed window** at a limit of 4: 8 get through in the second around
    5 s. **Sliding window log** holds the same second to 4."
```

_Figure: Same requests, same limit, different promises. The fixed window lets
the boundary double the limit, the log never exceeds it, and the token bucket
passes at most its size plus one second of refill._

### What to count by

The key decides who shares a limit — and so who is punished together.

| Key        | Known before authentication? | Cost                                                  |
| ---------- | ---------------------------- | ----------------------------------------------------- |
| IP address | Yes                          | Everyone behind one shared address shares one limit   |
| API key    | After a cheap lookup         | A customer with many keys multiplies its quota        |
| User       | No                           | Authentication runs on every request, even rejected   |
| Tenant     | No                           | One noisy user spends the whole organization's share  |
| Endpoint   | Yes                          | Protects a route, not fairness; pair it with a caller |

Keys combine, and state grows with the product. Where the limiter sits relative
to authentication is the gateway's business — see its
[request chain](../core-technologies/api-gateway.md#the-request-chain). Counting
requests also assumes they cost the same: Google found requests per second a
poor measure of capacity and counts resources such as CPU
instead[^sre-overload], and Stripe adds a cap on requests _in flight_ for its
expensive endpoints[^stripe].

### Limiting across many servers

A caller's requests land on many gateway instances, each seeing only its share.

- **A central store.** Every instance checks one counter in
  [Redis](../core-technologies/redis.md#what-it-is-good-at) or similar, as one
  [atomic operation](../concurrency-and-transactions/atomic-operations.md#atomic-operations).
  Redis's fixed window wraps `INCR` and `EXPIRE` in a transaction; its
  single-counter variant warns that a client failing between the two leaks the
  key, and fixes it with a script that does both[^redis-incr]. Stripe keeps its
  token buckets in Redis[^stripe]. Exact, at a round trip per request and a
  store every request depends on.
- **Local limits, synchronized.** Each instance limits from memory and learns
  the global picture periodically: Envoy shares a global quota among proxies
  through periodic load reports[^envoy]. Cloudflare relies on
  [anycast](../networking-and-security/cdn.md#reaching-an-edge) sending one
  address to one data center, which counts in isolation — mostly solving latency
  and helping availability[^cloudflare]. Fast, and wrong by however far the
  instances have drifted.
- **Both.** A local token bucket absorbs a large burst before it reaches the
  global service, and the global check makes the fine decision[^envoy].

### Telling the client

`429 Too Many Requests` says the caller sent too many requests in a given time.
It may carry `Retry-After`, must not be cached, and the specification leaves it
to the server how callers are identified and requests counted[^rfc6585].
`Retry-After` is a date or a whole number of seconds[^rfc9110]. The IETF's draft
`RateLimit-Policy` and `RateLimit` fields would let a server advertise its quota
and what is left of it before the caller hits the wall; they are still an
Internet-Draft, version 11 of May 2026[^ratelimit-draft]. Making the limit part
of the contract is covered in
[API Design](../core-concepts/api-design.md#errors-and-rate-limits).

### Load shedding

_Load shedding_ drops part of the work as a server nears overload, so it keeps
doing useful work instead of running out of memory, failing
[health checks](../operations/health-checks.md), or answering too late; the
simplest form returns `503` whenever more than a set number of requests are in
flight[^sre-cascade]. Four rules make it work.

1. **Reject early and cheaply.** Google's advice is to fail early and
   cheaply[^sre-cascade]; Amazon load-tests far past the point where goodput
   stops growing, partly to catch a stray log line or socket setting that makes
   dropping expensive[^aws-shed].
2. **Shed by priority.** Google tags each request with one of four
   criticalities, `CRITICAL_PLUS` to `SHEDDABLE`, and propagates the tag down
   the call stack[^sre-overload]. Stripe reserves part of its fleet for critical
   methods and sheds test-mode traffic first, then more in steps — slowly, so it
   does not flap between shedding and recovering[^stripe].
3. **Bound queue time, not queue length.** A request that has waited longer than
   its client will is work no one will receive. Amazon records how long each
   request sat in the queue and throws it out when it is too old[^aws-shed].
4. **Serve the newest first.** Under overload, last in, first out serves the
   clients still waiting. Google suggests LIFO or the
   [CoDel](./backpressure.md#queue-time-not-queue-length)
   algorithm[^sre-cascade]; Amazon uses LIFO where the protocol allows
   it[^aws-shed].

Telling the sender to slow down instead is [back-pressure](./backpressure.md);
walling off capacity per dependency is a
[bulkhead](./bulkhead.md#one-pool-per-dependency).

## Trade-offs

| Algorithm              | State per caller         | At a burst                              | Exact?                |
| ---------------------- | ------------------------ | --------------------------------------- | --------------------- |
| Token bucket           | Tokens and a timestamp   | Passes up to the bucket size at once    | Yes                   |
| Leaky bucket, meter    | A level and a timestamp  | The same as a token bucket              | Yes                   |
| Leaky bucket, queue    | A queue of up to `burst` | Delays the burst; output stays smooth   | Yes, but adds latency |
| Fixed window           | One counter              | Up to twice the limit across a boundary | Only within a window  |
| Sliding window log     | A timestamp per request  | Never more than the limit in any window | Yes, at a memory cost |
| Sliding window counter | Two counters             | About the limit; assumes an even spread | Close[^cloudflare]    |

- **Bucket or window?** A bucket's two knobs separate rate from burst, which is
  also its weakness: Cloudflare chose a sliding window partly because average
  and burst are hard for customers to tune[^cloudflare].
- **Limit or shed?** Both. Rate limits often ignore the service's health, so
  they cannot stop an overload already under way, and simple ones leave capacity
  unused[^sre-cascade]. Shedding needs no per-caller state but is not fair
  between callers.

## Failure modes

- **The store becomes the outage.** Decide in advance what a failed check means.
  Stripe fails open: a bug in the limiter or a Redis outage lets requests
  through[^stripe]. Failing closed turns a counter outage into a total one; a
  local fallback limit bounds the damage of failing open.
- **Shared addresses share a limit.** Behind a carrier or corporate NAT,
  thousands of people present one address. RFC 6269 spells it out: one user's
  failed logins lock out others on their first attempt, and address-based
  penalty boxes stop working[^rfc6269].
- **Shedding after the work is done.** Dropping a request after parsing,
  authenticating, and querying for it saves nothing; Google notes a backend can
  spend most of its CPU just rejecting requests[^sre-overload].
- **Clients retry at once.** Each rejected request comes straight back. Send
  `Retry-After`; backing off is the client's
  [retry policy](./timeouts-and-retries.md#exponential-backoff), and many
  returning together is a
  [thundering herd](./thundering-herd.md#synchronized-clients).
- **One tenant starves the rest.** One global limit is first come, first served:
  one tenant's surge spends it and everyone else gets `429`. Limit per customer
  first, as Google does[^sre-overload].

## In practice

- **Stripe** runs four limiters — a token-bucket rate limit per user, a cap on
  concurrent requests, a fleet-usage shedder that keeps capacity for critical
  methods, and a worker-utilization shedder — and launches each one dark first,
  behind a switch that turns it off[^stripe].
- **Cloudflare** limits at the edge with a sliding window counter, because its
  memcached-protocol store could not run a bucket's steps
  atomically[^cloudflare].

## Worked example

**The situation.** A public API sells a plan of 50 requests per second per API
key, with bursts up to 100, through six gateway instances. The service behind
them handles about 8,000 requests per second; 1,000 keys are active; clients
time out after 2 s; a request's 99th-percentile work time is 300 ms. These are
givens of the exercise, not a real company's numbers. The job: enforce the plan,
survive a limiter failure, and stay up when everyone peaks together.

**Step 1 — Algorithm and key.** A token bucket per API key, refilling at 50 per
second and holding 100, states the plan exactly: a quiet key gets at most
`100 + 50 = 150` in any one second, and `100 + 50 × 60 = 3,100` in a minute. Key
on the API key, not the address — customers' servers may share one.

**Step 2 — Where the bucket lives.** Splitting the plan across six gateways
gives each 50 / 6 ≈ 8.3 per second; a client whose kept-alive connections reach
only two gateways would get about 16.7 — a third of what it pays for. So the
bucket lives in Redis, updated by one atomic script, at a round trip per
request. Each gateway also keeps a local bucket per key at the full plan, which
never binds in normal running but stops a flood before it reaches Redis.

```mermaid
flowchart TD
    accTitle: Where each limit sits in the example
    accDescr: A request passes a per-address flood limit at the edge and a local bucket per key in the gateway, which checks a shared bucket in Redis, then reaches the service, which sheds by priority and queue age.
    C[Client] --> E["Edge: per-address flood limit"]
    E --> G["Gateway: local bucket per key"]
    G -->|"one atomic script"| R["Redis: shared bucket per key"]
    G --> S["Service: shed by priority and queue age"]
    S --> W[Workers]
```

_Figure: Per-caller decisions sit at the front; the service's own protection
sits last, where it can see its load._

**Step 3 — Redis is down.** Failing closed would take the whole API down with
it. Fail open, as Stripe does[^stripe], and the local buckets still hold: at
worst a key reaches all six gateways at 50 per second each — 300 per second, six
times its plan, but bounded.

**Step 4 — The quotas do not add up.** A thousand keys at 50 per second promise
50,000 per second against 8,000 of capacity. When many peak together, every
request is within quota and the service still drowns. So it sheds: payments are
critical, listings and reports sheddable. Each instance keeps 20 of its 100
workers for critical work, after the shape of Stripe's reservation[^stripe], and
drops requests queued over 1.5 s: with a 2 s timeout and 300 ms of work, one
that has waited 1.7 s cannot be answered in time, and 1.5 s leaves a margin.

**Step 5 — Tell the client.** A key over its bucket gets `429`. Its next token
is 1/50 s = 20 ms away, but `Retry-After` counts whole seconds[^rfc9110], so it
says `1`. A shed request gets `503`, so a client can tell "over your plan" from
"we are overloaded".

**The result.** A token bucket per key in Redis, a local backstop for when Redis
fails, and a shedder that guards critical work and drops stale requests keep
both the plan and the service intact. Not solved: clients that ignore
`Retry-After` — that is their [retry policy](./timeouts-and-retries.md) — and
requests whose cost varies a hundredfold, which counting requests cannot see.

## In an interview

**Bring it up when** the design has a public API, many tenants on one backend,
an expensive endpoint, or the question "what happens at ten times the traffic?"

**Say it in one breath:** "A token bucket per API key at the gateway, kept in
Redis so every instance agrees and failing open to a local limit — and
separately the service sheds low-priority work by queue age, because quotas are
oversubscribed."

**Then name the cost you are accepting:** a round trip and a dependency on the
counter store for every request, and limits that count requests rather than
their cost.

**Expect these follow-ups:**

- Why a token bucket and not a fixed window?
- The counter store fails. Do you let traffic through?
- Every tenant is within quota and the service is still overloaded. Now what?
- How do you limit callers you cannot identify yet?

## Self-check

<details>
<summary>A fixed window allows 100 requests per minute. What is the most a client can get through in two seconds, and how?</summary>

Two hundred: 100 in the last second of one window and 100 in the first second of
the next. Each window sees exactly its limit; nothing checks the span across the
reset.

</details>

<details>
<summary>A token bucket refills at 10 per second and holds 30. After a minute idle, how many requests can the client make in the next three seconds?</summary>

Sixty: the bucket is full at 30, and three seconds of refill add 30 more. After
that it is held to 10 per second.

</details>

<details>
<summary>Why is a rate limiter not enough to protect a service from overload?</summary>

It decides by caller, not by the service's state. Every caller can be within
quota while the sum exceeds capacity — quotas are usually oversubscribed — and
it cannot stop an overload already under way. Shedding acts on the server's own
load.

</details>

<details>
<summary>Under overload, why drop by how long a request has waited rather than by how many are queued?</summary>

Clients time out by the clock. A short queue of slow requests can already hold
work its clients abandoned; a long queue of fast ones may be fine. Dropping by
age removes exactly the work no one is waiting for.

</details>

## Related

- [Timeouts and Retries](./timeouts-and-retries.md) — answering a `429`.
- [Backpressure](./backpressure.md) — slowing the sender, not refusing work.
- [Bulkhead](./bulkhead.md) — capacity walled off per dependency or tenant.
- [Thundering Herd](./thundering-herd.md) — rejected clients returning at once.
- [API Gateway](../core-technologies/api-gateway.md) — where the limiter sits.
- [Redis](../core-technologies/redis.md) — the usual home for shared counters.
- [Atomic Operations](../concurrency-and-transactions/atomic-operations.md) —
  why check-and-increment is one step.
- [API Design](../core-concepts/api-design.md) — the limit in the contract.

## Sources

[^stripe]:
    Paul Tarjan. "Scaling your API with rate limiters." Stripe blog, 2017.
    <https://stripe.com/blog/rate-limiters>

[^sre-overload]:
    Alejandro Forero Cuervo. "Handling Overload." In _Site Reliability
    Engineering_, O'Reilly, 2016.
    <https://sre.google/sre-book/handling-overload/>

[^sre-cascade]:
    Mike Ulrich. "Addressing Cascading Failures." In _Site Reliability
    Engineering_, O'Reilly, 2016.
    <https://sre.google/sre-book/addressing-cascading-failures/>

[^aws-shed]:
    David Yanacek. "Using load shedding to avoid overload." Amazon Builders'
    Library, 2019.
    <https://aws.amazon.com/builders-library/using-load-shedding-to-avoid-overload/>

[^rfc6585]:
    Nottingham, Fielding. "Additional HTTP Status Codes." RFC 6585, IETF, 2012.
    <https://www.rfc-editor.org/rfc/rfc6585>

[^rfc9110]:
    Fielding, Nottingham, Reschke. "HTTP Semantics." RFC 9110, IETF, 2022.
    Section 10.2.3. <https://www.rfc-editor.org/rfc/rfc9110>

[^ratelimit-draft]:
    Polli, Martinez, Miller. "RateLimit header fields for HTTP."
    draft-ietf-httpapi-ratelimit-headers-11, IETF, 2026.
    <https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/>

[^redis-incr]:
    Redis. "INCR" (pattern: rate limiter). Redis documentation, 2026.
    <https://redis.io/docs/latest/commands/incr/>

[^cloudflare]:
    Julien Desgats. "How we built rate limiting capable of scaling to millions
    of domains." Cloudflare blog, 2017.
    <https://blog.cloudflare.com/counting-things-a-lot-of-different-things/>

[^nginx]:
    NGINX. "Module ngx_http_limit_req_module." NGINX documentation, 2026.
    <https://nginx.org/en/docs/http/ngx_http_limit_req_module.html>

[^envoy]:
    Envoy Project. "Global rate limiting." Envoy documentation, 2026.
    <https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/other_features/global_rate_limiting>

[^rfc6269]:
    Ford (ed.), Boucadair, Durand, Levis, Roberts. "Issues with IP Address
    Sharing." RFC 6269, IETF, 2011. <https://www.rfc-editor.org/rfc/rfc6269>
