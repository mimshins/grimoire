---
title: Kubernetes
summary:
  A system that runs containers on a group of machines and keeps working to make
  what runs match what you declared, through failures and releases.
type: technology
status: reviewed
tags: [distributed-systems, kubernetes, deployment, availability]
last-verified: 2026-12-30
covers: Kubernetes 1.38
aliases: [K8s]
terms:
  Pod: "#objects-and-desired-state"
  Kubernetes Deployment: "#objects-and-desired-state"
  Reconciliation loop: "#the-control-plane"
  etcd: "#the-control-plane"
  Resource request and limit: "#scheduling"
  Kubernetes Service: "#networking"
  Ingress: "#networking"
  StatefulSet: "#state-and-storage"
  Gateway API: "#networking"
  CPU throttling: "#requests-and-limits-at-run-time"
  Node-pressure eviction: "#when-a-node-runs-short"
  PodDisruptionBudget: "#disruption-budgets"
  Kubernetes operator: "#operators"
requires:
  - ../operations/health-checks.md
---

# Kubernetes

## TL;DR

- Kubernetes runs containers on a group of machines. You declare what should
  run, and control loops keep acting until reality matches the declaration.
- A _request_ decides where a container can be placed. A _limit_ caps what it
  may use: too much CPU slows it down, and too much memory can get it killed.
- When the control plane is down, running containers keep running. No pod is
  placed, replaced, or changed until it returns.
- It does not make an application reliable by itself. You still choose replicas,
  probes, requests, disruption budgets, and an upgrade schedule.
- Reach for it when many services share many machines and someone can own the
  cluster. A few services often fit a simpler platform.

## What it is

Suppose you run 30 services on 20 machines. Someone has to decide which machine
runs what, restart what crashes, move work off a dead machine, and replace old
versions without an outage. Scripts can do each job, but every team then writes
its own, and they disagree about what should be running.

Kubernetes answers with one shared record of what you want, plus software that
keeps acting on it. A _cluster_ is a control plane and a set of worker machines
called _nodes_[^arch]. The _control plane_ is the part that makes decisions, and
the nodes run your containers[^arch]. A _container_ is a program packaged with
its files and run in isolation from its neighbors.

## How it works

### Objects and desired state

