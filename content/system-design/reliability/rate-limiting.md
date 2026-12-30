---
title: Rate Limiting and Load Shedding
summary:
  Two ways a service refuses work on purpose. A rate limit holds each caller to
  its quota, and load shedding protects the server's own capacity under
  overload.
type: concept
status: reviewed
tags: [availability, fault-tolerance, api, distributed-systems]
last-verified: 2026-12-30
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

- A **rate limit** holds one caller to its quota, for fairness, against abuse,
  and to bound cost. **Load shedding** watches the server instead. When the
  server cannot finish everything in time, it turns away the work that matters
  least.
- A **token bucket** allows a steady rate plus a saved-up burst. A **fixed
  window** is the cheapest counter, but it lets twice the limit through across a
  boundary. **Sliding windows** close that gap at the cost of memory or
  approximation.
- Across servers, a shared store counts exactly at a round trip per request.
  Local counts that you sync now and then are fast but approximate.
- Shed early, cheaply, by priority, and by how long a request has waited. Tell
  callers why: `429` is "you", `503` is "us".

## Why it matters

A service has a fixed capacity, and nothing stops its callers from asking for
more. Stripe lists these cases[^stripe]:

- One user's spike.
- A misbehaving script.
- Low-priority traffic that crowds out critical traffic.
- An internal failure that leaves too little capacity for the normal load.

Without a limit, overload does not degrade gracefully. Requests queue, latency
passes the clients' [timeouts](./timeouts-and-retries.md#timeouts), and the
server works on answers that nobody awaits. Amazon calls what is left _goodput_:
requests answered without error and fast enough to use. If availability falls
toward zero as load rises, Amazon treats that as a sign of missing load
shedding[^aws-shed].

## How it works

### Rate limits and quotas

A _quota_ is what a caller is allowed: "100 requests per second per API key", or
"4,000 CPU-seconds per second for this customer"[^sre-overload]. A _rate limit_
enforces it: count the caller's requests and refuse the ones over the quota. It
decides by **who is asking**. Load shedding decides by **how the server is
doing**. In Stripe's words, a load shedder acts on the state of the whole system
rather than on the user making the request[^stripe].

### Token bucket

Each caller has a bucket that holds up to _b_ tokens and refills at _r_ tokens
per second. A request takes one token, and if the bucket is empty, you reject
the request. Stripe limits each user's request rate this way[^stripe]. Over time
a caller gets _r_ per second. After a quiet spell it can spend _b_ at once, so
it gets at most _b_ + _r_ in any one second.

A reporting script has a bucket of 100 tokens that refills at 50 per second. It
was idle all night, so the bucket is full. At 09:00 it sends 120 requests at
once, and the limiter passes 100 and rejects 20. After 200 ms the bucket has 50
× 0.2 = 10 new tokens, so 10 more can pass.

The state is a count and a timestamp. When the next request arrives, you compute
the refill from the elapsed time.

### Leaky bucket

- **As a meter**, a counter rises by one per request and drains at the allowed
  rate. The limiter rejects a request that would overflow the
  capacity[^cloudflare]. This is the token bucket seen from the other side.
- **As a queue**, excess requests wait and leave at a steady rate. NGINX delays
  requests over the rate so that it processes them at that rate. It rejects them
  once more than `burst` are waiting. With `nodelay`, it passes the burst
  without delaying it, and it still limits[^nginx]. The backend sees smooth
  traffic, and the caller pays for the wait in latency.

### Fixed window

Cut time into windows and keep one counter per caller per window. Increment it
on each request and reject past the limit. Start again at zero when the next
window opens. Redis documents it as one key per caller per second. You increment
it with `INCR` and give it an expiry, so old windows delete
themselves[^redis-incr].

The flaw is the reset, which lets regular spikes through[^cloudflare]. With a
limit of _L_, a caller can send _L_ at the end of one window. It can then send
_L_ more at the start of the next, which is 2_L_ in a moment. With 5,000 allowed
per hour, a script can send 5,000 at 10:59:59 and 5,000 more at 11:00:00. Both
counters are within the limit, but the backend gets 10,000 requests in about a
second.

