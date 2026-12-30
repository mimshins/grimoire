---
title: Design a Rate Limiter
summary:
  Hold each customer of a public API to its limit across many servers. The hard
  part is staying exact without making every request wait on a shared counter.
type: problem
status: reviewed
tags: [api, availability, distributed-systems, caching]
last-verified: 2026-12-30
requires:
  - ../reliability/rate-limiting.md
---

# Design a Rate Limiter

## TL;DR

- Keep **one record per customer in a shared in-memory store**, and let one
  script check and charge all of that customer's limits in one step.
- A limit is **sold as part of a plan**, so it must be nearly exact. The 5 ms of
  extra delay that is allowed pays for the trip to the store.
- Every request then depends on the store. Decide per limit what happens when it
  fails.
- To save store calls and most waits for busy customers, hand out **batches of
  tokens (leases)** to servers. If limits only protect your servers, a counter
  in each one is enough.

## The problem

"We run a public API on many servers. Design a rate limiter so that each
customer can send only so many requests."

An **API** is the set of requests that other people's programs send to your
service. A **rate limit** is the most requests one caller may send in a period,
such as 100 a second. A **rate limiter** is the part that counts and then admits
or refuses each request. Without one, a single looping script can use the
capacity that everyone else pays for.

On one server you keep a number in memory and compare it. With many servers, one
customer's requests land on all of them, and each sees only a slice. To be
**exact**, servers must agree on one count, which means asking somewhere shared.
To be **fast**, each must decide alone, which makes its count partly wrong. A
study of this problem concluded that a distributed limiter cannot be both
perfectly accurate and perfectly responsive, because news between limiters takes
time[^drl].

## Requirements

**It must:**

- limit each customer by several rules at once
- limit anonymous callers, such as people trying to log in
- tell a refused caller why, and when to try again
- let an operator change a limit without deploying new code

**What is counted, and for whom.** These are givens of the exercise:

| Limit                 | Counted for      | Allowed                                 |
| --------------------- | ---------------- | --------------------------------------- |
| General rate          | Customer account | 100 requests a second, bursts up to 200 |
| Daily quota           | Customer account | 1,000,000 requests a day (UTC)          |
| Report export         | Customer account | 1 a second, bursts up to 5              |
| Before anyone logs in | Network address  | 10 a second                             |

