---
title: Service Discovery
summary:
  How a caller finds the current addresses of a service whose instances keep
  changing, and what happens when that list is stale, empty, or unavailable.
type: concept
status: reviewed
tags: [distributed-systems, networking, availability]
last-verified: 2026-12-30
terms:
  Service registry: "#the-registry"
  Client-side discovery: "#client-side-and-server-side"
  Server-side discovery: "#client-side-and-server-side"
  Headless service: "#dns-as-a-registry"
  Static stability: "#when-the-registry-fails"
requires:
  - ./leases-and-fencing.md
---

# Service Discovery

## TL;DR

- Instances of a service come and go, so callers cannot keep addresses in a
  config file. A _service registry_ holds the current list, and something keeps
  it current.
- An instance can register itself and send heartbeats, or the platform that runs
  it can register it. Either way, a dead instance stays listed until someone
  notices.
- Callers hold copies of the list. The time they keep sending to a dead instance
  is the registry's detection time plus the age of their copy.
- Timeouts, retries, and ejecting a bad address cover that gap. A shorter
  timeout alone cannot close it.
- The registry must be allowed to fail. Keep the last known list, and treat an
  empty or suddenly tiny answer with suspicion.

## Why it matters

Suppose your checkout service calls a pricing service that runs as five
_instances_, which are five running copies of the same program. To send a
request, checkout needs an IP address and a port.

With one server, you write its address in a config file and you are done. That
stops working when instances are replaced on every deploy, added when traffic
grows, and lost when a machine fails. In
[Kubernetes](../core-technologies/kubernetes.md), a common platform for running
containers, each replica is a _pod_ with its own IP address, and pods are not
durable[^k8s-service]. A file edited by hand is wrong within hours.

So the caller needs a way to ask "where is `pricing` right now?" Answering that
is _service discovery_. A wrong answer has a direct cost, because requests sent
to an address where nothing listens fail or hang.

## How it works

### Addresses that keep changing

Discovery has three parts:

1. **A list.** For each service name, the addresses that can take requests now.
2. **Writers.** Something adds an instance when it is ready and removes it when
   it stops or dies.
3. **Readers.** Callers get the list, keep a copy, and pick an address for each
   request.

The third part is easy to miss. Asking the registry before every request would
add a network round trip and would make every request depend on the registry. So
callers keep a copy, and a copy can be out of date.

### The registry

The _service registry_ is the store that holds the list. Entries get in and out
in one of two ways.

