---
title: Caching
summary:
  Keeping a copy of an answer close to where it is needed, so most reads never
  reach the slow source — at the price of stale data and new ways to fail.
type: concept
status: draft
tags: [caching, performance, distributed-systems]
last-verified: 2026-11-19
aliases: [cache]
terms:
  Hit rate: "#hit-miss-and-hit-rate"
  Cache-aside: "#reading-cache-aside-and-read-through"
  Read-through cache: "#reading-cache-aside-and-read-through"
  Write-through cache: "#writing-through-behind-and-around"
  Write-behind cache: "#writing-through-behind-and-around"
  TTL: "#expiry-and-invalidation"
  Cache invalidation: "#expiry-and-invalidation"
  Eviction policy: "#eviction"
  LRU: "#eviction"
  LFU: "#eviction"
---

# Caching

## TL;DR

- A cache keeps copies of answers somewhere faster or closer than their source.
  It works because access is skewed: a small share of the keys takes most of the
  requests.
- The number that matters is the **hit rate** — and the source lives on the
  misses. Going from 99% to 98% is one point of hit rate and double the load
  behind the cache.
- Every cached copy can be stale. A **TTL** bounds how stale; **invalidation**
  on write shortens it; nothing makes the cache and the source change in one
  step.
- Memory is finite, so a full cache evicts. **LRU** bets on recency, **LFU** on
  frequency, **FIFO** on neither — and each bet has a workload that beats it.
- A cache adds failure modes of its own: stampedes, hot keys, and a source that
  can no longer survive without it.

## Why it matters

A read-heavy service does the same work again and again. At Facebook, users
consume an order of magnitude more content than they create[^memcache], and
every one of those reads is a query, a join, or a render that some earlier
request already paid for.

Keeping the earlier answer is only worth it if it will be asked for again. Real
workloads make that likely, because access is skewed. In Facebook's
general-purpose cache pool, half of the keys appear in only 1% of the requests,
while a few keys are requested millions of times a day[^fb-workload]. Across 153
cache clusters at Twitter, most workloads follow an approximately Zipfian
popularity distribution, often a highly skewed one[^twitter]. Access is also
local in time: interest in most keys decays quickly[^fb-workload], so what was
requested recently is a better guess at the next request than what was requested
long ago.

```chart
type: bar
title: Share of requests that go to the most popular keys
subtitle: 1,000,000 keys, popularity proportional to 1/rank (Zipf, exponent 1)
unit: "%"
labels: ["Top 0.1%", "Top 1%", "Top 10%", "Top 30%", "Top 50%"]
series:
  - name: Share of requests
    values: [52, 68, 84, 91.6, 95.2]
source: Computed, `scripts/experiments/caching.mjs`.
```

_Figure: Under a Zipf workload a thousand keys out of a million take half of the
traffic. That is the whole case for caching: a small store can answer most
requests._

The opposite also holds. If every request needs a result nobody will ask for
again, the hit rate is negligible and a cache only adds cost[^aws-builders].

## How it works

### Hit, miss, and hit rate

A _cache_ is a store of copies. The system that owns the real data — a database,
another service, a computation — is the _source_. A read that finds its answer
in the cache is a _hit_; one that does not is a _miss_ and goes on to the
source. The _hit rate_ is the share of reads that are hits[^fb-workload].

Two things follow from a hit rate _h_ at _R_ requests per second:

