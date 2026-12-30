---
title: Thundering Herd
summary:
  Many waiters released by one event act at the same instant, and their burst
  overwhelms a system sized for their average rate.
type: concept
status: reviewed
tags: [availability, fault-tolerance, overload, distributed-systems]
last-verified: 2026-12-30
aliases: [herd effect, thundering herd problem]
terms:
  Synchronized clients: "#synchronized-clients"
  Cold start: "#cold-starts"
  Warm-up: "#cold-starts"
  EPOLLEXCLUSIVE: "#the-operating-system-origin"
  SO_REUSEPORT: "#the-operating-system-origin"
---

# Thundering Herd

## TL;DR

- A _thundering herd_ is many waiters or clients that one event releases at the
  same instant. The event can be a restart, an expiry, a wake-up, or the clock
  reaching :00. Their combined burst lands on a resource sized for their average
  rate.
- It recurs at every layer. Processes wake for one connection, clients reconnect
  after a restart, keys and leases expire together, and a cold service takes
  full traffic.
- The cure is to break the synchrony:
  - jitter every timer and retry, including the first reconnect
  - stagger schedules and spread expiries
  - let one waiter act for the rest
  - admit traffic back gradually
- The worst form is a loop. The clients that were waiting for a service knock it
  over as soon as it recovers, and they all wait again.
- Suspect it when load spikes at exact moments, such as the top of the minute or
  just after a deploy. The averages can still look calm.

## Why it matters

You plan capacity from rates averaged over a window, and a herd keeps the total
but squeezes the time. Suppose 36,000 devices each sync once an hour. On average
that is 10 syncs a second. But if each one syncs when its clock reaches the
hour, the first second of the hour can bring all 36,000.

