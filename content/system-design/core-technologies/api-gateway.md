---
title: API Gateway
summary:
  One entry point in front of many services that applies what every request
  needs — identity, limits, routing — so no service has to rebuild it.
type: technology
status: draft
tags: [api, http, networking, load-balancing, availability]
last-verified: 2026-11-19
covers:
  The API gateway as a component; examples from Amazon API Gateway REST APIs (as
  documented in November 2026), Kong Gateway 3.16, and Envoy 1.40
aliases: [gateway]
terms:
  Reverse proxy: "#gateway-balancer-proxy-mesh"
  Control plane: "#control-plane-and-data-plane"
  Data plane: "#control-plane-and-data-plane"
  Request aggregation: "#aggregation-and-backends-for-frontends"
  Backend for frontend: "#aggregation-and-backends-for-frontends"
  BFF: "#aggregation-and-backends-for-frontends"
requires:
  - ../core-concepts/networking-essentials.md
  - ../core-concepts/api-design.md
---

# API Gateway

## TL;DR

- An API gateway is one entry point in front of many services. It does once what
  every request needs — end TLS, identify the caller, enforce limits, pick the
  service — so the services do not each rebuild it.
- A request walks a fixed chain of stages. The order decides what a rejected
  request costs and who can be limited: reject early what is cheap to reject.
- Every request crosses it, so it runs as several instances, and one bad route
  or policy is an outage for every service at once.
- Its defaults and documented limits decide more than its features: Kong Gateway
  3.16 waits 60 s on a service and retries 5 times unless told otherwise; an
  Amazon API Gateway REST API waits 29 s by default and accepts 10 MB at most.
- Reach for it when several services share one public API. One service needs
  only a load balancer; calls between services belong to a mesh.

## What it is

Put ten services on the internet and each needs the same things before it can do
its own work: a certificate, a way to tell who is calling, a quota per caller,
input checks, logs. Ten teams build them ten times, and clients learn ten
hostnames, so the way the system is split becomes part of its contract.

