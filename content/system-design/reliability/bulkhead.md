---
title: Bulkhead
summary:
  Splitting a shared resource into partitions, so one slow dependency or noisy
  consumer can exhaust only its own share instead of what everyone needs.
type: concept
status: reviewed
tags: [fault-tolerance, availability, concurrency, capacity-planning]
last-verified: 2026-12-30
aliases: [bulkhead pattern, bulkhead isolation]
terms:
  Noisy neighbor: "#per-tenant-and-per-priority-bulkheads"
  Cell-based architecture: "#cells"
  Blast radius: "#cells"
  Shuffle sharding: "#shuffle-sharding"
  Thread-pool isolation: "#semaphore-or-thread-pool"
  Semaphore isolation: "#semaphore-or-thread-pool"
---

# Bulkhead

## TL;DR

- A bulkhead splits a shared resource into partitions, so a failing dependency
  or consumer can use up only its own partition. The resource can be threads,
  connections, queue space, or whole copies of a service.
- Without one, a single slow dependency ends up holding every worker in a shared
  pool, and calls that never touch it fail too.
- A full partition refuses at once. Put a timeout behind it, or the partition
  fills and stays full.
- The cost is idle capacity, because partitions cannot lend spare slots. Size
  each one with Little's law (calls per second × seconds held), plus headroom.
- The idea scales up. Pools per tenant contain noisy neighbors, cells contain
  bad deploys and poison requests, and shuffle sharding shrinks the blast
  radius.

## Why it matters

A shop's website runs one pool of worker threads, and each request holds a
thread while it calls a dependency. One evening the recommendations service
becomes slow. Each call to it holds its thread longer, but requests keep
arriving, so these calls take every free thread. Lena presses Pay. The payments
service is healthy, but no thread is free to call it, so she waits too. In the
same way, one unresponsive service can exhaust a consumer's connection pool, and
then the consumer cannot call any other service either[^azure]. One sick
dependency becomes an outage of its caller, and then of the caller's callers.

The fix takes its name from a ship's hull. Watertight compartments divide the
hull, so a breach floods one section and the ship stays afloat[^azure]. Michael
Nygard's _Release It!_ lists bulkheads among its stability patterns, beside
timeouts and circuit breakers[^nygard].

## How it works

### Partition what is shared

Find the resources that every caller draws from and that one caller can drain,
and split them:

- **Threads.** A pool of worker threads per dependency, so latency in one
  dependency can only saturate the threads of its own pool[^hystrix].