Engineers at Amazon found that clients often send requests at a regular
interval, such as once a minute. When a client has many servers, those requests
can line up in the first few seconds of a minute, or just after midnight for
daily jobs. Once the clients jittered those workloads, the same work needed less
server capacity[^abl-retries]. Aggregated
[metrics](../operations/observability.md#metrics) often hide such
spikes[^abl-retries], so a per-minute dashboard shows a calm service. Google's
[distributed cron](../distributed-coordination/job-scheduling.md#triggers) names
the thundering herd as a cause of large spikes in datacenter usage, because
people set their daily jobs for midnight[^sre-cron].

## How it works

### The anatomy of a herd

Every herd has three parts, and every fix removes one of them:

1. **A shared trigger.** One event that many parties see at once: a connection
   arriving, a server restarting, a clock reaching :00, a TTL running out.
2. **An identical reaction.** Each party responds the same way after the same
   delay: wake, reconnect, run the job, reload the key.
3. **A shared resource.** The reactions converge on one thing of fixed capacity:
   a listening socket, a server, a database.

Decorrelate the trigger, make the reactions differ, or make the resource admit
the crowd one at a time. For the 36,000 devices, the trigger is the hour, the
reaction is to sync at once, and the resource is the sync server. If each device
waits a random part of the hour first, the server is back to about 10 syncs a
second.

### The operating-system origin

The smallest herd lives inside one machine. Worker processes each wait in
`epoll` on the same listening socket. By default, a new connection delivers the
event to every epoll instance attached to that socket[^epoll-ctl]. Every worker
wakes, one accepts, and the rest find nothing to do[^lwn-epoll].

Linux offers two fixes, one per part of the herd:

- **`EPOLLEXCLUSIVE`** (Linux 4.5) changes the reaction. When several epoll
  instances attach to the same file with this flag, one or more of them receive
  the event instead of all. The manual calls it useful against thundering herds
  in certain scenarios[^epoll-ctl].
- **`SO_REUSEPORT`** (Linux 3.9) removes the shared resource. Each thread binds
  its own listening socket to the same port[^socket], and the kernel spreads
  incoming connections evenly across them. Before that, with threads sharing one
  socket in `accept()`, Google saw a threefold spread between the busiest and
  the idlest thread[^lwn-reuseport].

Threads have the same pattern. `pthread_cond_broadcast` unblocks every thread
waiting on a condition variable, and they then contend for its mutex.
`pthread_cond_signal` unblocks at least one[^posix-cond]. So if only one waiter
can make progress, a broadcast wakes a herd that lines up on the mutex.

### Synchronized clients

_Synchronized clients_ are the distributed version: one event resets them all.

- **Reconnect after a restart.** A server that holds
  [long-lived connections](../core-concepts/networking-essentials.md#long-lived-connections)
  restarts, and every client reconnects in the same second. If each client
  retries at once when the server refuses it, the whole crowd returns every
  round. gRPC's backoff protocol requires that backoffs that start together
  disperse[^grpc-backoff].
- **A network blip.** Suppose that clients do not spread their retries randomly
  over the retry window. Then a brief failure can cause retry ripples that land
  together and amplify themselves[^sre-cascading].
- **Wall-clock schedules.** Think of a cron entry at `0 * * * *`, or an app that
  refreshes on the hour. The trigger is the clock, which every machine shares.

Backoff alone does not break the synchrony, because clients that fail together
and double their wait together also retry together. A thousand clients fail at
12:00:00, and each try is refused at once. With waits of 1, 2, and 4 seconds,
they return at 12:00:01, 12:00:03, and 12:00:07. The gaps grow, but each return
still brings all thousand. In Brooker's simulation, exponential backoff left
clusters of calls with idle gaps between them. Jitter turned them into a roughly
constant rate after the initial spike[^brooker-jitter].

### Synchronized expiries

Things that get the same lifetime at the same moment also end at the same
moment. For example, a cache that one bulk load filled with a one-hour TTL
empties as one block an hour later. A batch of leases or certificates issued
together also comes up for renewal together. The remedy is to add random offsets
to lifetimes, and [Caching](../core-concepts/caching.md#stampedes) covers that
for TTLs. When many requests rebuild one hot key at once, that is a
[cache stampede](./cache-stampede.md).

### Cold starts

A restart resets more than connections. A freshly started process answers more
slowly than it will in steady state, for three reasons[^sre-cascading]:

- It opens a connection to each backend on the first request that needs it.
- Its runtime may still be compiling hot paths.
- Its caches are empty.

Google's SRE book separates two kinds of cache. Without a _latency cache_, a
service is only slower. Without a _capacity cache_, it cannot carry its expected
load at all[^sre-cascading]. Imagine a cache that answers 90% of 10,000 reads a
second, so the database behind it sees 1,000. Empty the cache, and the database
sees all 10,000, ten times its usual load. When a service depends on a capacity
cache, a _cold start_ means that the herd arrives at the moment the service is
weakest. A [failover](../distributed-coordination/failover.md) is the same event
at a larger scale, because the standby takes the full load with only what it had
warm.

The answer is _warm-up_: pay for the first-time work before the traffic comes.
Amazon saw timeouts right after deployments, because each new server's first
requests also paid to set up secure connections. Opening those connections at
startup, before the server took traffic, removed the timeouts[^abl-retries].

```figure
name: reconnect-wave
alt:
  Connection attempts per tick from 30 clients reconnecting after a server
  restart, against the server's capacity. Immediate retry overloads the server
  again every time it comes back. At the opening capacity, backoff with full
  jitter keeps every tick below the level that knocks the server over, and every
  client connects.
guide:
  - "**Each bar** is one tick's connection attempts: the **filled part** was
    admitted, the **hollow part** refused."
  - "**The dashed line** is what the server admits per tick. A tick above **the
    dotted line**, twice that, knocks it over."
  - "**A shaded column** is a tick the server is down. **×** marks a fall that
    dropped every client. **The lower line** counts connected clients."
  - "Try immediate retry, then backoff with full jitter, at the same capacity.
    Then pick _jitter, same seed_ and watch the herd come back."
```

_Figure: Synchronized clients knock a restarted server over each time it
returns. Jitter, or an admission ramp, lets it recover._

The figure opens with immediate retry and a capacity of 6 per tick. All 30
clients arrive at tick 1, far above the dotted line at 12, so the server falls.
It is back at tick 5, and so are all 30. With full jitter, the busiest tick
brings 8. That is above 6, so the server refuses a few, but it is below 12, so
the server stays up. Everyone is connected by tick 10. A short burst above
capacity costs a few refusals, while one above the dotted line costs every
connection.

### Breaking the herd

Each fix below removes one part of the herd:

- **Jitter every timer and retry.** Amazon considers jitter for all timers,
  periodic jobs, and delayed work, not only retries[^abl-retries]. _Full jitter_
  is a uniform random wait up to the backoff limit. In Brooker's simulation, it
  cut client work substantially and did as little work as any variant he
  tried[^brooker-jitter]. The formulas belong to
  [Timeouts, Retries, and Jitter](./timeouts-and-retries.md#jitter).
- **Jitter the first reconnect too.** Jitter on retries leaves the initial spike
  in place[^brooker-jitter], and a restart herd is a herd of first attempts.
- **Stagger schedules.** Google's cron added `?` to the crontab format. The
  system picks that field by hashing the job's configuration over the allowed
  range, which spreads the launches[^sre-cron].
- **Let one waiter act for the rest.** For processes, this is an exclusive
  wake-up[^epoll-ctl]. For a missing cache key, it is a
  [single rebuild](./cache-stampede.md#coalescing-inside-one-process), and the
  other requests wait for its result. In ZooKeeper's lock recipe, each client
  watches only the node just ahead of it in line. So a release wakes one client
  instead of all of them[^zk-recipes], and the
  [ZooKeeper entry](../core-technologies/zookeeper.md#recipes) walks through it.
- **Admit traffic back gradually.** When you add load to a cluster, increase it
  slowly, so that the small early rate warms the caches before the rest
  arrives[^sre-cascading]. Envoy's slow start mode does this in the
  [load balancer](../networking-and-security/load-balancing.md#session-affinity-and-slow-start):
  it scales a new endpoint's weight up over a configured
  window[^envoy-slow-start]. Refuse cheaply whatever exceeds the current limit.
  [Rate Limiting and Load Shedding](./rate-limiting.md#load-shedding) covers
  how.

## Trade-offs

- **Jitter trades latency for smoothness.** Some clients wait longer than they
  needed to. Yet too narrow a window can finish later than a wide one, as the
  worked example shows.
- **Random or consistent jitter.** Amazon gives scheduled work a per-host jitter
  that is the same every time. An overload then recurs in a pattern that a
  person can spot, rather than at random[^abl-retries].
- **A ramp costs time when no herd comes.** In the figure, take backoff with
  full jitter at 8 per tick. It connects all 30 clients by tick 4 without the
  ramp and by tick 10 with it. The ramp is insurance.
- **A ramp needs something already warm.** Envoy's slow start works best when a
  few endpoints are new, as in a scale-up. When every endpoint is new, as in a
  fresh deployment, they all get the same share, so slow start does
  little[^envoy-slow-start].
- **Waking one can mean waking the same one.** The first `EPOLLEXCLUSIVE` patch
  kept waking the process at the head of the wait queue. Its author proposed a
  second, round-robin flag to rotate the work[^lwn-epoll], but today's manual
  lists no such flag[^epoll-ctl].
- **Over-provisioning is the alternative:** size for the herd instead of the
  average. It is the SRE book's first strategy for a cache-dependent
  service[^sre-cascading], but you pay for the spare capacity all the time.

## Failure modes

- **The recovery loop.** Servers that crash under overload come back to a crowd
  and fail again almost at once. A load just under the old breaking point is
  still too much, because only the healthy few carry it. With 10% healthy, a
  service that broke at 11,000 queries a second must drop to about
  1,000[^sre-cascading]. In the figure, immediate retry at 6 per tick falls over
  15 times.

```mermaid
flowchart TD
    accTitle: The recovery loop
    accDescr: A restarted server receives every waiting client at once, falls over, drops its connections, and restarts into the same crowd. Jitter and an admission ramp break the loop.
    A[Server restarts cold] --> B[Every client reconnects at once]
    B --> C[Attempts exceed capacity]
    C --> D[Server falls over]
    D --> E[All connections dropped]
    E --> A
    A -->|jitter and a ramp| F[Load stays under capacity]
```

_Figure: Unless something breaks the loop, the clients that wait for a recovery
are what prevents it._

- **The herd moves down a layer.** A gateway that ramps connections well may
  still send each one's first session lookup to a store with no ramp. A queue
  that held requests through an outage drains them all at once on recovery.
  Follow the burst downstream before you call it fixed.
- **Identically seeded randomness.** Suppose every client seeds its generator
  with a constant, the build number, or a coarse start time. Then every client
  draws the same delay, and the herd survives, only shifted. The figure's
  _jitter, same seed_ falls over 5 times at 6 per tick. Seed per client, or hash
  something unique to it, as the cron extension hashes the job's
  configuration[^sre-cron].

## In practice

- **gRPC** clients start reconnect backoff at 1 second and multiply it by 1.6 up
  to 120 seconds, with ±20% jitter. Implementations may use other algorithms,
  but they must keep simultaneous backoffs from staying together[^grpc-backoff].
- **Google's cron** still sees spiky launches after the `?` extension, because
  some jobs must run at a specific time, for example to follow an external
  event[^sre-cron].
- **Envoy's slow start** starts a new endpoint at no less than 10% of its weight
  by default, and an aggression setting shapes the ramp[^envoy-slow-start].

## Worked example

**The situation.** A gateway node holds 40,000 persistent connections from
mobile clients, and a deploy restarts it. For its first 20 seconds, while caches
and connection pools fill, it can complete 1,000 new connections a second. After
that, it can complete 2,000. Above those rates it refuses attempts cheaply.
These are givens of the exercise, not measurements of a real system. Your job is
to get every client back as soon as possible, without the gateway refusing a
flood of attempts.

**Step 1 — Size the herd.** If every client reconnects at once, the first second
brings 40,000 attempts, which is forty times what the cold gateway can complete.
If the clients then retry every second, the gateway refuses 680,000 attempts
before the last client gets in at second 30. That second is the floor, since 20
seconds at 1,000 plus 10 at 2,000 is 40,000. Refusing is cheap but not free,
because each refusal is still a connection to accept and close.

**Step 2 — Jitter the first attempt, and choose the window.** Each client waits
a random time within a window of _W_ seconds before its first reconnect. After
each refusal it doubles the window, up to 120 seconds.

| Window _W_ | Peak attempts in one second | Attempts refused |
| ---------- | --------------------------- | ---------------- |
| 10 s       | 5,408                       | 44,635           |
| 30 s       | 1,524                       | 7,873            |
| 60 s       | 727                         | 0                |
| 90 s       | 493                         | 0                |

A 60-second window averages 40,000 ÷ 60 ≈ 667 attempts a second. Its busiest
second, 727, stays under even the cold rate of 1,000. So the gateway refuses
nothing, nobody backs off, and the last client is in at 60 seconds. Narrower
windows look faster but are slower, because their refused clients straggle in
through doubling windows for over two minutes.

```chart
type: bar
title: Seconds until the last client reconnects
subtitle: 40,000 clients. Full jitter over a first window of W seconds
unit: s
labels: ["W = 10 s", "W = 30 s", "W = 60 s", "W = 90 s"]
series:
  - name: Last client connects
    values: [134, 138, 60, 90]
source: Simulation, `scripts/experiments/thundering-herd.ts` (seeded).
```

_Figure: The window that refuses nobody also finishes first. Too narrow a window
turns refusals into a long tail._

**Step 3 — Keep the guard, check the seed.** The gateway keeps refusing whatever
is above its current rate. That costs nothing when clients behave, and it is the
safety net for an old app version that still reconnects at once. Also check the
seed. Suppose the app seeds its generator with its build number. Then every
client on a build draws the same delay, and the 40,000 attempts land in one
second again. Seed per device.

**Step 4 — Name what jitter did not solve.** Users wait up to a minute. For a
planned deploy,
[closing connections gradually](../operations/health-checks.md#graceful-shutdown)
before the restart avoids most of that wait. Each connection also loads a
session, so the session store now sees up to 727 loads a second. The store needs
[headroom](../operations/autoscaling.md#how-much-is-enough) of its own, or the
herd has only moved down a layer.

**The result.** Full jitter over a 60-second first window brings all 40,000
clients back in 60 seconds with no refused attempt, against 680,000 refusals for
immediate retry. But it does not shorten a user's wait or protect the services
behind the gateway.

## In an interview

**Bring it up when** many clients react to one event: persistent connections,
scheduled jobs, uniform TTLs, a failover, a deploy that restarts everything.

**Say it in one breath:** "When this node restarts, every client reconnects in
the same second. So I'll jitter the reconnect and the retries, ramp admission on
the server, and warm it up before it takes traffic."

**Then name the cost you are accepting:** some clients wait longer than they had
to, and the herd can reappear one layer down.

**Expect these follow-ups:**

- Why is exponential backoff not enough on its own?
- How wide should the jitter window be, and what happens if it is too narrow?
- The service crashes, restarts, and crashes again. How do you get it back?

## Self-check

<details>
<summary>Ten thousand clients use exponential backoff without jitter after a server restart. Why does the server still fall over?</summary>

They all failed at the same moment, so they all wait the same 1, 2, 4, 8 seconds
and retry together. Backoff spaces the rounds out but keeps each round a full
herd. Jitter spreads each round across its window.

</details>

<details>
<summary>A service crashed under 11,000 requests a second. Why might it fail again at 9,000 while it recovers?</summary>

During recovery only some servers are up and warm, so the load per healthy
server is far above normal. With 10% healthy, 9,000 is like 90,000 on a full
fleet. You have to drop the load to what the healthy part can carry, or admit it
gradually.

</details>

<details>
<summary>Every client jitters its reconnect, yet they all arrive in the same second. What is the likely bug?</summary>

They share a seed, such as a constant, the build number, or a coarse start time,
so each draws the same "random" delay. Seed from per-client entropy or hash a
client identifier.

</details>

<details>
<summary>What do <code>EPOLLEXCLUSIVE</code> and <code>SO_REUSEPORT</code> each change about the herd?</summary>

`EPOLLEXCLUSIVE` changes the reaction, so that an event on a shared socket wakes
one or a few waiters instead of all. `SO_REUSEPORT` removes the shared resource.
Each worker has its own listening socket, and the kernel spreads connections
across them.

</details>

## Related

- [Timeouts, Retries, and Jitter](./timeouts-and-retries.md) — the backoff and
  jitter formulas this entry applies.
- [Cache Stampede and Singleflight](./cache-stampede.md) — the herd on one
  missing cache key, and how one request rebuilds it for all.
- [Rate Limiting and Load Shedding](./rate-limiting.md) — refusing the excess
  cheaply, which an admission ramp relies on.
- [Caching](../core-concepts/caching.md) — TTLs, and why entries loaded together
  expire together.
- [Failover](../distributed-coordination/failover.md) — the event that sends
  full load to a standby that may be cold.
- [ZooKeeper](../core-technologies/zookeeper.md) — the herd effect in lock and
  election recipes, and the watch that avoids it.
- [Real-Time Delivery](../networking-and-security/realtime-delivery.md) —
  reconnect storms after a gateway dies, and how to drain a gateway on deploy.
- [Design a Ticket Booking System](../interview-problems/ticket-booking.md) — a
  waiting room that admits the on-sale crowd at a controlled rate.

## Sources

[^epoll-ctl]:
    The Linux man-pages project. "epoll_ctl(2)." Linux man-pages 6.20, 2025.
    <https://man7.org/linux/man-pages/man2/epoll_ctl.2.html>

[^socket]:
    The Linux man-pages project. "socket(7)." Linux man-pages 6.20, 2026.
    <https://man7.org/linux/man-pages/man7/socket.7.html>

[^lwn-epoll]:
    Corbet. "Epoll evolving." LWN.net, 2015. <https://lwn.net/Articles/633422/>

[^lwn-reuseport]:
    Kerrisk. "The SO_REUSEPORT socket option." LWN.net, 2013.
    <https://lwn.net/Articles/542629/>

[^posix-cond]:
    The Open Group. "pthread_cond_broadcast, pthread_cond_signal." The Open
    Group Base Specifications Issue 8 (IEEE Std 1003.1-2024), 2024.
    <https://pubs.opengroup.org/onlinepubs/9799919799/functions/pthread_cond_broadcast.html>

[^sre-cascading]:
    Ulrich. "Addressing Cascading Failures." In _Site Reliability Engineering_,
    O'Reilly, 2016. <https://sre.google/sre-book/addressing-cascading-failures/>

[^sre-cron]:
    Davidovič. "Distributed Periodic Scheduling with Cron." In _Site Reliability
    Engineering_, O'Reilly, 2016.
    <https://sre.google/sre-book/distributed-periodic-scheduling/>

[^brooker-jitter]:
    Brooker. "Exponential Backoff and Jitter." AWS Architecture Blog, 2015
    (updated 2023).
    <https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/>

[^abl-retries]:
    Brooker. "Timeouts, retries, and backoff with jitter." Amazon Builders'
    Library, 2019.
    <https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter>

[^grpc-backoff]:
    The gRPC authors. "gRPC Connection Backoff Protocol." gRPC repository
    documentation.
    <https://github.com/grpc/grpc/blob/master/doc/connection-backoff.md>

[^envoy-slow-start]:
    The Envoy project. "Slow start mode." Envoy documentation.
    <https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/slow_start>

[^zk-recipes]:
    The Apache Software Foundation. "ZooKeeper Recipes and Solutions." Apache
    ZooKeeper documentation.
    <https://zookeeper.apache.org/doc/r3.9.7/recipes.html>
