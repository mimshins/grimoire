---
title: Cache Stampede and Singleflight
summary:
  A hot cache entry that expires is rebuilt by every request that misses it at
  once; coalescing, locks, stale answers, and early refresh cut that herd to one
  rebuild.
type: concept
status: draft
tags: [caching, performance, concurrency, fault-tolerance]
last-verified: 2026-11-19
aliases: [cache stampede, dogpile effect, dog-piling, cache miss storm]
terms:
  Singleflight: "#coalescing-inside-one-process"
  Request coalescing: "#coalescing-inside-one-process"
  Stale-while-revalidate: "#serving-stale-while-revalidating"
  Soft TTL: "#serving-stale-while-revalidating"
  Probabilistic early expiration: "#probabilistic-early-expiration"
  XFetch: "#probabilistic-early-expiration"
  Refresh-ahead: "#background-refresh"
  TTL jitter: "#ttl-jitter"
requires:
  - ../core-concepts/caching.md
---

# Cache Stampede and Singleflight

## TL;DR

- A _cache stampede_: a hot entry expires or is evicted, and every request that
  misses it recomputes the same value against the store at once. The herd is
  request rate × recompute time, so expensive values on hot keys suffer most.
- **Coalescing** (Go's `singleflight`) runs one call per key in a process and
  shares its result — still one recompute per instance across a fleet.
- **A lock in the shared cache** gets the fleet to one recompute; **serving
  stale** while it runs means nobody waits for it.
- **Probabilistic early expiration** (XFetch) refreshes before expiry with no
  coordination; **background refresh** and **TTL jitter** remove or spread the
  expiry moment.
- Each defence moves the cost — to waiting, staleness, early recomputes, or a
  lock that can be lost. A hot key usually gets two.

## Why it matters

[Caching](../core-concepts/caching.md) introduces the stampede in
[one section](../core-concepts/caching.md#stampedes); this entry takes it apart:
how each defence works, what it costs, and how it fails.

A hot entry absorbs the most reads, so when it expires the shield drops exactly
where the load is highest. Every request between the expiry and the first
rewrite misses and starts the same recomputation; the herd is the request rate
times the recompute time[^xfetch]. A key read 2,000 times a second whose value
takes 0.8 s to build is rebuilt 2,000 × 0.8 = 1,600 times; with a 5 ms value it
is rebuilt 10 times.

The herd also feeds itself: concurrent recomputes slow each other down, so each
takes longer and more requests arrive in time to join[^xfetch]. Expiry is not
the only trigger. An eviction, a delete on every write to a busy key[^memcache],
or a server joining with an
[empty cache](./thundering-herd.md#cold-starts)[^aws-builders] opens the same
window. The general pattern — many waiters released by one event — is the
[thundering herd](./thundering-herd.md).

## How it works

The defences attack three things: how many requests may recompute (coalescing, a
lock), whether anyone waits for the recompute (serving stale), and whether
expiry is one moment at all (early expiration, background refresh, jitter).

```figure
name: stampede-timeline
alt:
  Eight instances, three requests each per tick, around a hot key's expiry. No
  defence sends all 24 requests to the database; singleflight 8; a lock 1 while
  the rest wait; serving stale 1 while the rest get the old value; early
  refresh 3, before the TTL ends.
guide:
  - "**Each row** is an application instance; each column is a 500 ms tick with
    three requests per instance."
  - "**A dot** is a hit, **a solid block** a recompute that called the
    database, **an outline** a request waiting on another's recompute, and **a
    half block** an answer with the old value."
  - "**The vertical line** is where the TTL ends. **The bars** count database
    calls started per tick against a capacity of 4; **worst ms** is the
    slowest response (a recompute takes 500 ms, a hit about 1 ms)."
  - "Try **step** across tick 5 with each defence, then step back through
    **probabilistic early refresh** to see when it fired (its draws are
    seeded)."
```

_Figure: The defences cut the database calls at expiry from 24 to one per
instance, then to one — but only serving stale and early refresh do it without
making anyone wait._

### Coalescing inside one process

_Request coalescing_ keeps a table of calls in flight, keyed by cache key. The
first request for a key runs the recompute; duplicates that arrive meanwhile
wait and take its result. In Go's `golang.org/x/sync/singleflight`,
`Group.Do(key, fn)` keeps one execution of `fn` in flight per key; a duplicate
waits for it and receives the same results, with `shared` reporting whether they
went to more than one caller. `DoChan` returns a channel instead, so a caller
can stop waiting — `Do` takes no context or timeout — and `Forget(key)` makes
later calls run `fn` again instead of joining[^singleflight].

```go
var group singleflight.Group

func LoadPage(ctx context.Context, id string) (any, error) {
	if page, ok := cache.Get(id); ok {
		return page, nil
	}
	page, err, _ := group.Do(id, func() (any, error) {
		// Detached: one caller's cancellation must not fail every waiter.
		page, err := db.BuildPage(context.WithoutCancel(ctx), id)
		if err == nil {
			cache.Set(id, page, time.Minute)
		}
		return page, err
	})
	return page, err
}
```

Other runtimes have the same idea. Caffeine's `cache.get(key, fn)` computes and
inserts a missing value atomically[^caffeine-population]; nginx's
`proxy_cache_lock` lets one request at a time populate a new cache
element[^nginx]; Amazon names request coalescing, in servers or in external
caches, as its remedy for the herd[^aws-builders]. Its limit is that the table
lives in one process: with _N_ instances an expiry still costs _N_ recomputes,
and every waiter still waits the full recompute time.

### A lock across instances

To get one recompute for the fleet, the instances must agree on who does it, and
the shared cache is the natural place. In
[Redis](../core-technologies/redis.md), `SET lock:page token NX EX 5` creates
the key only if it is absent and deletes it on its own after 5 seconds; the
holder releases it with a script that deletes the key only if it still holds its
token[^redis-set]. The winner recomputes and writes the value; the others wait
and read again, or answer with a stale copy.

The lock is really a [lease](../distributed-coordination/leases-and-fencing.md):
it must expire, or a crashed holder blocks the key for good, and that expiry is
the hard part[^xfetch]. It must outlast the recompute, or a second instance
starts one; it must be short, because if the holder dies nobody refreshes the
key until it expires. It also costs an extra write per recompute. nginx exposes
both edges: `proxy_cache_lock_age` lets one more request through if the first
has not finished in time, and after `proxy_cache_lock_timeout` the waiters go to
the origin themselves[^nginx].

A holder that stalls past its lease can still overwrite a newer value; the TTL
bounds that, and a
[fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens)
prevents it. Redis points to
[Redlock](../distributed-coordination/leases-and-fencing.md#the-redlock-debate)
for a fault-tolerant lock[^redis-set]; a stampede lock need not be one, since a
rare second recompute breaks nothing.

### Serving stale while revalidating

Coalescing and locks both make someone wait. Serving stale removes the wait:
keep the old value past its freshness and hand it out while one request
refreshes it. The entry gets two lifetimes — a _soft TTL_ after which it should
be refreshed, and a hard TTL after which it may not be served. Amazon's clients
refresh past the soft TTL and, if the dependency fails, keep the old data until
the hard TTL[^aws-builders].

HTTP calls it `stale-while-revalidate`. `max-age=600, stale-while-revalidate=30`
means fresh for 600 s, then servable stale for 30 s more while the cache
revalidates without blocking. A refresh starts only if a request lands inside
that window, so a sparse key still blocks some requests; `stale-if-error` covers
origin errors the same way[^rfc5861]. [CDNs](../networking-and-security/cdn.md)
do it at the edge: on Cloudflare the first request after expiry triggers a
background revalidation and gets the stale copy at once, as does every request
until the origin answers[^cloudflare]. nginx does it with
`proxy_cache_use_stale updating`[^nginx].

In an application cache, store the soft expiry inside the value and set the hard
TTL on the key. The refresh itself still needs a lock or coalescing, or every
reader past the soft TTL starts one. The cost is staleness up to the hard TTL —
fine for a product page, wrong for an account balance.

### Probabilistic early expiration

Instead of coordinating, each request may recompute a little before expiry, with
a probability that rises as expiry nears; if one does so early enough, nobody
sees a miss. _XFetch_ stores Δ, the time the last recompute took, beside the
value. On a miss, or when `now − Δ · β · ln(rand()) ≥ expiry`, the read
recomputes and records the new Δ[^xfetch]. Since `ln(rand())` is negative, that
term is a random head start: exponential, scaled by Δ, with mean β · Δ. At _r_
seconds before expiry, one read fires with probability `exp(−r / (β · Δ))`.

Scaling by Δ ties the head start to how long a refresh takes. The paper proves
the exponential choice optimal and shows it needs no tuning to the request rate:
a higher rate makes refreshes come earlier, but only moderately[^xfetch]. β
defaults to 1; raising it buys smaller stampedes with earlier refreshes. On a
week of requests for one popular Goodreads item with a 10 s regeneration, β =
1.5 kept the average stampede under two recomputes[^xfetch].

The costs: refreshes come before they are due, a few may overlap, and evictions
are not foreseen — only expiry. It suits caches with plain get and set, such as
memcached, that offer no locking[^xfetch].

### Background refresh

_Refresh-ahead_ takes the recompute off the read path. A separate job that
recomputes hot values on a schedule prevents stampedes outright, but it must be
kept running and monitored, must know which keys to refresh, and refreshes keys
nobody reads[^xfetch]. The read-triggered form needs no job: Caffeine's
`refreshAfterWrite` makes an entry eligible for refresh after a set time, starts
the reload asynchronously on the next read, and returns the old value meanwhile;
a failed reload keeps the old value, and with `expireAfterWrite` an entry nobody
reads still expires[^caffeine-refresh].

### TTL jitter

Many keys written together with the same TTL — after a deploy, a restart, or a
bulk warm-up — expire together, and the herd spans thousands of keys. A random
offset on each TTL spreads them out; Twitter found clients scattering TTLs over
a fixed range for this reason and calls it TTL jitter[^twitter]. It does nothing
for a single hot key, which still expires at some moment.

## Trade-offs

Coalescing and locks cost waiting; serving stale costs freshness; XFetch and
background refresh cost recomputes nobody asked for yet. A common combination is
soft and hard TTLs, a refresh lock, singleflight in front so each instance tries
the lock once, and jittered TTLs. XFetch fits when the cache has no lock or a
value may never be stale. A key whose rate × recompute time is near one needs
none of this — most keys are not hot enough to stampede.

## Failure modes

- **One recompute per instance.** Singleflight alone looks fine on eight
  instances and sends forty recomputes once an autoscaler grows the fleet to
  forty. Coordinate in the shared cache when the fleet size is not fixed.
- **A lost lock holder.** The key is not refreshed until the lock
  expires[^xfetch]; with no stale copy, requests wait or fail until then. A lock
  that expires mid-recompute lets a second one start — and a slow store makes
  that more likely, feeding the overload.
- **Stale for too long.** A refresh that keeps failing leaves the cache
  answering with old data. RFC 5861 stops after its window[^rfc5861]; an
  application cache needs its own hard TTL and an alert on value age.
- **β set too high.** Reads refresh long before expiry and the key recomputes
  far more often than its TTL suggests — in the worked example, β = 4 refreshes
  a 60 s value about 30 s early.
- **An error shared with every waiter.** A `singleflight` duplicate receives the
  original call's results, error included[^singleflight], so one timeout fails
  everyone who joined; a call that hangs hangs them all, since `Do` waits for
  the original to complete. Use `DoChan` with a deadline, keep the old value on
  a failed refresh as Caffeine does[^caffeine-refresh], and cache errors, if at
  all, with their own short TTL[^aws-builders].

## In practice

- **Facebook's memcache leases.** On a miss, memcached gives the client a lease
  token bound to the key, at most once every 10 seconds per key; other clients
  are told to wait briefly and retry, by which time the value is often back. For
  keys prone to herds this cut the peak database query rate from 17,000 to 1,300
  per second. A deleted value is kept briefly, so clients that can tolerate it
  get stale data instead of waiting[^memcache]. The cache server itself is the
  lock.
- **nginx, Cloudflare, and Caffeine** ship the other defences as settings and
  library calls, described above[^nginx][^cloudflare][^caffeine-refresh].

## Worked example

**The situation.** A catalog service runs 8 instances and caches each rendered
category page in a shared Redis for 60 s. The deals page takes 2,000 requests a
second across the fleet. Building it is an aggregation that takes 0.8 s, and the
database can run about 20 of those at once before every query slows. These are
givens of the exercise. The goal: no expiry pushes the database past 20, and
users do not wait.

**Step 1 — Size the herd.** With no defence, 2,000 × 0.8 = 1,600 recomputes
start at each expiry — 80 times the budget (a simulation of 400 expiries gives
1,601 on average), and more in reality, since overload stretches the 0.8 s.

**Step 2 — Coalesce in each process.** Singleflight cuts it to one recompute per
instance: 8, inside the budget. But every request in the 0.8 s window — about
1,600 at each expiry — now waits up to 0.8 s, and a sale that scales the fleet
to 40 instances means 40 recomputes, twice the budget.

**Step 3 — Serve stale behind a lock.** Store the page with a soft expiry of 60
s inside the value and a hard TTL of 300 s on the key. The first reader past the
soft expiry takes `SET lock NX EX 5` and refreshes in the background; every
other request, on any instance, gets the old page. That is one recompute per
expiry whatever the fleet size, and nobody waits. The 5 s lease is six times the
rebuild, so it does not lapse in normal operation; if its holder dies, the next
attempt comes 5 s later while stale pages keep flowing.

**Step 4 — Or do without the lock.** If the page may never be served past 60 s,
XFetch refreshes it before expiry instead. Simulated with per-instance
singleflight over 400 expiries, β = 1 averages 2.30 recomputes per expiry
(worst 7) and refreshes 6.4 s early; β = 2 averages 1.54 (worst 5), 13.7 s
early. Every β from 0.5 to 4 stays inside the budget of 20; the difference is
how often the page is built.

```chart
type: bar
title: Recomputes of the deals page per hour
subtitle: XFetch by β, 2,000 requests a second, 60 s TTL, 0.8 s rebuild
labels: ["β 0.5", "β 1", "β 2", "β 4"]
series:
  - name: XFetch
    values: [456, 186, 130, 146]
  - name: XFetch + singleflight
    values: [257, 152, 118, 143]
source:
  Simulation, `scripts/experiments/cache-stampede.mjs` (400 expiries per bar,
  seeded).
```

_Figure: A small β pays in stampedes, a large one in refreshes that come too
early; the cost is lowest in between._

The TTL alone would cost about 59 builds an hour (3,600 ÷ 60.8); β = 2 with
singleflight costs 118 — twice that, and still trivial for the database.

**Step 5 — Check a failure.** The database stalls for 10 s during a refresh.
Under the stale design the lock lapses after 5 s, a second refresh tries, and
users get a page about 10 s past its soft expiry, well inside the hard TTL.
Under singleflight alone, every request that joins an instance's stalled call —
250 a second, about 2,500 per instance — gets the same timeout error.

**The result.** A soft TTL with a 5 s refresh lock holds the deals page to one
build per minute with no waiting; XFetch at β = 1 or 2 is the fallback when
stale pages are not allowed. Neither covers a cold start after a Redis failover,
when there is no stale copy, nor the quieter pages warmed together at deploy,
which need jittered TTLs.

## In an interview

**Bring it up when** a design caches something expensive on a hot key — a home
feed, a celebrity profile — and someone asks what happens when it expires.

**Say it in one breath:** "When the hot key expires every concurrent miss would
hit the database, so I keep a soft and a hard TTL: past the soft one, one
request takes a short Redis lock and refreshes in the background while everyone
else gets the old value, and singleflight in each process keeps lock attempts to
one per instance." **The cost to name:** answers up to the hard TTL old, and a
lock expiry to tune.

**Expect these follow-ups:**

- The lock holder crashes. What do the others see, and for how long?
- Why is singleflight alone not enough?
- The value may never be served stale. What then?
- The entry was evicted, not expired. Which defences still help?

## Self-check

<details>
<summary>Key A is read 50 times a second and takes 20 ms to build; key B is read 5 times a second and takes 4 s. Which stampedes worse?</summary>

Key B. The herd is rate × recompute time: 50 × 0.02 = 1 for A, 5 × 4 = 20 for B.
A cheap value barely stampedes even on a hot key.

</details>

<details>
<summary>You added singleflight, and the database still sees 30 concurrent rebuilds at expiry. Why?</summary>

Singleflight coalesces only inside one process; with 30 instances, each runs its
own rebuild. Fixing it takes coordination in the shared cache — a lock or lease
— or keeping the rebuild off the read path.

</details>

<details>
<summary>Why does XFetch store the recompute time Δ with the value?</summary>

The head start must scale with how long a refresh takes: a 10 s refresh has to
start seconds before expiry, a 10 ms one only milliseconds before. Multiplying
the random draw by Δ fits the rule to each value without tuning.

</details>

<details>
<summary>Your refresh lock expires after 2 s, but the rebuild sometimes takes 3 s. What do you see?</summary>

A second instance takes the lapsed lock and starts another rebuild while the
first still runs; under load rebuilds slow down and this happens more often. If
the slow first writer finishes last, it can overwrite the newer value. Size the
lease above the slowest rebuild you expect.

</details>

## Related

- [Caching](../core-concepts/caching.md) — the patterns, TTLs, and eviction this
  entry assumes.
- [Thundering Herd](./thundering-herd.md) — the general shape, outside caches.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — why
  an expiring lock can have two holders, and how fencing stops a late writer.
- [Redis](../core-technologies/redis.md) — where these locks and TTLs live.
- [Concurrency Primitives](../concurrency-and-transactions/concurrency-primitives.md)
  — the mutexes and channels singleflight is built from.
- [CDNs and Edge Servers](../networking-and-security/cdn.md) — where
  `stale-while-revalidate` is usually configured.

## Sources

[^xfetch]:
    Vattani, Chierichetti, Lowenstein. "Optimal Probabilistic Cache Stampede
    Prevention." PVLDB 8(8), 2015.
    <https://www.vldb.org/pvldb/vol8/p886-vattani.pdf>

[^memcache]:
    Nishtala et al. "Scaling Memcache at Facebook." NSDI 2013.
    <https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/nishtala>

[^singleflight]:
    The Go Authors. "Package singleflight." golang.org/x/sync documentation.
    <https://pkg.go.dev/golang.org/x/sync/singleflight>

[^caffeine-population]:
    Manes. "Population." Caffeine wiki.
    <https://github.com/ben-manes/caffeine/wiki/Population>

[^caffeine-refresh]:
    Manes. "Refresh." Caffeine wiki.
    <https://github.com/ben-manes/caffeine/wiki/Refresh>

[^nginx]:
    nginx. "Module ngx_http_proxy_module" (proxy_cache_lock,
    proxy_cache_use_stale).
    <https://nginx.org/en/docs/http/ngx_http_proxy_module.html>

[^aws-builders]:
    Chhabra. "Caching challenges and strategies." Amazon Builders'
    Library, 2019.
    <https://aws.amazon.com/builders-library/caching-challenges-and-strategies/>

[^redis-set]:
    Redis. "SET" (Patterns). Redis command reference.
    <https://redis.io/docs/latest/commands/set/>

[^rfc5861]:
    Nottingham. "HTTP Cache-Control Extensions for Stale Content." RFC
    5861, 2010. <https://www.rfc-editor.org/rfc/rfc5861>

[^cloudflare]:
    Cloudflare. "Origin Cache Control." Cloudflare Cache (CDN) documentation.
    <https://developers.cloudflare.com/cache/concepts/cache-control/>

[^twitter]:
    Yang, Yue, Rashmi. "A Large Scale Analysis of Hundreds of In-memory Cache
    Clusters at Twitter." OSDI 2020.
    <https://www.usenix.org/conference/osdi20/presentation/yang>