- **Connections.** A connection pool per downstream service[^azure].
- **Concurrency limits.** A counter of calls in flight to one dependency, called
  a
  [semaphore](../concurrency-and-transactions/concurrency-primitives.md#read-write-lock-and-semaphore),
  refuses the next call at the limit[^r4j].
- **Queues, processes, containers.** You can give each kind of message a queue
  with its own consumers, or give a deployment its own CPU and memory
  limits[^azure].
- **Cells.** Whole copies of the stack, each serving a subset of
  customers[^cells].

When a partition is full, the call does not run. Hystrix routes it straight to
the [fallback](./circuit-breaker.md#when-the-breaker-is-open)[^hystrix], for
example a cached or empty answer. Because the call fails at once, the caller's
own threads stay free.

### One pool per dependency

```figure
name: bulkhead-pools
alt:
  Twelve worker slots serve calls to three dependencies. Suppose one dependency
  is slow and the slots form one shared pool. Its calls then end up in most of
  the slots, and the healthy dependencies are turned away. With three pools of
  four, or a cap of six per dependency, the slow calls fill only their own share.
guide:
  - "**Each square** is a worker slot, colored and lettered by the dependency
    whose call holds it. The number counts steps until that call returns. A
    lowercase letter marks a free slot reserved for that dependency's pool."
  - "**Waiting** shows up to four queued calls per dependency. A fifth is
    refused. Every step brings two calls for each. A healthy call holds a slot
    one step, a slow one ten."
  - "**Isolation** chooses the wall: one shared pool, a fixed pool of four per
    dependency, or a cap of six per dependency on the shared twelve."
  - "Try it: step 10 times, make C slow, and step 10 more. In the shared pool
    A and B are refused too. With three pools of 4, only C suffers."
```

_Figure: In a shared pool, a slow dependency takes most of the slots, and the
pool turns healthy calls away. With a wall per dependency, only the slow one
loses._

Follow the shared pool in the ten steps after C becomes slow. C gets two calls a
step, the same as A and B. But it holds 8 of the 12 slots after four steps, and
all 12 after ten. In that tenth step A and B each have two calls refused,
although both are healthy. With three pools of 4, A and B lose nothing.

The slow calls win because they stay, not because they are numerous. Each freed
slot that goes to a slow call is gone for ten steps. A pool of four holds C to
four slots. A cap of six is the same wall drawn more loosely: C may take more,
but never all.

### Per-tenant and per-priority bulkheads

The failing party can be a caller instead of a dependency. A _noisy neighbor_ is
a consumer whose load degrades the service for everyone who shares its
resources. For example, many requests from one client can exhaust what the
service has[^azure]. In that case, turn the wall around and partition the
service's instances by consumer, so one client can overwhelm only its own. You
can also give high-priority consumers a pool of their own. Each partition serves
one [tenant](../security/multi-tenancy.md#one-loud-tenant) or several[^azure].

A per-tenant bulkhead caps how much capacity a tenant can _occupy_, while a
[rate limit](./rate-limiting.md#rate-limits-and-quotas) caps how fast it can
_ask_. A tenant can keep to its limit of 5 requests a second and still do harm.
If each query runs for 20 seconds, it holds 5 × 20 = 100 workers. So you usually
need both.

### Cells

At the largest scale, the partition is a whole copy of the system. A _cell_ is a
complete, independent instance of the workload. It shares no state with other
cells and serves a subset of the requests. A partition key, such as the customer
ID, chooses that subset, and a thin router in front sends each request to its
cell[^cells]. This is a _cell-based architecture_.

```mermaid
flowchart TD
    accTitle: A cell-based architecture
    accDescr: A thin router sends each customer's requests to one of three cells. Each cell has its own service and its own data, and shares nothing with the others.
    C[Clients] --> R[Cell router]
    R -->|IDs 1-400| A[Cell 1: service and data]
    R -->|IDs 401-800| B[Cell 2: service and data]
    R -->|IDs 801-1200| D[Cell 3: service and data]
```

_Figure: A cell is the bulkhead drawn around everything, both compute and data.
So a bad deploy or a poison request reaches only the customers routed to one
cell._

The _blast radius_ of a failure is the share of customers or requests that it
reaches. With 10 cells, a failure in one leaves 90% of requests unaffected.
Cells also contain failures that are otherwise hard to contain. Examples are a
bad deployment, or a _poison pill_ request that triggers a specific
failure[^cells]. Smaller cells mean a smaller blast radius, but more copies to
operate and less economy of scale[^cells]. To choose the partition key, you
solve the same problem as when you choose a
[shard key](../core-concepts/sharding.md#choosing-a-shard-key).

### Shuffle sharding

Shuffle sharding shrinks the blast radius further with the same hardware. The
AWS Builders' Library explains it with eight workers[^shuffle]:

- **No shards.** A flood that takes down one worker moves on to the next and can
  take down all eight.
- **Four fixed shards of two.** A failure takes out one shard, which is 25% of
  customers.
- **Shuffle shards.** Each customer gets its own _pair_ of workers out of the 28
  possible pairs. A customer that kills both of its workers takes out only the
  customers with the same pair, which is 1/28, about 3.6%.

Every customer on a different pair shares at most one worker with that customer.
They keep working if the client retries on its other worker[^shuffle]. Of the 28
pairs, 12 share exactly one worker with a given pair and 15 share none. For
example, a flood at a games site kills workers 2 and 7. A bakery has workers 2
and 5, so its client fails on 2, tries 5, and gets an answer.

```chart
type: bar
title: Customers who lose every worker they have
subtitle: 8 workers. One customer's requests take its workers down
unit: "%"
labels: ["No sharding", "4 fixed shards of 2", "Shuffle shards of 2"]
series:
  - name: Customers fully affected
    values: [100, 25, 3.6]
source:
  AWS Builders' Library, "Workload isolation using shuffle-sharding"; 1/28
  rounded by `scripts/experiments/bulkhead.ts`.
```

_Figure: The same eight workers, arranged differently. Shuffle sharding shrinks
the blast radius sevenfold over fixed shards at no extra cost._

The number of possible shards is _n_ workers taken _k_ at a time, so it grows
combinatorially as the fleet does. For an example, see Route 53 under
[In practice](#in-practice).

### Semaphore or thread pool

Inside one process, the wall comes in two kinds, which behave differently when a
dependency hangs.

- **Thread-pool isolation.** The call runs on a thread from the dependency's own
  pool, and the request thread waits for it with a timeout. When the timeout
  fires, the request thread walks away. The stuck thread stays stuck, but only
  in its own pool[^hystrix]. The price is a handoff per call, which means
  queueing, scheduling, and a context switch. In one Netflix measurement it cost
  nothing at the median, 3 ms at the 90th percentile, and 9 ms at the
  99th[^hystrix].
- **Semaphore isolation.** The call runs on the caller's own thread, after it
  takes a permit from a counter. There is no handoff, so this kind suits very
  fast calls, such as calls that memory serves[^hystrix]. But nothing can walk
  away. If the dependency hangs, the caller's threads stay blocked until the
  network call itself times out[^hystrix].

One question separates them: can the caller give up before the network call
does? If the caller wants to stop after 300 ms and the network timeout is 2 s,
only the thread pool lets it.

Resilience4j ships both: a `SemaphoreBulkhead` (25 concurrent calls by default)
and a `FixedThreadPoolBulkhead` with a bounded queue. The semaphore kind works
across threading and I/O models[^r4j]. So it also fits an event loop, which has
no per-call threads to partition.

### Sizing a partition

[Little's law](./backpressure.md#queue-time-not-queue-length) says that the
average number of items in a system equals their arrival rate times their
average time there: _L_ = _λ_ × _W_[^little]. For a partition, the items are
calls in flight. For example, 200 calls a second that each hold a slot for 0.1 s
keep 20 slots busy on average. Hystrix's rule of thumb uses the peak healthy
rate and the 99th-percentile latency, plus breathing room. It keeps the pool as
small as that allows, because the pool is the tool that sheds load when latency
rises[^hystrix-config].

If you read the law the other way, a full partition of _L_ slots completes at
most _L_ ÷ _W_ calls a second. When latency goes up tenfold, throughput goes
down tenfold, and the partition [refuses](./backpressure.md#at-the-edge-refuse)
the rest, which is what it is for.

## Trade-offs

The price is efficiency. A shared pool lends idle threads to whoever needs them,
but a partition cannot. So the partitions together need more than one pool
would. Azure advises against the pattern when that less efficient use of
resources is not acceptable, or when the added complexity buys nothing[^azure].
The wider the wall, the more it contains and the more it costs:

- A semaphore costs a counter.
- A
  [thread pool](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md#sizing-a-pool)
  costs a handoff per call.
- A container costs a deployment.
- A cell costs a router and _N_ copies of the stack, including the data.

Against the alternatives:

- **One shared pool with a [circuit breaker](./circuit-breaker.md)** wastes
  nothing, but until the breaker opens the slow calls are free to fill the pool.
  The bulkhead bounds the damage in that window, and the breaker ends it.
- **Shedding load at the entrance**
  ([rate limiting](./rate-limiting.md#load-shedding)) protects the service as a
  whole. It cannot tell which work to keep when one dependency is the problem.

Build the wall when one pool serves work that you can lose and work that you
cannot, such as recommendations and payments. If every request needs every
dependency, a wall saves less, because the request fails anyway.

## Failure modes

The first two stay hidden until the outage that the walls were built for.

- **The shared resource left unpartitioned.** Each endpoint has its own thread
  pool, but all of them draw from one database connection pool, or from one
  database. A slow query behind one endpoint drains the connections that the
  others need. Trace every call down to the last shared thing.
  [PostgreSQL](../core-technologies/postgresql.md) is a common one.
- **A bulkhead without a timeout.** The wall stops slow calls from spreading but
  does not empty the partition. If calls can hang, the partition fills and stays
  full. Client code must time out or respond to interrupts, or it saturates its
  pool despite the isolation[^hystrix]. See
  [timeouts and retries](./timeouts-and-retries.md#timeouts).
- **Partitions too small.** If you size a partition for the mean, it refuses
  calls on an ordinary busy minute, so you see rejections while the dependency
  is healthy. Size from the 99th percentile and watch the rejection count.
- **Too many partitions.** Each carries its own headroom, so dozens of small
  ones waste capacity, and each is too small to absorb its own bursts. Azure
  names cost, performance, and manageability as the overheads to weigh[^azure].

## In practice

- **Hystrix** at Netflix ran every dependency call through a per-dependency
  thread pool. That was more than 10 billion executions a day. Each API instance
  had 40+ pools of 5 to 20 threads, most of them set to 10[^hystrix].
- **Envoy** limits connections, pending requests, active requests, and retries
  per upstream cluster and priority, so each backend has its own wall at the
  proxy[^envoy]. See [API gateway](../core-technologies/api-gateway.md).
- **Amazon Route 53** gives each domain a shuffle shard of four out of 2,048
  virtual name servers. That makes about 730 billion possible shards. AWS
  assigns them so that no two domains share more than two servers. AWS can also
  isolate an attacked customer on dedicated capacity[^shuffle]. AWS teams have
  built services as cells for over a decade[^cells].

## Worked example

**The situation.** A storefront service runs one pool of 100 worker threads per
instance. Each request makes one blocking call to one of three dependencies (for
example, checkout calls payments), and every call has a 2 s timeout. At peak,
per instance (givens of this exercise, not a real system):

| Calls to        | Calls per second | 99th-percentile latency |
| --------------- | ---------------- | ----------------------- |
| payments        | 40               | 500 ms                  |
| search          | 300              | 50 ms                   |
| recommendations | 200              | 100 ms                  |

The goal: when recommendations slows down, checkout and search keep working.

**Step 1 — Count the threads each call type needs.** Little's law gives these
numbers:

- payments: 40 × 0.5 = 20
- search: 300 × 0.05 = 15
- recommendations: 200 × 0.1 = 20

That is 55 of 100 threads at the 99th percentile, so the shared pool looks
generous.

**Step 2 — Watch the shared pool fail.** Recommendations slows until every call
runs into the 2 s timeout, and now needs 200 × 2 = 400 threads. The 45 spare
threads go in 45 ÷ 200 ≈ 0.23 s. Then each thread that a fast call frees may go
to a recommendations call that keeps it 2 s, and checkout and search queue
behind.

```chart
type: bar
title: Threads each call type needs, by Little's law
subtitle: Calls per second × seconds each call holds a thread. The pool has 100
labels: ["payments", "search", "recommendations"]
series:
  - name: Healthy
    values: [20, 15, 20]
  - name: Recommendations held to its 2 s timeout
    values: [20, 15, 400]
source: Arithmetic, `scripts/experiments/bulkhead.ts`.
```

_Figure: A slow dependency's demand for threads grows with its latency, not its
traffic. No pool size keeps up, and only a wall does._

**Step 3 — Partition.** Give each dependency its own pool with the healthy need
plus ten threads of headroom. That is 30 for payments, 25 for search, and 30 for
recommendations. That is 85 in all, against the 55 that a shared pool needed.
When recommendations slows, its 10 spare threads fill in 0.05 s. From then on
its pool completes at most 30 ÷ 2 = 15 calls a second and refuses the other 185
at once. The page renders without recommendations, and payments and search still
have every thread that they had.

**Step 4 — Choose the kind of wall.** Suppose that one thread handoff costs 9
ms, as Netflix measured at the 99th percentile. That is almost a fifth of a 50
ms search call. So use a semaphore of 25 permits on the request threads. A hung
search then blocks at most 25 of them until the timeout. For the slower payments
and recommendations calls, the handoff is a smaller share, about 2% and 9%.
There, a thread pool lets the request thread walk away from a hung call.

**Step 5 — Check the timeout.** The 2 s timeout is what drains the
recommendations pool. Without it, a hung service would keep all 30 threads
forever. A [circuit breaker](./circuit-breaker.md) stops calls that are bound to
time out from refilling the pool.

**The result.** Three walls cost 30 threads of idle headroom. In exchange, a
slow recommendations service costs only recommendations. The walls did not solve
everything. Payments and search both query the same database through one
connection pool, so a slow search query can still starve checkout. That pool
needs its own wall. Also, one large tenant that floods search fills search's
partition for every tenant, which needs a per-tenant limit.

## In an interview

**Bring it up when** one service calls several dependencies, serves many
tenants, or has a critical path that shares capacity with a non-critical one.
The cue is the interviewer asking what happens when a dependency slows down.

**Say it in one breath:** "I'll size a bounded pool for each dependency with
Little's law. If recommendations slows, it fills only its own thirty threads and
gets refused fast, while checkout keeps its threads. A timeout and a circuit
breaker behind it make sure that the pool drains."

**Then name the cost that you accept:** partitions cannot lend each other idle
capacity. So the service carries more threads than it needs on a good day.

**Expect these follow-ups:**

- How do you size each pool, and what happens when a burst exceeds it?
- Thread pool or semaphore, and what does each do when the dependency hangs?
- What is still shared underneath your pools?
- How would you isolate tenants? (Cells or shuffle sharding, and know the math.)

## Self-check

<details>
<summary>Why is a semaphore a weaker wall than a thread pool when a dependency hangs?</summary>

A semaphore only counts calls, and each call still runs on the caller's thread.
When the dependency hangs, those caller threads stay blocked until the network
call times out, and nothing can walk away. A thread pool runs the call
elsewhere, so the caller can stop waiting while the stuck thread stays in its
own pool.

</details>

<details>
<summary>A partition holds 30 slots and its dependency now answers in 3 s. How many calls a second can it complete, and what happens to the rest?</summary>

At most 30 ÷ 3 = 10 a second, by Little's law read the other way. Every call
beyond that finds the partition full, and the partition refuses it at once. That
is the bulkhead at work, because the failure costs only that dependency's calls.

</details>

<details>
<summary>With 8 workers, why does giving each customer a pair of workers beat 4 fixed pairs?</summary>

With fixed pairs, a customer who brings down its pair takes down a quarter of
the customers. If you spread customers over all 28 possible pairs, only those
with exactly the same pair lose both workers, which is about 1 in 28. The rest
can retry on a worker that the failed pair does not touch.

</details>

<details>
<summary>Every endpoint has its own thread pool, yet one slow report still slows checkout. Where would you look?</summary>

Look for a resource below the pools that both still share. Examples are the
database connection pool, the database itself, a cache, a disk, or the host's
CPU. The walls are only as complete as the lowest shared resource. So partition
that resource too, or give the report a separate replica.

</details>

## Related

- [Timeouts, Retries, and Jitter](./timeouts-and-retries.md) — what empties a
  partition. Without a timeout, a bulkhead fills and stays full.
- [Circuit Breaker](./circuit-breaker.md) — stops calling a failing dependency,
  while the bulkhead limits what it can take before the breaker opens.
- [Rate Limiting and Load Shedding](./rate-limiting.md) — limits how fast a
  caller may ask, where a bulkhead limits how much it may occupy.
- [Back-pressure](./backpressure.md) — what a full partition signals upstream
  instead of queueing without bound.
- [Sharding](../core-concepts/sharding.md) — partitioning data by key. Cells and
  shuffle shards partition capacity with the same tools.
- [PostgreSQL](../core-technologies/postgresql.md) — its connection limits are
  the shared resource beneath many services' pools.
- [Design a Notification System](../interview-problems/notification-system.md) —
  the bulkhead idea applied to one provider's rate limit, with a share for each
  priority.

## Sources

[^azure]:
    Microsoft. "Bulkhead pattern." Azure Architecture Center, updated 2026.
    <https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead>

[^nygard]:
    Nygard, Michael. _Release It! Design and Deploy Production-Ready Software_,
    second edition. Pragmatic Bookshelf, 2018.
    <https://pragprog.com/titles/mnee2/release-it-second-edition/>

[^cells]:
    Amazon Web Services. "Reducing the Scope of Impact with Cell-Based
    Architecture." AWS Well-Architected whitepaper, 2023.
    <https://docs.aws.amazon.com/wellarchitected/latest/reducing-scope-of-impact-with-cell-based-architecture/reducing-scope-of-impact-with-cell-based-architecture.html>

[^shuffle]:
    MacCárthaigh, Colm. "Workload isolation using shuffle-sharding." The Amazon
    Builders' Library, 2019.
    <https://builder.aws.com/content/3F06NpJ8YeoIGP8VHTw4n81pFn8/workload-isolation-using-shuffle-sharding>;
    PDF:
    <https://d1.awsstatic.com/builderslibrary/pdfs/workload-isolation-using-shuffle-sharding.pdf>

[^hystrix]:
    Netflix. "How it Works." Hystrix wiki.
    <https://github.com/Netflix/Hystrix/wiki/How-it-Works>

[^hystrix-config]:
    Netflix. "Configuration: ThreadPool Properties." Hystrix wiki.
    <https://github.com/Netflix/Hystrix/wiki/Configuration>

[^r4j]:
    Resilience4j. "Bulkhead." Resilience4j documentation.
    <https://resilience4j.readme.io/docs/bulkhead>

[^envoy]:
    Envoy Project. "Circuit breaking." Envoy documentation.
    <https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/circuit_breaking>

[^little]:
    Little, John D. C. "Little's Law as Viewed on Its 50th Anniversary."
    Operations Research 59(3), 2011. <https://doi.org/10.1287/opre.1110.0940>