**Self-registration.** The instance adds itself when it starts and then sends a
_[heartbeat](./failover.md#detect)_, a small periodic "still here" message. If
the heartbeats stop, the registry removes the entry. This is a
[lease](./leases-and-fencing.md#from-lock-to-lease), an entry that expires
unless its owner renews it. In Netflix's Eureka, a client renews every 30
seconds, and its documentation says the server removes an instance after 90
seconds without a renewal[^eureka-client]. The open-source server is slower than
that. A comment in its code says a silent instance expires after about twice the
duration, so 180 seconds, and that this will not be fixed[^eureka-code].

**Registration by the platform.** The system that starts the instances already
knows where they are, so it writes the list and the application does nothing. In
Kubernetes, you define a _Service_, a stable name with a rule that selects pods.
A controller watches for matching pods and keeps their addresses in objects
called _EndpointSlices_[^k8s-service]. Each EndpointSlice holds up to 100
endpoints by default (documentation as of December 2026). Each endpoint says
whether it is ready, serving, or terminating. An endpoint is normally ready when
its pod passes its [readiness check](../operations/health-checks.md) and is not
being deleted. A pod that is being deleted is marked as terminating, so proxies
normally stop choosing it while it finishes its work[^k8s-slices].

Self-registration works on any mix of machines, and it needs registry code in
each service. Platform registration needs none, and it covers only what the
platform runs.

```mermaid
sequenceDiagram
    accTitle: A registration that expires
    accDescr: An instance registers and sends heartbeats. A caller fetches the list. The instance crashes, and the caller keeps calling it until the registry expires the entry and sends the new list.
    participant I as Instance
    participant R as Registry
    participant C as Caller
    I->>R: register address
    C->>R: who serves pricing?
    R-->>C: the list
    I->>R: heartbeat
    Note over I: crashes
    C-xI: request fails
    Note over R: heartbeats missing<br/>entry expires
    R-->>C: list without it
```

_Figure: A crash sends no goodbye, so callers learn of it only after the entry
expires._

The failed request is not the fault of an old copy. At that moment the caller's
list matches the registry's, and asking again would return the same dead
address. A fresher copy helps only after the entry expires.

A planned shutdown is the easy case, because the instance can remove itself
first and then
[finish its open requests](../operations/health-checks.md#graceful-shutdown). A
crash is what the expiry is for. Choosing that expiry is the usual trade-off of
failure detection. A short one removes dead instances sooner, and it also
removes healthy instances that paused or lost a few packets.
[Gossip Protocols](./gossip-protocols.md#swim-probing-instead-of-heartbeating)
covers detectors that do better than a fixed timer.

### Client-side and server-side

The difference is who picks the instance.

In _client-side discovery_, the caller reads the list and chooses, using a
library inside the application. In _server-side discovery_, the caller sends to
one fixed address, and a proxy behind that address reads the list and chooses.

Client-side discovery saves a network hop and lets the caller use what it knows,
such as which instance is slow. The price is a library in every language you
use. Server-side discovery works with any caller, and the price is a proxy that
must itself be found, scaled, and kept alive. That is the
[usual choice of where balancing happens](../networking-and-security/load-balancing.md#where-balancing-happens).

Choose server-side discovery when callers use many languages or you do not
control them. Choose the library when the extra hop costs too much and you have
only one or two languages to support.

A [service mesh](../operations/sidecar.md#the-service-mesh) mixes the two. A
proxy beside each instance picks the destination, so the application stays
simple and no central proxy sits on the path. The proxies get the list from a
_control plane_, the component that configures them. Envoy proxies do this with
_xDS_. In this family of APIs, a proxy subscribes to a management server, which
can push routing rules and endpoints to it over a long-lived stream[^xds]. Not
every mesh puts a proxy beside each instance.
[Sidecar-less meshes](../operations/sidecar.md#sidecar-less-meshes) use a proxy
per machine or put the logic back in a library.

### DNS as a registry

[DNS](../core-concepts/networking-essentials.md#dns) already maps names to
addresses, and every language can ask it. A registry can therefore publish its
list as DNS records: address records give IPs, and SRV records also give ports.
Each answer carries a _TTL_ (time to live), the number of seconds a cache may
reuse it.

Kubernetes shows two uses of DNS[^k8s-service]:

- A normal Service gets one stable virtual IP, and DNS returns that. On each
  machine, a component called kube-proxy reads the EndpointSlices and programs
  the kernel to send each new connection to a real pod[^k8s-slices][^k8s-vips].
  The DNS answer rarely changes, so caching it does no harm.
- A _headless Service_ is one with no virtual IP. DNS returns the addresses of
  the ready pods themselves, and the caller picks. This is client-side
  discovery, with DNS as the transport.

The way kube-proxy programs the kernel is changing. In Kubernetes 1.38 the
default on Linux is _iptables_ mode, and the IPVS mode is deprecated. A later
version will default to _nftables_[^k8s-vips].

DNS is a weak registry when the answer changes often, for three reasons:

- **A lookup does not push.** The caller learns of a change only when it asks
  again.
- **The TTL is a request, and clients decide.** Java's standard library keeps
  successful lookups for 30 seconds by default, whatever the record says, and a
  setting of -1 keeps them forever[^java]. A 2011–2012 study of one residential
  network found that 13.7% of TCP connections used an address whose DNS answer
  had expired. The median such use came 168 seconds after expiry[^callahan].
  That was home browsing more than a decade ago, not service-to-service traffic,
  so take the direction and not the number.
- **An open connection outlives the answer.** DNS is consulted when a connection
  is made. A connection pool that stays busy may not make a new one for hours,
  so it never sees the new instances. Scale `pricing` from five to ten, and that
  caller still loads only the first five.

Proxies differ on the last point. Envoy's _strict DNS_ mode treats the answer as
the complete member list and drains connections to addresses that leave it. Its
_logical DNS_ mode keeps existing connections until they are recycled, which
suits large external services whose answers rotate[^envoy-sd].

### Stale answers

A dead instance keeps receiving requests until two things happen. First, the
registry notices. Then each caller refreshes its copy. In the worst case the gap
is the expiry time plus the refresh interval, plus any delay between the two.

The delays can be large. Netflix's wiki says a change may take up to two minutes
to reach every Eureka client[^eureka-client]. After a crash, the open-source
server's defaults allow more[^eureka-code]:

- about 180 seconds for the entry to expire,
- up to 60 more until the next run of the task that removes expired entries,
- up to 30 in the server's response cache,
- up to 30 until the client fetches again[^eureka-client].

That adds up to about five minutes.

Shortening those timers helps and never reaches zero. The other defense sits in
the caller, which sees the failure long before the registry does:

- **Short timeouts**, for connecting and for each request, so a call to a dead
  address fails fast. A powered-off machine sends no refusal, on a new
  connection or an open one.
- **A [retry](../reliability/timeouts-and-retries.md) on a different instance.**
  It is safe only if running the request twice is harmless, which is called
  [idempotency](../core-concepts/api-design.md#retries-and-idempotency-keys).
- **[Outlier ejection](../reliability/circuit-breaker.md#in-the-client-or-in-a-proxy)**,
  which means the caller stops using an address after several failures.

```figure
name: stale-discovery
alt:
  Ten callers as rows on a timeline. Each bar shows how long a caller keeps
  sending requests to an instance that has died, under a chosen registry expiry,
  refresh interval, and failure policy.
guide:
  - "**Each row** is one caller. All ten send 2 requests per second to the
    instance that dies at time zero."
  - "**A bar** lasts while that caller still sends to the dead instance. The
    number on the right counts those requests."
  - "**The vertical line** in a row is when that caller receives the new list.
    Ejection can end a bar long before it."
  - "**A striped bar** is still running at 180 seconds."
  - "**A simplification:** a failure is known at once, a retry always reaches a
    healthy instance, and an ejected address stays ejected."
  - "**Try this:** tick the box for c10, then choose each failure policy. Watch
    which policies save the caller that the registry can never reach."
```

_Figure: The registry sets when a caller can learn of a death. What the caller
does with a failed request sets what users feel._

The figure opens with callers that get the new list after about 92 to 119
seconds. Together they send 2,100 requests to the dead instance. Choose
`eject after 3`, and the total falls to 10 × 3 = 30. Now stop c10 from
refreshing. `retry elsewhere` hides its failures, but it still wastes 2 attempts
a second with no end. Ejection stops it after three.

A retry hides failures and adds load, because every attempt to the dead address
is extra work and extra delay. Cap it with a
[retry budget](../reliability/timeouts-and-retries.md#retry-budgets).

### When the registry fails

Every service depends on discovery, so ask what happens when the registry is
down, cut off, or wrong.

**Keep the last known list.** A caller that loses contact should go on using the
copy it has. Most addresses in an old list still work, and an empty list works
for none. Envoy keeps the last configuration it received when its management
server is unreachable[^xds]. This is an example of _static stability_. The part
that serves traffic keeps working from the state it already has, even while the
part that makes changes is impaired[^static].

Envoy can also combine the list with its own health checks. When they are
configured, a host that left the list but still passes them keeps receiving
traffic. Envoy removes it only when it is both absent and failing[^envoy-sd].

**Distrust a sudden shrink.** "No instances" can be true, and it can also be a
bug, a partition, or a half-loaded registry. The answers look the same, and
obeying a wrong one causes a total outage. In Envoy's strict DNS mode, a
successful lookup that returns no hosts means the cluster has none. The
development documentation for Envoy 1.41 adds an optional setting that holds the
old hosts for a while[^envoy-sd]. In the classic form of xDS, an empty response
for clusters tells the proxy to delete them all[^xds]. A caller or a proxy can
guard itself:

```ts
function nextList(current: string[], update: string[]): string[] {
  // Losing over half at once is more likely a registry fault than real.
  if (update.length < current.length / 2) return current; // and raise an alert
  return update;
}
```

With five known instances, an update that lists two is refused, because 2 is
less than 2.5, and an update that lists three is accepted. The guard has a cost:
it also refuses a real scale-down from five to two, so someone needs a way to
override it. A load balancer's
[panic threshold](../networking-and-security/load-balancing.md#health-and-membership)
is the same instinct applied to health.

**Decide what the registry does in a partition.** A _partition_ is a network
fault that splits machines into groups that cannot reach each other.
[CAP](../core-concepts/cap-and-consistency.md) says a store must then give up
either consistency or availability, and registries choose differently.

[ZooKeeper](../core-technologies/zookeeper.md) favors consistency. It works
while a majority of its servers is up. When it does not hear from a client in
time, it expires the session and deletes that client's ephemeral entries. It
does so even if the client is alive and serving others[^zk].

Consul, HashiCorp's registry, stores its catalog with a consensus protocol, so
it also needs a leader to accept writes. Reads are adjustable. By default the
HTTP API forwards them to the leader. The _stale_ mode lets any server answer,
even with no leader, at the risk of an old result[^consul-consistency]. Consul's
DNS interface uses stale reads by default, so it can keep answering through a
long outage with no leader. It also sends a TTL of zero unless you set
one[^consul-dns].

Eureka favors availability. Suppose more than 15% of registered instances miss
their heartbeats together. A server then enters _self-preservation mode_ and
stops expiring entries, so that a large network fault does not wipe the
registry[^eureka-self]. Instances that really died stay listed too. Netflix
warns that callers can receive addresses that no longer exist in an outage, and
tells them to retry and keep timeouts low[^eureka-client].

Availability first is a sound default for discovery. A stale address costs one
failed attempt that a retry can repair, while no answer stops everything. A
registry that also decides who holds a lock or leads a group needs consistency,
which is a [different job](./leases-and-fencing.md#two-reasons-to-lock).

## Trade-offs

| Approach                     | Good at                           | Costs                                        |
| ---------------------------- | --------------------------------- | -------------------------------------------- |
| DNS records                  | Works with any client             | Slow and uncertain change, little metadata   |
| Virtual IP or central proxy  | Callers need no library           | A hop or a kernel rule to operate            |
| Registry with client library | Fast, informed choice of instance | A library per language, stale copies in apps |
| Mesh with a control plane    | Central policy, no app code       | Proxies and a control plane to run           |

Callers can also poll or be pushed to. Polling is simple, and its delay is the
interval. A push or a [watch](../core-technologies/zookeeper.md#watches) reacts
sooner, and the server must hold a connection per subscriber.

On a platform that already registers instances, use what it gives you. Take on a
client library or a mesh when callers need an informed choice of instance, and
you can afford to run it.

## Failure modes

- **Mass expiry.** The registry is cut off from healthy instances and removes
  them all. Self-preservation and the shrink guard limit this.
- **The registry takes everything with it.** Roblox reports a 73-hour outage in
  2021 with two root causes inside Consul. One was a new streaming feature under
  heavy load, and the other a slowdown in the store for its consensus log.
  Services found each other through Consul, its scheduler and secret store
  relied on it, and so did critical monitoring, which slowed the
  diagnosis[^roblox]. Keep your monitoring off the registry it has to watch.
- **A ghost entry.** An instance dies and its address is reused by another
  program. Callers reach the wrong service, so each service should check the
  identity of the peer, for example with
  [mutual TLS](../networking-and-security/mtls.md).
- **A flapping health check.** An instance leaves and rejoins the list every few
  seconds, so callers keep rebuilding connections. Require several failures
  before removal and several successes before return.
- **A reconnect stampede.** A registry comes back and every instance and caller
  reconnects at once. Add
  [random delay](../reliability/thundering-herd.md#synchronized-clients).

## In practice

**An empty DNS answer (AWS, October 2025).** Amazon reports a race condition in
the automation that manages DynamoDB's DNS records. It left an incorrect empty
record for the database's main endpoint in the `us-east-1` region. The
automation could not repair it, and operators had to step in. Systems that
needed a new connection to the endpoint could not resolve it from 11:48 PM to
about 2:40 AM Pacific time. DNS data was restored at 2:25 AM, and the last
minutes of that window were cached answers expiring[^aws].

The same report has a second lesson. Later that day, health checks in the
Network Load Balancer service alternated between failing and passing, partly on
healthy targets. Those results removed capacity from DNS, and engineers disabled
the automatic failover to stop it. The report says Amazon is adding a limit on
how much capacity one balancer can remove this way[^aws].

## Worked example

**The situation.** These are givens of the exercise. 50 checkout instances send
1,000 requests per second, spread evenly over 5 pricing instances. Pricing reads
are safe to repeat, and each instance can handle 300 requests per second. An
attempt that gets no answer is given up after 1 second. One pricing machine
loses power just after a heartbeat, so it never deregisters. You want no failed
checkout calls from this event.

**Step 1 — Count the damage with the documented timers.** Each instance receives
200 requests per second, and each caller sends it 4. With Eureka's defaults, the
entry expires after 90 seconds and callers fetch every 30
seconds[^eureka-client]. If the callers' fetches are spread evenly, they learn
between 90 and 120 seconds, 105 on average. So 200 × 105 = 21,000 requests go to
a dead machine. With the 180-second expiry of the open-source server, the same
sum is 200 × 195 = 39,000.

**Step 2 — Try faster timers.** Suppose a 15-second expiry and a registry that
pushes changes at once. The count drops to 200 × 15 = 3,000. That is better and
still 3,000 failed checkouts, and a 15-second expiry will also remove instances
that only paused.

**Step 3 — Retry on another instance.** Keep the default timers and retry once
elsewhere. No call fails, but all 21,000 first attempts still wait for the
1-second timeout. That is a slow checkout for one request in five until the list
changes.

**Step 4 — Eject in the caller.** Stop using an address after 3 failed attempts.
A caller sends 4 requests per second and learns of a failure after 1 second, so
it has sent 6 before the third failure arrives. Across 50 callers, only 300
requests touch the dead machine, and the retry rescues each one. This assumes an
ejected address stays out. Real ejection is often temporary, so a few more
requests would test the address again.

```chart
type: bar
title: Requests affected by one dead instance
subtitle: 1,000 requests per second, 5 instances
labels:
  - "90 s and 30 s"
  - "Fast timers"
  - "90/30 + retry"
  - "90/30 + retry + eject"
series:
  - name: Sent to the dead instance
    values: [21000, 3000, 21000, 300]
  - name: Failed for the user
    values: [21000, 3000, 0, 0]
source: Model, `scripts/experiments/service-discovery.ts`.
```

_Figure: Retry removes the failures, and ejection removes the wasted attempts._

**Step 5 — Check the survivors and the list.** Four instances now take 250
requests per second each, under the limit of 300. Callers keep their copy if the
registry goes silent, and they reject an update that removes more than half.

**The result.** With retry and ejection, no call fails and 300 see one extra
second. You did not solve a partial failure: an instance that answers slowly or
wrongly stays listed and passes these checks.

## In an interview

**Bring it up when** a design has more than one instance of a service that other
services call, and especially with autoscaling or frequent deploys.

**Say it in one breath:** "Instances register, or the platform registers them,
in a registry that expires the silent ones. Callers cache the list and keep it
if the registry is down, and they retry and eject bad addresses to cover the
staleness."

**Then name the choice.** Say who picks the instance (library, proxy, or mesh)
and why. If everything runs on Kubernetes, say that a Service already does this
and continue.

**Expect these follow-ups:**

- An instance crashes. Walk through what each caller sees, and for how long.
- Why not just use DNS with a TTL of zero? Caches and open connections may
  ignore it, and every lookup now loads the DNS server.
- Should the registry be consistent or available?
- The registry returns an empty list. What does your caller do?

## Self-check

<details>
<summary>A registry expires entries after 30 seconds, and callers poll every 10. How long can a caller keep using a crashed instance?</summary>

Up to about 40 seconds from the last heartbeat: 30 for the entry to expire, then
up to 10 until the next poll. Delays in processing add to it. A connection or
DNS cache that ignores the update adds more.

</details>

<details>
<summary>Why does a DNS TTL of 5 seconds not guarantee a change in 5 seconds?</summary>

The client decides what to cache. A runtime may use its own cache time, and an
open connection never asks DNS again.

</details>

<details>
<summary>Why might a registry that stops expiring entries be the right behavior?</summary>

When many heartbeats stop at once, a network fault is more likely than many
simultaneous deaths. Keeping the entries risks a few dead addresses, which
retries handle. Removing them risks sending no traffic anywhere.

</details>

## Related

- [Leases and Fencing](./leases-and-fencing.md) — the expiry that makes a silent
  instance disappear, and why expiry does not stop it from acting.
- [Failover](./failover.md) — detecting a dead node when another must take over
  its role.
- [Health Checks](../operations/health-checks.md) — how "ready" is decided.
- [Load Balancing](../networking-and-security/load-balancing.md) — how a caller
  or proxy picks from the list.
- [ZooKeeper](../core-technologies/zookeeper.md) — ephemeral nodes and watches
  used as a registry.
- [Sidecar Pattern](../operations/sidecar.md) — the mesh that takes discovery
  out of the application.
- [CAP and Consistency](../core-concepts/cap-and-consistency.md) — the choice a
  registry makes in a partition.
- [Timeouts, Retries, and Jitter](../reliability/timeouts-and-retries.md) — the
  caller's cover for stale entries.

## Sources

[^k8s-service]:
    Kubernetes Authors. "Service." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/services-networking/service/> Accessed
    December 2026.

[^k8s-slices]:
    Kubernetes Authors. "EndpointSlices." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/>
    Accessed December 2026.

[^eureka-client]:
    Netflix. "Understanding Eureka client server communication." Eureka wiki.
    <https://github.com/Netflix/eureka/wiki/Understanding-eureka-client-server-communication>
    Accessed December 2026.

[^eureka-self]:
    Netflix. "Server Self Preservation Mode." Eureka wiki.
    <https://github.com/Netflix/eureka/wiki/Server-Self-Preservation-Mode>
    Accessed December 2026.

[^eureka-code]:
    Netflix. Eureka server source code, `Lease.java` and
    `DefaultEurekaServerConfig.java`.
    <https://github.com/Netflix/eureka/blob/master/eureka-core/src/main/java/com/netflix/eureka/lease/Lease.java>
    <https://github.com/Netflix/eureka/blob/master/eureka-core/src/main/java/com/netflix/eureka/DefaultEurekaServerConfig.java>
    Accessed December 2026.

[^k8s-vips]:
    Kubernetes Authors. "Virtual IPs and Service Proxies." Kubernetes
    documentation.
    <https://kubernetes.io/docs/reference/networking/virtual-ips/> Accessed
    December 2026.

[^consul-dns]:
    HashiCorp. "Scale Consul DNS." Consul documentation.
    <https://developer.hashicorp.com/consul/docs/discover/dns/scale> Accessed
    December 2026.

[^consul-consistency]:
    HashiCorp. "Consistency." Consul documentation.
    <https://developer.hashicorp.com/consul/docs/concept/consistency> Accessed
    December 2026.

[^xds]:
    Envoy Project. "xDS REST and gRPC protocol." Envoy documentation.
    <https://www.envoyproxy.io/docs/envoy/latest/api-docs/xds_protocol> Accessed
    December 2026.

[^envoy-sd]:
    Envoy Project. "Service discovery." Envoy documentation.
    <https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/service_discovery>
    Accessed December 2026.

[^java]:
    Oracle. "Java Networking." Java SE 25 Core Libraries documentation.
    <https://docs.oracle.com/en/java/javase/25/core/java-networking.html>
    Accessed December 2026.

[^callahan]:
    Callahan, Allman, Rabinovich. "On Modern DNS Behavior and Properties." ACM
    SIGCOMM Computer Communication Review, 2013.
    <https://www.icir.org/mallman/pubs/CAR13/CAR13.pdf>

[^zk]:
    Apache ZooKeeper. "ZooKeeper Programmer's Guide," release 3.9.
    <https://zookeeper.apache.org/doc/r3.9.3/zookeeperProgrammers.html> Accessed
    December 2026.

[^static]:
    Weiss, Becky and Mike Furr. "Static stability using Availability Zones."
    Amazon Builders' Library, AWS Builder Center, 2019.
    <https://builder.aws.com/content/3K9SiqiJ369TGkkGzqPM95BuYWI/static-stability-using-availability-zones>
    Accessed December 2026.

[^aws]:
    Amazon Web Services. "Summary of the Amazon DynamoDB Service Disruption in
    the Northern Virginia (US-EAST-1) Region." 2025.
    <https://aws.amazon.com/message/101925/>

[^roblox]:
    Sturman and others. "Roblox Return to Service 10/28-10/31 2021."
    Roblox, 2022.
    <https://about.roblox.com/newsroom/2022/01/roblox-return-to-service-10-28-10-31-2021>