- **Mean read time** is `h × t_cache + (1 − h) × t_source`. With a 1 ms cache
  and a 50 ms source, 90% gives 5.9 ms and 99% gives 1.49 ms. (Realistic values
  for each kind of hop are in
  [numbers to know](./numbers-to-know.md#the-latency-ladder).)
- **Load on the source** is `(1 − h) × R`. Only the misses arrive.

So read a hit rate from the other end, as a _miss rate_. A fall from 99% to 98%
looks like one point; to the source it is twice the traffic. Production caches
run in that regime: eight of Twitter's ten busiest cache clusters miss less than
5% of requests, and six miss about 1% or less[^twitter]. The same study gives
the rule that sizes the source: it is the highest miss rate, not the average,
that decides how much the backend must be able to serve[^twitter].

### Where to cache

A request passes several places that can hold a copy. Each one that answers
saves everything behind it; each one is also further from the write that should
change it.

| Layer               | What it is                                                                                                                                                     | A hit saves          | The catch                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------- |
| Client              | A _private_ HTTP cache, dedicated to one user[^rfc9111]                                                                                                        | The whole round trip | A fresh copy is reused without contacting the server[^rfc9111], so the server cannot correct it early           |
| Edge                | A _shared_ HTTP cache that reuses a response for many users[^rfc9111]: a caching proxy or a CDN[^aws-builders]                                                 | The trip to origin   | Only safe for responses that are the same for everyone who shares the key                                       |
| Application memory  | A hash table inside each server process[^aws-builders]                                                                                                         | Every network hop    | One copy per server, so servers disagree; source load grows with the fleet; a deploy starts cold[^aws-builders] |
| Shared cache tier   | A separate fleet, such as Memcached or [Redis](../core-technologies/redis.md), read by every server[^aws-builders]                                             | The source's work    | Another fleet to run, and code for when it is slow or down[^aws-builders]                                       |
| Inside the database | Pages of the data files mirrored in memory, as in [PostgreSQL's shared buffers](../core-technologies/postgresql.md#processes-and-shared-buffers)[^pg-glossary] | Disk reads           | It holds pages, not finished answers: the query still runs                                                      |

Three neighbors of this topic have their own entries. `Cache-Control`,
validators, and conditional requests are in
[CDNs and edge servers](../networking-and-security/cdn.md#http-caching-at-the-edge).
How a tier decides which node holds which key is
[consistent hashing](./consistent-hashing.md). How the source itself is copied
is [replication](./replication.md).

### Reading: cache-aside and read-through

The most common arrangement is _cache-aside_, also called look-aside or lazy
loading[^memcache][^cache-aside]:

1. The application asks the cache for the key.
2. On a hit, it returns the value. The source is never touched.
3. On a miss, it reads the source, stores the result in the cache, and returns
   it. A miss costs three trips instead of one[^aws-strategies].

Cache-aside loads only what is asked for, and it survives the loss of a cache
node: reads get slower, not wrong[^aws-strategies].

_Read-through_ moves the same steps into the cache. The application asks only
the cache, and on a miss the cache itself calls a loader, stores the result, and
returns it[^coherence]. The data flow is identical; what changes is who owns the
logic. Read-through hides caching behind the data API, which removes a class of
application bugs — and puts the cache in the request path, so a client cannot go
around it when it is down[^aws-builders].

### Writing: through, behind, and around

A write changes the source. The strategies differ in what happens to the cached
copy.

| Strategy          | On a write                                                                                          | Wins                                                                     | Costs                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| **Write-through** | Goes to the cache, and returns only after the source has stored it too[^coherence]                  | Readers see the new value at once[^cache-aside]                          | Writes get no faster[^coherence]; the cache fills with data that may never be read[^aws-strategies]                  |
| **Write-behind**  | The cache accepts it, queues it, and updates the source after a delay[^coherence]                   | Fast writes; repeated updates to a key collapse into one[^coherence]     | Until the queue drains the cache is the system of record[^coherence]; if it fails first, the write is lost[^opencas] |
| **Write-around**  | Goes to the source. The cache is not loaded with it, and learns the value on a later read[^opencas] | Data written but rarely re-read does not push out data that is[^opencas] | The first read after a write misses, and a copy already in the cache must be updated or removed                      |

Cache-aside is usually paired with the last row: write the source, then _delete_
the cached entry, and let the next read reload it[^memcache][^cache-aside].
Storage caches call that variant write-invalidate[^opencas].

### Expiry and invalidation

A copy starts going stale the moment the source changes. There are two ways to
limit that, and most systems use both.

**Expiry.** Give each entry a _time to live_ (TTL), after which the cache treats
it as missing. HTTP calls the same idea a freshness lifetime[^rfc9111]. The TTL
is a promise about the worst case — no copy is older than this — chosen from how
much staleness readers tolerate and how fast the data changes[^aws-builders]. In
Twitter's clusters TTLs range from minutes to days, and more than a quarter of
the workloads use a mean TTL under twenty minutes[^twitter].

A TTL also caps the hit rate. An entry requested less often than once per TTL
has usually expired by its next request, so it rarely produces a hit; the TTL
limits the set of keys worth holding, however much memory there is[^twitter].

**Invalidation.** When the source changes, remove the copy. Facebook's web
servers delete the key after the database write, rather than writing the new
value into the cache, because a delete is idempotent: it can be repeated or
arrive twice without harm[^memcache]. They also embed the keys to invalidate in
the SQL statement; a daemon on every database
[reads the committed statements](../data-and-storage/change-data-capture.md) and
broadcasts the deletes, and because the commit log is reliable, invalidations
that went missing can be replayed[^memcache].

Invalidation gives freshness in the common case; the TTL is the safety net for
the delete that was lost.

### Eviction

A cache has a fixed capacity. When it is full and a new entry arrives, an
_eviction policy_ chooses which entry to drop. Every policy is a guess about the
future, made from what the cache remembers of the past.

```figure
name: cache-eviction
alt:
  A cache with room for three entries receives a fixed sequence of twenty-four
  requests. Stepping through it under LRU, LFU, or FIFO shows each hit or miss,
  which entry is evicted, and the hit count of all three policies.
policy: lru
guide:
  - "**Each square on the left** is one request, in order, labeled with the key
    it asks for. A **filled** square was a hit, a **hollow** one a miss, and
    the **outlined** one is the request just made."
  - "**The table** is the cache: three entries, and what it remembers about
    each — the request that last used it, how many times it was used, and the
    request that loaded it. The underlined column is the one the selected
    policy decides by."
  - "**◂ out** marks the entry the policy would evict next. The outlined key is
    the entry the last request touched."
  - "**Hits so far** compares all three policies at the same point in the
    sequence, so you can switch policy without losing your place."
  - "Step to request 12 under LRU and watch the one-off keys E, F, G push out A
    and B. Switch to LFU: A and B survive. Then step to the end under LFU and
    watch it hold on to them after everyone has stopped asking."
```

_Figure: No policy wins every phase. LFU survives the scan that empties LRU and
FIFO, then loses every request once popularity moves — 9 hits of 24, against 13
for LRU and 11 for FIFO._

| Policy   | Evicts                          | Assumes                                                 | Fooled by                                                                                            |
| -------- | ------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **LRU**  | The entry unused for longest    | What was used recently will be used again soon          | A scan: a run of keys read once each pushes out the entries with real repeat traffic[^arc]           |
| **LFU**  | The entry used the fewest times | Popularity is stable, so past counts predict the future | A shift: entries that were popular keep high counts and stay long after they stop being useful[^arc] |
| **FIFO** | The entry loaded first          | Nothing about use — only age                            | A long-lived hot key: it is evicted on schedule however often it is read                             |

The yardstick for all of them is Belady's MIN, which evicts the entry whose next
use is furthest in the future. It needs to know the future, so no real cache can
run it; it marks the best hit rate any policy could reach[^arc].

When every request is drawn independently from a fixed distribution, LFU is
known to be optimal[^arc], and a simulation of that case agrees:

```chart
type: line
title: Hit rate by cache size
subtitle: 1,000,000 keys, Zipf exponent 1, stable popularity, no expiry
unit: "%"
labels: [1, 2, 5, 10, 20, 30]
xLabel: Cache size, % of all keys (steps are not evenly spaced)
yLabel: Hit rate
zero: false
series:
  - name: LRU
    values: [58.5, 64.2, 71.9, 78, 84.3, 88.1]
  - name: LFU
    values: [65.9, 70.7, 77.1, 82, 86.9, 89.9]
  - name: FIFO
    values: [55, 60.8, 68.7, 74.9, 81.6, 85.7]
source: Simulation, `scripts/experiments/caching.mjs`.
```

_Figure: Every policy climbs the same slope: each doubling of the cache buys
five or six points of hit rate, and the policies converge as the cache grows._

Then the popular keys change. In the same simulation
(`scripts/experiments/caching.mjs`), with a cache of 10% of the keys, LFU with
plain counts falls from 82.0% to 43.1% over the next five minutes, while LRU and
FIFO lose about a point each. LFU's lead depends on the past predicting the
future.

Real caches therefore soften both policies. Redis does not keep an exact LRU
order; it samples a few keys and evicts the one idle for longest. Its LFU keeps
a small probabilistic counter per key and decays it over time, so that old
popularity fades[^redis-eviction]. ARC balances recency against frequency by
itself and lets one-off reads pass through without flushing the entries that are
reused[^arc]. And at production sizes the plainest policy is often enough: in
Twitter's traces FIFO often performs about as well as LRU, which pulls ahead
mainly when the cache is very small[^twitter].

### Stampedes

A [cache stampede](../reliability/cache-stampede.md), or
[thundering herd](../reliability/thundering-herd.md), starts when a popular
entry expires. Every request that arrives before the first reload finishes sees
a miss, and each one starts the same reload[^stampede]. The size of the herd is
the request rate times the reload time: a key read 10 times a second that takes
3 seconds to rebuild is rebuilt by 30 requests at once[^stampede].

Four mitigations, usually combined, each covered in depth in
[Cache Stampede and Singleflight](../reliability/cache-stampede.md#how-it-works):

- **Coalesce.** Allow one reload per key at a time; other requests for that key
  wait for its result[^aws-builders]. Facebook built this into the cache: a miss
  hands a _lease_ token to one client, at most once every 10 seconds per key,
  and tells the others to retry shortly. For a set of stampede-prone keys it cut
  the peak database query rate from 17,000 to 1,300 per second[^memcache].
- **Serve stale.** Keep answering with the expired value while one request
  refreshes it. HTTP expresses this as `stale-while-revalidate`[^rfc5861].
- **Refresh early.** Reload before expiry: in the background, when an entry
  close to its expiry is read[^coherence], or by letting each request decide to
  reload with a probability that rises as expiry approaches[^stampede].
- **Add jitter.** Scatter TTLs over a range so entries that were loaded together
  do not expire together[^twitter].

### Consistency with the source

The cache and the source are two systems, and a write reaches them at two
different moments. Cache-aside does not guarantee they agree[^cache-aside]; the
question is how long they disagree, and whether that is bounded. (What a stale
read means as a guarantee is in
[CAP and consistency](./cap-and-consistency.md#the-models-between-always-the-latest-and-eventually).)

Deleting after the write still leaves a race. Facebook's engineers call its
result a _stale set_: a value written to the cache that is no longer the latest
one[^memcache].

```mermaid
sequenceDiagram
    accTitle: A stale set in a cache-aside cache
    accDescr: A reader misses and reads the old value from the database. Before it stores that value, a writer updates the database and deletes the cache entry. The reader then stores the old value, and the cache stays wrong until the entry expires.
    participant R as Reader
    participant W as Writer
    participant C as Cache
    participant D as Database
    R->>C: get price
    C-->>R: miss
    R->>D: read price
    D-->>R: 10
    W->>D: write price = 12
    W->>C: delete price
    R->>C: set price = 10
    Note over C,D: Cache 10, database 12
```

_Figure: The delete arrives before the slow reader's set, so the old value goes
back in after it was invalidated. Without a TTL it would stay there._

Three things bound the damage:

- **A TTL**, so that the wrong value has a deadline.
- **A conditional set.** The lease from the previous section doubles as one: a
  delete voids the token given to the reader, so its late set is
  refused[^memcache].
- **The order of the write.** Update the source first, then delete. Deleting
  first lets a concurrent read reload the old value before the write lands.

One more stale set hides behind the database: when a miss is filled from a
replica that has not yet applied the write, the old value goes straight back
into the cache. See [replication](./replication.md#replication-lag) for replica
lag.

## Trade-offs

A cache buys latency and source capacity. It is paid for in three ways.

- **Staleness.** Cached data grows inconsistent with its source over time; the
  design only works if readers can tolerate that[^aws-builders].
- **Two modes of operation.** The system behaves one way when an answer is
  cached and another when it is not. A service that has shrunk its source to fit
  the cached load can no longer run without the cache — Amazon's engineers call
  this being addicted to it[^aws-builders].
- **More to build and run.** Every write path must know which keys it makes
  wrong, and a shared tier is another fleet to size and monitor[^aws-builders].

How the copy stays fresh is the main choice:

| Approach                  | Staleness                             | Hit rate                               | Complexity                          |
| ------------------------- | ------------------------------------- | -------------------------------------- | ----------------------------------- |
| TTL only                  | Up to the TTL, always                 | Falls as the TTL shortens              | None beyond choosing the TTL        |
| Delete on write, plus TTL | Brief; the TTL only if a delete fails | Set by cache size and the backstop TTL | Every write path names its keys     |
| Write-through             | None for readers of the cache         | High, but memory holds unread data     | Writes pass through the cache layer |

Where the copy lives is the second. In application memory a hit is a local
lookup, but every server fills and expires its own copy; in a shared tier a hit
is a network round trip, but there is one copy and one delete. The two combine:
an in-process cache in front of a shared tier is something to fall back on when
the tier is unreachable[^aws-builders].

Before adding a cache at all, check the alternatives that keep one copy of the
truth: an [index](./database-indexing.md) that makes the query fast, or
[read replicas](../data-and-storage/read-scaling.md#read-replicas-and-routing)
that spread it.

> [!TIP]
> Add a cache when you can state three numbers: the hit rate you expect, the
> staleness readers accept, and the load the source can take when the cache is
> empty.

## Failure modes

- **Stampede.** A popular entry expires and many requests rebuild it at
  once[^stampede]; entries loaded together expire together. Coalesce, serve
  stale, add jitter.
- **Hot key.** One key takes an outsized share of traffic; Facebook notes that a
  single key can account for 20% of a server's requests[^memcache]. Spreading
  keys across nodes does not spread one key. Hold such keys briefly in
  application memory, or keep copies on several nodes and let each client pick
  one — Facebook replicates a whole pool this way when its request rate exceeds
  what one server can answer[^memcache].
- **Cold cache.** A restart, a flush, or a lost node sends that share of traffic
  to the source at once. Facebook does not rehash a dead node's keys onto its
  neighbors, which risks overloading them in turn; clients retry against a small
  spare pool, about 1% of the servers, that fills on demand[^memcache].
- **Missing keys.** A request for something that does not exist misses every
  time and reaches the source every time. Cache the "not found" too, with its
  own TTL; the same goes for errors from the source[^aws-builders].
- **Pollution.** A batch job or a crawler reads a long run of keys once each and
  evicts the working set[^arc]. Databases guard against their own version:
  PostgreSQL gives large operations a small ring of buffers so they cannot evict
  much of the shared buffer cache[^pg-glossary].

## In practice

- **Facebook** runs memcached as a look-aside cache filled on demand,
  invalidates by delete, and added leases against stale sets and thundering
  herds[^memcache]. Hit rates of the five pools studied ranged from 81.4% to
  98.7%; the lowest was the largest, general-purpose pool[^fb-workload].
- **Twitter**'s study of 153 clusters found caching used for more than
  read-heavy data: over 35% of clusters were write-heavy, with more than 30% of
  requests being writes[^twitter].
- **Redis** offers LRU, LFU, and random eviction, each over all keys or only
  over keys that have an expiry set, plus a policy that evicts the keys closest
  to expiring[^redis-eviction].
- **Amazon** services use two TTLs: a soft one after which the client tries to
  refresh, and a hard one until which the old value is still served if the
  dependency is unavailable[^aws-builders].

## Worked example

**The situation.** A marketplace serves listing pages: 1,000,000 listings, 5,000
reads per second at peak, with popularity following a Zipf distribution of
exponent 1. Building a listing from the database takes 200 ms, and the database
can serve 800 such reads per second. A rendered listing is 8 KB. Sellers make 50
edits per second, spread evenly over the listings, and an edit must reach buyers
within 15 minutes at worst. These are the givens of the exercise, not
measurements of a real system. The job: put a cache in front of the database,
and know how it fails.

**Step 1 — Turn the database's limit into a hit-rate target.** Only misses reach
the database, so `(1 − h) × 5,000 ≤ 800`, and _h_ must be at least 84%.

```figure
name: cache-miss-load
alt:
  A slider sets the cache hit rate. Two bars show how many of 5,000 requests
  per second are answered by the cache and how many reach a database that can
  serve 800 per second.
rate: 5000
capacity: 800
hit: 87
guide:
  - "**The upper bar** is the traffic the cache answers; **the lower bar** is
    the traffic that misses and reaches the database. Together they are always
    5,000 requests per second."
  - "**The mark on the lower bar** is what the database can serve: 800 requests
    per second. The label above the bar says whether the load is within
    capacity or over it."
  - "Move the hit rate from 87% down to 83% and watch the database cross its
    limit. Then try 42% — the first second after the whole cache is lost, in
    step 5."
```

_Figure: The database sees the miss rate, not the hit rate. Four points — 87% to
83% — is the distance between comfortable and overloaded._

**Step 2 — Size the cache.** Reading the LRU line of the chart under
[Eviction](#eviction): a cache of 20% of the listings reaches 84.3%, the target
with nothing to spare. At 30% it reaches 88.1%, leaving 594 misses per second.
That is 300,000 entries × 8 KB = 2.4 GB. Choose 30%, split across four nodes of
600 MB so that no single node holds everything.

**Step 3 — Choose how entries go stale.** The simplest design is a TTL and
nothing else. To get fresh data that way the TTL must be short, and a short TTL
costs hit rate:

| TTL    | Hit rate | Misses reaching the database | Against 800/s |
| ------ | -------- | ---------------------------- | ------------- |
| 60 s   | 73.0%    | 1,351/s                      | Over          |
| 300 s  | 83.6%    | 819/s                        | Over          |
| 900 s  | 86.9%    | 653/s                        | Within        |
| No TTL | 88.1%    | 594/s                        | Within        |

Simulation, `scripts/experiments/caching.mjs`: an LRU cache of 30% of the keys.

Even with room for 300,000 entries, a 60-second TTL holds the hit rate to 73%: a
listing read less than once a minute has usually expired by the time anyone asks
again. So use both mechanisms. Delete the entry when a seller edits, for
freshness in the normal case, and set a 900-second TTL as the backstop that
enforces the 15-minute limit. Each delete causes at most one extra miss, so 50
edits per second add at most 50 misses per second: 703 in the worst case, still
inside 800.

**Step 4 — Check for a stampede.** The most popular listing takes 6.9% of the
traffic, 347 reads per second. A rebuild takes 200 ms, so each time its entry
expires, 347 × 0.2 ≈ 69 requests arrive while the first rebuild is running, and
without protection all 69 run the same query. Coalesce reloads per key so that
one request rebuilds and the others wait, and add jitter to the TTL so that
listings loaded in the same minute do not expire in the same second.

**Step 5 — Check a failure.** One of the four cache nodes dies and comes back
empty. A quarter of the keys are cold.

```chart
type: bar
title: Misses reaching the database after one of four cache nodes is lost
subtitle: Requests per second; the database can serve 800
unit: /s
labels:
  - "Before"
  - "First second"
  - "1 to 10 s"
  - "10 to 60 s"
  - "1 to 2 min"
  - "2 to 5 min"
series:
  - name: Database load
    values: [653, 1280, 1048, 890, 800, 701]
source:
  Simulation, `scripts/experiments/caching.mjs` (four LRU nodes, 30% of the keys
  in total, TTL 900 s).
```

_Figure: Losing a quarter of the cache nearly doubles the database's load at
once, and the load stays at or above the limit of 800 for two minutes._

The popular keys come back within seconds, which is why the load falls fast; the
long tail takes minutes. If all four nodes are emptied together — a careless
flush, a restart of the whole tier — the first second sends 2,891 requests to
the database, and the second minute still averages 1,024. The service has to
protect the database while the cache refills: cap the number of concurrent
rebuilds, fail or queue the rest quickly, and never restart the tier all at
once.

**Step 6 — Name what caching did not solve.** The database can no longer carry
the service alone: at 800 reads per second against 5,000, the cache is now a
critical dependency. The hottest listing still lives on one node, and takes its
347 reads per second with it when that node dies. And an edit whose delete is
lost stays invisible for up to 15 minutes.

**The result.** An LRU cache holding 30% of the listings, invalidated on edit
with a 900-second TTL behind it, answers 86.9% of reads and leaves the database
at 653 of its 800 reads per second — and needs a plan for the two minutes after
a node is lost.

## In an interview

**Bring it up when** the design is read-heavy, the same expensive answers are
asked for repeatedly, and the reader can accept data that is seconds or minutes
old: feeds, profiles, product pages, anything behind a slow join or another
service.

**Say it in one breath:** "Reads outnumber writes here and the same listings are
hit over and over, so I'll put a cache-aside layer in front of the database:
read the cache, fall back to the database on a miss, delete the key on write,
and keep a TTL as a backstop — so a read can be stale for up to that TTL."

**Then name the cost you are accepting:** stale reads within the TTL, a race
between a slow reader and a writer, and a database that depends on the hit rate
staying high.

**Expect these follow-ups:**

- What hit rate do you need, and what happens to the database at half of it?
- A write and a read for the same key race. Which value ends up in the cache?
- Your most popular key expires. What stops a thousand requests from rebuilding
  it together?
- The cache tier restarts empty at peak. Does the system come back by itself?
- Which eviction policy, and what workload would make it the wrong one?

## Self-check

<details>
<summary>A cache's hit rate falls from 98% to 96%. What changes for the database behind it?</summary>

Its load doubles. The database sees the misses, and the miss rate went from 2%
to 4%. Hit rates near 100% hide large swings in source load, which is why the
source is sized for the worst miss rate rather than the average.

</details>

<details>
<summary>Why does cache-aside delete the key on a write instead of setting the new value?</summary>

A delete is idempotent: sent twice, retried, or delivered late, the outcome is
the same — the next read reloads from the source. Two concurrent writers that
each _set_ their value can leave the cache holding the one that lost in the
database. A delete also avoids filling the cache with values nobody reads.

</details>

<details>
<summary>An LRU cache serves users well until a nightly export runs, after which reads are slow for several minutes. What happened, and what would fix it?</summary>

The export read a long run of keys once each. LRU treats every one as recently
used, so they pushed out the entries with real repeat traffic, and users missed
until the working set was reloaded. Have the export bypass the cache, or use a
policy that weighs frequency — LFU with decay, or ARC — so a single read cannot
displace a popular entry.

</details>

<details>
<summary>You shorten a TTL from fifteen minutes to one minute to make data fresher, and the database falls over. Why, when the cache has plenty of memory?</summary>

An entry requested less often than once per TTL has usually expired by its next
request, so it rarely yields a hit. Shortening the TTL removes the whole tail of
moderately popular keys from the set that can hit, whatever the capacity. In the
worked example that took the hit rate from 86.9% to 73.0% and doubled the
misses. Get freshness from invalidation on write, and keep the TTL long as a
backstop.

</details>

## Related

- [Consistent hashing](./consistent-hashing.md) — how a cache tier decides which
  node holds a key, and why adding a node need not empty the cache.
- [CDNs and edge servers](../networking-and-security/cdn.md) — HTTP caching at
  the edge: `Cache-Control`, validators, and purging.
- [Replication](./replication.md) — the other way to scale reads, and the
  replica lag that can put old data back in a cache.
- [CAP and consistency](./cap-and-consistency.md) — which guarantee a stale read
  gives up.
- [Database indexing](./database-indexing.md) — make the query fast before
  deciding to remember its answer.
- [Numbers to know](./numbers-to-know.md) — the latencies of memory, network,
  and disk that decide what a hit is worth.
- [Cache stampede and singleflight](../reliability/cache-stampede.md) — the
  fixes for many requests rebuilding one expired entry at once.
- [Redis](../core-technologies/redis.md) — the shared cache tier most designs
  reach for, with its eviction policies and failure modes.

## Sources

[^memcache]:
    Nishtala et al. "Scaling Memcache at Facebook." NSDI 2013.
    <https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/nishtala>

[^fb-workload]:
    Atikoglu, Xu, Frachtenberg, Jiang, Paleczny. "Workload Analysis of a
    Large-Scale Key-Value Store." SIGMETRICS 2012.
    <https://doi.org/10.1145/2254756.2254766>

[^twitter]:
    Yang, Yue, Rashmi. "A Large Scale Analysis of Hundreds of In-memory Cache
    Clusters at Twitter." OSDI 2020.
    <https://www.usenix.org/conference/osdi20/presentation/yang>

[^aws-builders]:
    Chhabra. "Caching challenges and strategies." Amazon Builders'
    Library, 2019.
    <https://aws.amazon.com/builders-library/caching-challenges-and-strategies/>

[^rfc9111]:
    Fielding, Nottingham, Reschke (eds.). "HTTP Caching." RFC 9111, IETF, 2022.
    <https://www.rfc-editor.org/rfc/rfc9111>

[^rfc5861]:
    Nottingham. "HTTP Cache-Control Extensions for Stale Content." RFC
    5861, 2010. <https://www.rfc-editor.org/rfc/rfc5861>

[^pg-glossary]:
    PostgreSQL Global Development Group. "Glossary" (Shared memory; Buffer
    Access Strategy). PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/current/glossary.html>

[^cache-aside]:
    Microsoft. "Cache-Aside pattern." Azure Architecture Center.
    <https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside>

[^aws-strategies]:
    Amazon Web Services. "Caching strategies for Memcached." Amazon ElastiCache
    User Guide.
    <https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Strategies.html>

[^coherence]:
    Oracle. "Caching Data Sources." Developing Applications with Oracle
    Coherence, 14.1.1.2206.
    <https://docs.oracle.com/en/middleware/standalone/coherence/14.1.1.2206/develop-applications/caching-data-sources.html>

[^opencas]:
    Open CAS. "Cache configuration" (Cache mode). Open CAS Framework
    documentation. <https://open-cas.com/concepts/cache-configuration/>

[^arc]:
    Megiddo, Modha. "ARC: A Self-Tuning, Low Overhead Replacement Cache."
    FAST 2003.
    <https://www.usenix.org/conference/fast-03/arc-self-tuning-low-overhead-replacement-cache>

[^redis-eviction]:
    Redis. "Key eviction."
    <https://redis.io/docs/latest/develop/reference/eviction/>

[^stampede]:
    Vattani, Chierichetti, Lowenstein. "Optimal Probabilistic Cache Stampede
    Prevention." PVLDB 8(8), 2015.
    <https://www.vldb.org/pvldb/vol8/p886-vattani.pdf>
