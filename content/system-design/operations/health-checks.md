---
title: Health Checks
summary:
  How a platform decides on its own whether to send an instance traffic, restart
  it, or wait, and why that takes three probes.
type: concept
status: reviewed
tags: [availability, fault-tolerance, load-balancing, distributed-systems]
last-verified: 2026-12-30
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

- A health check lets automation answer three questions about an instance.
  Should it get traffic, should it be restarted, and is it still starting? One
  endpoint cannot answer all three.
- Kubernetes gives each question its own probe. **Liveness** restarts a
  container that cannot make progress. **Readiness** takes it out of a Service
  while it cannot serve. **Startup** holds the other two off during a slow
  start.
- Liveness checks only the process itself. If you put a shared database in it,
  one database blip restarts every pod at once. This is a _restart storm_.
- Readiness checks whether _this_ instance can serve now: it is warmed up and
  not draining. A shared dependency there pulls every instance out together.
- To shut down, leave rotation, finish the in-flight work, and then exit inside
  the grace period.

## Why it matters

A service runs as a fleet of identical instances behind a balancer. One goes
bad, for example with a full disk or a
[deadlocked thread pool](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md#pool-deadlock),
and keeps getting its share of requests. With ten servers, one bad one caps
availability at about 90%. It can be worse, because a server that fails fast
looks idle, and a "least requests" balancer sends it more work[^yanacek].

So the platform asks each instance, every few seconds, whether it is healthy.
But its actions differ in cost:

- **Stop sending traffic** is cheap and reversible.
- **Restart** throws away warm caches and in-flight work.
- **Wait** is right while an instance is still loading.

A pod whose database is slow needs none of them, because a restart does not fix
the database. In Amazon's experience, the hard part is a check that fails for
the same reason on every server at once and takes healthy capacity
away[^yanacek].

## How it works

### Liveness, readiness, and startup

In [Kubernetes](../core-technologies/kubernetes.md), the _kubelet_ is the agent
on each node. It runs _probes_ against each container and reacts to the results.
A probe that you did not configure counts as passing[^k8s-probes].

- A _liveness probe_ decides when to restart a container. It catches a process
  that runs but cannot make progress, such as a deadlock. After
  `failureThreshold` failures in a row, the kubelet restarts the container. A
  wrong liveness probe restarts containers under load and pushes their work onto
  the rest, which is a
  [cascading failure](../reliability/circuit-breaker.md#why-it-matters)[^k8s-probes].
- A _readiness probe_ decides whether a container gets traffic. When it fails,
  Kubernetes removes the pod's address from every Service that selects it. The
  container keeps running, and the kubelet keeps probing it[^k8s-probes]. The
  probe runs for the container's whole life, so it covers warm-up after start
  and temporary overload later[^k8s-probes].
- A _startup probe_ protects a slow starter. Until it passes, the kubelet runs
  neither of the others. If it fails `failureThreshold` times, the kubelet kills
  the container[^k8s-probes]. Without it, a container that needs longer than
  `initialDelaySeconds + failureThreshold × periodSeconds` to start is killed by
  its own liveness probe[^k8s-probes].

If a container dies again and again, the kubelet restarts it after an
[exponential back-off](../reliability/timeouts-and-retries.md#exponential-backoff):
10 s, 20 s, 40 s, capped at 300 s. The back-off resets after 10 minutes of clean
running. `kubectl` shows this state as `CrashLoopBackOff`, and one listed cause
is a probe that fails because the application starts too slowly[^k8s-lifecycle].

The fix is a startup probe on the liveness endpoint whose
`failureThreshold × periodSeconds` covers the worst-case start (30 × 10 s gives
five minutes). Liveness can then keep its fast settings for
deadlocks[^k8s-configure].

### Probe settings

Every probe takes the same timing fields[^k8s-probes]:

| Field                 | Default | Meaning                                                       |
| --------------------- | ------- | ------------------------------------------------------------- |
| `initialDelaySeconds` | 0       | Wait after the container starts before probing                |
| `periodSeconds`       | 10      | Time between probes                                           |
| `timeoutSeconds`      | 1       | A probe slower than this fails                                |
| `failureThreshold`    | 3       | Failures in a row before acting                               |
| `successThreshold`    | 1       | Successes in a row to pass again (must be 1 except readiness) |

At the defaults, liveness gives up on a hung container 20 to 30 seconds after it
stops answering: one period to the first failure, then two more. If it hangs
just after the probe at 0 s, the probes at 10, 20, and 30 s fail. The decision
comes 30 seconds after the hang. If it hangs just before the first of these
probes, the same three failures take only 20 seconds. The restart can take
longer. The kubelet first asks the container to stop, and it waits up to the
grace period, 30 seconds by default[^k8s-probes].

A common pattern probes the same cheap endpoint for liveness and readiness, with
a higher `failureThreshold` on liveness. The pod then leaves rotation before the
kubelet kills it[^k8s-probes].

Each probe uses one mechanism[^k8s-probes]:

- `httpGet` passes on a status from 200 to 399.
- `tcpSocket` passes if the port accepts a connection.
- `grpc` passes if the [gRPC health service](#the-grpc-health-checking-protocol)
  answers `SERVING`.
- `exec` runs a command and passes on exit code 0. It forks processes on every
  run, which costs node CPU at high pod density.

### The healthz, livez, and readyz endpoints

These path names are a convention, not a standard. The Kubernetes API server
serves `/healthz`, deprecated since v1.16, and the more specific `/livez` and
`/readyz` that replace it[^k8s-api-health]. If `/livez` fails, restart the
server, because it may be deadlocked. If `/readyz` fails, the server is still
initializing or cannot serve for now, for example while it waits for
etcd[^k8s-api-health]. Machines read the status code. For people, `?verbose`
lists each check and its result, and `?exclude=etcd` skips one[^k8s-api-health].
The API server documents no `/startupz`. Where that name appears, it is a
project's own choice.

### The gRPC health checking protocol

gRPC defines health checking as an ordinary service, `grpc.health.v1.Health`, so
a check travels like any other call[^grpc-health]. `Check` takes a service name
and returns `SERVING` or `NOT_SERVING`. The empty name means the whole server,
and an unknown name returns `NOT_FOUND`. `Watch` streams a new status whenever
it changes. The caller sets a deadline and may treat a missed one as
unhealthy[^grpc-health]. Kubernetes `grpc` probes speak this protocol and have
been stable since v1.27[^k8s-configure].

### What each probe should check

Amazon's Builders' Library sorts checks by depth[^yanacek]:

- A _liveness_ check asks whether the process is there.
- A _local_ check looks at resources that a server does not share with its
  peers, so it rarely fails on many servers at once.
- A _dependency_ check looks at the systems that the server calls, so it fails
  everywhere when the dependency is down.

One question separates liveness from readiness: would a restart fix it? A
restart frees a deadlocked pod, but it does not make a slow database fast. If a
restart would not help, ask whether the fault is in this instance alone. Only
then does taking it out of rotation leave somebody else to do the work.

So give each probe this job:

- **Liveness: only the process's own ability to make progress.** Is the request
  loop answering, and is a worker thread moving? Never check a dependency. When
  a shared database slows down, every pod's probe fails together and every pod
  restarts. This _restart storm_ fixes nothing and discards all the warm
  capacity just as the database recovers.
- **Readiness: whether this instance can serve now.** It has finished warm-up
  and is not draining, and perhaps a local resource such as a writable disk is
  there. A shared dependency is a judgment call. Kubernetes suggests that
  readiness may check required back-ends, so that traffic avoids pods that can
  only return errors[^k8s-probes]. But when that dependency fails, every
  instance leaves together and the Service has no endpoints left. Amazon's teams
  tend to keep fast load-balancer checks local. They leave dependency checks to
  slower, rate-limited central systems[^yanacek].

### Graceful shutdown

_Graceful shutdown_ is readiness in reverse: leave rotation, finish the work in
hand, then exit. When you delete a pod, Kubernetes runs any `preStop` hook and
sends `SIGTERM`. When the grace period ends (`terminationGracePeriodSeconds`, 30
s by default), it sends `SIGKILL` to whatever still runs. It marks the
terminating endpoint not ready at the same time as the shutdown
begins[^k8s-termination].

```mermaid
sequenceDiagram
    accTitle: Graceful shutdown of a pod
    accDescr: When a pod is deleted, the control plane marks its endpoint not ready while the kubelet runs the preStop hook and sends SIGTERM. Proxies catch up at their own pace. The app finishes in-flight work and exits before the grace period ends.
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

Because the two run in parallel, nothing guarantees that every proxy has stopped
sending before the process sees `SIGTERM`. Imagine a checkout pod that exits the
moment the signal arrives, while one proxy needs two more seconds to hear about
it. For those two seconds the proxy sends checkouts to a pod that is gone, and
buyers get errors during a routine deploy. If the pod first sleeps for five
seconds, that covers this proxy, but not one that is six seconds late. So the
usual shape is:

- Sleep briefly in `preStop`.
- Then stop accepting new work.
- Finish what is in flight.
- Exit with time to spare.

The API server does the same with `--shutdown-delay-duration`: it keeps serving
while `/readyz` reports failure[^k8s-apiserver]. _Connection draining_ is the
balancer's half. Some balancers learn membership only from health checks. Behind
one, the instance fails readiness first and serves until the balancer notices.

### Load balancer health checks

Balancers outside Kubernetes probe the same way. By default, an AWS Application
Load Balancer checks each instance or IP target every 30 seconds on path `/`. It
allows 5 seconds and expects status 200. A target is unhealthy after 2 failures
in a row and healthy again after 5 successes, and every balancer node checks
every target[^alb-health].

A guard _fails open_ when it cannot do its job and lets work through instead of
refusing it. If every target is unhealthy at once, an Application Load Balancer
fails open and routes to all of them anyway[^alb-health]. Network Load Balancers
do the same[^yanacek].

When you deregister a target, the balancer drains it. The target gets no new
requests, and in-flight ones get up to 300 seconds by default[^alb-attrs]. For
how a balancer picks among healthy members, see
[Load Balancing](../networking-and-security/load-balancing.md#health-and-membership).

## Trade-offs

**Speed against false alarms.** Detection takes about
`failureThreshold × periodSeconds`. Shorter settings catch a hung process
sooner. But they also act on a slow moment, such as a long
[garbage-collection pause](../../software-engineering/runtime-and-performance/garbage-collection.md#pauses)
or a burst of load. Restart is the expensive action, so give liveness the slower
trigger.

**Depth against blast radius.** A deeper check catches more, but the deeper it
reaches, the more instances share what it tests and fail it together[^yanacek].
Let fast automation act only on shallow checks.

**Cheap against current.** You can run a deep check in a background thread and
serve its last result. The endpoint then stays instant and the load on the
dependency stays predictable. The price is a slightly stale answer, and the risk
that nobody notices a dead background thread[^yanacek].

**Active probes against passive observation.** A probe sends a synthetic
request, and real traffic can fail while the probe passes. When you eject
members that fail real requests, that is
[outlier detection](../reliability/circuit-breaker.md#in-the-client-or-in-a-proxy).
To replace a failed primary, use
[heartbeats](../distributed-coordination/failover.md#detect) instead.

## Failure modes

- **A restart storm.** Liveness checks the database, so a 30-second blip fails
  every pod's probe. All of them restart and then reconnect together, which is a
  [cold start](../reliability/thundering-herd.md#cold-starts) on top of the
  outage.
- **Timeouts shorter than a pause.** `timeoutSeconds` defaults to 1
  second[^k8s-probes]. Browned-out servers answer health checks slowly, for
  example because of long garbage-collection cycles. If you fail them, you
  shrink the fleet just when it is overloaded and push more load onto the
  rest[^yanacek].
- **A readiness check that always returns 200.** The pod takes traffic before
  its caches are warm and while it shuts down, so the probe tells you nothing.
- **A start slower than the liveness budget.** With no startup probe, liveness
  kills the container before it finishes starting, every time, and it lands in
  `CrashLoopBackOff`[^k8s-lifecycle].
- **Health checks that become load.** Every balancer node checks every
  target[^alb-health], and `exec` probes fork processes on each
  run[^k8s-probes]. A check that queries the database multiplies across probers
  and instances. Keep [spare workers](../reliability/bulkhead.md) so that checks
  do not queue behind real requests[^yanacek].

## In practice

- **The Kubernetes API server** serves `/livez` and `/readyz`, holds readiness
  until etcd and its caches are available[^k8s-api-health]. At shutdown it keeps
  serving for a configured delay while `/readyz` reports
  failure[^k8s-apiserver].
- **Fleet automation** can ask for more than up or down. When servers report
  their software version in health replies, a central monitor can keep stale
  "zombie" servers out of service[^yanacek].

## Worked example

**The situation.** A checkout service runs four pods (A to D) behind a
Kubernetes Service and shares one database. Three pods carry peak load, and a
pod starts in 50 seconds. A pod that is told to stop exits at once. These are
givens of the exercise, not measurements of a real system. One endpoint,
`/health`, runs a database query and serves as both liveness and readiness
probe, with `initialDelaySeconds: 60`, `periodSeconds: 10`, and
`failureThreshold: 3`. The job is to survive a slow database, a deadlock, and a
slow new pod without losing more than each fault costs.

**Step 1 — Replay a database blip.** The database is slow from 10 s to 40 s.
Pods A and C fail probes at 10, 20, and 30 s and restart at 30 s. B and D probe
five seconds later, so they restart at 35 s. Each new container starts in 50 s.
But its first probe waits out the 60-second initial delay, so the pods return at
90 and 95 s. The database recovered at 40 s, but the service ran below three
pods for 85 seconds.

**Step 2 — Split the endpoint.** `/livez` answers if the request loop runs.
`/readyz` answers if warm-up is done and the pod is not draining. Neither
touches the database. If you replay the blip, requests fail for its 30 seconds,
nothing restarts, and all four pods serve again at 40 s. Requests during the
blip are a job for a
[circuit breaker](../reliability/circuit-breaker.md#when-the-breaker-is-open),
not for probes.

**Step 3 — Check a deadlock.** Pod B deadlocks at 20 s. Both designs restart it
at 45 s, after liveness fails at 25, 35, and 45 s. The difference is traffic.
With one shared probe, B stays in rotation until it dies, which means 25 seconds
of hung requests. Give readiness `periodSeconds: 5` and `failureThreshold: 2`,
and B leaves rotation at 25 s.

**Step 4 — Check a slow starter.** A new pod D needs 90 seconds. Under the old
design its probes fail at 60, 70, and 80 s and kill it at 80 s. The next attempt
dies at 160 s and waits out a 10-second back-off, so it is a crash loop. A
startup probe with `periodSeconds: 10` and `failureThreshold: 12` gives a
120-second budget. D passes it at 90 s and joins rotation.

```figure
name: probe-fleet
alt:
  Timelines for four pods and a shared database over 180 seconds. Suppose one
  health endpoint checks the database. Then a 30-second database slowdown
  restarts all four pods and leaves none serving until 90 seconds. With
  process-only probes, nothing restarts and all four serve again at 40 seconds.
guide:
  - "**The top lane** is the database: a tall red block while it is slow."
  - "**Each pod lane** has one mark every 5 seconds. A full block is serving. A
    half-height red block is in rotation while requests fail. An outline is
    running but out of rotation. A full red block is a restart, and a dash is a
    back-off."
  - "**The bottom lane** counts the pods serving. The table gives each pod's
    probe states at the current time, and the tally sums the run."
  - "Try the default, which is one /health that checks the database. Then switch
    to startup + livez + readyz and watch the restarts at 30 and 35 s
    disappear."
```

_Figure: With a dependency in liveness, a 30-second database slowdown costs 85
seconds below peak capacity. With process-only probes it costs only the
slowdown._

Step the default run to the point where the database recovers, at 40 s. No pod
can use it, because all four restarted within the last ten seconds. The bottom
lane stays at zero until 90 s, so the probes alone cause 50 seconds of this
outage. Now switch the design, and the same lane jumps back to four at 40 s.

**The result.** The new design has process-only liveness, readiness for warm-up
and draining, and a 120-second startup budget. With it, a database blip costs 30
seconds below peak instead of 85. A deadlocked pod gets traffic for 5 seconds
instead of 25, and a 90-second starter joins instead of looping. The probes did
not make the blip harmless, because requests still failed for 30 seconds. They
also cannot see a pod that passes its probes but returns wrong results. That
needs outlier detection and [observability](./observability.md).

## In an interview

**Bring it up when** the design puts instances behind a balancer or an
orchestrator, or asks what happens when an instance or a dependency fails.

**Say it in one breath:** "Each instance gets a liveness check that tests only
whether the process can make progress. The platform restarts it if it hangs. It
also gets a readiness check that says whether it can serve right now, so traffic
goes around it while it warms up or drains. Neither one checks the shared
database, or one database blip takes out the fleet."

**Then name the cost you are accepting:** shallow checks miss an instance that
answers probes but fails real requests. So you also need outlier detection and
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
failure only takes pods out of rotation, which reverses on its own. A liveness
failure restarts them, so it throws away warm capacity and sends them back
together in a cold start. Even in readiness the check empties the pool at once,
so it needs a balancer that fails open or a deliberate decision.

</details>

<details>
<summary>A service starts in 3 minutes and has only a liveness probe at the defaults. What happens, and what fixes it?</summary>

Liveness allows at most `initialDelaySeconds + 3 × 10` seconds, which is 30 at
the defaults. So the kubelet kills the container before it finishes, every time,
and it ends in `CrashLoopBackOff`. A startup probe on the same endpoint with
`failureThreshold × periodSeconds` above 180 seconds holds liveness off until
start-up is done.

</details>

<details>
<summary>An Application Load Balancer sees every target fail its health check. What does it do, and why is that sensible?</summary>

It fails open and routes to all targets anyway. When every target fails at once,
a shared cause or a bad check is likelier than every server breaking. If the
balancer sends the traffic, the targets that still work can serve it.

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
- [Real-Time Delivery](../networking-and-security/realtime-delivery.md) —
  graceful shutdown for a gateway that holds long-lived connections.

## Sources

[^k8s-probes]:
    The Kubernetes Authors. "Liveness, Readiness, and Startup Probes."
    Kubernetes documentation, v1.38, 2026.
    <https://kubernetes.io/docs/concepts/workloads/pods/probes/>

[^k8s-configure]:
    The Kubernetes Authors. "Configure Liveness, Readiness and Startup Probes."
    Kubernetes documentation, v1.38, 2026.
    <https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/>

[^k8s-api-health]:
    The Kubernetes Authors. "Kubernetes API health endpoints." Kubernetes
    documentation, v1.38, 2026.
    <https://kubernetes.io/docs/reference/using-api/health-checks/>

[^k8s-apiserver]:
    The Kubernetes Authors. "kube-apiserver." Kubernetes documentation,
    v1.38, 2026.
    <https://kubernetes.io/docs/reference/command-line-tools-reference/kube-apiserver/>

[^k8s-lifecycle]:
    The Kubernetes Authors. "Pod Lifecycle." Kubernetes documentation,
    v1.38, 2026.
    <https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/>

[^k8s-termination]:
    The Kubernetes Authors. "Termination of Pods." Kubernetes documentation,
    v1.38, 2026.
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
    David Yanacek. "Implementing health checks." Amazon Builders' Library, 2019.
    <https://builder.aws.com/content/3Ev53O39izHCtWLzp4XU6t8PC1O/implementing-health-checks>;
    PDF:
    <https://d1.awsstatic.com/builderslibrary/pdfs/implementing-health-checks.pdf>
