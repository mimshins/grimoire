---
title: Sidecar Pattern
summary:
  A helper process deployed beside every instance of an application, sharing its
  lifecycle and network, that adds a capability without changing the
  application's code.
type: concept
status: reviewed
tags: [distributed-systems, networking, kubernetes, service-mesh]
last-verified: 2026-12-30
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
  application. It shares its network, disk, and lifecycle. It adds a capability,
  such as a proxy, a log shipper, or a certificate agent, without changing the
  app.
- You write it once, run it beside services in any language, and upgrade it on
  its own schedule.
- It costs CPU and memory in every pod and an extra hop on every call. It is
  also a second process, and you must order its start and stop around the first.
- In Kubernetes, declare it as a **native sidecar**, which is an init container
  with `restartPolicy: Always`. Then it starts first, stops last, and lets Jobs
  end.
- Use it when one capability must reach many services in many languages. Use a
  library when the capability needs to know what the code means.

## Why it matters

A platform team has forty services in Go, Java, and Python. Every one should
encrypt its traffic, retry safely, export the same metrics, and ship its logs.
If these are libraries, someone writes each capability three times. That makes
12 libraries to keep alike, and a fix ships only when forty teams rebuild and
redeploy.

The sidecar moves the capability out of the application's process but keeps it
on the application's machine. Burns and Oppenheimer named it the first and most
common pattern for containers that are co-scheduled as one unit, such as a
Kubernetes [Pod](../core-technologies/kubernetes.md#objects-and-desired-state).
Sidecars "extend and enhance" the main container[^burns].

## How it works

### One pod, two containers

Kubernetes places the containers of one Pod together on the same machine. They
share a network namespace (the same `localhost`) and can mount the same
volumes[^k8s-sidecar]. That is all a sidecar needs. The application writes a log
file to a shared volume, or connects to `localhost`, and the helper does the
rest.

A helper in its own container has five properties[^burns]:

- Its resources are accounted separately, so you can tune the application for
  latency while the helper takes spare CPU.
- Two teams can build and test the two images.
- You reuse one helper image beside many applications.
- A dead helper need not take the application down.
- You can upgrade or roll back each one alone. The price is a larger test
  matrix, since you generally cannot upgrade the two in one atomic step.

These are typical sidecars:

- A **network proxy** handles every inbound and outbound connection (mTLS,
  retries, load balancing, metrics, traces). In Istio it is Envoy[^istio-arch].
- A **log shipper** tails files on a shared volume[^burns][^k8s-sidecar].
- A **content syncer** keeps a shared directory current from a
  repository[^burns].
- A **certificate agent** fetches and rotates the workload's
  certificates[^grpc-proxyless].

### Ambassador and adapter

Burns and Oppenheimer name two more shapes of the same co-located
arrangement[^burns]. An _ambassador_ proxies the application's connections to
the outside. For example, the application talks to one memcache server on
`localhost`, and the ambassador shards its requests across a cluster. An
_adapter_ works the other way: it presents the outside world with a uniform view
of the application. For example, it puts one monitoring interface in front of
applications that export metrics in different formats, without modifying them.
(An
[adapter in code](../../software-engineering/architecture/hexagonal-architecture.md#driving-and-driven-adapters)
is something else.)

### Native sidecar containers

For a long time Kubernetes had no notion of a sidecar. A sidecar was just a
second entry in the Pod's containers, with a lifecycle "entirely decoupled" from
the app's. Nothing made it start first or stop last, and a sidecar that never
exits kept a finished Job's pod running forever[^istio-native].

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

- **Start order.** Init containers start in order. A sidecar counts as started
  when its process is running, or, if it has a
  [startup probe](./health-checks.md#liveness-readiness-and-startup), when the
  probe passes. The kubelet then moves on to the next init container, and
  finally to the application. Unlike an ordinary init container, the sidecar
  keeps running for the Pod's whole life.
- **Stop order.** When the Pod terminates, the kubelet waits until the
  application containers stop fully. It then stops the sidecars in the reverse
  of their declared order. If the application uses the whole
  [grace period](./health-checks.md#graceful-shutdown), the sidecars get SIGTERM
  and then SIGKILL with no time to finish.
- **Completion.** A sidecar does not keep a Job's pod alive after the main
  container exits.

```figure
name: sidecar-lifecycle
alt:
  One Pod's proxy, app, outbound calls, and state, step by step. As a regular
  container, the proxy starts and stops with the app. So calls fail at start and
  while draining, and a Job never ends. As a native sidecar, none of that
  happens.
guide:
  - "**Each row** is one moment, and the outlined row is the step chosen with the
    slider. Times are a model: the proxy needs 2 s to be ready, and the app
    starts in 1 s and drains for 5 s. A Job's work takes 10 s."
  - "**A filled square** is a container that is up, an outlined one is starting
    or stopping, a dashed one has exited. A red square and the word FAIL mark a
    failed call. A narrow screen shows only the words."
  - "Try **pod start** as a regular container, then as a native sidecar. Then
    **Job completion**, and read the last row."
```

_Figure: When the proxy and app are two regular containers, nothing orders the
proxy around the app. A native sidecar starts before it, stops after it, and
does not hold a Job open._

In the opening view, the app is up at 1 s and makes its first call. The proxy is
ready only at 2 s, so the call fails, the app exits, and its restart works at 3
s. Now choose the native sidecar. The app waits for the proxy, and its first
call also works at 3 s. Waiting cost no time here, and it saved a failed call
and a restart.

### Traffic interception

A proxy sidecar is useful only if traffic goes through it without the
application knowing. Istio does this with _traffic interception_: iptables rules
in the Pod's network namespace redirect its inbound and outbound traffic to the
proxy[^istio-cni]. Either an injected init container, `istio-init`, writes these
rules with the `NET_ADMIN` and `NET_RAW` capabilities, or the `istio-cni` node
agent writes them, so workloads need no privileged container. The rules do not
capture traffic from the proxy's own user ID, which is 1337 on most platforms.
When the orders app calls payments, the rules hand that call to the proxy, which
opens its own connection to payments. Without the exception, the rules would
catch that connection too and send it back to the proxy, again and again.

### The service mesh

In its classic form, a _service mesh_ is a proxy sidecar on every instance plus
a control plane that configures them. In Istio's sidecar mode, the Envoy
sidecars are the data plane. istiod, the control plane, turns routing rules into
proxy configuration, pushes it to the running sidecars, and provides
[service discovery](../distributed-coordination/service-discovery.md) and
certificates[^istio-arch]. This is the
[split an API gateway makes](../core-technologies/api-gateway.md#control-plane-and-data-plane),
applied to traffic between services.

```mermaid
flowchart TD
    accTitle: A service mesh in sidecar mode
    accDescr: A control plane configures the proxy in every pod. Inside the orders pod, the app's call goes to its own proxy. That proxy opens an encrypted connection to the proxy in the payments pod, which hands the request to the payments app.
    CP[control plane] -.->|config and certificates| P1
    CP -.->|config and certificates| P2
    A1[orders app] -->|redirected| P1[orders proxy]
    P1 -->|mTLS| P2[payments proxy]
    P2 -->|localhost| A2[payments app]
```

_Figure: The apps talk only to their own proxies. Everything between the
proxies, such as encryption, retries, and routing, is configured centrally, and
no app was changed to get it._

Follow one call from the orders app to the payments app. It takes three arrows,
and only the one between the two proxies is encrypted. The payments proxy ends
the mTLS connection and passes the request on over `localhost`. So the mesh
protects the network between pods, but not the steps inside one.

Other entries explain what the proxies do:

- [mutual TLS between the proxies](../networking-and-security/mtls.md#where-mtls-terminates),
- [timeouts and retries](../reliability/timeouts-and-retries.md),
- [a circuit breaker in a proxy rather than a library](../reliability/circuit-breaker.md#in-the-client-or-in-a-proxy),
- [load balancing](../networking-and-security/load-balancing.md#where-balancing-happens),
- the metrics and spans behind [observability](./observability.md) and
  [distributed tracing](./distributed-tracing.md).

### Sidecar-less meshes

- **Istio's ambient mode**, informally the "sidecar-less mesh", runs one
  _ztunnel_ per node instead. The ztunnel handles only layer 3 and 4 work: mTLS,
  authentication, layer 4 authorization, and telemetry, without parsing HTTP. If
  you need layer 7 features, _waypoint proxies_, also Envoy, run outside the
  application pods and scale on their own[^istio-ambient].
- **Cilium** handles IP, TCP, and UDP in eBPF programs in the kernel. It hands
  application protocols such as HTTP and gRPC to a proxy such as Envoy[^cilium].
- **Proxyless gRPC** puts the proxy's logic back in the library: gRPC speaks the
  same discovery API that configures Envoy. Istio added experimental support in
  1.11, with fewer features than Envoy, and still needs an agent to bootstrap
  the library and rotate its certificates[^grpc-proxyless].

## Trade-offs

**What a proxy sidecar costs.** Istio measured its 1.24 proxies at 1,000 HTTP
requests per second with 1 KB payloads. Each Envoy ran two worker
threads[^istio-perf]:

| Proxy                 | Runs             | CPU          | Memory |
| --------------------- | ---------------- | ------------ | ------ |
| Sidecar (Envoy)       | One per pod      | 0.20 of vCPU | 60 MB  |
| Waypoint (Envoy)      | Outside app pods | 0.25 of vCPU | 60 MB  |
| ztunnel (ambient, L4) | One per node     | 0.06 of vCPU | 12 MB  |

A sidecar's memory grows with the routes and services it knows about. In sidecar
mode every request crosses two proxies, the caller's and the callee's. A proxy
also records telemetry after a response, which delays the next request it
handles. That delay shows in
[tail latency](../reliability/tail-latency.md)[^istio-perf].

**The other costs.** You must order start and stop around the application (see
[Failure modes](#failure-modes)). To upgrade an injected sidecar, you restart
its pod so that it is re-injected[^istio-canary]. A failed call may also have
failed in the app, its proxy, or the peer's proxy, and each has its own logs.

**Library or sidecar.**

| Choose                | When                                                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A sidecar             | Many languages, the platform team upgrades on its own schedule, or the application cannot be changed                                                      |
| A library             | The capability needs code meaning (which call is idempotent, which function to break), you have one language, or per-pod overhead or an extra hop matters |
| Per-node or proxyless | Sidecar overhead is too high across thousands of pods, and the features the per-node proxy or the library supports are enough                             |

A sidecar is language-agnostic because it speaks the network. The same
ambassador works beside applications "coded in different languages"[^burns]. But
a proxy sees requests, not intent. Orders asks payments to charge a card, and
the answer never arrives. The proxy knows that a call failed. It does not know
that sending the call again may charge the card twice. So
[breaker](../reliability/circuit-breaker.md#in-the-client-or-in-a-proxy) and
[retry](../reliability/timeouts-and-retries.md#which-failures-to-retry)
decisions that depend on the operation often stay in the code.

## Failure modes

The first three come from how the two containers start and stop, and a native
sidecar with a startup probe removes them. The rest stay with you in either
form.

- **The app starts before its proxy.** When both are regular containers, the
  application can come up first. Its first calls are redirected to a proxy that
  is not listening, so they fail. This was the most up-voted issue on Istio's
  GitHub by a wide margin[^istio-native]. Istio's
  `holdApplicationUntilProxyStarts` delays the application until the proxy is
  ready[^istio-mesh], and a native sidecar makes the order part of the Pod.
- **The proxy dies before the app finishes draining.** On shutdown, a regular
  sidecar can exit while the application is still completing requests, and every
  outbound call in that window fails[^istio-native]. A native sidecar stops only
  after the application has[^k8s-sidecar].
- **A Job that never completes.** The batch work exits, the proxy does not, and
  the pod stays Running indefinitely[^istio-native]. Native sidecars do not
  block completion[^k8s-sidecar].
- **A throttled sidecar.** Kubernetes enforces a CPU limit by
  throttling[^k8s-resources]. If you limit a proxy below what its traffic needs,
  every request in the pod waits.
- **A mesh-wide restart.** To upgrade the sidecar, you restart every pod in the
  mesh[^istio-canary]. If you do this in one sweep, you restart the whole fleet.
- **Retries at two layers.** If the library and the proxy both retry, attempts
  multiply:
  [retry amplification](../reliability/timeouts-and-retries.md#retry-amplification).

## Worked example

**The situation.** A platform team runs 300 service pods in Go, Java, and
Python, plus 50 nightly batch Jobs. It must add mTLS and uniform metrics without
changing code. Each pod serves about 1,000 requests per second, the termination
grace period is 30 s, and an app needs up to 20 s to drain. These are givens of
the exercise, not measurements of a real system.

**Step 1 — Choose a sidecar.** Three languages mean three libraries, and every
team would have to roll them out. A proxy sidecar is one component, added at
deployment instead.

**Step 2 — Count the bill.** Istio measured 0.20 vCPU and 60 MB per sidecar at
1,000 requests per second[^istio-perf]. So 300 sidecars cost 300 × 0.20 = **60
vCPU** and 300 × 60 MB = 18,000 MB, about **18 GB**. The benchmark used 1 KB
payloads and two worker threads. The team's own load test decides the real
figure.

**Step 3 — Size the sidecar, not just the app.** Set the proxy's CPU request at
or above its measured need. A limit of 0.1 vCPU would give it half of the 0.20
it uses at this load. The kernel would then throttle it[^k8s-resources], and
every request in the pod would queue behind it.

**Step 4 — Order start and stop.** Declare the proxy as a native sidecar with a
startup probe, so the application starts only after the proxy. On shutdown the
application drains first, while its proxy is still up:

```mermaid
sequenceDiagram
    accTitle: Shutdown with a native sidecar
    accDescr: The kubelet sends SIGTERM to the app, which drains for up to 20 seconds through its running proxy. Only when the app has exited does the proxy get SIGTERM, inside the 30 second grace period.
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
10 s, and an app that used all 30 would leave its proxy none._

**Step 5 — Check the Jobs and the upgrade.** With regular containers, all 50
nightly Jobs would finish their work and stay Running, each held open by its
proxy. With native sidecars they succeed, as in the last row of **Job
completion** in the figure above. A new proxy version reaches a pod only on
restart. So [roll it out](./deployment-strategies.md) one namespace at a time,
not to all 300 pods at once[^istio-canary].

**The result.** Native proxy sidecars give 300 pods mTLS and metrics with no
code change, for about 60 vCPU and 18 GB. Start and stop are ordered, and Jobs
complete. They do not decide which calls are safe to retry. They also do not
make the app trust the right caller identity from its proxy (see
[mutual TLS](../networking-and-security/mtls.md#where-mtls-terminates)). And
they do not shrink the per-pod bill, which is the case for a per-node data
plane.

## In an interview

**Bring it up when** many services need the same cross-cutting capability, such
as mTLS, retries, telemetry, or log shipping. The sign is services with
different owners or languages.

**Say it in one breath:** "I'd put a proxy sidecar beside every instance.
Encryption, retries, and metrics then live in one component that the platform
team upgrades. A control plane configures it, and no service code changes."

**Then name the cost you are accepting:** CPU and memory in every pod, and two
extra proxies on every call. You also have to order start and stop, and restart
every pod to upgrade the proxy.

**Expect these follow-ups:**

- How does traffic reach the proxy without the application knowing?
- The pod is shutting down. What stops first, and why does it matter?
- When would you use a library, or a per-node proxy, instead?

## Self-check

<details>
<summary>An application's first database call fails right after every deploy, then everything works. A proxy sidecar runs beside it. What is likely happening?</summary>

The application starts before the proxy is ready, so interception sends its
first call to a proxy port where nothing listens yet. To fix the order, declare
the proxy as a native sidecar with a startup probe, or delay the application
until the proxy is ready.

</details>

<details>
<summary>What does <code>restartPolicy: Always</code> on an init container change at shutdown?</summary>

The container becomes a sidecar. The kubelet stops it only after the application
containers stop fully, in reverse declaration order, so the application can
drain through it. It also no longer keeps a finished Job's pod alive.

</details>

<details>
<summary>Why can't a proxy sidecar always decide whether to retry a failed call?</summary>

It sees an HTTP or gRPC request, not what the operation does. A retry of a
non-idempotent call can apply it twice. Only the application knows which calls
are safe, unless it tells the proxy per route.

</details>

<details>
<summary>What does ambient mode trade away to remove the per-pod proxy?</summary>

Ambient mode replaces the per-pod Envoy with a per-node ztunnel that does only
layer 4 work. Layer 7 features need a waypoint proxy, an extra component in the
path that is shared rather than dedicated to one pod.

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
    Cilium. "Service Mesh." Cilium 1.20.6 documentation, 2026.
    <https://docs.cilium.io/en/stable/network/servicemesh/>

[^grpc-proxyless]:
    Landow. "gRPC Proxyless Service Mesh." Istio blog, 2021.
    <https://istio.io/latest/blog/2021/proxyless-grpc/>
