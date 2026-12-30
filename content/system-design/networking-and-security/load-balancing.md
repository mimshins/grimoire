---
title: Load Balancing
summary:
  Spreading requests over a pool of interchangeable servers behind one address.
  Covers where the choice is made, which algorithm makes it, and how it fails.
type: concept
status: reviewed
tags: [load-balancing, networking, availability, distributed-systems]
last-verified: 2026-12-30
aliases: [load balancer]
terms:
  Round robin: "#the-algorithms"
  Weighted round robin: "#the-algorithms"
  Least connections: "#the-algorithms"
  Least outstanding requests: "#the-algorithms"
  Power of two choices: "#power-of-two-choices"
  P2C: "#power-of-two-choices"
  Maglev: "#hashing-for-affinity"
  Client-side load balancing: "#where-balancing-happens"
  Panic threshold: "#health-and-membership"
  Session affinity: "#session-affinity-and-slow-start"
  Sticky sessions: "#session-affinity-and-slow-start"
  Global server load balancing: "#global-server-load-balancing"
  GSLB: "#global-server-load-balancing"
requires:
  - ../core-concepts/networking-essentials.md
---

# Load Balancing

## TL;DR

- A load balancer gives a pool of servers one stable address, spreads requests
  over them, and stops sending to the unhealthy ones.
- Where it sits decides what it sees. DNS picks a site, an L4 balancer picks per
  connection, and an L7 proxy or the client itself picks per request.
- Round robin ignores load, so slow servers and costly requests queue up.
  **Least outstanding requests** and **power of two choices** adapt. Two random
  choices also resist herding onto one server.
- Hashing buys affinity, so a key keeps reaching the same server, but you pay
  for it in balance.
- Name the failures: the balancer as a single point of failure, health checks
  that lie, a fast-failing server that looks idle, and DNS caches.

## Why it matters

One server has an address that clients know. When it saturates, a second server
does not help until something splits the traffic. When it fails, every client
fails with it. A load balancer solves both problems with one address that stands
for the whole pool.

