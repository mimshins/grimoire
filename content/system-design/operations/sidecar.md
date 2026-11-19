---
title: Sidecar Pattern
summary:
  A helper process deployed beside every instance of an application, sharing its
  lifecycle and network, that adds a capability without changing the
  application's code.
type: concept
status: draft
tags: [distributed-systems, networking, kubernetes, service-mesh]
last-verified: 2026-11-19
aliases: [sidecar, sidecar container, sidecar proxy]
terms:
  Ambassador pattern: "#ambassador-and-adapter"
  Adapter pattern: "#ambassador-and-adapter"
  Native sidecar container: "#native-sidecar-containers"
  Traffic interception: "#traffic-interception"
  Service mesh: "#the-service-mesh"
  Ambient mesh: "#sidecar-less-meshes"
requires:
  - ../core-concepts/networking-essentials.md
---

# Sidecar Pattern

## TL;DR

- A _sidecar_ is a helper container scheduled with every instance of an
  application, sharing its network, disk, and lifecycle. It adds a capability —
  a proxy, a log shipper, a certificate agent — without changing the app.
- It is written once, runs beside services in any language, and is upgraded on
  its own schedule.
- It costs CPU and memory in every pod, an extra hop on every call, and a second
  process whose start and stop must be ordered around the first.
- In Kubernetes, declare it as a **native sidecar** — an init container with
  `restartPolicy: Always` — so it starts first, stops last, and lets Jobs end.
- Use it when one capability must reach many services in many languages; use a
  library when the capability needs to know what the code means.

## Why it matters

A platform team has forty services in Go, Java, and Python, and every one should
encrypt its traffic, retry safely, export the same metrics, and ship its logs.
As libraries, each capability is written three times, and a fix ships only when
forty teams rebuild and redeploy.

The sidecar moves the capability out of the application's process but keeps it
on the application's machine. Burns and Oppenheimer named it the first and most
common pattern for containers co-scheduled as one unit, such as a Kubernetes
Pod: a helper that "extends and enhances" the main container[^burns].

## How it works

### One pod, two containers

Containers in one Pod are placed on the same machine together. They share a
network namespace — the same `localhost` — and can mount the same
volumes[^k8s-sidecar]. That is all a sidecar needs: the application writes a log
file to a shared volume, or connects to `localhost`, and the helper does the
rest.

Keeping the helper in its own container gives five properties[^burns]. Its
resources are accounted separately, so the application can be tuned for latency
while the helper takes spare CPU. Two teams can build and test the two images.
One helper image is reused beside many applications. A dead helper need not take
the application down. And each can be upgraded or rolled back alone — at the
price of a larger test matrix, since the two are rarely upgraded together.

Typical sidecars are a **network proxy** that handles every inbound and outbound
connection (mTLS, retries, load balancing, metrics, traces), which in Istio is
Envoy[^istio-arch]; a **log shipper** that tails files on a shared
volume[^burns][^k8s-sidecar]; a **content syncer** that keeps a shared directory
current from a repository[^burns]; and a **certificate agent** that fetches and
rotates the workload's certificates[^grpc-proxyless].

### Ambassador and adapter

Burns and Oppenheimer name two more shapes of the same co-located
arrangement[^burns]. An _ambassador_ proxies the application's connections to
the outside: the application talks to one memcache server on `localhost`, and
the ambassador shards its requests across a cluster. An _adapter_ works the
other way, presenting the outside world with a uniform view of the application —
for example, one monitoring interface in front of applications that export
metrics in different formats, without modifying them.

### Native sidecar containers

Kubernetes long had no notion of a sidecar: it was just a second entry in the
Pod's containers, with a lifecycle "entirely decoupled" from the app's. Nothing
made it start first or stop last, and one that never exits kept a finished Job's
pod running forever[^istio-native].

A _native sidecar container_ is an init container with `restartPolicy: Always`.
It first appeared in Kubernetes 1.28, was on by default from 1.29, and has been
stable since 1.33[^k8s-sidecar]:

