---
title: Autoscaling and Capacity Planning
summary:
  Deciding how many instances a service needs, and changing that number as load
  changes, while new instances take time to start.
type: concept
status: reviewed
tags: [capacity-planning, availability, latency, performance]
last-verified: 2026-12-30
aliases: [autoscaling, auto scaling, capacity planning]
terms:
  Headroom: "#how-much-is-enough"
  Horizontal scaling: "#scaling-out-and-up"
  Vertical scaling: "#scaling-out-and-up"
  Target tracking: "#what-to-scale-on"
  Scale-up lag: "#the-delay-in-the-loop"
  Flapping (autoscaling): "#the-delay-in-the-loop"
requires:
  - ./slos-and-error-budgets.md
---

# Autoscaling and Capacity Planning

## TL;DR

- **Capacity planning** decides how much you need for the load you expect,
  including its peaks and failures. **Autoscaling** moves the number of
  instances inside that plan as load changes.
- Waiting time rises steeply as a server gets busy, so you keep **headroom**.
  How much depends on how many servers share the queue.
- An autoscaler is a feedback loop with a delay. It measures, decides, and then
  waits for new instances to start, and load keeps arriving meanwhile.
- Scale out fast and scale in slowly. For a peak you can predict, add capacity
  before it starts.
- Autoscaling adds only what you scale. Database connections, account quotas,
  and a lost zone need their own plan.

## Why it matters

