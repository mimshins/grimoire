---
title: Health Checks
summary:
  How a platform decides on its own whether to send an instance traffic, restart
  it, or wait — and why that takes three probes, not one.
type: concept
status: draft
tags: [availability, fault-tolerance, load-balancing, distributed-systems]
last-verified: 2026-11-19
aliases: [health check, probes, health probe, health endpoint]
terms:
  Liveness probe: "#liveness-readiness-and-startup"
  Readiness probe: "#liveness-readiness-and-startup"
  Startup probe: "#liveness-readiness-and-startup"
  CrashLoopBackOff: "#liveness-readiness-and-startup"
  healthz: "#the-healthz-livez-and-readyz-endpoints"
  livez: "#the-healthz-livez-and-readyz-endpoints"
  readyz: "#the-healthz-livez-and-readyz-endpoints"
  gRPC health checking protocol: "#the-grpc-health-checking-protocol"
  Restart storm: "#what-each-probe-should-check"
  Graceful shutdown: "#graceful-shutdown"
  Connection draining: "#graceful-shutdown"
  Fail open: "#load-balancer-health-checks"
requires:
  - ../networking-and-security/load-balancing.md
---

# Health Checks

## TL;DR

- A health check lets automation answer three questions about an instance:
  should it get traffic, should it be restarted, is it still starting? One
  endpoint cannot answer all three.
- Kubernetes gives each its own probe. **Liveness** restarts a container that
  cannot make progress, **readiness** takes it out of a Service while it cannot
  serve, and **startup** holds the other two off during a slow start.
- Liveness checks only the process itself. Put a shared database in it and one
  database blip restarts every pod at once — a _restart storm_.
- Readiness checks whether _this_ instance can serve now: warmed up, not
  draining. A shared dependency there pulls every instance out together.
- Shut down by leaving rotation, finishing in-flight work, then exiting inside
  the grace period.

## Why it matters

A service runs as a fleet of identical instances behind a balancer. One goes bad
— a full disk, a deadlocked thread pool — and keeps getting its share of
requests. With ten servers, one bad one caps availability at about 90%; worse, a
server that fails fast looks idle, and a "least requests" balancer sends it more
work[^yanacek].

So the platform asks each instance, every few seconds, whether it is healthy.
But its actions differ in cost: **stop sending traffic** is cheap and
reversible; **restart** throws away warm caches and in-flight work; **wait** is
right while an instance is still loading. A pod whose database is slow needs
none of them: a restart does not fix the database. The hard part, in Amazon's
experience, is a check that fails for the same reason on every server at once
and takes healthy capacity away[^yanacek].

## How it works

### Liveness, readiness, and startup

In Kubernetes the _kubelet_ — the agent on each node — runs _probes_ against
each container and reacts to the results; a probe that is not configured counts
as passing[^k8s-probes].