An _API gateway_ is a proxy that takes that shared work. Its promise: one
address for the whole API, one implementation of every rule that applies to all
requests, and a routing table that keeps the service layout private. It sits at
the edge: after [DNS](../core-concepts/networking-essentials.md#dns) and any
[CDN](../networking-and-security/cdn.md), before the services.

```mermaid
flowchart TD
    accTitle: Where an API gateway sits
    accDescr: Clients pass the edge and a load balancer and reach one of several gateway instances. Each instance forwards a request to the service that owns its route. A control plane sends configuration to the instances and carries no requests.
    C[Clients] --> E[DNS and edge]
    E --> L[Load balancer]
    L --> G1[Gateway instance]
    L --> G2[Gateway instance]
    G1 --> S1[Orders service]
    G1 --> S2[Catalog service]
    G2 --> S1
    G2 --> S2
    P[Control plane] -. config .-> G1
    P -. config .-> G2
```

_Figure: Requests take one path and configuration takes another; the gateway is
several identical instances, never one machine._

### Gateway, balancer, proxy, mesh

| Component                                                                                     | Stands in front of                                                            | Chooses by                            |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------- |
| _Reverse proxy_                                                                               | One or more servers, acting as their origin[^rfc9110]                         | Anything in the request               |
| [Load balancer](../core-concepts/networking-essentials.md#load-balancers-layer-4-and-layer-7) | Interchangeable copies of one service                                         | Connection or request, and health     |
| API gateway                                                                                   | Many different services, at the public edge                                   | Route, then the caller and its policy |
| [Service mesh](../operations/sidecar.md#the-service-mesh)                                     | Every service instance, as a [sidecar](../operations/sidecar.md)[^envoy-life] | The service being called              |

Four names, easily confused. The reverse proxy is the mechanism; the other three
are jobs given to it, and one binary can hold several: Envoy runs as a mesh
sidecar, an internal load balancer, and an edge proxy[^envoy-life]. The gateway
is the one that knows who the callers are.

## How it works

### The request chain

A gateway is a pipeline. Each stage either passes the request on or answers it
on the spot with a status code.

1. **Terminate TLS.** The client's
   [TLS](../core-concepts/networking-essentials.md#tls) session ends at the
   gateway, which can then read the request[^envoy-life]. Onward connections are
   its own, sometimes over [mTLS](../networking-and-security/mtls.md).
2. **Match the route.** Host, path, and method select a route, which carries the
   policies that follow[^envoy-route]. With no match, Kong answers
   `404`[^kong-service].
3. **Authenticate, then authorize.** A key, a token, or a client certificate
   says who is calling: none or an invalid one is a `401`, a valid caller who
   may not use this route is a `403`[^rfc9110]. The mechanisms are in
   [Authentication and Authorization](../networking-and-security/authentication-and-authorization.md).
4. **[Rate limit](../reliability/rate-limiting.md#rate-limits-and-quotas).**
   Count the caller against its quota; over it is a `429`[^rfc6585].
5. **Validate and transform.** Check size, content type, and schema — a
   malformed request is a `400`[^rfc9110] — then rewrite the path or headers,
   for example to pass on the caller's verified identity.
6. **Call the upstream.** Pick an instance of the service and forward over a
   pooled connection, under a timeout. An invalid answer is a `502`; no answer
   in time is a `504`[^rfc9110].
7. **Respond, then log.** On the way out the stages run in reverse — headers,
   [compression](../networking-and-security/compression.md) — and after the last
   byte come the access log, metrics, and a finished trace span[^envoy-life]:
   the raw material of [observability](../operations/observability.md) and
   [tracing](../operations/distributed-tracing.md).

```figure
name: gateway-chain
alt:
  A column of six gateway stages, from terminating TLS to calling the upstream.
  A chosen request travels down it until one stage stops it; the figure names
  the status code returned and adds up the work done first. A checkbox moves
  the rate limiter ahead of authentication.
guide:
  - "**The column** is the chain, top to bottom. A filled square is a stage the
    request passed, a heavy outline the stage that stopped it, a dashed square
    one it never reached."
  - "**Work** is a model, not a measurement: 1 unit to end TLS, 1 to match a
    route, 5 to authenticate, 2 to count against a limit, 3 to validate, 20 for
    an upstream call, 60 for one that runs into its timeout."
  - "**Rate limit before authentication** swaps two stages. Ahead of
    authentication the limiter cannot know the caller, so it counts by address."
  - "Try **flood, no credential** and then **over quota** with the box off and
    on: one order stops the flood cheaply, the other is the only one that can
    enforce a caller's quota."
```

_Figure: The earlier a stage sits, the less a rejected request costs — but a
stage can only use what the stages before it have learned._

**Why the order matters.** Two rules pull against each other. Cheap checks go
first, so a request that will be refused costs little and never reaches a
service. But a stage can only use what earlier stages established: Kong's
limiter counts by consumer when an authentication plugin is configured, and by
client IP address when none is[^kong-ratelimit].

Products make the order explicit. Envoy selects the route first, passes the
request through its chain of HTTP filters, and ends with the router filter that
makes the upstream call[^envoy-life]. Kong Gateway 3.16 gives every bundled
plugin a priority, highest first: key authentication (1250), request validation
(999), access-control lists (950), rate limiting (910), request transformation
(801), and logging near the bottom[^kong-order]. The order is configuration, so
it is a design decision, not a given.

**Routing and discovery.** A route names a service, not a machine. Envoy matches
the request's host, then its path, headers, or query parameters[^envoy-route],
and the match points at a _cluster_. The cluster's members come from static
configuration, DNS, or a discovery service, minus those failing
[health checks](../operations/health-checks.md#load-balancer-health-checks), and
each request is [balanced](../networking-and-security/load-balancing.md) across
the rest[^envoy-life].

### Control plane and data plane

The _data plane_ is the set of proxy instances that requests pass through. The
_control plane_ is where configuration is written, stored, and sent out; no
request touches it. In Kong's hybrid mode, control plane nodes hold the database
and the admin API, and data plane nodes only proxy[^kong-hybrid].

Configuration is declarative — the routes and policies that should exist — and
reaches running instances as an update, not a redeploy: a _hot reload_. Each
Kong data plane caches the last configuration on disk, so it keeps serving, and
can restart, while the control plane is down[^kong-hybrid]. A control-plane
outage stops changes, not traffic; the larger risk is a wrong change reaching
every instance.

### Aggregation and backends for frontends

_Request aggregation_ turns one client call into several upstream calls and
merges the answers, so a screen that needed three round trips over a mobile
network needs one. A _backend for frontend_ (BFF) goes further: a small gateway
built for one user experience and owned by the team that builds that client — a
name Sam Newman credits to Phil Calçado of SoundCloud[^bff].

Both cost something. Aggregation is application logic: someone decides which
calls run in parallel and what to return when one fails[^bff], and the merged
call is as slow as its slowest branch
([Fan-out and Fan-in](../reliability/fan-out-and-fan-in.md)). A general-purpose
gateway that aggregates for every client becomes every team's bottleneck[^bff].

## What it is good at

- **Uniform policy.** Authentication, quotas, validation, and logging exist once
  and apply by configuration: Kong's rate-limiting plugin is attached to a
  service or a route, not written into either[^kong-ratelimit].
- **Hiding the service layout.** Clients know one hostname and a set of paths. A
  route sends each request to a service[^kong-service], so splitting, merging,
  or moving a service changes a routing rule, not a client.
- **One place to version and retire.** Routes can send `/v1` and `/v2` to
  different deployments and shift a share of traffic to a new one — Kong bundles
  a canary plugin and header transformers[^kong-order] — the tools for
  [changing a contract](../core-concepts/api-design.md#changing-the-contract).

## Limits and failure modes

- **A single point of failure, by design.** Run two or more instances in
  separate zones behind a load balancer, and keep them stateless: Kong's `local`
  rate-limit policy counts in each node's memory and drifts as nodes are added;
  the accurate ones share a store such as [Redis](./redis.md)[^kong-ratelimit].
- **One more hop.** Every request is parsed twice and crosses a second
  connection, taken from a pool[^envoy-life] — a cost counted in
  [round trips](../core-concepts/networking-essentials.md#counting-round-trips).
- **Shared capacity.** A slow service holds a gateway connection for every
  request in flight, and all routes draw on the same gateway. Envoy caps each
  cluster separately, at 1,024 connections by default[^envoy-cb]: a
  [bulkhead](../reliability/bulkhead.md#one-pool-per-dependency) with a
  [circuit breaker](../reliability/circuit-breaker.md). Tenants share too: one
  Amazon API Gateway throttle covers every API in an account and
  Region[^aws-throttling], so a busy API can spend the others' allowance.
- **Fixed limits surprise long requests.** An Amazon API Gateway REST API waits
  29 s for its backend by default and caps payloads at 10 MB, which cannot be
  raised[^aws-quotas]. A one-minute report fails however healthy the service is.
- **Retries multiply.** Kong retries a failed proxy attempt up to 5 times by
  default — after a read or write timeout, only for idempotent
  methods[^kong-service]. Each retrying layer multiplies the ones above it:
  [Timeouts, Retries, and Jitter](../reliability/timeouts-and-retries.md#retry-amplification).
- **A wrong route or policy is everyone's outage.** Roll configuration out like
  code, with review and a [canary](../operations/deployment-strategies.md).
- **Business logic creeps in.** Transformations and aggregation are easy to add
  and hard to test. The gateway can say whether a caller may use a route;
  whether it may read _this_ order is a question
  [only the service can answer](../networking-and-security/authentication-and-authorization.md#where-to-enforce).

## Operating it

A **managed** gateway such as Amazon API Gateway runs the data plane for you:
nothing to patch or scale, in exchange for fixed quotas and throttles applied
"on a best-effort basis"[^aws-throttling]. A **self-hosted** one — Kong, Envoy —
exposes every setting and leaves redundancy and upgrades to you. Either way, set
a timeout per route and decide retries on purpose: the defaults are not yours.

| Setting                       | Product                     | Documented value                                                       |
| ----------------------------- | --------------------------- | ---------------------------------------------------------------------- |
| Integration timeout           | Amazon API Gateway REST API | 50 ms to 29 s; Regional and private APIs can ask for more[^aws-quotas] |
| Payload size                  | Amazon API Gateway REST API | 10 MB, not adjustable[^aws-quotas]                                     |
| Connect, read, write timeouts | Kong Gateway 3.16           | 60,000 ms each by default[^kong-service]                               |
| Retries per service           | Kong Gateway 3.16           | 5 by default[^kong-service]                                            |
| Route timeout                 | Envoy 1.40                  | 15 s by default, covering all retries[^envoy-route]                    |
| Connections per cluster       | Envoy 1.40                  | 1,024 by default[^envoy-cb]                                            |

## Choosing it

**Reach for it when** several services stand behind one public API and the
callers are outside your control — mobile apps, partners, third-party developers
— so identity, quotas, and a stable contract have to hold for all of them.

**Look elsewhere when** there is nothing to route or enforce centrally:

| Instead of it          | When                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A load balancer alone  | There is one service, or each service has its own hostname and does its own authentication                        |
| A service mesh         | The traffic is service to service: encryption, retries, and telemetry belong beside each service, not at the edge |
| A backend for frontend | Clients differ so much that one general API serves none of them well; give each experience its own                |

## Worked example

**The situation.** A ticketing product has one public API used by its web and
mobile apps and served by three services: catalog, orders, and exports. These
are givens of the exercise, not a real system: 1,000 requests per second at peak
— 700 catalog, 290 orders, 10 exports; a healthy call takes 0.1 s; an export
takes up to 45 s and returns up to 25 MB; the mobile app retries a failed call 3
times. The gateway will be Amazon API Gateway or self-hosted Kong. The job:
check the four places either goes wrong.

**Step 1 — Order the chain against a flood.** A bot sends 5,000 requests per
second without credentials from 50 addresses. With one limiter behind
authentication, every one is authenticated and refused: 6,000 checks per second
instead of 1,000, and the limiter never counts the bot. Add a second limiter
ahead of authentication, by address, at 20 per second: 4,000 flood requests are
refused first, so authentication runs 2,000 times per second, and in the
figure's model the flood's cost falls from 35,000 to 25,000 units per second.
The per-caller limiter stays; only it can enforce a quota.

**Step 2 — Check the documented limits.** On an Amazon API Gateway REST API the
export route cannot work as designed: 45 s is past the 29 s default timeout and
25 MB is past the 10 MB payload limit[^aws-quotas]. Change the contract, not the
gateway: `POST /exports` answers `202`[^rfc9110] with a job to poll, and the
file is fetched from [object storage](./amazon-s3.md). A self-hosted gateway
would hold a connection for 45 s each time, so the same redesign applies.

**Step 3 — Bound a slow upstream.** The orders service degrades to 20 s per
call. Requests in flight are rate times the time each is held: 290 × 0.1 = 29
when healthy, 290 × 20 = 5,800 now. Kong's 60 s default never
fires[^kong-service], so the gateway holds them all, and catalog's requests
compete with them. Give the orders route a 2 s timeout — at most 290 × 2 = 580
in flight — and cap its upstream at 600 connections. Clients get a fast `504`
instead of a slow one.

**Step 4 — Count the retries.** Each layer that retries multiplies the others.

```chart
type: bar
title: Attempts that reach the orders service for one tap
subtitle: A failing GET; attempts = (1 + client retries) × (1 + gateway retries)
labels: ["No retries", "Client 3", "Client 3, gateway 1", "Client 3, gateway 5"]
series:
  - name: Attempts
    values: [1, 4, 8, 24]
source:
  Arithmetic, `scripts/experiments/api-gateway.mjs`. Five retries is the Kong
  Gateway 3.16 default.
```

_Figure: Left at its default, the gateway turns one tap into 24 calls on a
service that is already failing._

Let one layer retry. The app knows what the user meant, so it keeps its 3
retries and the gateway gets none: 4 attempts.

**The result.** Two limiters around authentication, a 2 s timeout and a
connection cap on orders, exports moved to a job, and retries left to the
client: the flood costs 2,000 authentication checks per second instead of 6,000,
a slow orders service holds 580 requests instead of 5,800, and a failed tap
makes 4 attempts instead of 24. Not solved: the orders service is still slow —
the gateway only contained it — and every request now depends on the gateway.

## In an interview

**Name it when** the design has several services behind one public API, or the
interviewer asks where authentication, rate limiting, or TLS termination lives.

**Say it in one breath:** "Clients talk to an API gateway: it ends TLS,
authenticates, rate-limits per caller, and routes by path to the service that
owns it, so the services stay private and none of them re-implements those
checks."

**Then name the cost:** every request depends on it and pays an extra hop, so it
runs as redundant, stateless instances, with a timeout on every route.

**Expect these follow-ups:**

- The gateway dies. What happens, and what did you do in advance?
- Where is the rate-limit counter stored when there are four gateway instances?
- One service becomes slow. How do you stop it from taking the others down?

## Self-check

<details>
<summary>A rate limiter is moved from behind authentication to ahead of it. What can it no longer do, and what does it now do better?</summary>

It can no longer enforce a per-caller quota: the caller is not known yet, so it
can only count by something visible earlier, such as the client address. In
return it refuses a flood of unauthenticated requests before authentication
spends any work on them. A chain that needs both runs two limiters.

</details>

<details>
<summary>A route receives 290 requests per second and its service slows from 0.1 s to 20 s. What happens at the gateway, and which two settings bound it?</summary>

Requests in flight rise from 29 to 5,800, each holding a gateway connection that
other routes also need. A timeout on the route bounds how long each request is
held, and a cap on connections to that upstream bounds how many are held.

</details>

<details>
<summary>The control plane is down. What still works, and what does not?</summary>

The data plane keeps proxying with the last configuration it received — in
Kong's hybrid mode it is cached on disk, so even a restarted node serves. No
route or policy can be changed until the control plane is back.

</details>

<details>
<summary>When is an API gateway the wrong tool?</summary>

When there is nothing to route or enforce centrally: one service needs only a
load balancer, and calls between services belong to a mesh. When clients differ
so much that one API fits none of them, give each a backend for frontend.

</details>

## Related

- [API Design](../core-concepts/api-design.md) — the contract the gateway
  exposes: styles, versioning, pagination, idempotency keys.
- [Networking Essentials](../core-concepts/networking-essentials.md) — TLS, HTTP
  versions, and the layer 4 and layer 7 proxies a gateway is built from.
- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md) — the
  algorithms behind the `429`.
- [Timeouts, Retries, and Jitter](../reliability/timeouts-and-retries.md) —
  choosing the numbers the upstream call runs under.

## Sources

[^rfc9110]:
    Fielding, Nottingham, Reschke (eds.). "HTTP Semantics." RFC 9110,
    IETF, 2022. Sections 3.7 and 15. <https://www.rfc-editor.org/rfc/rfc9110>

[^rfc6585]:
    Nottingham, Fielding. "Additional HTTP Status Codes." RFC 6585, IETF, 2012.
    <https://www.rfc-editor.org/rfc/rfc6585>

[^envoy-life]:
    Envoy Project. "Life of a Request." Envoy 1.40.2 documentation, 2026.
    <https://www.envoyproxy.io/docs/envoy/v1.40.2/intro/life_of_a_request>

[^envoy-route]:
    Envoy Project. "HTTP route components." Envoy 1.40.2 documentation, 2026.
    <https://www.envoyproxy.io/docs/envoy/v1.40.2/api-v3/config/route/v3/route_components.proto>

[^envoy-cb]:
    Envoy Project. "Circuit breaking." Envoy 1.40.2 documentation, 2026.
    <https://www.envoyproxy.io/docs/envoy/v1.40.2/intro/arch_overview/upstream/circuit_breaking>

[^kong-order]:
    Kong Inc. "handler.lua" (plugin execution order). Kong Gateway 3.16, 2026.
    <https://developer.konghq.com/custom-plugins/handler.lua/>

[^kong-ratelimit]:
    Kong Inc. "Rate Limiting" plugin. Kong Gateway documentation, 2026.
    <https://developer.konghq.com/plugins/rate-limiting/>

[^kong-service]:
    Kong Inc. "Gateway Services." Kong Gateway documentation, 2026.
    <https://developer.konghq.com/gateway/entities/service/>

[^kong-hybrid]:
    Kong Inc. "Hybrid mode." Kong Gateway documentation, 2026.
    <https://developer.konghq.com/gateway/hybrid-mode/>

[^aws-quotas]:
    Amazon Web Services. "Quotas for configuring and running a REST API in API
    Gateway." Amazon API Gateway Developer Guide, 2026.
    <https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-execution-service-limits-table.html>

[^aws-throttling]:
    Amazon Web Services. "Throttle requests to your REST APIs for better
    throughput in API Gateway." Amazon API Gateway Developer Guide, 2026.
    <https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html>

[^bff]:
    Newman, Sam. "Pattern: Backends For Frontends." samnewman.io, 2015.
    <https://samnewman.io/patterns/architectural/bff/>