```yaml
spec:
  initContainers:
    - name: proxy
      image: example/proxy:1.0
      restartPolicy: Always # makes this init container a sidecar
      startupProbe:
        httpGet: { path: /ready, port: 8081 }
  containers:
    - name: app
      image: example/app:2.3
```

It changes three things[^k8s-sidecar]:

- **Start order.** Init containers start in order. Once a sidecar has started —
  its process is running, or its
  [startup probe](./health-checks.md#liveness-readiness-and-startup) has passed
  if it has one — the kubelet moves on to the next init container, and finally
  to the application. Unlike an ordinary init container, the sidecar keeps
  running for the Pod's whole life.
- **Stop order.** When the Pod terminates, the kubelet waits until the
  application containers have fully stopped, then stops the sidecars in the
  reverse of their declared order. If the application uses the whole
  [grace period](./health-checks.md#graceful-shutdown), the sidecars get SIGTERM
  and then SIGKILL with no time to finish.
- **Completion.** A sidecar does not keep a Job's pod alive after the main
  container exits.

```figure
name: sidecar-lifecycle
alt:
  One Pod's proxy, app, outbound calls, and state, step by step. As a regular
  container the proxy starts and stops with the app, so calls fail at start and
  while draining, and a Job never ends; as a native sidecar none of that happens.
guide:
  - "**Each row** is one moment; the outlined row is the step chosen with the
    slider. Times are a model: the proxy needs 2 s to be ready, the app drains
    for 5 s, and a Job's work takes 10 s."
  - "**A filled square** is a container that is up, an outlined one is starting
    or stopping, a dashed one has exited. A red square and the word FAIL mark a
    failed call."
  - "Try **pod start** as a regular container, then as a native sidecar. Then
    **Job completion**, and read the last row."
```

_Figure: As two regular containers, nothing orders the proxy around the app. A
native sidecar starts before it, stops after it, and does not hold a Job open._

### Traffic interception

A proxy sidecar is useful only if traffic goes through it without the
application knowing. Istio does this with _traffic interception_: iptables rules
in the Pod's network namespace redirect its inbound and outbound traffic to the
proxy[^istio-cni]. An injected init container, `istio-init`, writes them with
the `NET_ADMIN` and `NET_RAW` capabilities, or the `istio-cni` node agent does,
so workloads need no privileged container. Traffic from the proxy's own user ID,
1337, is not captured, so the proxy's own connections are not sent back to it.

### The service mesh

A _service mesh_ is a proxy sidecar on every instance plus a control plane that
configures them. In Istio, the Envoy sidecars are the data plane; istiod, the
control plane, turns routing rules into proxy configuration, pushes it to the
running sidecars, and provides service discovery and certificates[^istio-arch] —
the
[split an API gateway makes](../core-technologies/api-gateway.md#control-plane-and-data-plane),
applied to traffic between services.

```mermaid
flowchart TD
    accTitle: A service mesh in sidecar mode
    accDescr: A control plane configures the proxy in every pod. Inside the orders pod, the app's call is redirected to its proxy, which opens an encrypted connection to the proxy in the payments pod, which hands the request to the payments app.
    CP[control plane] -.->|config and certificates| P1
    CP -.->|config and certificates| P2
    A1[orders app] -->|redirected| P1[orders proxy]
    P1 -->|mTLS| P2[payments proxy]
    P2 -->|localhost| A2[payments app]
```

_Figure: The apps talk only to their own proxies. Everything between the proxies
— encryption, retries, routing — is configured centrally, and no app was changed
to get it._

What the proxies do is owned by other entries:
[mutual TLS between the proxies](../networking-and-security/mtls.md#where-mtls-terminates),
[timeouts and retries](../reliability/timeouts-and-retries.md),
[a circuit breaker in a proxy rather than a library](../reliability/circuit-breaker.md#in-the-client-or-in-a-proxy),
[load balancing](../networking-and-security/load-balancing.md#where-balancing-happens),
and the metrics and spans behind [observability](./observability.md) and
[distributed tracing](./distributed-tracing.md).

### Sidecar-less meshes

- **Istio's ambient mode** — informally the "sidecar-less mesh" — runs one
  _ztunnel_ per node instead. It handles only layer 3 and 4 work: mTLS,
  authentication, layer 4 authorization, and telemetry, without parsing HTTP.
  Where layer 7 features are needed, _waypoint proxies_, also Envoy, run outside
  the application pods and scale on their own[^istio-ambient].
- **Cilium** handles IP, TCP, and UDP in eBPF programs in the kernel, and hands
  application protocols such as HTTP and gRPC to a proxy such as Envoy[^cilium].
- **Proxyless gRPC** puts the proxy's logic back in the library: gRPC speaks the
  same discovery API that configures Envoy. Istio added experimental support in
  1.11, with fewer features than Envoy, and still needs an agent to bootstrap
  the library and rotate its certificates[^grpc-proxyless].

## Trade-offs

**What a proxy sidecar costs.** Istio measured its 1.24 proxies at 1,000 HTTP
requests per second with 1 KB payloads and two worker threads[^istio-perf]:

| Proxy                 | Runs             | CPU          | Memory |
| --------------------- | ---------------- | ------------ | ------ |
| Sidecar (Envoy)       | One per pod      | 0.20 of vCPU | 60 MB  |
| Waypoint (Envoy)      | Outside app pods | 0.25 of vCPU | 60 MB  |
| ztunnel (ambient, L4) | One per node     | 0.06 of vCPU | 12 MB  |

A sidecar's memory grows with the routes and services it knows about. In sidecar
mode every request crosses two proxies, the caller's and the callee's, and the
telemetry a proxy records after a response delays the next request it handles,
which shows in [tail latency](../reliability/tail-latency.md)[^istio-perf].

**The other costs.** Start and stop must be ordered around the application (see
[Failure modes](#failure-modes)). Upgrading an injected sidecar means restarting
its pod so it is re-injected[^istio-canary]. And a failed call may have failed
in the app, its proxy, or the peer's proxy, each with its own logs.

**Library or sidecar.**

| Choose                | When                                                                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| A sidecar             | Many languages; the platform team upgrades on its own schedule; the application cannot be changed                                                   |
| A library             | The capability needs the code's meaning — which call is idempotent, which function to break; one language; per-pod overhead or an extra hop matters |
| Per-node or proxyless | Sidecar overhead is too high across thousands of pods, and the features the per-node proxy or the library supports are enough                       |

A sidecar is language-agnostic because it speaks the network: the same
ambassador works beside applications "coded in different languages"[^burns]. But
a proxy sees requests, not intent, so the
[breaker](../reliability/circuit-breaker.md#in-the-client-or-in-a-proxy) and
[retry](../reliability/timeouts-and-retries.md#which-failures-to-retry)
decisions that depend on the operation often stay in the code.

## Failure modes

- **The app starts before its proxy.** As regular containers, the application
  can come up first; its first calls are redirected to a proxy that is not
  listening, and fail. It was the most up-voted issue on Istio's GitHub by a
  wide margin[^istio-native]. Istio's `holdApplicationUntilProxyStarts` delays
  the application until the proxy is ready[^istio-mesh]; a native sidecar makes
  the order part of the Pod.
- **The proxy dies before the app finishes draining.** On shutdown, a regular
  sidecar can exit while the application is still completing requests, and every
  outbound call in that window fails[^istio-native]. A native sidecar stops only
  after the application has[^k8s-sidecar].
- **A Job that never completes.** The batch work exits, the proxy does not, and
  the pod stays Running indefinitely[^istio-native]. Native sidecars do not
  block completion[^k8s-sidecar].
- **A throttled sidecar.** A CPU limit is enforced by
  throttling[^k8s-resources]. A proxy limited below what its traffic needs makes
  every request in the pod wait.
- **A mesh-wide restart.** Upgrading the sidecar means restarting every pod in
  the mesh[^istio-canary]; done in one sweep, it restarts the whole fleet.
- **Retries at two layers.** If the library and the proxy both retry, attempts
  multiply:
  [retry amplification](../reliability/timeouts-and-retries.md#retry-amplification).

## Worked example

**The situation.** A platform team runs 300 service pods in Go, Java, and
Python, plus 50 nightly batch Jobs, and must add mTLS and uniform metrics
without changing code. Each pod serves about 1,000 requests per second; the
termination grace period is 30 s; an app needs up to 20 s to drain. These are
givens of the exercise, not measurements of a real system.

**Step 1 — Choose a sidecar.** Three languages mean three libraries, each rolled
out by every team; one proxy sidecar is added at deployment instead.

**Step 2 — Count the bill.** At Istio's measured 0.20 vCPU and 60 MB per sidecar
at 1,000 requests per second[^istio-perf], 300 sidecars cost 300 × 0.20 = **60
vCPU** and 300 × 60 MB = 18,000 MB, about **18 GB**. The benchmark used 1 KB
payloads and two worker threads; the team's own load test decides the real
figure.

**Step 3 — Size the sidecar, not just the app.** Set the proxy's CPU request at
or above its measured need. A limit of 0.1 vCPU would give it half of the 0.20
it uses at this load; the kernel would throttle it[^k8s-resources], and every
request in the pod would queue behind it.

**Step 4 — Order start and stop.** Declare the proxy as a native sidecar with a
startup probe, so the application starts only after the proxy has. On shutdown
the application drains first, with its proxy still up:

```mermaid
sequenceDiagram
    accTitle: Shutdown with a native sidecar
    accDescr: The kubelet sends SIGTERM to the app, which drains for up to 20 seconds through its running proxy; only when the app has exited does the proxy get SIGTERM, inside the 30 second grace period.
    participant K as kubelet
    participant A as app
    participant P as proxy
    K->>A: SIGTERM at 0 s
    A->>P: drain calls, up to 20 s
    A-->>K: exited
    K->>P: SIGTERM at 20 s, 10 s left
    P-->>K: exited
```

_Figure: The 30 s grace period is shared. The app's 20 s drain leaves the proxy
10 s; an app that used all 30 would leave its proxy none._

**Step 5 — Check the Jobs and the upgrade.** As regular containers, all 50
nightly Jobs would finish their work and stay Running, each held open by its
proxy; as native sidecars they succeed — the last row of **Job completion** in
the figure above. A new proxy version reaches a pod only on restart, so
[roll it out](./deployment-strategies.md) one namespace at a time, not to all
300 pods at once[^istio-canary].

**The result.** Native proxy sidecars give 300 pods mTLS and metrics with no
code change, for about 60 vCPU and 18 GB, with ordered start and stop and Jobs
that complete. They do not decide which calls are safe to retry, nor make the
app trust the right caller identity from its proxy — see
[mutual TLS](../networking-and-security/mtls.md#where-mtls-terminates) — nor
shrink the per-pod bill, which is the case for a per-node data plane.

## In an interview

**Bring it up when** a design needs the same cross-cutting capability — mTLS,
retries, telemetry, log shipping — in many services owned by different teams or
written in different languages.

**Say it in one breath:** "I'd put a proxy sidecar beside every instance, so
encryption, retries, and metrics live in one component the platform team
upgrades, configured from a control plane, without touching service code."

**Then name the cost you are accepting:** CPU and memory in every pod, two extra
proxies on every call, start and stop ordering, and a restart of every pod to
upgrade the proxy.

**Expect these follow-ups:**

- How does traffic reach the proxy without the application knowing?
- The pod is shutting down. What stops first, and why does it matter?
- When would you use a library, or a per-node proxy, instead?

## Self-check

<details>
<summary>An application's first database call fails right after every deploy, then everything works. A proxy sidecar runs beside it. What is likely happening?</summary>

The application starts before the proxy is ready. Interception sends its first
call to a proxy port where nothing listens yet. Declaring the proxy as a native
sidecar with a startup probe, or delaying the application until the proxy is
ready, fixes the order.

</details>

<details>
<summary>What does <code>restartPolicy: Always</code> on an init container change at shutdown?</summary>

The container becomes a sidecar: the kubelet stops it only after the application
containers have fully stopped, in reverse declaration order, so the application
can drain through it. It also no longer keeps a finished Job's pod alive.

</details>

<details>
<summary>Why can't a proxy sidecar always decide whether to retry a failed call?</summary>

It sees an HTTP or gRPC request, not what the operation does. Retrying a
non-idempotent call can apply it twice, and only the application knows which
calls are safe — unless it tells the proxy per route.

</details>

<details>
<summary>What does ambient mode trade away to remove the per-pod proxy?</summary>

The per-pod Envoy is replaced by a per-node ztunnel that does only layer 4 work.
Layer 7 features need a waypoint proxy, an extra component in the path that is
shared rather than dedicated to one pod.

</details>

## Related

- [Mutual TLS](../networking-and-security/mtls.md) — the encryption and identity
  a mesh proxy provides, and what the app must trust.
- [Timeouts and Retries](../reliability/timeouts-and-retries.md) — the policies
  a proxy enforces, and why they can multiply.
- [Circuit Breaker](../reliability/circuit-breaker.md) — the same breaker in a
  library or in a proxy.
- [Load Balancing](../networking-and-security/load-balancing.md) — a proxy
  beside each client as the middle road between client and server balancing.
- [API Gateway](../core-technologies/api-gateway.md) — the edge proxy, and the
  control and data plane split a mesh reuses.
- [Observability](./observability.md) — what the proxy's metrics feed.
- [Distributed Tracing](./distributed-tracing.md) — the spans a proxy can emit.
- [Health Checks](./health-checks.md) — the probes that decide when a sidecar
  has started.

## Sources

[^burns]:
    Burns, Oppenheimer. "Design patterns for container-based distributed
    systems." HotCloud 2016.
    <https://www.usenix.org/system/files/conference/hotcloud16/hotcloud16_burns.pdf>

[^k8s-sidecar]:
    Kubernetes. "Sidecar Containers." Kubernetes documentation, 2026.
    <https://kubernetes.io/docs/concepts/workloads/pods/sidecar-containers/>

[^k8s-resources]:
    Kubernetes. "Resource Management for Pods and Containers." Kubernetes
    documentation, 2026.
    <https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/>

[^istio-native]:
    Howard. "Kubernetes Native Sidecars in Istio." Istio blog, 2023.
    <https://istio.io/latest/blog/2023/native-sidecars/>

[^istio-arch]:
    Istio. "Architecture." Istio 1.32 documentation, 2026.
    <https://istio.io/latest/docs/ops/deployment/architecture/>

[^istio-cni]:
    Istio. "Install the Istio CNI node agent." Istio 1.32 documentation, 2026.
    <https://istio.io/latest/docs/setup/additional-setup/cni/>

[^istio-perf]:
    Istio. "Performance and Scalability" (summary for Istio 1.24). Istio
    documentation, 2026.
    <https://istio.io/latest/docs/ops/deployment/performance-and-scalability/>

[^istio-ambient]:
    Istio. "Overview" (ambient mode). Istio 1.32 documentation, 2026.
    <https://istio.io/latest/docs/ambient/overview/>

[^istio-mesh]:
    Istio. "Global Mesh Options: holdApplicationUntilProxyStarts." Istio 1.32
    documentation, 2026.
    <https://istio.io/latest/docs/reference/config/istio.mesh.v1alpha1/>

[^istio-canary]:
    Istio. "Canary Upgrades." Istio 1.32 documentation, 2026.
    <https://istio.io/latest/docs/setup/upgrade/canary/>

[^cilium]:
    Cilium. "Service Mesh." Cilium 1.20.5 documentation, 2026.
    <https://docs.cilium.io/en/stable/network/servicemesh/>

[^grpc-proxyless]:
    Landow. "gRPC Proxyless Service Mesh." Istio blog, 2021.
    <https://istio.io/latest/blog/2021/proxyless-grpc/>