### Sliding window log

Keep the timestamp of every request in the last window. On each request, drop
the old ones and count the rest. The count is exact at every instant, so there
is no boundary to exploit. At 11:00:00 the log still holds the 5,000 timestamps
from a second earlier, so it refuses the whole second batch. The price grows
with the limit: a caller allowed 5,000 requests an hour means up to 5,000
timestamps read on every check[^cloudflare]. A Redis sorted set is the usual
store ([Redis](../core-technologies/redis.md#what-it-is-good-at)).

### Sliding window counter

Keep only the counters for the current and the previous fixed window. Weight the
previous one by how much of it the last full window still covers. In
Cloudflare's example, there are 42 requests in the previous minute and 18 in the
current one, 15 seconds in. The last full minute still covers 45 seconds of the
previous window, so the estimate is 42 × 45/60 + 18 = 49.5. The method assumes
that the previous window's requests were spread evenly. If all 42 came in its
first 10 seconds, none of them still counts, and the true number is 18. Yet on
400 million requests from 270,000 sources, it wrongly allowed or limited only
0.003%[^cloudflare].

```figure
name: rate-limit-timeline
alt:
  A ten-second timeline of 40 requests with a burst around the five-second mark.
  Each request sits above the axis if the chosen algorithm let it through, and
  below if the algorithm rejected it. A line beneath traces the limiter's state,
  and a dashed bracket marks the busiest one-second span.
guide:
  - "**Each column** is a quarter second. A **filled square above the line** was
    let through. An **outlined square below** was rejected."
  - "**The dashed bracket** is the busiest one-second span. **The band** is the
    limiter's state. The dotted line is where it starts rejecting."
  - "Try **fixed window** at a limit of 4: 8 get through in the second around
    5 s. **Sliding window log** holds the same second to 4."
```

_Figure: The same requests and limit, with different promises. The fixed window
lets the boundary double the limit, and the log never exceeds it. The token
bucket passes at most its size plus one second of refill._

At a limit of 4, the fixed window lets four requests through in the last second
before the 5 s mark, and four right after it. The log refuses the ones right
after 5 s, because the earlier ones are still inside its second. The token
bucket falls between them. It lets 7 through in its busiest second, under its
ceiling of 4 + 4 = 8.

### What to count by

The key decides who shares a limit, and so who suffers together when one of them
exceeds it.

| Key        | Known before authentication? | Cost                                                  |
| ---------- | ---------------------------- | ----------------------------------------------------- |
| IP address | Yes                          | Everyone behind one shared address shares one limit   |
| API key    | After a cheap lookup         | A customer with many keys multiplies its quota        |
| User       | No                           | Authentication runs on every request, even rejected   |
| Tenant     | No                           | One noisy user spends the whole organization's share  |
| Endpoint   | Yes                          | Protects a route, not fairness. Pair it with a caller |

Keys combine, and state grows with the product. For where the limiter sits
relative to authentication, see the gateway's
[request chain](../core-technologies/api-gateway.md#the-request-chain). Counting
requests also assumes that they cost the same. Google found requests per second
a poor measure of capacity and counts resources such as CPU
instead[^sre-overload]. Stripe adds a cap on requests _in flight_ for its
expensive endpoints[^stripe].

### Limiting across many servers

A caller's requests land on many gateway instances, each seeing only its share.

- **A central store.** Every instance checks one counter in
  [Redis](../core-technologies/redis.md#what-it-is-good-at) or similar, as one
  [atomic operation](../concurrency-and-transactions/atomic-operations.md#atomic-operations).
  With a separate read and write, two gateways can both read 99 against a limit
  of 100. Both allow their request, both write 100, and 101 got through. Redis's
  fixed window wraps `INCR` and `EXPIRE` in a transaction. Its single-counter
  variant warns that a client failing between the two leaks the key, and it
  fixes that with a script that does both[^redis-incr]. Stripe keeps its token
  buckets in Redis[^stripe]. This is exact, but it costs a round trip per
  request and adds a store that every request depends on.
- **Local limits, synchronized.** Each instance limits from memory and learns
  the global picture periodically. Envoy shares a global quota among proxies
  through periodic load reports[^envoy]. Cloudflare relies on
  [anycast](../networking-and-security/cdn.md#reaching-an-edge) to send one
  address to one data center, which counts in isolation. That mostly solves
  latency and helps availability[^cloudflare]. It is fast, but wrong by however
  far the instances have drifted.
- **Both.** A local token bucket absorbs a large burst before it reaches the
  global service, and the global check makes the fine decision[^envoy].

### Telling the client

`429 Too Many Requests` says the caller sent too many requests in a given time.
It may carry `Retry-After` and must not be cached. The specification leaves it
to the server to decide how it identifies callers and counts requests[^rfc6585].
`Retry-After` is a date or a whole number of seconds[^rfc9110]. The IETF's draft
`RateLimit-Policy` and `RateLimit` fields would let a server advertise its
quota, and what is left of it, before the caller hits the wall. They are still
an Internet-Draft, version 12 of November 2026[^ratelimit-draft].
[API Design](../core-concepts/api-design.md#errors-and-rate-limits) covers how
to make the limit part of the contract.

### Load shedding

_Load shedding_ drops part of the work as a server nears overload. The server
then keeps doing useful work instead of running out of memory, failing
[health checks](../operations/health-checks.md), or answering too late. A simple
form returns `503` whenever more than a set number of requests are in
flight[^sre-cascade]. Four rules make it work.

1. **Reject early and cheaply.** Google's advice is to fail early and
   cheaply[^sre-cascade]. Amazon load-tests far past the point where goodput
   stops growing, partly to catch a stray log line or socket setting that makes
   dropping expensive[^aws-shed].
2. **Shed by priority.** Google tags each request with one of four
   criticalities, `CRITICAL_PLUS` to `SHEDDABLE`, and propagates the tag down
   the call stack[^sre-overload]. Stripe reserves part of its fleet for critical
   methods and sheds test-mode traffic first, then more in steps. It does this
   slowly, so that it does not flap between shedding and recovering[^stripe].
3. **Bound
   [queue time, not queue length](./backpressure.md#queue-time-not-queue-length).**
   Amazon limits the length too, but calls a limit on the wait extremely
   important. It throws out a request that has waited too long[^aws-shed].
4. **Serve the newest first.** Under overload, last in, first out serves the
   clients that still wait. With a 3 s queue and clients that give up after 2 s,
   first in, first out answers only people who have left. The server is fully
   busy, and its goodput is zero. Google suggests LIFO or the CoDel
   algorithm[^sre-cascade]. Amazon uses LIFO where the protocol allows
   it[^aws-shed].

If you tell the sender to slow down instead, that is
[back-pressure](./backpressure.md). If you wall off capacity per dependency,
that is a [bulkhead](./bulkhead.md#one-pool-per-dependency).

## Trade-offs

| Algorithm              | State per caller         | At a burst                              | Exact?                |
| ---------------------- | ------------------------ | --------------------------------------- | --------------------- |
| Token bucket           | Tokens and a timestamp   | Passes up to the bucket size at once    | Yes                   |
| Leaky bucket, meter    | A level and a timestamp  | The same as a token bucket              | Yes                   |
| Leaky bucket, queue    | A queue of up to `burst` | Delays the burst, output stays smooth   | Yes, but adds latency |
| Fixed window           | One counter              | Up to twice the limit across a boundary | Only within a window  |
| Sliding window log     | A timestamp per request  | Never more than the limit in any window | Yes, at a memory cost |
| Sliding window counter | Two counters             | About the limit, assumes an even spread | Close[^cloudflare]    |

- **Bucket or window?** A bucket's two knobs separate rate from burst, which is
  also its weakness. Cloudflare chose a sliding window partly because average
  and burst are not always easy to tune[^cloudflare].
- **Limit or shed?** Both. Rate limits often ignore the service's health, so
  they cannot stop an overload already under way, and simple ones leave capacity
  unused[^sre-cascade]. Shedding needs no per-caller state but is not fair
  between callers.

## Failure modes

- **The store becomes the outage.** Decide in advance what a failed check means.
  Stripe
  [fails open](../operations/health-checks.md#load-balancer-health-checks): a
  bug in the limiter or a Redis outage lets requests through[^stripe]. Failing
  closed turns a counter outage into a total one, and a local fallback limit
  bounds the damage of failing open.
- **Shared addresses share a limit.** Behind a carrier or corporate NAT,
  thousands of people present one address. RFC 6269 spells it out: one user's
  failed logins may lock out others on their first attempt, and address-based
  penalty boxes stop working[^rfc6269].
- **Shedding after the work is done.** Dropping a request after parsing,
  authenticating, and querying for it saves nothing. Google notes a backend can
  spend most of its CPU just rejecting requests[^sre-overload].
- **Clients retry at once.** Each rejected request comes straight back. Send
  `Retry-After`. Backing off is the client's
  [retry policy](./timeouts-and-retries.md#exponential-backoff), and many
  clients that return together are a
  [thundering herd](./thundering-herd.md#synchronized-clients).
- **One tenant starves the rest.** One global limit is first come, first served,
  so one [tenant's](../security/multi-tenancy.md#one-loud-tenant) surge spends
  it and everyone else gets `429`. Limit per customer first, as Google
  does[^sre-overload].

## In practice

- **Stripe** runs four limiters. It advises you to launch each one dark first,
  behind a switch that turns it off[^stripe]:
  - A token-bucket rate limit per user.
  - A cap on concurrent requests.
  - A fleet-usage shedder that keeps capacity for critical methods.
  - A worker-utilization shedder.
- **Cloudflare** limits at the edge with a sliding window counter, because its
  memcached-protocol store could not run a bucket's steps
  atomically[^cloudflare].

## Worked example

**The situation.** A public API sells a plan of 50 requests per second per API
key, with bursts up to 100, through six gateway instances. The service behind
them handles about 8,000 requests per second. It has 1,000 active keys. Clients
time out after 2 s. A request's 99th-percentile work time is 300 ms. These are
givens of the exercise, not a real company's numbers. The job is to enforce the
plan, survive a limiter failure, and stay up when everyone peaks together.

**Step 1 — Algorithm and key.** A token bucket per API key that refills at 50
per second and holds 100 states the plan exactly. A quiet key gets at most
`100 + 50 = 150` in any one second, and `100 + 50 × 60 = 3,100` in a minute. Key
on the API key, not the address, because customers' servers may share one.

**Step 2 — Where the bucket lives.** Splitting the plan across six gateways
gives each 50 / 6 ≈ 8.3 per second. A client whose kept-alive connections reach
only two gateways would get about 16.7, a third of what it pays for. So the
bucket lives in Redis, and one atomic script updates it, at a round trip per
request. Each gateway also keeps a local bucket per key at the full plan. That
bucket never binds in normal running but stops a flood before it reaches Redis.

```mermaid
flowchart TD
    accTitle: Where each limit sits in the example
    accDescr: A request passes a per-address flood limit at the edge, then a local bucket per key in the gateway. The gateway checks a shared bucket in Redis. The request then reaches the service, which sheds by priority and queue age.
    C[Client] --> E["Edge: per-address flood limit"]
    E --> G["Gateway: local bucket per key"]
    G -->|"one atomic script"| R["Redis: shared bucket per key"]
    G --> S["Service: shed by priority and queue age"]
    S --> W[Workers]
```

_Figure: Per-caller decisions sit at the front, while the service's own
protection sits last, where it can see its load._

**Step 3 — Redis is down.** Failing closed would take the whole API down with
it. Fail open, as Stripe does[^stripe], and the local buckets still hold. At
worst a key reaches all six gateways at 50 per second each. That is a sustained
300 per second. Six full buckets also pass their bursts, so the first second can
bring 6 × 150 = 900. Both are six times its plan, but bounded.

**Step 4 — The quotas do not add up.** A thousand keys at 50 per second promise
50,000 per second against 8,000 of capacity. When many peak together, every
request is within quota and the service still drowns. So it sheds: payments are
critical, listings and reports are sheddable. Each instance keeps 20 of its 100
workers for critical work, after the shape of Stripe's reservation[^stripe]. It
also drops requests with over 1.5 s of queue time. With a 2 s timeout and up to
300 ms of work, a request that waited over 1.7 s may get its answer too late. So
1.5 s leaves a margin.

**Step 5 — Tell the client.** A key over its bucket gets `429`. Its next token
is 1/50 s = 20 ms away, but `Retry-After` counts whole seconds[^rfc9110], so it
says `1`. A shed request gets `503`, so a client can tell "over your plan" from
"we are overloaded".

**The result.** The design has a token bucket per key in Redis and a local
backstop for when Redis fails. It also has a shedder that guards critical work
and drops stale requests. Together they keep both the plan and the service
intact. Two problems remain. Some clients ignore `Retry-After`, which is a
matter for their [retry policy](./timeouts-and-retries.md). Also, request costs
vary a hundredfold, which counting requests cannot see.

## In an interview

**Bring it up when** the design has a public API, many tenants on one backend,
or an expensive endpoint. Bring it up too for the question "what happens at ten
times the traffic?"

**Say it in one breath:** "I put a token bucket per API key at the gateway.
Redis holds it so every instance agrees, and the limiter fails open to a local
limit. Separately, the service sheds low-priority work by queue age, because
quotas are oversubscribed."

**Then name the cost you are accepting:** every request needs a round trip and
depends on the counter store. Also, the limits count requests rather than their
cost.

**Expect these follow-ups:**

- Why a token bucket and not a fixed window?
- The counter store fails. Do you let traffic through?
- Every tenant is within quota and the service is still overloaded. Now what?
- How do you limit callers you cannot identify yet?

## Self-check

<details>
<summary>A fixed window allows 100 requests per minute. What is the most a client can get through in two seconds, and how?</summary>

Two hundred: 100 in the last second of one window and 100 in the first second of
the next. Each window sees exactly its limit, and nothing checks the span across
the reset.

</details>

<details>
<summary>A token bucket refills at 10 per second and holds 30. After a minute idle, how many requests can the client make in the next three seconds?</summary>

Sixty: the bucket is full at 30, and three seconds of refill add 30 more. After
that the limiter holds the client to 10 per second.

</details>

<details>
<summary>Why is a rate limiter not enough to protect a service from overload?</summary>

It decides by caller, not by the service's state. Every caller can be within
quota while the sum exceeds capacity, because quotas are usually oversubscribed.
It also cannot stop an overload already under way. Shedding acts on the server's
own load.

</details>

<details>
<summary>Under overload, why drop by how long a request has waited rather than by how many are queued?</summary>

Clients time out by the clock. A short queue of slow requests can already hold
work that its clients abandoned, while a long queue of fast ones may be fine.
Dropping by age removes the work that clients have most likely abandoned.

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
- [Design a Notification System](../interview-problems/notification-system.md) —
  one token bucket for a provider's limit, with room kept for urgent messages.
- [Design a Web Crawler](../interview-problems/web-crawler.md) — a limit that
  the client applies to itself, per host and per IP address.
- [Design an LLM Gateway](../interview-problems/llm-gateway.md) — limits in
  tokens and money, when the cost of a call is unknown until it ends.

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
    <https://builder.aws.com/content/3Eun1EEyX6p2e3VYNyRLSJzLuMV/using-load-shedding-to-avoid-overload>;
    PDF:
    <https://d1.awsstatic.com/builderslibrary/pdfs/using-load-shedding-to-avoid-overload.pdf>

[^rfc6585]:
    Nottingham, Fielding. "Additional HTTP Status Codes." RFC 6585, IETF, 2012.
    <https://www.rfc-editor.org/rfc/rfc6585>

[^rfc9110]:
    Fielding, Nottingham, Reschke. "HTTP Semantics." RFC 9110, IETF, 2022.
    Section 10.2.3. <https://www.rfc-editor.org/rfc/rfc9110>

[^ratelimit-draft]:
    Polli, Martinez, Miller. "RateLimit header fields for HTTP."
    draft-ietf-httpapi-ratelimit-headers-12, IETF, 2026.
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