An _instance_ is one running copy of a service, such as a virtual machine or a
container. Too few instances and requests wait or fail, which breaks your
[latency or availability objective](./slos-and-error-budgets.md#sli-slo-and-sla).
Too many and you pay for machines that sit idle.

Load rarely stays still, because it follows the day, the week, launches, and
news. A _fleet_ is all the instances of a service together. A fleet sized for
the quiet hours fails at the peak, and a fleet sized for the peak is mostly idle
at night. Autoscaling narrows that gap by changing the count for you.

It does not replace a plan. Google's site reliability book asks for a forecast
of natural growth and of events such as launches, plus regular load
tests[^sre-intro]. Somebody still has to choose the limits and the target.

## How it works

### How much is enough

Start with one instance and find the request rate at which it stops meeting the
objective. That rate comes from a [load test](#load-tests). The peak demand
divided by that rate is the smallest fleet that can work at all. For the
arithmetic of peaks, see
[Numbers to Know](../core-concepts/numbers-to-know.md#from-a-few-inputs-to-four-answers).

You should not run at that smallest size. **Headroom** is the capacity you keep
above current demand, and the reason starts with queues. _Utilization_ is the
share of time a server is busy. A request that arrives while the server is busy
has to wait.

Take the simplest queue that shows the effect. Requests arrive at random
moments, and _c_ identical servers share one first-in, first-out queue. The
_service time_, the time to serve one request, varies randomly around a mean _S_
(exponentially, in the terms of queueing theory). This is the M/M/_c_ queue, and
Erlang's C formula gives its mean wait[^erlang]. With one server, the formula
reduces to a short one, where _ρ_ is the utilization:

$$\text{mean wait} = S \cdot \frac{\rho}{1 - \rho}$$

At 50% busy the mean wait equals one service time. At 80% it is four, and at 90%
it is nine. If serving a request takes 100 ms, the wait is 400 ms at 80% busy
and 900 ms at 90%. The divisor is the idle share, so each step closer to 100%
costs more than the last. With more servers behind the same queue, a new request
is more likely to find one free.

```chart
type: line
title: Mean wait grows fast as servers get busy
subtitle: M/M/c queue. Wait in multiples of the mean service time
labels: ["50%", "60%", "70%", "80%", "90%", "95%"]
xLabel: Utilization (steps are not evenly spaced)
yLabel: Mean wait ÷ service time
series:
  - name: 1 server
    values: [1, 1.5, 2.33, 4, 9, 19]
  - name: 4 servers
    values: [0.09, 0.18, 0.36, 0.75, 1.97, 4.46]
  - name: 16 servers
    values: [0, 0.01, 0.03, 0.1, 0.37, 0.98]
source:
  Erlang's C formula (Sachidananda and Sivaraman, 2024), computed in `scripts/experiments/autoscaling.ts`.
```

_Figure: At 80% busy, one server makes requests wait four service times, and
sixteen servers sharing a queue make them wait a tenth of one._

So 80% is neither safe nor unsafe by itself. It can be comfortable for a large
pool with one shared queue, and painful for one worker. The model also leaves
out things that real services have:

- Each instance usually has its own queue. Suppose a
  [load balancer](../networking-and-security/load-balancing.md#the-algorithms)
  assigns requests at random to instances that serve one at a time. Each
  instance then behaves like the one-server case. A balancer that picks less
  busy instances moves you toward the shared queue.
- Traffic often arrives in bursts, and some requests take far longer than the
  mean. More variation than the model assumes generally means longer waits,
  because more requests pile up behind a burst or a slow request.
- The formula gives the _mean_ wait. Your objective is probably about a high
  [percentile](../reliability/tail-latency.md#percentiles-not-averages), such as
  the 99th, and that wait is longer.
- A server here handles one request at a time. A real instance often handles
  several at once, so its _c_ is nearer to its count of processor cores or
  worker threads than to one.

Headroom also carries the load while new instances start, or when some are lost.

### Scaling out and up

**Horizontal scaling** (scaling out) changes the number of instances. **Vertical
scaling** (scaling up) changes the size of each one, meaning its CPU and memory.

Horizontal scaling works when any instance can serve any request, so session
data and files must live somewhere shared. It adds capacity in steps of one
instance, and losing one instance loses only a small share. Stateful parts such
as databases cannot simply be copied, so they need
[replication](../core-concepts/replication.md) or
[sharding](../core-concepts/sharding.md).

Vertical scaling needs no change to the design, but it stops at the largest
machine you can get. Changing size may also restart the process. In
[Kubernetes](../core-technologies/kubernetes.md), a separately installed
Vertical Pod Autoscaler can evict a Pod (one running group of containers), so
that a new one starts with new sizes. Where the cluster supports it, it can
instead resize the Pod in place[^vpa].

### What to scale on

An autoscaler needs a signal. In **target tracking**, you pick a metric and a
value for it. The autoscaler then adds or removes instances to hold the metric
near that value. AWS compares it to a thermostat[^aws-tt]. Another common form
is _step scaling_, where you set alarm thresholds and how much capacity to add
or remove at each[^aws-step].

A usable signal must move in proportion to the instance count. If you double the
instances, the value per instance should roughly halve. For this reason AWS
warns against request latency. It can rise with load, but not necessarily in
proportion[^aws-tt].

| Signal                     | Works well when                                                    | Misleads when                                               |
| -------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------- |
| CPU utilization            | Computing is the bottleneck                                        | Requests mostly wait on a database, so CPU stays low        |
| Requests per instance      | Requests cost about the same                                       | A new feature or client makes each request heavier          |
| Requests in progress       | Request cost varies, or a dependency slows down                    | Adding instances only adds pressure on the slow dependency  |
| Queue backlog per instance | Workers consume from a [queue](../core-concepts/message-queues.md) | You use the total backlog, which more workers do not divide |

Researchers who built the AutoScale system found that request rate missed
changes in request size and server speed. They scaled on the number of requests
in the system instead. It needed a correction, because that number grows faster
than the load while servers are short[^autoscale].

Whatever you choose, also watch latency and errors. With a slow dependency, CPU
can stay low, so a CPU rule removes instances while users wait. Imagine nine
instances at their target of 60%. The database slows down, requests sit waiting
for it, and CPU falls to 20%. The rule sees three times too many instances and
cuts the fleet to three.

For queue workers, derive the target from the wait you accept. A given of this
example: each message takes 0.2 s, one worker handles one at a time, and a
message may wait 30 s. A backlog of 30 ÷ 0.2 = 150 messages per worker is then
the most you can allow.
[Little's law](../reliability/backpressure.md#queue-time-not-queue-length)
connects the same three quantities.

Kubernetes is a widely used system for running containers, and its Horizontal
Pod Autoscaler (HPA) is target tracking with a published rule[^hpa]:

$$\text{desired} = \left\lceil \text{current} \times \frac{\text{current value}}{\text{target value}} \right\rceil$$

The brackets mean "round up". With 10 Pods at 90% CPU and a target of 60%, it
asks for ⌈10 × 90 ÷ 60⌉ = 15. CPU utilization here is a share of the CPU that
each Pod _requests_ (the amount reserved for it), not of the whole machine. The
HPA checks every 15 seconds by default. Several details keep it from
overreacting[^hpa]:

- **Tolerance.** By default, nothing happens while the ratio is within 0.1 of
  1.0. The same 10 Pods at 65% CPU give 65 ÷ 60 = 1.08, so they stay 10. The
  setting that changes it for scaling out or in is stable since version 1.37.
- **Caution with new Pods.** It can set aside the CPU reading of a Pod that is
  still starting. When a scale-out is in question, it counts that Pod as using
  nothing.
- **Several metrics.** It computes a count for each and takes the largest.
- **Downscale stabilization.** It scales in only to the highest count that it
  computed during the last 300 seconds, by default.
- **Scale-up limit.** By default, each 15 seconds may add at most 4 Pods or 100%
  of the current Pods, whichever is more.

### The delay in the loop

**Scale-up lag** is the time from a rise in load until new capacity serves it.
It is a sum, and every part counts.

```mermaid
flowchart TD
    accTitle: The parts of scale-up lag
    accDescr: After load rises, the metric is collected, the autoscaler decides, a machine is found, the application starts, and it passes its readiness check before it takes traffic.
    L[Load rises] --> M[Metric is collected]
    M --> D[Autoscaler decides]
    D --> P[Machine is found<br/>or created]
    P --> S[Image loads and<br/>application starts]
    S --> R[Readiness check passes]
    R --> T[Instance takes traffic]
```

_Figure: The autoscaler's decision is one step of several, so a faster check
interval alone does not remove the lag._

A new instance counts only when it is
[ready](./health-checks.md#liveness-readiness-and-startup), and it may still be
slow because of a [cold start](../reliability/thundering-herd.md#cold-starts).
In a 2012 testbed, turning on an application server took 260 seconds. A policy
that reacted to the current request rate then missed the response-time goal on
all six traffic traces[^autoscale]. Your start time may be very different, so
measure it.

When load rises faster than instances start, the autoscaler cannot help in time.
Only three things can: capacity that is already running, capacity added before
the rise, or [refusing some work](../reliability/rate-limiting.md#load-shedding)
until the new instances arrive.

```figure
name: fleet-lag
alt:
  Demand and capacity over 45 minutes with a spike from 400 to 2,000 requests a
  second. A reactive autoscaler adds instances only after a start delay, leaving
  a shaded shortfall. A high enough minimum, or a schedule set early enough,
  removes the shortfall and costs more instance-hours.
guide:
  - "**The thin solid line** is demand. **The thick line** is what ready
    instances can serve, at 100 requests a second each."
  - "**The dashed line** is what you pay for: ready instances plus those still
    starting. Its area is the instance-hours."
  - "**A filled area** is demand above ready capacity. Those requests queue or
    fail."
  - "**Target** is the share of each instance's limit that the autoscaler aims to
    use."
  - "This is a simplified model: one signal (requests a second), checks every 15
    s, 10% tolerance, and scale-in after 5 minutes. It orders all missing
    instances at once, so a real scale-up limit can make it slower."
  - "Try a start time of 30 s, then 5 min. Then raise the target and watch cost
    fall. Last, add the schedule with a 5 min start: minute 6 is too late for a
    spike at minute 10."
```

_Figure: A lower target cannot cover a sudden spike that is five times the base
load. Capacity that exists before the spike can._

The figure opens with 7 ready instances, which can serve 700 requests a second.
At minute 10 demand climbs to 2,000. The dashed line jumps within a minute,
because the autoscaler notices quickly and you start paying. The thick line
stays at 700 for about three minutes more, so 1,300 requests a second have
nowhere to go.

Set the target to 50% and the fleet starts with 8 instances, which changes
little. Set the rise to 8 minutes instead, and most of the filled area
disappears, because the loop can now almost keep up.

**Flapping** is the opposite fault: the count swings up and down because the
loop reacts to noise or to its own recent changes. Demand dips for a minute, the
loop removes five instances, and demand returns. The five must now start again,
and the lag is back. With a 300-second stabilization window, that dip removes
nothing. Tolerances and stabilization windows damp flapping[^hpa]. AWS also
blocks scale-in while new instances are still warming up[^aws-tt].

### Scaling before the load arrives

**Scheduled scaling** changes capacity at set times, for load that follows a
calendar[^aws-sched]. It fits a sale at noon or the start of a working day. Its
weakness is that it knows only what you told it.

**Predictive scaling** forecasts load from history, and the products differ. As
of December 2026, Amazon EC2 Auto Scaling analyzes up to the past 14 days and
forecasts the next 48 hours. It needs at least 24 hours of data. Its forecast
only adds capacity, so a reactive policy still has to remove it[^aws-pred].
Google Compute Engine forecasts daily and weekly patterns from CPU utilization
only, and it needs 3 days of history[^gce-pred]. A forecast cannot learn a
surprise, so keep the reactive loop as well.

### Scaling in safely

Removing capacity is riskier than it looks. An instance that you remove may be
holding work, and you may need it again a minute later.

- **Drain first.** Stop new requests, finish the current ones, then exit. See
  [graceful shutdown](./health-checks.md#graceful-shutdown). Queue workers must
  also return or finish the message in hand.
- **Wait before removing.** In the AutoScale testbed, one policy waited 120
  seconds before it turned an idle server off, and packed requests onto few
  servers. It met the response-time goal far better than reactive and simple
  predictive policies[^autoscale].
- **Keep a floor.** Set a minimum that survives a sudden rise and the loss of
  instances.
- **Distrust a sudden quiet.** Traffic also drops when something upstream
  breaks. If you scale in during that outage, the returning traffic meets a
  small fleet.

### Scaling to zero

With a minimum of zero, an idle service costs no instances. The price is that
the first piece of work waits for a whole start. It also raises a question: with
nothing running, what measures the demand?

In Kubernetes 1.37, scale to zero is a beta feature that is on by default. It
works only with a metric that exists without Pods, such as a queue length. CPU
cannot be used, because there is nothing to measure[^k8s-zero]. Services do not
hold requests while no Pod is ready, so HTTP traffic needs a separate buffer in
front[^k8s-zero]. It therefore fits queue consumers and batch jobs most easily.

### What does not scale with you

Adding instances multiplies their demands on everything that does not grow.

- **Database connections.** Each instance usually keeps its own pool, so
  connections grow with the fleet. PostgreSQL typically allows 100 by
  default[^pg], so 20 instances with a pool of 10 would already ask for 200. Use
  smaller pools or a shared connection pooler, and check the sum at the maximum
  fleet size.
- **Account quotas.** Cloud accounts have limits. Amazon EC2, for example, caps
  the number of virtual CPUs in each Region for On-Demand instances (the
  pay-as-you-go kind), and you can request more[^quota]. Ask before the peak.
- **Rollouts.** A [rolling update](./deployment-strategies.md#on-kubernetes) can
  run extra instances, so leave room for them in connections and quotas.
- **Your own maximum.** The autoscaler stops at the maximum you set. Alert when
  you are close to it.

### Losing a zone

A _zone_ (availability zone) is an isolated part of a cloud region, with its own
power and network. If you run evenly in three zones and one fails, the other two
carry everything, which is 1.5 times their normal load.

AWS describes building for this in advance, as a case of
[static stability](../distributed-coordination/service-discovery.md#when-the-registry-fails).
Enough instances already run, so recovery does not depend on launching new ones.
With three zones it provisions 50% extra, so each zone runs at about 66% of its
load-tested level[^static]. If the peak needs 20 instances, you run 30, with 10
in each zone. Lose a zone and exactly 20 are left. With two zones the extra
would be 100%. Scaling after the failure is weaker, because launching depends on
more systems at a bad moment[^static]. For losing a whole region, see
[Multi-Region Architecture](../reliability/multi-region.md).

### Load tests

A plan rests on the measured limit of one instance. Google's book advises
testing components until they break, which also shows whether they then refuse
extra work or collapse[^sre-cascade]. Use realistic requests, data, and caches,
and watch which dependency hits its limit first. Then apply a sharp rise and
time the lag.

## Trade-offs

| Approach             | Good at                        | Costs                                   | Breaks when                            |
| -------------------- | ------------------------------ | --------------------------------------- | -------------------------------------- |
| Fixed fleet at peak  | No lag, simple to reason about | Idle machines most of the time          | Demand passes the planned peak         |
| Reactive autoscaling | Unplanned, gradual changes     | Headroom for the lag, and tuning        | Load rises faster than instances start |
| Scheduled scaling    | Known events                   | Somebody keeps the calendar true        | The event moves or is bigger           |
| Predictive scaling   | Repeating daily or weekly load | Needs history, and can forecast wrongly | The pattern changes                    |
| Scale to zero        | Rare, patient work             | A full start on the first request       | A caller cannot wait                   |

Two questions choose between the first three. Can load rise faster than an
instance starts? If not, a reactive loop with headroom is enough. If it can, do
you know when? Schedule the rises that you know, and pay for a higher minimum
against the ones you do not.

The approaches combine. A common arrangement is a safe minimum, a reactive loop,
a schedule for known events, and load shedding as the last defense.

Cost is mostly the area under your paid capacity. A higher target shrinks it and
also shrinks headroom, so the saving is paid for in waiting time and risk.
Choose the target from your latency objective and measured lag, and not from a
habit.

## Worked example

**The situation.** A ticket shop takes 400 requests a second on a normal day. A
sale opens at a known time, and demand jumps to 2,000 within 30 seconds. A load
test shows that one instance holds the latency objective up to 100 requests a
second. A new instance takes 3 minutes to serve. The service runs in three
zones, and its database allows 500 connections. All of these are givens of the
exercise.

**Step 1 — Size the peak.** At the load-tested limit, the peak needs 2,000 ÷
100 = 20 instances. With a target of 60%, it needs ⌈2,000 ÷ 60⌉ = 34. Three
equal zones round that to 36, which is 12 in each.

**Step 2 — Lose a zone.** 24 instances remain. They can serve 2,400 requests a
second, so each runs at 83% of its limit. The sale survives, with less headroom.
The plain three-zone rule would ask for 1.5 × 20 = 30[^static], and 36 leaves
more room for waits.

**Step 3 — Check the delay.** The script runs the figure's model for 45 minutes.
The reactive autoscaler starts from 7 instances and orders more when the spike
arrives. They are ready 3 minutes later.

| Plan                        | Requests over capacity | Instance-hours |
| --------------------------- | ---------------------- | -------------- |
| Reactive only               | 241,500                | 15.2           |
| Reactive, target 50%        | 222,000                | 17.8           |
| Minimum 36 for the whole 45 | 0                      | 27.0           |
| Schedule 36 four min before | 0                      | 18.0           |

A lower target barely helps, because 7 or 8 instances are far from enough for a
jump of five times. The schedule removes the shortfall for about a fifth more
than the reactive run, and two thirds of the cost of the high minimum.

**Step 4 — Check what does not scale.** With a pool of 20 connections per
instance, 36 instances ask for 720, which is above 500. With a pool of 10 they
ask for 360, which leaves room for a rollout and for operators. Test that 10
connections are enough for 100 requests a second. With 4 virtual CPUs per
instance, the fleet also needs 144 of them in the account quota.

**The result.** Keep the reactive loop with a minimum of 7 or more and a maximum
above 36. Schedule 36 instances four minutes before each sale. Keep load
shedding ready for a sale that is bigger than planned. If sales started without
notice, you would have to pay for a high minimum, or make instances start much
faster.

## In an interview

**Bring it up when** you finish the load estimate, or when the interviewer asks
what happens at peak or during a spike.

**Say it in one breath:** "I'll size from the load-tested limit of one instance,
with headroom for queueing, start-up time, and a lost zone. I'll autoscale on
requests in progress and schedule known peaks. If a spike beats the lag, I'll
shed load."

**Then name the cost you are accepting.** Headroom is money spent on idle
capacity, and less of it means longer waits or failures during a rise.

**Expect these follow-ups:**

- Why not run at 90% CPU? (Waiting time, start-up lag, and failure headroom.)
- Traffic jumps ten times in a minute. What happens? (The loop lags, so name
  what is already running and what you refuse.)
- You added instances and it got slower. Why? (A shared dependency is the
  limit.)

## Self-check

<details>
<summary>One worker is 90% busy. In the simple queue, how long does a request wait on average?</summary>

Nine service times, because the wait is _S_ × 0.9 ÷ 0.1. The same utilization on
16 servers with one shared queue gives about 0.37 of a service time.

</details>

<details>
<summary>An HPA has 8 Pods, a target of 50% CPU, and measures 70%. All Pods are ready. What does it ask for?</summary>

The ratio is 1.4, which is outside the tolerance, so it asks for ⌈8 × 1.4⌉ =
⌈11.2⌉ = 12 Pods.

</details>

<details>
<summary>You run in three zones and want to survive the loss of one without launching anything. How much extra capacity do you need?</summary>

Half again above what the peak needs, so that the two remaining zones can carry
all of it. With two zones you would need double.

</details>

## Related

- [SLOs and Error Budgets](./slos-and-error-budgets.md) — the objective that
  decides how much headroom is enough.
- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md) — how to
  refuse work while new capacity starts.
- [Thundering Herd](../reliability/thundering-herd.md) — why a new or restarted
  instance is weakest when it gets traffic.
- [Health Checks](./health-checks.md) — when a new instance counts, and how an
  old one drains.
- [Load Balancing](../networking-and-security/load-balancing.md) — spreading
  requests so that added instances get work.

## Sources

[^sre-intro]:
    Treynor Sloss, B. "Introduction." In Site Reliability Engineering, Google,
    O'Reilly, 2016. <https://sre.google/sre-book/introduction/>

[^erlang]:
    Sachidananda, V., Sivaraman, A. "Erlang: Application-Aware Autoscaling for
    Cloud Microservices." EuroSys 2024, appendix 8.1.
    <https://anirudhsk.github.io/papers/erlang_eurosys.pdf>

[^vpa]:
    Kubernetes. "Vertical Pod Autoscaling." Accessed December 2026.
    <https://kubernetes.io/docs/concepts/workloads/autoscaling/vertical-pod-autoscale/>

[^aws-tt]:
    Amazon Web Services. "Target tracking scaling policies for Amazon EC2 Auto
    Scaling." Accessed December 2026.
    <https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-scaling-target-tracking.html>

[^autoscale]:
    Gandhi, A., Harchol-Balter, M., Raghunathan, R., Kozuch, M. "AutoScale:
    Dynamic, Robust Capacity Management for Multi-Tier Data Centers." ACM
    Transactions on Computer Systems, 2012.
    <https://www.cs.cmu.edu/~harchol/Papers/tocs12.pdf>

[^hpa]:
    Kubernetes. "Horizontal Pod Autoscaling." Accessed December 2026.
    <https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/>

[^aws-step]:
    Amazon Web Services. "Step and simple scaling policies for Amazon EC2 Auto
    Scaling." Accessed December 2026.
    <https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-scaling-simple-step.html>

[^aws-sched]:
    Amazon Web Services. "Scheduled scaling for Amazon EC2 Auto Scaling."
    Accessed December 2026.
    <https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-scheduled-scaling.html>

[^aws-pred]:
    Amazon Web Services. "How predictive scaling works." Accessed December 2026.
    <https://docs.aws.amazon.com/autoscaling/ec2/userguide/predictive-scaling-policy-overview.html>

[^gce-pred]:
    Google Cloud. "Scaling based on predictions." Compute Engine documentation.
    Accessed December 2026.
    <https://docs.cloud.google.com/compute/docs/autoscaler/predictive-autoscaling>

[^k8s-zero]:
    Würbach, J. "Kubernetes v1.37: Scale Workloads to Zero with
    HorizontalPodAutoscaler." Kubernetes blog, 2026.
    <https://kubernetes.io/blog/2026/09/02/kubernetes-v1-37-hpa-scale-to-zero-beta/>

[^pg]:
    PostgreSQL Global Development Group. "Connections and Authentication."
    PostgreSQL documentation. Accessed December 2026.
    <https://www.postgresql.org/docs/current/runtime-config-connection.html>

[^quota]:
    Amazon Web Services. "Amazon EC2 instance type quotas." Accessed
    December 2026.
    <https://docs.aws.amazon.com/ec2/latest/instancetypes/ec2-instance-quotas.html>

[^static]:
    Weiss, B., Furr, M. "Static stability using Availability Zones." Amazon
    Builders' Library, 2019.
    <https://builder.aws.com/content/3K9SiqiJ369TGkkGzqPM95BuYWI/static-stability-using-availability-zones>

[^sre-cascade]:
    Ulrich, M. "Addressing Cascading Failures." In Site Reliability Engineering,
    Google, O'Reilly, 2016.
    <https://sre.google/sre-book/addressing-cascading-failures/>