Splitting evenly is not enough. Servers differ — an older machine, a
[noisy neighbor](../reliability/bulkhead.md#per-tenant-and-per-priority-bulkheads),
a process still warming up. Requests differ even more. Google found that its
most expensive requests used 1,000 times or more the CPU of its cheapest. With
plain round robin, the busiest task used up to twice as much CPU as the
idlest[^sre-dc]. An even count of requests is not an even load.

## How it works

### Where balancing happens

A request can meet a balancing decision at several points, and large systems
stack them. Each point decides at a different grain and sees different things.

```mermaid
flowchart TD
    accTitle: Where a request meets a balancing decision
    accDescr: The DNS answer picks a site. There an L4 balancer picks a proxy per connection, and the L7 proxy picks a server per request. A server calling another service picks that service's instance itself.
    C[Client] -->|DNS answer picks a site| L4[L4 balancer, per connection]
    L4 --> L7[L7 proxy, per request]
    L7 --> A1[Service A, picks B per call]
    L7 --> A2[Service A instance]
    A1 --> B1[Service B instance]
    A1 --> B2[Service B instance]
```

_Figure: Each tier narrows the choice to a site, then a proxy, then a server.
Whoever can see individual requests makes the finest decision, and makes it
last._

Ana's phone looks up an order. The DNS answer sends it to one site, and the
phone keeps that answer until the TTL ends. The L4 balancer picks a proxy, and
every request on that connection goes there. The proxy picks a Service A
instance for this request alone, and that instance picks a B for this call. So a
poor choice near the top spoils more requests than one near the bottom.

| Where       | Decides once per            | Sees                                       | Blind to                                         |
| ----------- | --------------------------- | ------------------------------------------ | ------------------------------------------------ |
| DNS         | lookup, then cached for TTL | the resolver's address, site load          | the client, answers cached past it[^sre-fe]      |
| Anycast     | packet, by routing          | where in the network the packet comes from | server load, because routing decides[^rfc4786]   |
| L4 balancer | connection                  | addresses and ports                        | the requests inside a connection[^maglev]        |
| L7 balancer | request                     | method, path, headers, cookies             | little, but it parses every request[^grpc]       |
| Client-side | request or call             | its own calls in flight, load reports      | other clients' calls to the same server[^sre-dc] |

[Networking Essentials](../core-concepts/networking-essentials.md#load-balancers-layer-4-and-layer-7)
explains L4 and L7, and [CDNs and Edge Servers](./cdn.md#reaching-an-edge)
covers anycast. _Client-side load balancing_ moves the choice into the caller.
That removes a hop but puts the algorithm in every client library, in every
language[^grpc]. A [sidecar](../operations/sidecar.md#the-service-mesh) proxy
beside each client is the middle road.

### Connections versus requests

An L4 balancer chooses a backend when a connection opens and sends every packet
of that connection to the same place[^maglev]. That is fine when a connection
carries one request. The trouble starts when one long-lived
[HTTP/2](../core-concepts/networking-essentials.md#http11-http2-and-http3)
connection multiplexes many requests, as
[gRPC](../core-concepts/api-design.md#three-styles-of-contract)'s does[^grpc].
Load then follows connections, not requests.

Three clients share a pool of four servers, with one connection each. One client
sends 900 requests a second, and the others send 50 each. At least one server
sits idle, while another carries at least 900 of the 1,000. Balanced per
request, each would get about 250. A fifth server gets nothing until some client
opens a new connection.

When load varies a lot between connections, gRPC's guidance is to use an L7
balancer. A client that balances its own calls also chooses a server for each
one[^grpc]. The same pinning affects long-lived sockets, which is why
[connection gateways](./realtime-delivery.md#connection-gateways) rebalance by
closing some connections.

### The algorithms

_Static_ algorithms decide without looking at the servers. _Dynamic_ ones look
at load, usually the requests each server has in flight. That lets them adapt to
slow servers and costly requests that nobody told them about.

| Algorithm                  | Picks                                 | Unequal request costs | Unequal servers      | Watch for                               |
| -------------------------- | ------------------------------------- | --------------------- | -------------------- | --------------------------------------- |
| Round robin                | the next server in turn               | ignores               | ignores              | slow servers queue without bound        |
| Weighted round robin       | in turn, in proportion to set weights | ignores               | as far as weights go | weights that no longer match reality    |
| Random                     | any server, uniformly                 | ignores               | ignores              | round robin's problems, plus noise      |
| Least outstanding requests | the server with the fewest in flight  | adapts                | adapts               | herding onto empty or fast-failing ones |
| Power of two choices       | the less busy of two random servers   | adapts                | adapts               | a fast failure still draws up to 2/_n_  |
| Hashing (ring, Maglev)     | the server a key maps to              | ignores               | via weights only     | hot keys, pinned load                   |

_Round robin_ hands requests out in turn. _Weighted round robin_ gives each
server turns in proportion to a configured weight, and it is NGINX's
default[^nginx]. Weights fix differences that you know in advance, such as a
machine with half the cores. They cannot follow slowdowns that no one can
predict statically[^sre-dc].

_Least connections_ sends each request to the server with the fewest active
connections. NGINX's `least_conn` does this, weighted, and breaks ties with
weighted round robin[^nginx]. _Least outstanding requests_ counts requests
instead, which suits protocols that multiplex. Either way a balancer counts only
its own requests, so a server busy with another balancer's traffic looks free.

In Google's client-side RPC balancing, least-loaded round robin left the busiest
task at twice the CPU of the idlest. Google moved to weights computed from each
backend's reported utilization and error rate[^sre-dc].

### Power of two choices

Scanning every server for the least busy one costs _O(n)_ per
request[^envoy-lb]. As the worked example shows, it also concentrates traffic on
whichever server looks emptiest. Ten balancers each have requests open on nine
servers and none on a new tenth, so all ten send it their next request. If each
samples only two servers, the new one appears in about two of the ten samples.

The _power of two choices_ (P2C) samples two servers at random and takes the
less busy one. Mitzenmacher analyzed it as the _supermarket model_, where each
arriving customer picks _d_ queues at random and joins the shortest. Going from
one choice to two improves the expected time in the system exponentially. Going
from two to three improves it only by a constant factor[^mitzenmacher].

Envoy's least-request balancer is P2C by default, as long as all hosts have the
same weight. Its documentation names resistance to herding as the reason it
suits load balancers[^envoy-lb]. NGINX offers it as
`random two least_conn`[^nginx]. The resistance has a simple bound, because a
server can win only when the balancer samples it. One server out of _n_ is in a
sample of two with probability 2/_n_, which is a third of the time with six
servers.

### Hashing for affinity

Hashing maps a key, such as a client address, a user ID or a session cookie, to
a server. The key then keeps reaching the same server and its cache.
[Consistent hashing](../core-concepts/consistent-hashing.md#the-ring) keeps most
keys in place when servers come and go. NGINX's `hash $key consistent` uses a
ring, and `ip_hash` keys on the first three octets of an IPv4 address[^nginx].

_Maglev_ hashing trades the other way. It comes from the software network
balancer that Google has run since 2008, which serves almost all of its incoming
user traffic[^maglev]. Each backend has a preference order over the slots of a
lookup table. The backends take turns claiming their most-preferred free slot
until the table is full, so each holds ⌊M/N⌋ or ⌈M/N⌉ of the M slots. The paper
puts even load first and accepts that a few extra connections move when backends
change[^maglev]. Envoy's implementation uses a 65,537-slot table. When you
remove hosts, it moves about twice as many keys as Envoy's ring hash[^envoy-lb].

### Health and membership

A balancer sends only to members it believes healthy. It learns that from
_active_ probes of each member's
[health endpoint](../operations/health-checks.md#load-balancer-health-checks)
and from _passive_ observation of real traffic. Passive observation is the
outlier detection that ejects a member after repeated failures, and
[Circuit Breaker](../reliability/circuit-breaker.md#in-the-client-or-in-a-proxy)
covers it. Defaults matter. Envoy treats every member as healthy when you
configure no active check[^envoy-lb]. NGINX marks a server unavailable for 10
seconds after one failed attempt[^nginx].

The _panic threshold_ guards against the opposite error. When fewer than 50% of
a cluster's hosts are available (the default threshold), Envoy stops trusting
health. It then sends traffic to all hosts, or to none if you configure it that
way. This keeps failures from cascading onto the few survivors[^envoy-panic].

### Session affinity and slow start

_Session affinity_, or _sticky sessions_, keeps a client on the server that
holds its session, by hashing or by a cookie that names the server. For example,
NGINX's `sticky cookie` routes a client's first request normally and later ones
to the server in the cookie[^nginx]. The balancer can then no longer move load,
so a heavy client stays heavy on one server and a new server gets only new
sessions. If you keep session state in a shared store, you no longer need
affinity.

A new or recovered instance is at its slowest while it warms up, and a
load-aware algorithm sends it the most, because it holds nothing. _Slow start_
ramps its weight up over a window instead. NGINX's commercial edition has a
`slow_start` time, off by default[^nginx].
[Thundering Herd](../reliability/thundering-herd.md#breaking-the-herd) has
Envoy's version and explains why cold instances need it.

### Global server load balancing

_Global server load balancing_ (GSLB) picks a site before the client makes any
connection. An authoritative
[DNS](../core-concepts/networking-essentials.md#dns) server answers each lookup
with the address of a site. It chooses the site by the user's location and each
site's current load and health[^sre-fe][^maglev].

Its view is coarse, because the query comes from the user's recursive resolver,
not the user. Resolvers also cache the answer for the record's TTL, and some for
longer, so a change reaches users only as caches expire[^sre-fe]. Moving traffic
off a failed region is
[failover](../distributed-coordination/failover.md#redirect). See also
[routing users to a region](../reliability/multi-region.md#routing-users-to-a-region).

## Trade-offs

- **Proxy or client-side.** A proxy keeps clients simple and works with
  untrusted ones. However, it adds a hop, and its throughput can limit the
  system. Client-side balancing removes the hop, at the cost of a library in
  every language and clients that must be trusted[^grpc].
- **L4 or L7.** L4 does little work per packet, so it adds less latency and
  costs less. L7 parses every request and can then spread and route each one on
  its contents[^grpc]. Choose L7 when connections live long or requests differ
  in cost, and L4 when each connection carries about the same load.
- **Balancer or gateway.** A balancer spreads load over copies of one service. A
  [gateway](../core-technologies/api-gateway.md#gateway-balancer-proxy-mesh)
  routes to many services and knows who the caller is.

## Failure modes

- **The balancer is a single point of failure.** Active-passive pairs give 1+1
  redundancy with half the machines idle. Maglev moved to many active machines
  behind equal-cost multipath routing, N+1[^maglev]. A pair sharing a
  [virtual IP](../distributed-coordination/failover.md#redirect) fails over like
  any primary.
- **Health checks that lie.** A check that only asks "is the process up?" passes
  while the database behind it is unreachable. A check that tests a shared
  dependency fails on every member at once and drains the whole pool. That
  happens unless a panic threshold makes the balancer stop trusting
  health[^envoy-panic].
- **A fast failure looks idle.** A server answering every request with an
  instant error has the fewest requests in flight, so least-loaded balancing
  sends it more. Google calls this _sinkholing_ and counts recent errors as
  active requests to stop it[^sre-dc]. A brand-new server draws the same rush.
- **Sticky sessions pin load.** A heavy client stays where it landed until its
  session ends.
- **DNS caches ignore changes.** Not every resolver respects the TTL[^sre-fe],
  so a site that you remove from DNS keeps receiving traffic.

## Worked example

**The situation.** An order-lookup API runs on six instances behind one L7
balancer. S1 to S4 are current hardware. S5 and S6 are older and take twice as
long for the same work. Each instance runs 4 requests at once and queues the
rest. Traffic is 1,500 requests per second: 90% cheap (about 6 ms of work), 10%
expensive (about 46 ms), from 40 clients of very different sizes. The target is
a [p99](../reliability/tail-latency.md#percentiles-not-averages) latency under
200 ms. These are givens of the exercise, not a real system's numbers. Every
result below comes from `scripts/experiments/load-balancing.ts`, which the
figure also runs.

**Step 1 — Check round robin against capacity.** The mean request costs 0.9 ×
6 + 0.1 × 46 = 10 ms on a fast instance. So a fast instance serves 4 × 100 = 400
requests per second and a slow one 200. That is 2,000 in all, and 1,500 is 75%
of it. Round robin gives each instance 1,500 ÷ 6 = 250 per second, which puts
the slow pair at 125% of capacity. Their queues grow for as long as the traffic
lasts, so S5's reaches 84 requests within two seconds, and p99 is 461 ms.

**Step 2 — Pick an algorithm.** Weights of 2 for fast and 1 for slow instances
give 300 and 150 requests per second, which is 75% everywhere. Then p99 drops to
132 ms. Without being told the speeds, least outstanding requests reaches 130 ms
and P2C 132 ms. They give the slow pair 21.8% and 23.4% of the traffic, close to
its 20% share of capacity. Choose P2C, because it matches weighted round robin
today. It also keeps adapting when an instance slows down for reasons that
nobody configured.

```figure
name: balancer-queues
alt:
  Queue depth over time on six servers, two of them at half speed, for one
  fixed stream of requests. Round robin and random let the slow servers' queues
  reach 84 and 90 requests. Least outstanding and two random choices keep every
  queue at 6 or fewer. With S2 failing fast, least outstanding sends it 49.1%
  of all requests.
policy: round-robin
guide:
  - "**Each row** is one server. S5 and S6 do the same work in twice the time.
    **Each bar** is how many requests the server holds, running or waiting, at
    one moment of the two-second run."
  - "**A full red bar** is past 30, off the scale, and **peak** gives the real
    maximum. **Share** is the server's part of all 3,000 requests. The **p99
    latency** counts successful requests only."
  - "**S2 fails fast** makes S2 answer every request with an error after 1 ms.
    Its bars turn gray and its row says _errors_."
  - "Try round robin, then least outstanding, and watch the slow pair's queues
    vanish. Then make S2 fail fast and compare least outstanding with two random
    choices."
```

_Figure: Load-aware algorithms keep the slow servers' queues short without being
told their speed. The same awareness pours traffic into a server that fails
instantly._

**Step 3 — Check a fast failure.** S2 loses its database and answers every
request with an error in 1 ms. Least outstanding sees S2 nearly always empty and
sends it 49.1% of all requests. P2C sends it 30.7%, under its 2 ÷ 6 = 33%
ceiling, which is still nearly twice round robin's 16.7%. So P2C alone is not
the fix. Outlier detection must eject S2 after a few errors, and the health
endpoint must test the database so active probes agree.

Look at the p99 in the figure while S2 fails under least outstanding. It drops
from 130 ms to 113 ms, because S2 draws half the requests away from the other
servers. The errors are not in that number. A dashboard that shows only latency
would report an improvement.

**Step 4 — Rule out hashing by client.** Per-client affinity would warm caches,
but hashing ignores speed and load. The largest client alone sends 23.4% of
requests, all to S2. The clients that hash to S5, a slow instance, add up to
23.7%. That is about 355 per second against a capacity of 200, so p99 reaches
1,299 ms. If you need affinity, make it per key and
[capped by load](../core-concepts/consistent-hashing.md#trade-offs).

**The result.** P2C with outlier ejection meets the target at 132 ms. It holds a
fast-failing instance to about a third of the traffic until the balancer ejects
it. It does not make the balancer itself redundant. And if the clients move to
gRPC behind an L4 balancer, the choice becomes per connection, and none of this
applies.

## In an interview

**Bring it up when** you draw more than one copy of a service, instances or
request costs differ, or the design has long-lived connections.

**Say it in one breath:** "An L7 balancer in front of the stateless tier, using
two random choices on outstanding requests. It has active health checks plus
outlier ejection, and DNS picks the region."

**Then name the cost you are accepting:** the balancer is one more tier that
must itself be redundant. And a load-aware policy needs ejection, or a fast
failure attracts traffic.

**Expect these follow-ups:**

- What happens to gRPC or WebSocket connections behind an L4 balancer when you
  add a server?
- A server starts returning errors in a millisecond. What does your algorithm
  do?
- How do you make the balancer itself highly available?

## Self-check

<details>
<summary>You add four servers to a gRPC service behind an L4 balancer. Why do they sit nearly idle?</summary>

An L4 balancer picks a backend once per connection, and each gRPC client keeps
one long-lived HTTP/2 connection for all its calls. Existing connections stay on
the old servers, so the new ones get only connections opened after they joined.
Balancing per request, at an L7 proxy or in the client, fixes it.

</details>

<details>
<summary>Why does least outstanding requests send more traffic to a failing server?</summary>

Its requests end almost at once, as errors, so it nearly always has the fewest
in flight and wins. Count recent errors as load, or eject the server with
outlier detection.

</details>

<details>
<summary>With n servers, what is the most traffic power of two choices can send to one server?</summary>

About 2/_n_. The balancer can choose a server only when that server is one of
the two sampled, which happens with probability 2/_n_. A full scan has no such
cap, because the server that looks least busy wins every time.

</details>

<details>
<summary>A shared cache blips and every instance's health check fails. What should the balancer do?</summary>

It should not drain the pool, because that would fail every request although
many could succeed. Envoy's panic threshold ignores health below 50% available
hosts and spreads traffic over all of them. The deeper fix is a health check
that does not fail on a shared dependency.

</details>

## Related

- [Networking Essentials](../core-concepts/networking-essentials.md) — L4 and
  L7, HTTP/2, and DNS, which this entry builds on.
- [Consistent Hashing](../core-concepts/consistent-hashing.md) — the ring behind
  hash-based affinity, and its alternatives.
- [API Gateway](../core-technologies/api-gateway.md) — the proxy that routes to
  many services rather than spreading one.
- [Circuit Breaker](../reliability/circuit-breaker.md) — outlier detection,
  which ejects the fast-failing server.
- [Thundering Herd](../reliability/thundering-herd.md) — why a fresh instance
  needs slow start.
- [Failover](../distributed-coordination/failover.md) — moving traffic when a
  balancer, a primary, or a region dies.
- [Health Checks](../operations/health-checks.md) — what a probe should test.
- [CDNs and Edge Servers](./cdn.md) — anycast and balancing at the edge.

## Sources

[^mitzenmacher]:
    Mitzenmacher. "The Power of Two Choices in Randomized Load Balancing." IEEE
    Transactions on Parallel and Distributed Systems 12(10), 2001.
    <https://www.eecs.harvard.edu/~michaelm/postscripts/tpds2001.pdf>

[^maglev]:
    Eisenbud et al. "Maglev: A Fast and Reliable Software Network Load
    Balancer." NSDI 2016.
    <https://www.usenix.org/conference/nsdi16/technical-sessions/presentation/eisenbud>

[^envoy-lb]:
    The Envoy project. "Supported load balancers." Envoy documentation,
    1.41.0-dev, 2026.
    <https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/load_balancers>

[^envoy-panic]:
    The Envoy project. "Panic threshold." Envoy documentation, 1.41.0-dev, 2026.
    <https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/panic_threshold>

[^nginx]:
    NGINX. "Module ngx_http_upstream_module." nginx documentation, 1.31, 2026.
    <https://nginx.org/en/docs/http/ngx_http_upstream_module.html>

[^grpc]:
    makdharma (Google). "gRPC Load Balancing." gRPC Blog, 2017.
    <https://grpc.io/blog/grpc-load-balancing/>

[^sre-dc]:
    Forero Cuervo. "Load Balancing in the Datacenter." In Beyer, Jones, Petoff,
    Murphy (eds.), _Site Reliability Engineering_, O'Reilly, 2016, chapter 20.
    <https://sre.google/sre-book/load-balancing-datacenter/>

[^sre-fe]:
    Lewandowski. "Load Balancing at the Frontend." In Beyer, Jones, Petoff,
    Murphy (eds.), _Site Reliability Engineering_, O'Reilly, 2016, chapter 19.
    <https://sre.google/sre-book/load-balancing-frontend/>

[^rfc4786]:
    Abley, Lindqvist. "Operation of Anycast Services." RFC 4786, IETF, 2006.
    <https://www.rfc-editor.org/rfc/rfc4786>