The **account** is the paying customer. A customer can create many **API keys**,
the [secret strings](../security/secrets-management.md) that identify its
programs. If each key had its own limit, anyone could multiply a plan by
creating keys, so all keys share the account's count. Anonymous requests have no
account, so the only handle is the network address. That is a poor one, because
many people can share an address
([what to count by](../reliability/rate-limiting.md#what-to-count-by)).

**How well.** Also givens:

- The limiter adds at most 5 ms to 99 of 100 requests.
- Over any 10 seconds, a customer gets at most 10% more than its plan allows.
- A customer within its plan is refused as rarely as possible.
- A broken limiter must not take the API down.
- A changed rule is in force everywhere within one minute.

**Scale:** 20 servers, 50,000 requests a second at the peak, 1,000,000 accounts,
200,000 of them active in a day. Billing and network floods are out of scope.

**Assumptions,** each worth saying aloud:

- _One region._ A message to a shared store in the same data center and its
  answer, a _round trip_, take about 0.5 ms
  ([latency ladder](../core-concepts/numbers-to-know.md#the-latency-ladder)).
- _A request that fails later still counts,_ or bad requests would be free.
- _A refused request costs nothing._ Otherwise retries could use up a daily
  quota without getting one answer.

### The rule for counting: a token bucket

You need a way to say "100 a second, bursts up to 200". A **token bucket** does
it. Picture a jar that holds at most 200 tokens and gains 100 every second. Each
request takes one token, and an empty jar means refusal. A quiet customer saves
up to 200, then settles back to 100 a second.

Ivo runs a hotel-booking site on this API. His program was idle for a while, so
its jar is full, and then it sends 250 requests at once. The first 200 pass and
50 are refused. Half a second later the jar holds 50 tokens again.

The bucket stores two numbers, the tokens left and when they were counted. The
daily quota is a count that restarts at midnight. See
[other ways to count](../reliability/rate-limiting.md#how-it-works).

## Estimates

Every input here is a given of the exercise, and the arithmetic is checked by
`scripts/experiments/rate-limiter.ts`.

**Memory per customer.** One record holds a name such as `rl:c_0123456789`, two
numbers for each of the two buckets, the date, and the day's count. That is
under 100 bytes of real content. A store also spends bytes on bookkeeping.
Redis, a popular in-memory store, reports about 160 MB for a million keys that
each hold five fields[^faq]. Allow **200 bytes** a customer.

| What is stored                                                     | Sum                 | Memory |
| ------------------------------------------------------------------ | ------------------- | ------ |
| Customers active today                                             | 200,000 × 200 bytes | 40 MB  |
| Every registered customer                                          | 1,000,000 × 200     | 200 MB |
| 10 million anonymous addresses, if none is deleted                 | 10,000,000 × 200    | 2 GB   |
| For contrast: one stored time per request, one customer's full day | 1,000,000 × 8 bytes | 8 MB   |

A record can be deleted after a day without use, because by then its buckets are
full and its quota has reset. An anonymous one can go after a second, so at
50,000 requests a second at most 50,000 of them are alive, which is 10 MB.

_Decides:_ memory is not the problem. Storing a time for every request would be,
because a few hundred busy customers would need gigabytes.

**Store traffic.** The store does 50,000 checks a second if every request asks
it. Assume that one store process runs 25,000 such checks a second with room to
spare, a number you must measure. Two processes would do, so run four. The peak
can then double, and a failed process touches only a quarter of the customers.
_Decides:_ split the records over processes by customer.

## Three solutions

All three sit in the same place. A
[**load balancer**](../networking-and-security/load-balancing.md), which spreads
requests over identical servers, sends each request to one of 20 **gateways**. A
[gateway](../core-technologies/api-gateway.md) is the server every request
passes first. It checks who is calling and forwards the request to your
services. The limiter runs inside it, so a refused request costs as little as
possible.

### Solution 1 — A counter in each server

Give each gateway a share of every limit and let it count alone. The customer's
100 a second becomes 100 ÷ 20 = 5 a second on each gateway, with bursts of 10.

**Walking a request through:**

1. The request arrives at, say, gateway 7.
2. Gateway 7 reads the API key and finds the account.
3. It finds that account's bucket in memory, refills it, and takes a token.
4. With a token, it forwards the request. Without one, it refuses at once.

```mermaid
flowchart TD
    accTitle: A counter in each gateway
    accDescr: The load balancer spreads one customer's requests over twenty gateways. Each gateway keeps its own bucket with one twentieth of the limit and forwards admitted requests to the services.
    C[Customer] --> L[Load balancer]
    L --> G1["Gateway 1: 5 a second"]
    L --> G2["Gateway 2: 5 a second"]
    L --> G3["... 20 gateways"]
    G1 & G2 & G3 --> S[Services]
```

_Figure: No gateway talks to another, so the limit is right only if traffic is
spread evenly._

- **Good at:** speed and survival. A check is a memory lookup, and there is
  nothing shared to fail.
- **Costs:** exactness. A **connection** is a channel that a client keeps open
  and sends many requests over. Ivo's program keeps two open, to gateways 3 and
  9, and sends 60 requests a second, well within his plan. Once the small bursts
  are spent, each gateway admits 5. He gets 10 a second, a tenth of what he pays
  for. Small limits also do not divide: the export burst of 5 gives each gateway
  a quarter of a token, so no export would ever pass.
- **Breaks when:** the number of gateways changes. If you grow to 40 and each
  still allows 5, every customer's limit has silently doubled. So every gateway
  must learn the current count. A restart also forgets the day's count, so after
  a deploy a customer can use its daily quota again.

### Solution 2 — A shared store, checked on every request

Move the counts to one place. A **shared store** here is a server that keeps
small values in memory and answers in well under a millisecond.
[Redis](../core-technologies/redis.md) is a common one. Stripe, a payments
company, describes keeping its token buckets in it[^stripe].

**The trap: check, then add.** The obvious code reads the count, compares it,
and writes it back. Ivo has 1 token left when two of his requests reach gateways
3 and 9 together. Both gateways read 1, both admit, and both write 0, so two
requests passed on one token. The read, the decision, and the write must be one
[atomic operation](../concurrency-and-transactions/atomic-operations.md#atomic-operations),
a step that nothing can interrupt halfway.

In Redis you send the whole check as a **script**, a small program that the
store runs itself. A script runs atomically and blocks all other work on that
store process, so keep it short[^eval]. Redis 8.8 also has `INCREX`, a single
command for one counter in a time window[^increx]. Several limits together still
need a script.

**Several limits at once.** A request must be charged to every limit that
applies or to none. If you charge one by one, a request that passes the daily
quota and fails the export bucket has still used quota. A program whose exports
are refused 1,000 times would lose 1,000 requests of its day. So the script does
this:

1. Read the customer's record.
2. Refill each bucket for the time that passed, never above its burst.
3. Start the daily count again if the date changed.
4. If any limit has nothing left, write nothing and return the wait.
5. Otherwise take one from every limit, write, and admit.

**Whose clock?** The time comes from the store, never from a gateway. Twenty
gateways have twenty clocks that
[disagree](../distributed-coordination/time-and-clocks.md#drift-skew-and-what-ntp-can-promise).
A gateway running one second ahead would refill 100 extra tokens. A Redis script
may call `TIME`, which returns the server's clock[^eval]. In a _failover_ a
standby server takes over from a failed one. Its clock can differ a little, so
the script treats time that went backwards as no time at all.

**Walking a request through:**

```mermaid
sequenceDiagram
    accTitle: One atomic check in the shared store
    accDescr: A gateway sends one script call. The store reads, decides, and writes in one step. The gateway then forwards the request or returns 429.
    participant C as Client
    participant G as Gateway
    participant S as Store
    C->>G: request with API key
    G->>S: check(account, limits)
    Note over S: refill, test all,<br/>charge all or none
    S-->>G: admitted, or wait n s
    G-->>C: service response, or 429
```

_Figure: One round trip carries every limit, so no other gateway can act between
the check and the charge._

1. The gateway reads the API key, finds the account, and takes the plan's limits
   from its copy of the rules. An anonymous caller counts by network address.
2. It sends the store one script call with the record's key and those limits.
3. The store answers "admitted", or how long to wait.
4. The gateway forwards an admitted request and returns the services' response.
   A refused request gets status 429 at once.

Now Ivo's last token is safe. Gateways 3 and 9 both send `check`, and the store
finishes one script before it starts the other. The first takes the token. The
second finds none, so its request gets 429.

The record's key holds the account identifier, so
[sharding](../core-concepts/sharding.md), which spreads keys over store
processes, keeps each customer on one of them. If one customer needs several
keys, give them a shared **hash tag** so that one script can reach
all[^cluster].

The store call gets a timeout of 5 ms, the whole delay budget. Do not retry a
call that timed out, because the script may already have run and charged the
customer. Instead, apply the rule in [The store is down](#the-store-is-down).

- **Good at:** exactness. There is one count, so the limit does not depend on
  which gateway a request reaches.
- **Costs:** a round trip on every request, and a store that the whole API now
  depends on.
- **Breaks when:** the store is slow or gone, or when one customer sends so much
  that its one process is full (see [Failure modes](#failure-modes)).

### Solution 3 — Leases, refilled in the background

Keep the shared store as the owner of each bucket, but let gateways take tokens
in batches. A **lease** is a batch of tokens that a gateway may spend on its own
until it expires. The store removes them from the bucket when it hands them out,
so they cannot be given twice.

**Walking a request through:**

1. A request arrives. The gateway holds 3 tokens for this account, so it spends
   one and forwards the request. No network call.
2. The count drops low, so the gateway asks the store for more in the
   background. The request does not wait. Only one such call per account is on
   its way at a time.
3. If the gateway holds none, it asks and waits, as in Solution 2.
4. If the store says the bucket is empty, the gateway remembers that until the
   next token is due, and refuses without asking.

```mermaid
flowchart TD
    accTitle: Leases between gateways and the store
    accDescr: A request is decided from tokens the gateway already holds. A background call asks the shared store for the next batch, which the store takes out of the customer's bucket.
    R[Request] --> Q{Gateway holds a token?}
    Q -->|yes| F[Spend it and forward]
    Q -->|no| W[Ask store and wait]
    F -->|running low, in background| S[(Store: the bucket)]
    W --> S
    S -->|batch with an expiry| Q
```

_Figure: Most requests from a busy customer never wait, because the tokens
arrived earlier._

**How big is a lease?** A gateway asks for what it used for that account in the
last five seconds. The least is 1 token and the most is 5. A lease lasts five
seconds, then unused tokens are dropped. That error is the safe one, because it
can only refuse too much. A gateway that used nothing lately takes one token
when a request needs it and fetches nothing ahead.

The cap of 5 counts every token a gateway holds or has asked for, and it comes
from the 10% rule. In the worst case all 20 gateways hold a full lease taken
earlier, 100 tokens in total, and the bucket has since filled up again. A
10-second span allows 200 + 100 × 10 = 1,200 requests, so 100 extra is 8.3%.
With more than 24 gateways, leases of 5 could exceed 10%, so the cap must shrink
as gateways are added.

Leases cover only the general rate and the daily quota, which one call charges
together. The export limit stays a check per request, because one lease of 5
could take its whole burst. A gateway that dies takes its tokens with it. The
bucket makes up 5 tokens in 50 ms, but the daily count stays charged for them.

**How much does it save?** Suppose the 1,000 busiest accounts send 60% of the
traffic, 30,000 requests a second, and get leases of 5. That is 30 a second
each, or 1.5 per gateway, so a lease is used up within its life. Those accounts
then need 6,000 store calls a second. The other 20,000 requests come from quiet
accounts, which lease one token at a time. The store does 26,000 calls a second
instead of 50,000.

This design has published relatives. Doorman, a limiter that YouTube published,
gives clients capacity as a lease with an expiry[^doorman]. In 2017 Cloudflare
described counting in each location apart, with updates that no request waits
for[^cloudflare].

**The other variant** admits first and reports later, so no request waits. It
can admit all that arrives between reports. At 2,000 requests a second and a
one-second gap, a customer gets 2,000 through before anyone knows that it passed
its limit. Callers too many to list, such as addresses, can be counted in a
[Count-Min sketch](../data-and-storage/probabilistic-data-structures.md#count-min-sketch).
It is a fixed grid of counters that estimates how often each caller appeared,
and Cloudflare's Pingora library ships one[^pingora].

- **Good at:** fewer waits and less store load for busy customers. A short store
  pause goes unnoticed for as long as the held tokens last.
- **Costs:** more code in each gateway, and a limit that is now a bound rather
  than a number.
- **Breaks when:** a customer's traffic moves between gateways. Tokens stuck on
  one cannot serve requests on another, so the customer is refused early.

```figure
name: limit-fleet
alt:
  "One second of one customer's requests spread over four gateways, with a limit
  of 40. Each square is a request, filled if admitted and outlined if refused.
  Controls choose the design, how the traffic is spread, and what happens when
  the store is down."
guide:
  - "**Each row** is a gateway. A **filled square** was admitted and an
    **outlined square** was refused. **Holds n unused** means leased tokens that
    served nobody."
  - "**Store calls answered** counts the trips to the shared store that got an
    answer, so it is 0 while the store is down. This toy has no refill inside
    the second and no background refill."
  - "Choose _1 gateway_ with a count in each gateway, then switch to the shared
    store. Then send traffic to all 4 again, choose leases of size 15, and
    watch a customer within its limit get refused."
```

_Figure: Splitting the limit fails when traffic is uneven, sharing it costs a
call per request, and leases trade calls for stranded tokens._

With leases of 15, the gateways ask in turn and get 15, 15, 10, and 0 tokens.
Gateways 1 and 2 each end with 5 unused, while gateway 4 refuses all 10 of its
requests. The customer gets 30 of the 40 it paid for, at 4 store calls. With
leases of 5, all 40 pass at 8 calls, and the shared store needs 40 calls. A
smaller batch strands less and asks more often.

## Comparison

| Requirement               | 1. Counter in each server            | 2. Shared store            | 3. Leases                              |
| ------------------------- | ------------------------------------ | -------------------------- | -------------------------------------- |
| Added delay               | None to speak of                     | One round trip per request | None for most busy traffic             |
| At most 10% over the plan | Yes, until the gateway count changes | Yes, except in a failover  | Yes, about 8% at worst on 20 gateways  |
| Honest customer refused   | Often, if traffic is uneven          | No                         | Sometimes, by stranded tokens          |
| Daily quota               | Lost on restart, split 20 ways       | Exact, unless writes lost  | Nearly: dropped tokens stay counted    |
| Store load at the peak    | None                                 | 50,000 calls a second      | About 26,000 with the givens above     |
| Store fails               | Nothing happens                      | Needs a fallback           | Leases carry on briefly, then fallback |
| Parts to run              | Nothing new                          | Store                      | Store, lease logic                     |

## Recommendation

**Pick Solution 2.** A customer buys the limit, so it must be right in both
directions. The 5 ms budget easily holds a 0.5 ms round trip. Leases would save
store calls that you can afford, and could refuse a paying customer.

**Choose differently when:**

- **Limits only protect your servers.** Use Solution 1. Approximate limits are
  normal: Amazon API Gateway calls its throttles best-effort targets[^apigw].
- **No request may wait for the store.** Leases are not enough, because a
  gateway with no token still asks and waits. Use Solution 1, or admit first and
  report later, and accept the overshoot.
- **Servers span continents.** A far store breaks the delay budget, so put a
  store in each region and give each a share of each limit.
- **Traffic grows tenfold, mostly from few customers.** Lease only to them.

## Failure modes

### The store is down

Each limit needs an answer in advance. **Fail open** means admit requests when
you cannot check. **Fail closed** means refuse them.

| Limit                      | When the store fails                                                  | Why                                          |
| -------------------------- | --------------------------------------------------------------------- | -------------------------------------------- |
| General rate               | Open, under a local bucket on each gateway: 10 a second, bursts of 20 | A limiter fault must not stop the API        |
| Daily quota                | Open, and repair the count from request logs                          | Money can be settled later                   |
| Report export, login tries | Closed                                                                | Each one is expensive or a guess at a secret |

Stripe advises the same default, so that a limiter bug or a Redis outage leaves
the API working[^stripe]. The local bucket keeps "open" from meaning
"unlimited". It holds twice the gateway's share, so a customer can reach at most
20 × 10 = 200 a second with bursts of 400, double the plan. One whose traffic
reaches two gateways gets only 20 a second, a real cost for the minutes an
outage lasts.

Do not wait 5 ms for a dead store on every request. After repeated failures,
stop calling it and test now and then
([circuit breaker](../reliability/circuit-breaker.md)).

Both answers bend a requirement, so agree on them in advance. Open can exceed
the plan by far more than 10%. Closed means that no one can export a report or
log in until the store returns.

### A store failover forgets recent charges

By default, Redis copies writes to a standby **replica** without waiting, so
recent ones can be lost when the replica takes over[^cluster]. The customer then
gets those tokens back. A bucket never holds more than its burst, so the extra
is at most about 200 general requests. That breaks the 10% rule for a moment.
Accept it, and do not use the store as the billing record.

### One customer floods you

All of one account's requests reach the same store process, and refused ones
cost a check too. So a gateway that hears "empty" remembers it until the retry
time and refuses from memory. For the general limit that is 10 ms, so 20
gateways send at most 2,000 refused checks a second, however hard the customer
pushes. Envoy's rate limit service can cache over-limit keys in a similar
way[^envoy]. A very large customer within its limit is a
[hot key](./hot-key.md), a key that gets far more traffic than the rest: give it
leases.

### Changing rules without a deploy

Keep rules in a small database, each version numbered. Each gateway holds a copy
in memory and checks for a new version every few seconds, so no request waits to
read a rule. The limits travel to the script as arguments, so a new number
applies on the next request. A typing mistake that turns 100 into 1 also reaches
everyone fast, so:

- **Validate** each rule, and keep the last good set.
- **Try it in shadow** first: count what it would refuse without refusing.
  Stripe advises launching each limiter this way, with a switch that turns it
  off[^stripe]. The Envoy service has a shadow mode and reloads rules while
  running[^envoy].

### What the caller sees

A refused request gets status **429 Too Many Requests**. It may carry
`Retry-After`, the wait before trying again[^rfc6585], as whole seconds or a
date[^rfc9110]. The next token is 10 ms away, but the header counts whole
seconds, so round up to 1.

An IETF draft defines more fields, so a client can slow down before it is
refused. The two used here are below, and a third, `RateLimit-Partition`, says
which request properties a quota is counted by[^draft]. Version 12, of November
2026, is still a draft, so names can change.

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 1
RateLimit-Policy: "second";q=100;w=1, "day";q=1000000;w=86400
RateLimit: "second";a=0;w=1
```

`RateLimit-Policy` states the rules: `q` is the quota and `w` the window in
seconds. It has no field here for a bucket's burst. `RateLimit` states what is
left: `a` is the available quota, and `w` the seconds it applies to. The draft
says `Retry-After` should not point earlier than that window's end, and suggests
spreading out reset times so that clients do not all return together[^draft]. It
also names a problem type, `quota-exceeded`, for a structured error
body[^draft]. Return **503** instead when your service, not the caller, is the
problem.

## In an interview

**Open with:** Who is limited? Is the limit a promise or a guard for servers?
How much delay may the check add? If the limiter breaks, should requests pass?

**Say it in one breath:** "A token bucket per account in Redis, updated by one
atomic script with Redis's clock. If Redis fails we fall back to rough local
buckets, except for logins and expensive actions, which we refuse."

**Expect these follow-ups:**

- _Why not route each customer to one gateway?_ It can work with
  [consistent hashing](../core-concepts/consistent-hashing.md), but a gateway
  change moves counts and one large customer lands on one machine.
- _What if requests cost different amounts?_ Let a request take several tokens.

## Self-check

<details>
<summary>Why must checking two limits and charging both be one step?</summary>

Otherwise two gateways can both see the last token, and a request can be charged
to one limit and then refused by another.

</details>

<details>
<summary>The check may now add no delay at all. What changes?</summary>

Gateways must decide from their own memory and tell the store later. Leases
alone are not enough, because a gateway with no token still waits. The limit
becomes approximate, so you must say how much over it is acceptable.

</details>

<details>
<summary>Why does the login limit fail closed while the general limit fails open?</summary>

For general traffic, refusing everyone would be worse than admitting some extra
requests. A login limit guards against guessing passwords, so admitting attempts
without a count is worse than pausing logins.

</details>

## Related

- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md) — the
  counting algorithms compared.
- [Redis](../core-technologies/redis.md) — scripts, clusters, and failover.
- [Atomic Operations](../concurrency-and-transactions/atomic-operations.md) —
  why check and add must be one step.
- [One Key Gets Most of the Traffic](./hot-key.md) — the flooding customer.

## Sources

[^drl]:
    Raghavan, Vishwanath, Ramabhadran, Yocum, Snoeren. "Cloud Control with
    Distributed Rate Limiting." ACM SIGCOMM, 2007.
    <https://cseweb.ucsd.edu/~snoeren/papers/drl-sigcomm07.pdf>

[^faq]:
    Redis. "Redis FAQ." Redis documentation. Accessed December 2026.
    <https://redis.io/docs/latest/develop/get-started/faq/>

[^stripe]:
    Paul Tarjan. "Scaling your API with rate limiters." Stripe blog, 2017.
    <https://stripe.com/blog/rate-limiters>

[^eval]:
    Redis. "Scripting with Lua." Redis documentation. Accessed December 2026.
    <https://redis.io/docs/latest/develop/programmability/eval-intro/>

[^increx]:
    Redis. "INCREX." Redis command reference, since Redis 8.8. Accessed
    December 2026. <https://redis.io/docs/latest/commands/increx/>

[^cluster]:
    Redis. "Redis cluster specification." Redis documentation. Accessed
    December 2026.
    <https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/>

[^doorman]:
    Jos Visser, Ric Szopa. "Doorman: Global Distributed Client-Side Rate
    Limiting." Design document, YouTube's Doorman repository (archived), GitHub.
    Accessed December 2026.
    <https://github.com/youtube/doorman/blob/master/doc/design.md>

[^cloudflare]:
    Julien Desgats. "How we built rate limiting capable of scaling to millions
    of domains." Cloudflare blog, 2017.
    <https://blog.cloudflare.com/counting-things-a-lot-of-different-things/>

[^pingora]:
    Cloudflare. "pingora-limits: estimator.rs." Pingora repository, GitHub.
    Accessed December 2026.
    <https://github.com/cloudflare/pingora/blob/main/pingora-limits/src/estimator.rs>

[^apigw]:
    Amazon Web Services. "Throttle requests to your REST APIs for better
    throughput in API Gateway." API Gateway Developer Guide. Accessed
    December 2026.
    <https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html>

[^envoy]:
    Envoy Project. "ratelimit: README." GitHub. Accessed December 2026.
    <https://github.com/envoyproxy/ratelimit>

[^rfc6585]:
    Nottingham, Fielding. "Additional HTTP Status Codes." RFC 6585, section 4,
    IETF, 2012. <https://www.rfc-editor.org/rfc/rfc6585>

[^rfc9110]:
    Fielding, Nottingham, Reschke. "HTTP Semantics." RFC 9110, section 10.2.3,
    IETF, 2022. <https://www.rfc-editor.org/rfc/rfc9110>

[^draft]:
    Polli, Martinez, Miller. "RateLimit header fields for HTTP."
    draft-ietf-httpapi-ratelimit-headers-12, IETF, November 2026. Work in
    progress.
    <https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/12/>