- A _liveness probe_ decides when to restart a container. It exists to catch a
  process that runs but cannot make progress, such as a deadlock; after
  `failureThreshold` failures in a row the kubelet restarts it. A wrong one
  restarts containers under load and pushes their work onto the rest — a
  [cascading failure](../reliability/circuit-breaker.md#why-it-matters)[^k8s-probes].
- A _readiness probe_ decides whether a container gets traffic. When it fails,
  the pod's address is removed from every Service that selects it; the container
  keeps running and keeps being probed[^k8s-probes]. It runs for the container's
  whole life, covering warm-up after start and temporary overload
  later[^k8s-probes].
- A _startup probe_ protects a slow starter. Until it passes, the kubelet runs
  neither of the others; if it fails `failureThreshold` times, the container is
  killed[^k8s-probes]. Without it, a container that needs longer than
  `initialDelaySeconds + failureThreshold × periodSeconds` to start is killed by
  its own liveness probe[^k8s-probes].

A container killed again and again is restarted after an
[exponential back-off](../reliability/timeouts-and-retries.md#exponential-backoff)
— 10 s, 20 s, 40 s, capped at 300 s — reset after 10 minutes of clean running;
`kubectl` shows it as `CrashLoopBackOff`, and probes that fail because the
application starts too slowly are a listed cause[^k8s-lifecycle]. The fix is a
startup probe on the liveness endpoint whose `failureThreshold × periodSeconds`
covers the worst-case start — 30 × 10 s gives five minutes — so liveness keeps
its fast settings for deadlocks[^k8s-configure].

### Probe settings

Every probe takes the same timing fields[^k8s-probes]:

| Field                 | Default | Meaning                                                      |
| --------------------- | ------- | ------------------------------------------------------------ |
| `initialDelaySeconds` | 0       | Wait after the container starts before probing               |
| `periodSeconds`       | 10      | Time between probes                                          |
| `timeoutSeconds`      | 1       | A probe slower than this fails                               |
| `failureThreshold`    | 3       | Failures in a row before acting                              |
| `successThreshold`    | 1       | Successes in a row to pass again; must be 1 except readiness |

At the defaults, liveness restarts a hung container 20 to 30 seconds after it
stops answering: one period to the first failure, then two more. A common
pattern probes the same cheap endpoint for liveness and readiness, with a higher
`failureThreshold` on liveness, so a pod leaves rotation before it is
killed[^k8s-probes].

Each probe uses one mechanism[^k8s-probes]: `httpGet` passes on a status from
200 to 399; `tcpSocket` passes if the port accepts a connection; `grpc` passes
if the [gRPC health service](#the-grpc-health-checking-protocol) answers
`SERVING`; `exec` runs a command and passes on exit code 0, forking processes on
every run, which costs node CPU at high pod density.

### The healthz, livez, and readyz endpoints

These path names are a convention, not a standard. The Kubernetes API server
serves `/healthz`, deprecated since v1.16, and the more specific `/livez` and
`/readyz` that replace it[^k8s-api-health]. `/livez` failing means restart the
server — it may be deadlocked; `/readyz` failing means it is still initializing
or cannot serve for now, for example while it waits for etcd[^k8s-api-health].
Machines read the status code; for people, `?verbose` lists each check and its
result, and `?exclude=etcd` skips one[^k8s-api-health]. The API server documents
no `/startupz`; where that name appears, it is a project's own choice.

### The gRPC health checking protocol

gRPC defines health checking as an ordinary service, `grpc.health.v1.Health`, so
a check travels like any other call[^grpc-health]. `Check` takes a service name
and returns `SERVING` or `NOT_SERVING`; the empty name means the whole server,
and an unknown name returns `NOT_FOUND`. `Watch` streams a new status whenever
it changes. The caller sets a deadline and may treat a missed one as
unhealthy[^grpc-health]. Kubernetes `grpc` probes speak this protocol and have
been stable since v1.27[^k8s-configure].

### What each probe should check

Amazon's Builders' Library sorts checks by depth: a _liveness_ check that the
process is there; a _local_ check of resources a server does not share with its
peers, which rarely fails on many servers at once; and a _dependency_ check of
the systems it calls, which fails everywhere when the dependency is
down[^yanacek].

- **Liveness: only the process's own ability to make progress.** Is the request
  loop answering, is a worker thread moving? Never a dependency. When a shared
  database slows down, every pod's probe fails together and every pod restarts —
  a _restart storm_ that fixes nothing and discards all the warm capacity just
  as the database recovers.
- **Readiness: whether this instance can serve now.** Warm-up done, not
  draining, perhaps a local resource such as a writable disk. A shared
  dependency is a judgment call: Kubernetes suggests readiness may check
  required back-ends, so traffic avoids pods that can only return
  errors[^k8s-probes], but when that dependency fails every instance leaves
  together and the Service has no endpoints left. Amazon's teams tend to keep
  fast load-balancer checks local and leave dependency checks to slower,
  rate-limited central systems[^yanacek].

### Graceful shutdown

_Graceful shutdown_ is readiness in reverse: leave rotation, finish the work in
hand, then exit. When a pod is deleted, Kubernetes runs any `preStop` hook,
sends `SIGTERM`, and sends `SIGKILL` to whatever still runs when the grace
period — `terminationGracePeriodSeconds`, 30 s by default — ends; the
terminating endpoint is marked not ready at the same time as the shutdown
begins[^k8s-termination].

```mermaid
sequenceDiagram
    accTitle: Graceful shutdown of a pod
    accDescr: When a pod is deleted, the control plane marks its endpoint not ready while the kubelet runs the preStop hook and sends SIGTERM. Proxies catch up at their own pace; the app finishes in-flight work and exits before the grace period ends.
    participant CP as Control plane
    participant K as Kubelet
    participant App as Container
    participant P as Proxies
    CP->>K: pod deleted
    par
        CP->>P: endpoint not ready
    and
        K->>App: preStop, then SIGTERM
    end
    Note over P: each proxy catches up later
    App->>App: finish in-flight work
    App-->>K: exit within grace period
```

_Figure: Removal from the endpoints and the stop signal start together, so the
app keeps serving briefly after SIGTERM rather than exiting at once._

Because the two run in parallel, nothing guarantees every proxy has stopped
sending before the process sees `SIGTERM`. Hence the usual shape: a short
`preStop` sleep, then stop accepting new work, finish what is in flight, and
exit with time to spare. The API server does the same with
`--shutdown-delay-duration`, serving on while `/readyz` reports
shutdown[^k8s-api-health]. _Connection draining_ is the balancer's half: behind
a balancer that learns membership only from health checks, the instance fails
readiness first and serves until the balancer notices.

### Load balancer health checks

Balancers outside Kubernetes probe the same way. An AWS Application Load
Balancer checks each target every 30 seconds with a 5-second timeout on path
`/`, expecting status 200; a target is unhealthy after 2 failures in a row and
healthy again after 5 successes, and every balancer node checks every
target[^alb-health]. If every target is unhealthy at once, it _fails open_ and
routes to all of them anyway[^alb-health]; Network Load Balancers do the
same[^yanacek]. Deregistering a target drains it: no new requests, and up to 300
seconds by default for in-flight ones[^alb-attrs]. How a balancer picks among
healthy members is in
[Load Balancing](../networking-and-security/load-balancing.md#health-and-membership).

## Trade-offs

**Speed against false alarms.** Detection takes about
`failureThreshold × periodSeconds`. Shorter settings catch a hung process sooner
but also act on a slow moment — a long garbage-collection pause, a burst of
load. Restart is the expensive action, so give liveness the slower trigger.

**Depth against blast radius.** A deeper check catches more, but the deeper it
reaches, the more instances share what it tests and fail it together[^yanacek].
Let fast automation act only on shallow checks.

**Cheap against current.** Running a deep check in a background thread and
serving its last result keeps the endpoint instant and the load on the
dependency predictable; the price is a slightly stale answer, and a dead
background thread that nobody notices[^yanacek].

**Active probes against passive observation.** A probe sends a synthetic
request, and real traffic can fail while it passes; ejecting members that fail
real requests is
[outlier detection](../reliability/circuit-breaker.md#in-the-client-or-in-a-proxy).
Replacing a failed primary uses
[heartbeats](../distributed-coordination/failover.md#detect) instead.

## Failure modes

- **A restart storm.** Liveness checks the database; a 30-second blip fails
  every pod's probe and all of them restart, then reconnect together — a
  [cold start](../reliability/thundering-herd.md#cold-starts) on top of the
  outage.
- **Timeouts shorter than a pause.** `timeoutSeconds` defaults to 1
  second[^k8s-probes]. Browned-out servers answer health checks slowly — long
  garbage-collection cycles are one reason — and failing them shrinks the fleet
  just when it is overloaded, pushing more load onto the rest[^yanacek].
- **A readiness check that always returns 200.** The pod takes traffic before
  its caches are warm and while it shuts down; the probe answers nothing.
- **A start slower than the liveness budget.** With no startup probe, liveness
  kills the container before it finishes starting, every time, and it lands in
  `CrashLoopBackOff`[^k8s-lifecycle].
- **Health checks that become load.** Every balancer node checks every
  target[^alb-health], and `exec` probes fork processes on each
  run[^k8s-probes]; a check that queries the database multiplies across probers
  and instances. Keep [spare workers](../reliability/bulkhead.md) so checks are
  not queued behind real requests[^yanacek].

## In practice

- **The Kubernetes API server** serves `/livez` and `/readyz`, holds readiness
  until etcd and its caches are available, and keeps serving for a configured
  delay while `/readyz` reports shutdown[^k8s-api-health].
- **Fleet automation** can ask for more than up or down: servers that report
  their software version in health replies let a central monitor keep stale
  "zombie" servers out of service[^yanacek].

## Worked example

**The situation.** A checkout service runs four pods (A to D) behind a
Kubernetes Service and shares one database. Three pods carry peak load; a pod
starts in 50 seconds. These are givens of the exercise, not measurements of a
real system. One endpoint, `/health`, runs a database query and serves as both
liveness and readiness probe, with `initialDelaySeconds: 60`,
`periodSeconds: 10`, and `failureThreshold: 3`. The job: survive a slow
database, a deadlock, and a slow new pod without losing more than each fault
costs.

**Step 1 — Replay a database blip.** The database is slow from 10 s to 40 s.
Pods A and C fail probes at 10, 20, and 30 s and restart at 30 s; B and D,
probing five seconds later, at 35 s. Each new container starts in 50 s, but its
first probe waits out the 60-second initial delay, so the pods return at 90 and
95 s. The database recovered at 40 s; the service ran below three pods for 85
seconds.

**Step 2 — Split the endpoint.** `/livez` answers if the request loop runs;
`/readyz` answers if warm-up is done and the pod is not draining. Neither
touches the database. Replayed, the blip fails requests for its 30 seconds,
nothing restarts, and all four pods serve again at 40 s. Requests during the
blip are a job for a
[circuit breaker](../reliability/circuit-breaker.md#when-the-breaker-is-open),
not for probes.

**Step 3 — Check a deadlock.** Pod B deadlocks at 20 s. Both designs restart it
at 45 s, after liveness fails at 25, 35, and 45 s. The difference is traffic:
with one shared probe, B stays in rotation until it dies — 25 seconds of hung
requests. Give readiness `periodSeconds: 5` and `failureThreshold: 2`, and B
leaves rotation at 25 s.

**Step 4 — Check a slow starter.** A new pod D needs 90 seconds. Under the old
design its probes fail at 60, 70, and 80 s and kill it at 80 s; the next attempt
dies at 160 s and waits out a 10-second back-off — a crash loop. A startup probe
with `periodSeconds: 10` and `failureThreshold: 12` gives a 120-second budget: D
passes it at 90 s and joins rotation.

```figure
name: probe-fleet
alt:
  Timelines for four pods and a shared database over 180 seconds. With one
  health endpoint that checks the database, a 30-second database slowdown
  restarts all four pods and leaves none serving until 90 seconds; with
  process-only probes, nothing restarts and all four serve again at 40 seconds.
guide:
  - "**The top lane** is the database: a tall red block while it is slow."
  - "**Each pod lane**, every 5 seconds: a full block is serving; a half-height
    red block is in rotation while requests fail; an outline is running but out
    of rotation; a full red block is a restart; a dash is a back-off."
  - "**The bottom lane** counts the pods serving; the table gives each pod's
    probe states at the current time, and the tally sums the run."
  - "Try the default — one /health that checks the database — then switch to
    startup + livez + readyz and watch the restarts at 30 and 35 s disappear."
```

_Figure: With a dependency in liveness, a 30-second database slowdown costs 85
seconds below peak capacity; with process-only probes it costs only the
slowdown._

**The result.** Process-only liveness, readiness for warm-up and draining, and a
120-second startup budget turn a database blip from 85 seconds below peak into
30, cut a deadlocked pod's traffic from 25 seconds to 5, and let a 90-second
starter join instead of looping. The probes did not make the blip harmless —
requests still failed for 30 seconds — and they cannot see a pod that passes its
probes but returns wrong results; that needs outlier detection and
[observability](./observability.md).

## In an interview

**Bring it up when** the design puts instances behind a balancer or an
orchestrator, or asks what happens when an instance or a dependency fails.

**Say it in one breath:** "Each instance gets a liveness check that tests only
whether the process can make progress, so the platform restarts it if it hangs,
and a readiness check that says whether it can serve right now, so traffic goes
around it while it warms up or drains — and neither checks the shared database,
or one database blip takes out the fleet."

**Then name the cost you are accepting:** shallow checks miss an instance that
answers probes but fails real requests, so you also need outlier detection and
monitoring.

**Expect these follow-ups:**

- Why not restart a pod whose database connection is failing?
- How long does your configuration take to notice a hung process?
- A pod needs two minutes to load a model. How do you keep liveness off it?
- What happens to in-flight requests when a pod is deleted?
- Every instance fails its health check at once. What should the balancer do?

## Self-check

<details>
<summary>Why is a database check ruinous in liveness but only risky in readiness?</summary>

Both fail on every pod at once when the shared database is down. A readiness
failure only takes pods out of rotation, which reverses on its own; a liveness
failure restarts them, throwing away warm capacity and sending them back
together in a cold start. Even in readiness the check empties the pool at once,
so it needs a balancer that fails open or a deliberate decision.

</details>

<details>
<summary>A service starts in 3 minutes and has only a liveness probe at the defaults. What happens, and what fixes it?</summary>

Liveness allows `initialDelaySeconds + 3 × 10` seconds — 30 at the defaults — so
the container is killed before it finishes, every time, and ends in
`CrashLoopBackOff`. A startup probe on the same endpoint with
`failureThreshold × periodSeconds` above 180 seconds holds liveness off until
start-up is done.

</details>

<details>
<summary>An Application Load Balancer sees every target fail its health check. What does it do, and why is that sensible?</summary>

It fails open and routes to all targets anyway. When every target fails at once,
a shared cause or a bad check is likelier than every server breaking, and
sending traffic lets the targets that still work serve it.

</details>

## Related

- [Load Balancing](../networking-and-security/load-balancing.md) — choosing
  among the members health checks leave in the pool.
- [Circuit Breaker](../reliability/circuit-breaker.md) — the passive half, and
  protecting callers during a dependency blip.
- [Failover](../distributed-coordination/failover.md) — heartbeats and moving a
  failed primary's role.
- [Thundering Herd](../reliability/thundering-herd.md) — what pods restarted
  together do to the database.
- [Canary and Blue-Green Deployments](./deployment-strategies.md) — rollouts
  that rely on readiness.
- [Observability](./observability.md) — catching what a health check cannot.

## Sources

[^k8s-probes]:
    The Kubernetes Authors. "Liveness, Readiness, and Startup Probes."
    Kubernetes documentation, v1.37, 2026.
    <https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/>

[^k8s-configure]:
    The Kubernetes Authors. "Configure Liveness, Readiness and Startup Probes."
    Kubernetes documentation, v1.37, 2026.
    <https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/>

[^k8s-api-health]:
    The Kubernetes Authors. "Kubernetes API health endpoints." Kubernetes
    documentation, v1.37, 2026.
    <https://kubernetes.io/docs/reference/using-api/health-checks/>

[^k8s-lifecycle]:
    The Kubernetes Authors. "Pod Lifecycle." Kubernetes documentation,
    v1.37, 2026.
    <https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/>

[^k8s-termination]:
    The Kubernetes Authors. "Termination of Pods." Kubernetes documentation,
    v1.37, 2026.
    <https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/>

[^grpc-health]:
    The gRPC Authors. "GRPC Health Checking Protocol." grpc/grpc repository,
    `doc/health-checking.md`.
    <https://github.com/grpc/grpc/blob/master/doc/health-checking.md>

[^alb-health]:
    Amazon Web Services. "Health checks for Application Load Balancer target
    groups." Elastic Load Balancing User Guide, 2026.
    <https://docs.aws.amazon.com/elasticloadbalancing/latest/application/target-group-health-checks.html>

[^alb-attrs]:
    Amazon Web Services. "Edit target group attributes for your Application Load
    Balancer." Elastic Load Balancing User Guide, 2026.
    <https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-target-group-attributes.html>

[^yanacek]:
    Yanacek. "Implementing health checks." Amazon Builders' Library, 2019.
    <https://aws.amazon.com/builders-library/implementing-health-checks/>