You describe what you want as _objects_, usually in text files, and send them to
the cluster. Keeping those files in version control is
[infrastructure as code](../../software-engineering/delivery/infrastructure-as-code.md#from-clicks-to-files).
A **Pod** is the unit that Kubernetes places. Its containers share a network
address, which is what makes a
[sidecar](../operations/sidecar.md#one-pod-two-containers) possible. A pod is
disposable: when its node dies, a controller creates a _different_ pod in its
place rather than moving the old one.

A **Deployment** is where you state "run six of these". You never list the
machines, because controllers create the pods and keep the count[^arch]. When
you change the pod template, the Deployment replaces the pods gradually, which
is a [rolling update](../operations/deployment-strategies.md#on-kubernetes).

### The control plane

Four components make up the core of the control plane, and a cluster on a cloud
usually adds a fifth for the provider's API[^arch]:

- The **API server** is its front door. Every read and change goes through it,
  and you can run several copies.
- **etcd** is a consistent, replicated key-value store that holds all cluster
  data[^arch]. It stays consistent through
  [consensus](../distributed-coordination/consensus-and-raft.md), so it needs a
  majority of its members to accept changes.
- The **controller manager** runs the built-in controllers.
- The **scheduler** picks a node for each new pod.

Each node runs a **kubelet**, the agent that keeps the pods assigned to that
node running. It does so through a _container runtime_, which starts the
containers. It usually also runs **kube-proxy**, which maintains the network
rules behind Services[^arch].

A _controller_ is a loop. It watches one kind of object, compares the _desired
state_ in it with the current state, and acts to close the gap[^controller-op].
This is the **reconciliation loop**. A controller does not remember a script of
steps, so after a crash it reads the current state and carries on.

The parts of the control plane do not call each other. Each one writes to the
API server and watches it for work, so applying a file starts a chain of small
reactions.

```mermaid
sequenceDiagram
    accTitle: From an applied file to a running container
    accDescr: kubectl sends a Deployment to the API server, which stores it in etcd. Controllers create pods, the scheduler assigns a node, and the kubelet on that node starts the containers and reports status back.
    participant U as kubectl
    participant A as API server
    participant C as Controllers
    participant S as Scheduler
    participant K as Kubelet
    U->>A: apply
    A->>A: save in etcd
    A-->>U: accepted
    A-->>C: new Deployment
    C->>A: create pods
    A-->>S: pod, no node
    S->>A: assign node
    A-->>K: pod is yours
    K->>K: start containers
    K->>A: status
```

_Figure: "Accepted" means the wish is stored. The containers start later, after
several components have each done one step._

The answer to `apply` therefore proves very little. If no node has room, the
object is stored and its pods stay _Pending_. If the image name is wrong, the
pod reaches a node and fails there. Check the status of the rollout, not the
exit code of the command.

Try the loops on a toy cluster. It runs one action per step, while a real
cluster runs its loops at the same time.

```figure
name: kube-reconcile
alt:
  A toy cluster of three nodes with four pod slots each. You change the replica
  count or cut a node's power, then step the control loops until the pods match
  the file. With the control plane down, stepping does nothing.
replicas: 6
guide:
  - "**Each box** is a node with four slots. A slot stands for enough free
    requested CPU and memory for one pod."
  - "**A solid box with a thick left edge** is a running pod. **A dashed one** is
    starting, waiting for a node, or lost with its node."
  - "**powered on / no power** is the machine. **ready / not ready** is what the
    control plane believes, which lags behind."
  - "**step** runs one action of one loop, and the line at the bottom says which."
  - "Kill node B, step until nothing changes, then restore B. No running pod
    moves back to it."
  - "Tick **control plane down**, kill a node, and press step. Nothing replaces
    what you lost."
```

_Figure: A dead node is noticed, waited for, and only then replaced. A node that
returns after that comes back empty._

Follow p2 and p5, the two pods on node B. After the power cut they are gone, yet
the first step only marks B **not ready**, and both stay listed. The second step
evicts them. Then the controllers create p7 and p8, the scheduler sends them to
A and C, and the kubelets start them. Until that last step, four pods carry the
load. p7 and p8 are new pods with a home elsewhere, so restoring B brings
nothing back to it.

### Scheduling

The scheduler watches for pods with no node and picks one for each[^arch]. A
main input is the _resource request_, which is how much CPU and memory the pod
asks to have set aside[^resources].

A container can state two numbers for each resource[^resources]:

- A **request** is what the scheduler counts. The pod is placed only where the
  requests of all pods still fit the node.
- A **limit** is what the kubelet and the Linux kernel enforce while the
  container runs.

CPU is counted in cores, and `500m` means half of one core. Picture a node with
2.3 cores left to request. Three pods that request `600m` each fit, and a fourth
does not, even if the first three are doing nothing. Scheduling uses the
requests, so an idle node can be "full" on paper, and a busy node can be far
over its requests. If you set a limit and no request, the request is usually
copied from the limit[^resources].

#### Requests and limits at run time

CPU and memory behave differently when a container wants more, because CPU time
can be withheld and memory cannot be taken back.

A **CPU limit** is enforced by _throttling_: the kernel stops giving the
container CPU time[^resources]. Linux grants a quota in each _period_, 100 ms by
default. A group that has used its quota waits for the next period[^cfs]. A
limit of `500m` is therefore 50 ms of CPU in every 100 ms, shared by all threads
of the container. A container can be throttled while the node sits idle, and it
shows as slow requests rather than as errors.

A **CPU request** also matters at run time. It normally acts as a weight, so
when containers compete for a busy node, a larger request gets a larger
share[^resources].

A **memory limit** is enforced by an _out-of-memory (OOM) kill_. When a
container tries to allocate past its limit, the kernel typically ends one of its
processes[^resources]. The kubelet can then restart the container[^eviction],
which appears as `OOMKilled` in its status.

You can change the requests and limits of a running pod without recreating it,
which is called _in-place resize_ (stable since 1.35). A policy on each
container says whether the change needs a restart[^resources].

_Swap_, which moves memory pages to disk, is off for pods by default. A node can
be set to allow some pods a limited amount. These are pods that set requests or
limits, without making them all equal. As of Kubernetes 1.38, setting a swap
limit yourself is an early (alpha) feature[^swap].

#### When a node runs short

An OOM kill at the limit concerns one container. A node can also run short while
every container stays under its own limit, because requests can leave it
overcommitted on real usage. When free memory or disk crosses a threshold, the
kubelet **evicts** pods: it ends them to protect the node[^eviction]. On Linux
the default hard threshold for memory is less than 100 MiB available[^eviction].

For memory, it picks victims in this order[^eviction]:

1. Pods that use more than they requested, lower priority first. _Priority_ is a
   rank that you can give a pod.
2. Pods that stay within their requests, again by priority. They go last.

Between two pods of equal priority, one requests 640 MiB and uses 450, and the
other requests 100 MiB and uses 300. The second goes first, although it uses
less. So an honest memory request is your main protection. A pod with no
requests at all is always over them. A hard eviction gives no grace period, and
node-pressure eviction ignores your disruption budget[^eviction].

If memory runs out faster than the kubelet can react, the kernel's OOM killer
chooses. Kubernetes biases it toward containers in pods with no requests or
limits, and away from pods whose requests equal their limits[^eviction].

### Networking

Each pod gets its own IP address from a _network plugin_, and pods reach one
another across nodes[^arch]. Pod addresses change with every replacement, so
callers should not use them.

A **Service** is the stable name for a set of pods[^service].
[Service Discovery](../distributed-coordination/service-discovery.md#dns-as-a-registry)
explains how the name turns into the addresses of the pods that are
[ready](../operations/health-checks.md#liveness-readiness-and-startup).

Traffic from outside needs one more piece. **Ingress** is an object with HTTP
routing rules, and it does nothing until you install an _Ingress controller_
that reads it[^ingress]. The Ingress API is now frozen, and the project
recommends the **Gateway API** instead[^ingress].

The Gateway API splits the job by who owns it. A _GatewayClass_ names the
implementation, a _Gateway_ says where to listen, and _HTTPRoute_ and
_GRPCRoute_ objects say which requests go to which Service. It is an add-on with
no Ingress object, so moving means converting your existing objects once.
Traffic splitting and header matching are part of the API, where Ingress needed
controller-specific annotations[^gateway].

> [!WARNING]
> The project set March 2026 for the retirement of _Ingress NGINX_, a widely
> used controller, and that date has passed. A retired project releases no
> fixes, including security fixes, although existing installations keep
> working[^nginx]. Check which controller your cluster runs.

### State and storage

A container's own filesystem goes away with the container, so data that must
survive lives on a _volume_, storage attached to the pod.

A Deployment treats its pods as interchangeable, which is wrong for a database
member that owns particular data. A **StatefulSet** gives each pod a fixed
identity: a number from 0 to _N_ − 1, a stable network name, and its own stable
storage[^sts]. A replacement pod takes over the identity of the one it replaces.

The set also promises that at most one pod holds an identity at a time. That
promise has a price when a node is unreachable. Kubernetes cannot know whether
the old pod is still writing, so it does not delete it automatically[^sts]. A
person or a tool has to confirm that the machine is gone.

The node under database member 0 drops off the network. Omar, in a hurry, forces
the deletion without checking, and a new member 0 starts elsewhere. If only the
network failed, the old one may still be writing. Forcing the deletion while the
pod still runs can give two members one identity, and lose data[^sts]. This is
the problem that
[fencing](../distributed-coordination/leases-and-fencing.md#fencing-tokens)
addresses.

A StatefulSet provides identity and storage only. It knows nothing about
replication, [failover](../distributed-coordination/failover.md), or
[backups](../reliability/backups.md).

### Operators

That gap is what operators fill. A _custom resource_ is a new object type that
you add to the API. An **operator** is a controller for such a type, which
encodes what a human operator of that software would do[^controller-op]. For a
database, it can create the StatefulSet, take
[backups](../reliability/backups.md), and run version upgrades[^controller-op].
An operator has power over your data, so review its permissions and upgrades.

## What it is good at

- **Many services, released often, on shared machines.** The scheduler places
  pods by their requests, and releases follow one procedure.
- **Changing load.** The replica count can follow a metric, which is
  [autoscaling](../operations/autoscaling.md#what-to-scale-on).
- **One interface for software and providers.** Managed clusters run the control
  plane for you[^arch], and operators put operational knowledge behind the same
  API[^controller-op].

## Limits and failure modes

- **A lost control plane freezes the cluster.** With the API server down, you
  cannot start, stop, or update pods. Existing pods and Services normally keep
  working, unless they depend on the API[^debug]. Losing etcd's data stops the
  API server, while kubelets keep running the same pods[^debug]. Nothing
  replaces the pods of a failed node, and Service lists go stale. This is
  [static stability](../distributed-coordination/service-discovery.md#when-the-registry-fails)
  up to the first change that needs a decision.
- **Replacing the pods of a dead node takes minutes.** By default, the control
  plane waits 50 seconds for a silent node before it marks it unhealthy[^kcm].
  Its pods are evicted after five more minutes[^debug]. The other replicas must
  carry the load alone until the replacements are ready.
- **Running pods do not move back.** A repaired or added node gets only new
  pods, so a cluster can stay lopsided until the next release.
- **A cluster has a tested size.** Version 1.38 is designed for at most 110 pods
  per node, 5,000 nodes, 150,000 pods, and 300,000 containers, all at
  once[^large]. Past that, plan for more clusters.

## Operating it

### CPU limits

Whether to set CPU limits at all is debated. A limit makes a service behave the
same on an empty node and a full one, and it contains a runaway process. Without
one, a container can use idle CPU, while requests still protect its neighbors
under contention. Decide per workload, and watch the throttling counters.

### Disruption budgets

A _disruption_ is the loss of a pod. It is _involuntary_ when hardware or the
kernel fails, and _voluntary_ when someone chooses it, such as a node drain for
an upgrade[^disruptions]. To _drain_ a node is to evict its pods before you work
on it.

A **PodDisruptionBudget** says how many replicas must stay available, or how
many may be missing. A drain asks to evict each pod, and the request is refused
while it would break the budget[^disruptions]. Its reach is
limited[^disruptions]:

- It cannot prevent involuntary losses, although they count against it.
- Deleting a pod or a Deployment directly bypasses it.
- A rolling update is not held back by it, because the Deployment has its own
  settings for that.
- Pods that are already unhealthy can block a drain. The documentation
  recommends the `AlwaysAllow` unhealthy eviction policy for this reason.

### Secrets

A _Secret_ is an object for passwords, tokens, and keys. The name promises more
than the default delivers: etcd stores it unencrypted[^secrets]. The base64 text
in its file only obscures the value and can be reversed by anyone[^secrets].

Anyone who may create a pod in a namespace can also read any Secret there. So
turn on encryption at rest, grant access narrowly, or keep the values in an
external [secret store](../security/secrets-management.md)[^secrets].

### Upgrades and version skew

As of December 2026, the project maintains versions 1.38, 1.37, and 1.36, and
each minor version gets about a year of patches[^skew].

Components may differ only so much, which is called _version skew_[^skew]:

| Component                             | Compared with the API server                 |
| ------------------------------------- | -------------------------------------------- |
| Other API servers in the same cluster | Within one minor version of each other       |
| Controller manager and scheduler      | Never newer, at most one minor version older |
| Kubelet and kube-proxy                | Never newer, at most three older             |
| `kubectl`                             | One minor version either way                 |

Upgrade the API servers first, one minor version at a time, then the other
control plane parts, then the nodes[^skew]. Drain a node before you upgrade its
kubelet to a new minor version[^skew]. Read the release notes for every minor
version you cross, and check your files against them.

## Choosing it

**Reach for it when** most of these are true:

- Many services, from several teams, share a pool of machines.
- You need the same deployment model on more than one provider or on your own
  hardware.
- You run software that benefits from operators.
- Someone owns the cluster: upgrades, capacity, access, and the night it breaks.

**Look elsewhere when** one team runs a few services. Consider a platform that
runs the container you give it, or a serverless function platform for short
event-driven work. A few virtual machines can also sit behind a
[load balancer](../networking-and-security/load-balancing.md). A managed
database is simpler than a database you run yourself. A managed cluster removes
control plane work, but requests and budgets remain yours. These are judgments,
not measured thresholds.

## Worked example

**The situation.** You move an orders API onto a cluster. All of these are
givens of the exercise, not measurements of a real system:

- Three nodes. Each can give pods 3.8 cores and 14,000 MiB. Other workloads
  already request 1.5 cores and 6,000 MiB on each.
- The API needs 2.4 cores in total at peak. A pod needs at most 450 MiB.
- Some requests need 120 ms of CPU on one thread.
- You want six replicas, and one dead node must not leave the service short.

**Step 1: Set memory from the peak.** Request 640 MiB and set the limit to the
same value. The margin above 450 MiB covers error in the measurement. With the
two equal, a pod that stays under its limit also stays within its request, so it
is not first in line for eviction.

**Step 2: Check what a CPU limit would cost.** Assume that a request starts at
the top of a period and that nothing else runs in the container. With a `500m`
limit, the 120 ms request takes 220 ms, even on an idle node. With `250m` it
takes 420 ms (`scripts/experiments/kubernetes.ts`).

Threads make it worse, because they spend one shared quota. Four threads that
each need 50 ms use a 1,000m quota in 25 ms, then wait. They finish at 125 ms
instead of 50 ms. You decide to set no CPU limit for this API.

**Step 3: Size the CPU request for the bad day.** With one node lost, four of
the six pods remain for five minutes or more. Each then needs 2.4 ÷ 4 = 0.6
cores, so request `600m`.

**Step 4: Check the packing.** Each node has 3.8 − 1.5 = 2.3 cores free, so it
takes three such pods. Memory would take twelve, so CPU decides. Three nodes
give nine slots, and two nodes give six, so all six replicas fit again after a
failure. A request of `1000m` would give two slots per node, and a lost node
would leave two pods Pending.

**Step 5: Protect the replicas.** Ask the scheduler to spread the pods across
nodes. Make it a preference, because a hard rule can leave a replacement
Pending. Add a PodDisruptionBudget with `minAvailable: 5`, so that a drain
removes one pod, waits for its replacement to be ready, and only then removes
the next.

**Step 6: Walk through the failure again.** A node dies and takes two pods. Four
keep serving at 0.6 cores each, which their requests guarantee. About six
minutes after the failure, the two lost pods are evicted and their replacements
start.

**The result.** Six pods with a `600m` request survive one node loss with full
capacity. The cluster did not solve the five-minute gap or a database that
cannot keep up. It also has no free slot until the node returns, so an update
that must start a new pod first has to wait. A fourth node would fix that.

## In an interview

**Name it when** the design has many services that are released often and share
machines. For one service, say what simpler thing you would use and why.

**Say it in one breath:** "I declare the replicas and their resource requests,
and controllers keep the cluster matching that, so failed pods are replaced. I
size requests for the case of one node down, and I keep state in a managed store
unless I have a reason not to."

**Expect these follow-ups:**

- What happens between `apply` and a serving pod?
- A service is slow and the node is idle. What do you check? (CPU throttling.)
- The control plane is down. What still works?

## Self-check

<details>
<summary>One container is slow, another keeps restarting with <code>OOMKilled</code>. Which limit is involved in each?</summary>

Slowness with no errors points to the CPU limit, which throttles the container.
The restarts point to the memory limit, because the kernel cannot withhold
memory and kills a process instead.

</details>

<details>
<summary>The API server is down for an hour and a node fails during that hour. What happens?</summary>

Pods on the other nodes keep running. Nothing creates or places replacements,
and the lists behind Services are not updated. When the control plane returns,
its controllers read the current state and close the gap.

</details>

<details>
<summary>Your budget requires five of six replicas. Two pods are on a node that dies. Does the budget stop that?</summary>

No. The loss is involuntary, and a budget cannot prevent it. The lost pods do
count, so drains are refused until enough replacements are ready.

</details>

## Related

- [Health Checks](../operations/health-checks.md) — the probes and the shutdown
  sequence that make replacement safe.
- [Canary and Blue-Green Deployments](../operations/deployment-strategies.md) —
  how a rolling update behaves and what safer releases add.
- [Service Discovery](../distributed-coordination/service-discovery.md) — how a
  Service name turns into pod addresses.
- [Autoscaling and Capacity Planning](../operations/autoscaling.md) — choosing
  how many replicas and nodes to run.

## Sources

[^arch]:
    Kubernetes. "Cluster Architecture." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/architecture/> Accessed December 2026.

[^kcm]:
    Kubernetes. "kube-controller-manager." Command line reference.
    <https://kubernetes.io/docs/reference/command-line-tools-reference/kube-controller-manager/>
    Accessed December 2026.

[^swap]:
    Kubernetes. "Swap memory management." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/cluster-administration/swap-memory-management/>
    Accessed December 2026.

[^secrets]:
    Kubernetes. "Secrets." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/configuration/secret/> Accessed
    December 2026.

[^resources]:
    Kubernetes. "Resource Management for Pods and Containers." Kubernetes
    documentation.
    <https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/>
    Accessed December 2026.

[^cfs]:
    The Linux kernel documentation. "CFS Bandwidth Control."
    <https://docs.kernel.org/scheduler/sched-bwc.html> Accessed December 2026.

[^eviction]:
    Kubernetes. "Node-pressure Eviction." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/>
    Accessed December 2026.

[^disruptions]:
    Kubernetes. "Disruptions." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/workloads/pods/disruptions/> Accessed
    December 2026.

[^large]:
    Kubernetes. "Considerations for large clusters." Kubernetes documentation.
    <https://kubernetes.io/docs/setup/best-practices/cluster-large/> Accessed
    December 2026.

[^skew]:
    Kubernetes. "Version Skew Policy."
    <https://kubernetes.io/releases/version-skew-policy/> Accessed
    December 2026.

[^debug]:
    Kubernetes. "Troubleshooting Clusters." Kubernetes documentation.
    <https://kubernetes.io/docs/tasks/debug/debug-cluster/> Accessed
    December 2026.

[^controller-op]:
    Kubernetes. "Operator pattern." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/extend-kubernetes/operator/> Accessed
    December 2026.

[^sts]:
    Kubernetes. "Force Delete StatefulSet Pods." Kubernetes documentation.
    <https://kubernetes.io/docs/tasks/run-application/force-delete-stateful-set-pod/>
    Accessed December 2026.

[^service]:
    Kubernetes. "Service." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/services-networking/service/> Accessed
    December 2026.

[^ingress]:
    Kubernetes. "Ingress." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/services-networking/ingress/> Accessed
    December 2026.

[^nginx]:
    Kubernetes Steering and Security Response Committees. "Ingress NGINX:
    Statement from the Kubernetes Steering and Security Response Committees."
    Kubernetes Blog, 2026.
    <https://kubernetes.io/blog/2026/01/29/ingress-nginx-statement/>

[^gateway]:
    Kubernetes. "Gateway API." Kubernetes documentation.
    <https://kubernetes.io/docs/concepts/services-networking/gateway/> Accessed
    December 2026.
