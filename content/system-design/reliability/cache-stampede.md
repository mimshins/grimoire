---
title: Cache Stampede and Singleflight
summary:
  A hot cache entry that expires is rebuilt by every request that misses it at
  once. Coalescing, locks, stale answers, and early refresh cut that herd to one
  rebuild.
type: concept
status: reviewed
tags: [caching, performance, concurrency, fault-tolerance]
last-verified: 2026-12-30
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

- In a _cache stampede_, a hot entry expires or the cache evicts it. Then every
  request that misses it recomputes the same value against the store at once.
  The herd is request rate × recompute time, so expensive values on hot keys
  suffer most.
- **Coalescing** (Go's `singleflight`) runs one call per key in a process and
  shares its result. Across a fleet, that is still one recompute per instance.
- **A lock in the shared cache** gets the fleet to one recompute. **Serving
  stale** while the recompute runs means that nobody waits for it.
- **Probabilistic early expiration** (XFetch) refreshes before expiry with no
  coordination. **Background refresh** and **TTL jitter** remove or spread the
  expiry moment.
- Each defence moves the cost: to waiting, staleness, early recomputes, or a
  lock that can be lost. A hot key usually gets two.

## Why it matters

[Caching](../core-concepts/caching.md) introduces the stampede in
[one section](../core-concepts/caching.md#stampedes). This entry takes it apart:
how each defence works, what it costs, and how it fails.

A hot entry absorbs the most reads, so when it expires the shield drops exactly
where the load is highest. Every request between the expiry and the first
rewrite misses and starts the same recomputation. So the herd is the request
rate times the recompute time[^xfetch]. For example, take a key that you read
2,000 times a second and whose value takes 0.8 s to build. You rebuild it 2,000
× 0.8 = 1,600 times. With a 5 ms value you rebuild it 10 times.

The herd also feeds itself. Concurrent recomputes slow each other down, so each
takes longer, and more requests arrive in time to join[^xfetch]. Expiry is not
the only trigger. An eviction, a delete on every write to a busy key[^memcache],
or a server that joins with an
[empty cache](./thundering-herd.md#cold-starts)[^aws-builders] opens the same
window. The general pattern, where one event releases many waiters, is the
[thundering herd](./thundering-herd.md).

## How it works

The defences attack three things:

- how many requests may recompute (coalescing, a lock)
- whether anyone waits for the recompute (serving stale)
- whether expiry is one moment at all (early expiration, background refresh,
  jitter)

```figure
name: stampede-timeline
alt:
  Eight instances, three requests each per tick, around a hot key's expiry. With
  no defence, all 24 requests reach the database. Singleflight sends 8. A lock
  sends 1 while the rest wait. Serving stale sends 1 while the rest get the old
  value. Early refresh sends 3, before the TTL ends.
guide:
  - "**Each row** is an application instance, and each column is a 500 ms tick
    with three requests per instance."
  - "**A dot** is a hit, and **a solid block** is a recompute that called the
    database. **An outline** is a request waiting on another's recompute, and
    **a half block** is an answer with the old value."
  - "**The vertical line** is where the TTL ends. **The bars** count database
    calls started per tick against a capacity of 4. The **worst ms** value is
    the slowest response (a recompute takes 500 ms, a hit about 1 ms)."
  - "Try **step** across tick 5 with each defence, then step back through
    **probabilistic early refresh** to see when it fired (its draws are
    seeded)."
```

_Figure: The defences cut the database calls at expiry from 24 to one per
instance, then to one. Only serving stale does it without making anyone wait.
Early refresh moves a few calls before expiry, and only the reads that refresh
wait._

Step across tick 5 and read its database calls and its **worst ms**. With no
defence, 24 calls hit a database that can take 4. The slowest response takes 500
ms. Singleflight still sends 8, twice the capacity. The lock sends 1, but its
worst response stays at 500 ms, because the other readers wait for that one.
Serving stale also sends 1, and its worst response is about 1 ms.

### Coalescing inside one process

_Request coalescing_ keeps a table of calls in flight, keyed by cache key. The
first request for a key runs the recompute. Duplicates that arrive meanwhile
wait and take its result. In Go's `golang.org/x/sync/singleflight`,
`Group.Do(key, fn)` keeps one execution of `fn` in flight per key. A duplicate
waits for it and receives the same results, and `shared` reports whether they
went to more than one caller. `Do` takes no context or timeout. So `DoChan`
returns a channel instead, which lets a caller stop waiting. `Forget(key)` makes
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

Other runtimes have the same idea:

- Caffeine's `cache.get(key, fn)` computes and inserts a missing value
  atomically[^caffeine-population].
- nginx's `proxy_cache_lock` lets one request at a time populate a new cache
  element[^nginx].
- Amazon names request coalescing, in servers or in external caches, as its
  remedy for the herd[^aws-builders].

The limit of coalescing is that the table lives in one process. With _N_
instances an expiry still costs _N_ recomputes, and every waiter still waits the
full recompute time.

### A lock across instances

To get one recompute for the fleet, the instances must agree on who does it, and
the shared cache is the natural place. In
[Redis](../core-technologies/redis.md), `SET lock:page token NX EX 5` creates
the key only if it is absent, and Redis deletes the key on its own after 5
seconds. The holder releases the lock with a script that deletes the key only if
it still holds its token[^redis-set]. The winner recomputes and writes the
value. The others wait and read again, or they answer with a stale copy.

The lock is really a [lease](../distributed-coordination/leases-and-fencing.md).
It must expire, or a crashed holder blocks the key for good, and that expiry is
the hard part[^xfetch]. The lease must outlast the recompute, or a second
instance starts one. It must also be short, because if the holder dies, nobody
refreshes the key until the lease expires. The lock also costs an extra write
per recompute. nginx exposes both edges. `proxy_cache_lock_age` lets one more
request through if the first did not finish in time. After
`proxy_cache_lock_timeout`, the waiters go to the origin themselves[^nginx].

A holder that stalls past its lease can still overwrite a newer value. Here the
page shows a price, which drops from 25 to 20 while instance A stalls.

```mermaid
sequenceDiagram
    accTitle: A stalled lock holder overwrites a newer page
    accDescr: Instance A takes the lock, reads price 25, and stalls. The price changes to 20 and the lock expires. Instance B takes the lock, reads 20, and writes the new page. A wakes and writes the old page with 25 over it.
    participant A as Instance A
    participant R as Redis
    participant D as Database
    participant B as Instance B
    A->>R: 0 s: SET lock NX EX 5
    R-->>A: OK
    A->>D: 1 s: read price
    D-->>A: 25
    Note over A: stalls
    Note over D: 3 s: price is now 20
    Note over R: 5 s: lock expires
    B->>R: 6 s: SET lock NX EX 5
    R-->>B: OK
    B->>D: 6 s: read price
    D-->>B: 20
    B->>R: 7 s: SET page, price 20
    A->>R: 9 s: SET page, price 25
```

_Figure: The lock expired as it should, but nothing stops its former holder from
writing. The cache now shows 25 while the database says 20._

The token check guards only the release of the lock. A's write is an ordinary
`SET`, so Redis accepts it, and readers see 25 until the page expires. The TTL
bounds that damage, and a
[fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens)
prevents it. Redis points to
[Redlock](../distributed-coordination/leases-and-fencing.md#the-redlock-debate)
for a fault-tolerant lock[^redis-set]. A stampede lock need not be
fault-tolerant, since a rare second recompute breaks nothing.

### Serving stale while revalidating

Coalescing and locks both make someone wait. Serving stale removes the wait: you
keep the old value past its freshness and hand it out while one request
refreshes it. The entry gets two lifetimes. After the _soft TTL_ it is due for a
refresh, and after the hard TTL the cache may not serve it. Amazon's clients
refresh past the soft TTL and, if the dependency fails, keep the old data until
the hard TTL[^aws-builders].

HTTP calls it `stale-while-revalidate`. `max-age=600, stale-while-revalidate=30`
means fresh for 600 s. After that, the cache may serve the stale copy for 30 s
more while it revalidates without blocking. A page stored at 10:00:00 is fresh
until 10:10:00. A reader at 10:10:12 gets the old copy at once and starts the
refresh. If nobody reads until 10:10:45, no refresh starts, the window is over,
and that reader waits. So a sparse key still blocks some requests.
`stale-if-error` covers origin errors the same way[^rfc5861].

[CDNs](../networking-and-security/cdn.md) do it at the edge. On Cloudflare the
first request after expiry triggers a background revalidation. That request gets
the stale copy at once, as does every request until the origin
answers[^cloudflare]. nginx needs two settings for this:
`proxy_cache_use_stale updating` and `proxy_cache_background_update on`. With
only the first, the request that starts the update waits for it, and the others
get the stale copy[^nginx].

In an application cache, store the soft expiry inside the value and set the hard
TTL on the key. The refresh itself still needs a lock or coalescing, or every
reader past the soft TTL starts one. The cost is staleness up to the hard TTL,
which is fine for a product page and wrong for an account balance.

### Probabilistic early expiration

Instead of coordinating, each request may recompute a little before expiry, with
a probability that rises as expiry nears. If one request does so early enough,
nobody sees a miss. _XFetch_ stores Δ, the time that the last recompute took,
beside the value. On a miss, or when `now − Δ · β · ln(rand()) ≥ expiry`, the
read recomputes and records the new Δ[^xfetch]. Since `ln(rand())` is negative,
that term is a random head start: exponential, scaled by Δ, with mean β · Δ. At
_r_ seconds before expiry, one read fires with probability `exp(−r / (β · Δ))`.

A page takes Δ = 0.8 s to build and gets 2,000 reads a second, with β = 1. At 8
s before expiry the probability is `exp(−10)`, about 1 in 22,000, so a refresh
in that second is unlikely. At 4 s it is `exp(−5)`, about 1 in 150. If no read
has refreshed the page by then, one almost certainly does so in that second.

Scaling by Δ ties the head start to how long a refresh takes. The paper proves
that the exponential choice is optimal among rules that do not know the request
rate. So it needs no tuning to that rate. A higher rate makes refreshes come
earlier, but only moderately[^xfetch]. β defaults to 1, and if you raise it, you
get smaller stampedes with earlier refreshes. On a week of requests for one
popular Goodreads item with a 10 s regeneration, β = 1.5 kept the average
stampede under two recomputes[^xfetch].

The method has costs. Refreshes come before they are due, and a few may overlap.
It foresees only expiry, not evictions. It suits caches with plain get and set,
such as memcached, that offer no locking[^xfetch].

### Background refresh

_Refresh-ahead_ takes the recompute off the read path. A separate job that
recomputes hot values on a schedule prevents stampedes outright. But you must
keep that job running and monitored, the job must know which keys to refresh,
and it refreshes keys that nobody reads[^xfetch].

The read-triggered form needs no job. Caffeine's `refreshAfterWrite` makes an
entry eligible for refresh after a set time, starts the reload asynchronously on
the next read, and returns the old value meanwhile. A failed reload keeps the
old value, and with `expireAfterWrite` an entry that nobody reads still
expires[^caffeine-refresh].

### TTL jitter

A deploy, a restart, or a bulk warm-up can write many keys together with the
same TTL. Those keys then expire together, and the herd spans thousands of keys.
A random offset on each TTL spreads them out. A study of Twitter's caches found
that some clients scatter TTLs over a fixed range for this reason. It calls this
TTL jitter[^twitter]. Jitter does nothing for a single hot key, which still
expires at some moment.

## Trade-offs

Coalescing and locks cost waiting, serving stale costs freshness, and XFetch and
background refresh cost recomputes that nobody asked for yet. A common
combination has these parts:

- soft and hard TTLs
- a refresh lock
- singleflight in front, so that each instance tries the lock once
- jittered TTLs

XFetch fits when the cache has no lock or a value may never be stale. Most keys
are not hot enough to stampede, and a key whose rate × recompute time is near
one needs none of this.

## Failure modes

The first two can bring the overload back to the database. The third is quieter:
users read old data, and no error tells them.

- **One recompute per instance.** Singleflight alone looks fine on eight
  instances, but it sends forty recomputes once an
  [autoscaler](../operations/autoscaling.md) grows the fleet to forty.
  Coordinate in the shared cache when the fleet size is not fixed.
- **A lost lock holder.** Nobody refreshes the key until the lock
  expires[^xfetch]. With no stale copy, requests wait or fail until then. A lock
  that expires mid-recompute lets a second recompute start. A slow store makes
  that more likely, which feeds the overload.
- **Stale for too long.** A refresh that keeps failing leaves the cache
  answering with old data. RFC 5861 says a cache should stop once its window has
  passed[^rfc5861]. An application cache needs its own hard TTL and an alert on
  value age.
- **β set too high.** Reads refresh long before expiry, and the key recomputes
  far more often than its TTL suggests. In the worked example, β = 4 refreshes a
  60 s value about 30 s early.
- **An error shared with every waiter.** A `singleflight` duplicate receives the
  original call's results, error included[^singleflight], so one timeout fails
  everyone who joined. A call that hangs also hangs them all, since `Do` waits
  for the original to complete. To limit this, do these things:
  - Use `DoChan` with a deadline.
  - Keep the old value on a failed refresh, as Caffeine does[^caffeine-refresh].
  - If you cache errors at all, give them their own short TTL[^aws-builders].

## In practice

- **Facebook's memcache leases.** On a miss, memcached gives the client a lease
  token bound to the key, by default only once every 10 seconds per key. It
  tells other clients to wait briefly and retry, and by then the value is often
  back. For keys prone to herds, this cut the peak database query rate from
  17,000 to 1,300 per second. Memcached also keeps a deleted value briefly, so
  clients that can tolerate it get stale data instead of waiting[^memcache]. The
  cache server itself is the lock.
- **nginx, Cloudflare, and Caffeine** ship the other defences as settings and
  library calls, described above[^nginx][^cloudflare][^caffeine-refresh].

## Worked example

**The situation.** A catalog service runs 8 instances and caches each rendered
category page in a shared Redis for 60 s. The deals page takes 2,000 requests a
second across the fleet. To build it, the service runs an aggregation that takes
0.8 s. The database can run about 20 of those at once before every query slows.
These are givens of the exercise. The goal is that no expiry pushes the database
past 20, and that users do not wait.

**Step 1 — Size the herd.** With no defence, 2,000 × 0.8 = 1,600 recomputes
start at each expiry, which is 80 times the budget. A simulation of 400 expiries
gives 1,601 on average. Reality is worse, since overload stretches the 0.8 s.

**Step 2 — Coalesce in each process.** Singleflight cuts it to one recompute per
instance, so 8, inside the budget. But every request in the 0.8 s window, about
1,600 at each expiry, now waits up to 0.8 s. Also, a sale that scales the fleet
to 40 instances means 40 recomputes, twice the budget.

**Step 3 — Serve stale behind a lock.** Store the page with a soft expiry of 60
s inside the value and a hard TTL of 300 s on the key. The first reader past the
soft expiry takes `SET lock NX EX 5` and refreshes in the background. Every
other request, on any instance, gets the old page. That is one recompute per
expiry whatever the fleet size, and nobody waits. The 5 s lease is six times the
rebuild, so it does not lapse in normal operation. If its holder dies, the next
attempt comes 5 s later while stale pages keep flowing.

**Step 4 — Or do without the lock.** If you may never serve the page past 60 s,
XFetch refreshes it before expiry instead. A simulation with per-instance
singleflight over 400 expiries gives these results:

- β = 1 averages 2.30 recomputes per expiry (worst 7) and refreshes 6.4 s early.
- β = 2 averages 1.54 (worst 5), 13.7 s early.

Every β from 0.5 to 4 stays inside the budget of 20. The difference is how often
the service builds the page.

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
  Simulation, `scripts/experiments/cache-stampede.ts` (400 expiries per bar,
  seeded).
```

_Figure: A small β pays in stampedes, a large one in refreshes that come too
early. The cost is lowest in between._

The TTL alone would cost about 59 builds an hour (3,600 ÷ 60.8). β = 2 with
singleflight costs 118, which is twice that and still trivial for the database.

**Step 5 — Check a failure.** The database stalls for 10 s during a refresh.
Under the stale design the lock lapses after 5 s, and a second refresh tries.
Users get a page about 10 s past its soft expiry, well inside the hard TTL.
Under singleflight alone, every request that joins an instance's stalled call
gets the same timeout error. That is 250 a second, about 2,500 per instance.

**The result.** A soft TTL with a 5 s refresh lock holds the deals page to one
build per minute with no waiting. When you may not serve stale pages, XFetch at
β = 1 or 2 is the fallback. Neither covers a cold start after a Redis failover,
when there is no stale copy. Neither covers the quieter pages that a deploy
warms together, and those need jittered TTLs.

## In an interview

**Bring it up when** a design caches something expensive on a hot key, such as a
home feed or a celebrity profile. The cue is someone asking what happens when it
expires.

**Say it in one breath:** "When the hot key expires, every concurrent miss would
hit the database. So I keep a soft and a hard TTL. Past the soft one, one
request takes a short Redis lock and refreshes in the background, while everyone
else gets the old value. Singleflight in each process keeps lock attempts to one
per instance." **The cost to name:** answers up to the hard TTL old, and a lock
expiry to tune.

**Expect these follow-ups:**

- The lock holder crashes. What do the others see, and for how long?
- Why is singleflight alone not enough?
- The value may never be served stale. What then?
- The entry was evicted, not expired. Which defences still help?

## Self-check

<details>
<summary>Key A is read 50 times a second and takes 20 ms to build. Key B is read 5 times a second and takes 4 s. Which stampedes worse?</summary>

Key B. The herd is rate × recompute time, so 50 × 0.02 = 1 for A and 5 × 4 = 20
for B. A cheap value barely stampedes even on a hot key.

</details>

<details>
<summary>You added singleflight, and the database still sees 30 concurrent rebuilds at expiry. Why?</summary>

Singleflight coalesces only inside one process, so with 30 instances, each runs
its own rebuild. To fix it, coordinate in the shared cache with a lock or lease,
or keep the rebuild off the read path.

</details>

<details>
<summary>Why does XFetch store the recompute time Δ with the value?</summary>

The head start must scale with how long a refresh takes. A 10 s refresh has to
start seconds before expiry, while a 10 ms one needs only milliseconds. When you
multiply the random draw by Δ, the rule fits each value without tuning.

</details>

<details>
<summary>Your refresh lock expires after 2 s, but the rebuild sometimes takes 3 s. What do you see?</summary>

A second instance takes the lapsed lock and starts another rebuild while the
first still runs. Under load, rebuilds slow down, so this happens more often. If
the slow first writer finishes last, it can overwrite the newer value. Make the
lease longer than the slowest rebuild that you expect.

</details>

## Related

- [Caching](../core-concepts/caching.md) — the patterns, TTLs, and eviction that
  this entry assumes.
- [Thundering Herd](./thundering-herd.md) — the general shape, outside caches.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — why
  an expiring lock can have two holders, and how fencing stops a late writer.
- [Redis](../core-technologies/redis.md) — where these locks and TTLs live.
- [Concurrency Primitives](../concurrency-and-transactions/concurrency-primitives.md)
  — the mutexes and channels singleflight is built from.
- [CDNs and Edge Servers](../networking-and-security/cdn.md) — where
  `stale-while-revalidate` is usually configured.
- [How Do You Keep a Cache and a Database Consistent?](../interview-problems/cache-database-consistency.md)
  — a lease that also stops a slow reader from caching a stale value.
- [One Key Gets Most of the Traffic. What Do You Do?](../interview-problems/hot-key.md)
  — coalescing and a short-lived local copy for one very busy key.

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
    proxy_cache_use_stale, proxy_cache_background_update).
    <https://nginx.org/en/docs/http/ngx_http_proxy_module.html>

[^aws-builders]:
    Brinkley, Chhabra. "Caching challenges and strategies." Amazon Builders'
    Library, 2019.
    <https://builder.aws.com/content/3K9TeXp6strMiJ4vhakpRD7BQWO/caching-challenges-and-strategies>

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
