---
title: Canary and Blue-Green Deployments
summary:
  How a new version replaces the old one in service — rolling, blue-green, or
  canary — and how each decides who sees a bad release and how fast it is
  undone.
type: concept
status: draft
tags: [deployment, availability, fault-tolerance, kubernetes, aws]
last-verified: 2026-11-19
aliases:
  [deployment strategy, deployment strategies, canary deployment, blue/green]
terms:
  Rolling update: "#recreate-and-rolling-update"
  Blue-green deployment: "#blue-green"
  Canary release: "#canary-releases"
  Progressive delivery: "#canary-releases"
  Feature flag: "#feature-flags"
  Bake time: "#what-makes-a-canary-meaningful"
  maxSurge: "#on-kubernetes"
  maxUnavailable: "#on-kubernetes"
requires:
  - ../networking-and-security/load-balancing.md
---

# Canary and Blue-Green Deployments

## TL;DR

- A _deployment strategy_ decides how a new version replaces the old one under
  traffic: how many requests a bad release reaches, and how fast it comes out.
- **Rolling update:** replace instances in batches. Little extra capacity, but
  everyone is exposed in the end, and rollback is another rollout.
- **Blue-green:** a second full environment, one switch of all traffic, one
  switch back to roll back. Instant rollback at twice the capacity.
- **Canary:** a small share of traffic to the new version, compared with a
  baseline, widened in steps, rolled back automatically on a regression — given
  enough traffic, the right metrics, and enough bake time.
- Two versions share the data in every strategy: schema changes ship first.

## Why it matters

Google's SRE teams found that roughly 70% of outages are due to changes in a
live system, and answer with progressive rollouts, fast detection, and safe
rollback[^sre-book]. A deployment is the change a team makes most often.

The SRE Workbook gives the arithmetic: a release that fails 20% of requests
fails 20% of all traffic when deployed everywhere, but 1% when deployed to a 5%
canary — the damage is proportional to the traffic exposed[^sre-canary]. So a
strategy is judged on three numbers: requests that see a bad release before it
is caught, the time to undo it, and the extra capacity the safety costs.

## How it works

### Recreate and rolling update

_Recreate_ stops every old instance before starting new ones. Kubernetes's
`Recreate` kills all existing Pods first[^k8s-deploy]: a brief outage, but only
one version ever runs — the choice when versions cannot coexist, for example
over an incompatible schema[^k8s-workloads].

A _rolling update_ replaces instances in batches, so old and new serve together
throughout; it is the default for Kubernetes Deployments[^k8s-workloads]. It
needs only a small surge of extra instances, but exposure grows batch by batch
until it reaches everyone, and rollback is a rollout of the old version
(`kubectl rollout undo`)[^k8s-deploy]. It judges nothing: it moves on whenever
new instances report ready, and
[readiness](./health-checks.md#liveness-readiness-and-startup) means an instance
can take traffic, not that it answers correctly.

### Blue-green

_Blue-green deployment_ keeps two production environments, as identical as
possible. Blue is live; the new release goes to green and is tested there; then
the router sends every request to green. To roll back, switch the router
back[^fowler-bg]. The cutover needs no downtime, but it takes twice the
resources, and everyone meets the new version at once — a before-and-after
comparison, not a side-by-side one[^sre-canary]. Switching back also leaves the
transactions green handled while it was live to be dealt with[^fowler-bg].

### Canary releases

The SRE Workbook defines _canarying_ as a partial and time-limited deployment of
a change together with its evaluation: the canary runs the change, the control
runs the rest, and the evaluation decides whether the rollout
continues[^sre-canary]. A _canary release_ runs that loop in stages — a small
first stage that watches the clearest signals, such as crashes and failed
requests, then larger ones as each stage passes[^sre-canary]. Without the
evaluation, a canary is only a slow rollout.

When software makes each decision — widen on a pass, set the canary's weight to
zero on a regression — the practice is called _progressive delivery_: the SRE
book's progressive rollout, detection, and rollback, automated[^sre-book].

### Feature flags

A _feature flag_ separates launching a feature from releasing a binary: code
ships dark, configuration turns features on one at a time, and a misbehaving one
is switched off without a new release[^sre-canary]. Flags complement a strategy
rather than replace it — they guard only the code behind them.

### What makes a canary meaningful

**Enough traffic.** A handful of queries gives no signal; the higher the request
rate and the more uniform the requests, the sooner the sample is
representative[^sre-canary]. Spinnaker asks for at least 50 data points per
metric and suggests starting from three hours of analysis[^spinnaker].
Performance defects often show only under heavy load, so an off-peak canary can
miss them[^sre-canary].

**A baseline, not the fleet.** A service-wide dashboard averages the canary
away; break every metric down by population[^sre-canary]. Better, compare with a
_baseline_: fresh instances of the current version, deployed at the same time
and size and given the same traffic, so cache warm-up and heap growth touch both
sides equally[^spinnaker].

**Metrics that mean a user problem.** HTTP status and latency map most directly
to what users feel; CPU is noisy and erodes trust in the process; 4xx codes can
be excluded, since users cause many of them; keep to a dozen metrics at
most[^sre-canary]. Spinnaker recommends
[latency, errors, and saturation](./observability.md#red-use-and-the-golden-signals)[^spinnaker].
Judge latency at a high percentile; a mean hides a slow tail.

**Bake time.** _Bake time_ is how long each step holds before it widens. It must
fit the release cadence, and be at least as long as the interval of every metric
judged — an hourly metric cannot evaluate a 30-minute canary[^sre-canary].

```figure
name: rollout-exposure
alt:
  Ten instances over ten steps of a rollout, with each one's version, the
  traffic share and error rate per step, and the requests a bug failed.
guide:
  - "**Each column** is one step of 60,000 requests, t0 to t9."
  - "**Solid squares** serve the old version, **thick hollow squares** the new,
    **thin outlines** take no traffic. The right-hand stack is the extra
    instances: surge, green environment, or canary."
  - "**The middle meter** is the percent of traffic to the new version, **the
    bottom one** the error rate users see. A **dashed line** marks a rollback."
  - "Turn on the bug and compare strategies; then set the canary's rollback to
    none."
```

_Figure: With automatic rollback, a canary limits a bad release to a sliver of
traffic; blue-green undoes it at once at twice the fleet; a rolling update
exposes everyone._

### Two versions at once

Old and new code run together, and even blue-green shares the database:

- **Schemas** change on their own, before the code that needs them, by
  [expand and contract](../core-concepts/data-modeling.md#schema-evolution):
  make the schema support both versions, deploy and check it as a rollback
  point, deploy the application, remove the old support later[^fowler-bg].
- **Contracts** must be
  [compatible both ways](../core-concepts/api-design.md#changing-the-contract).
- **Long-lived connections** stay on the backend a balancer pinned them to
  ([connections versus requests](../networking-and-security/load-balancing.md#connections-versus-requests))
  until they close; a weight change moves only new ones.
- **Stateful workloads** are on their own: canarying a StatefulSet needs your
  own mechanism, outside the scope of core Kubernetes[^k8s-workloads].

### On Kubernetes

A Deployment's `RollingUpdate` strategy is paced by `maxSurge` — Pods allowed
above the desired count, default 25% rounded up — and `maxUnavailable` — Pods
allowed to be unavailable, default 25% rounded down; they cannot both be
zero[^k8s-deploy]. With 10 replicas: up to 13 Pods, at least 8 available. A new
Pod counts once ready for `minReadySeconds`[^k8s-deploy]; `readinessGates` let a
controller outside it add conditions to meet[^k8s-pod]. A stalled rollout is
only reported (`ProgressDeadlineExceeded`, after 600 seconds by default);
rolling back is left to a higher-level tool[^k8s-deploy].

**Blue-green** follows from how a Service finds Pods — by label[^k8s-workloads]:
run Deployments labeled `version: blue` and `version: green`, and switch the
Service's selector. **A canary by replica ratio** runs stable and canary
Deployments behind one Service through a shared label, and replica counts set
the split[^k8s-workloads] — so with 10 replicas the smallest step is one Pod,
10%[^argo-canary]. Finer splits need **weighted routing**: a Gateway API
`HTTPRoute` lists `backendRefs` whose weights split traffic in proportion, and
rolling back is a weight change[^gateway-split].

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: checkout
spec:
  rules:
    - backendRefs:
        - name: checkout-v1
          port: 8080
          weight: 95
        - name: checkout-v2
          port: 8080
          weight: 5
```

A **progressive delivery controller** automates the loop. An Argo Rollouts
`Rollout` lists canary `steps` that alternate `setWeight` (the percent to the
canary) and `pause` (for a duration, or until promoted), with a background
analysis that aborts the rollout when it fails[^argo-canary].

### On AWS

AWS CodeDeploy shifts ECS and Lambda traffic by a deployment configuration.
`ECSCanary10Percent5Minutes` shifts 10%, then the rest five minutes later;
`LambdaLinear10PercentEvery1Minute` shifts 10% a minute; `ECSAllAtOnce` is the
only predefined choice behind a Network Load Balancer[^codedeploy-configs]. An
Application Load Balancer splits a rule's traffic over **weighted target
groups**, weighted 0 to 999 — a blue group and a green one[^alb-actions]. For
Lambda, AWS SAM wires CodeDeploy in, which rolls back when a CloudWatch alarm
fires or a pre- or post-traffic test fails[^sam-gradual].

```yaml
CheckoutFunction:
  Type: AWS::Serverless::Function
  Properties:
    Handler: index.handler
    Runtime: nodejs20.x
    CodeUri: s3://bucket/code.zip
    AutoPublishAlias: live
    DeploymentPreference:
      Type: Canary10Percent5Minutes
      Alarms:
        - !Ref CheckoutErrorsAlarm
```

## Trade-offs

| Strategy       | Extra capacity          | Exposed to a bad release       | Rollback               |
| -------------- | ----------------------- | ------------------------------ | ---------------------- |
| Recreate       | None                    | Everyone, after an outage      | Redeploy, another gap  |
| Rolling update | A surge (`maxSurge`)    | Everyone, batch by batch       | Another rolling update |
| Blue-green     | A second full fleet     | Everyone, at the switch        | Switch back            |
| Canary         | The canary and baseline | The canary's share, until seen | Weight to zero         |
| Feature flag   | None                    | The users the flag selects     | Flag off               |

Kubernetes lists rolling updates as best for most workloads and canaries for
high-risk changes[^k8s-workloads]. Blue-green's two environments can also run a
canary by splitting traffic instead of switching it[^sre-canary]. At a few
requests a second a canary waits long for a signal; there, prefer blue-green.

## Failure modes

- **Too small or too short.** The canary sees too few requests to tell a
  doubling of errors from noise, or the bug shows only at peak. The
  [worked example](#worked-example) sizes one.
- **Compared with the whole service.** 20% failures on 5% of traffic is a 1%
  rise on the dashboard[^sre-canary]. Compare canary with baseline.
- **A schema the old version cannot read.** Rolling back then breaks the service
  instead of saving it.
- **A rollback that cannot undo data.** Switching back restores code; the
  transactions the new version handled still need dealing with[^fowler-bg].
- **Blue-green's idle half.** It costs a full fleet, and an idle environment not
  kept current is no longer a trustworthy rollback target.
- **Sticky clients.** An ALB with target group stickiness sends a request with
  an `AWSALBTG` cookie to the group the cookie names[^alb-actions], so a
  rollback by weights alone can leave those clients on the bad version. Nor does
  an ALB fail over from an unhealthy weighted group[^alb-actions].

## In practice

- **Google** stages canaries and budgets their risk against the
  [error budget](./slos-and-error-budgets.md#the-error-budget)[^sre-canary].
- **Spinnaker's** automated canary analysis scores canary against baseline and
  suggests starting thresholds of 75 (marginal) and 95 (pass)[^spinnaker].

## Worked example

**The situation.** As givens of the exercise: a checkout API runs on 10
instances at 100 requests per second and fails 0.5% of them. The next release
adds a `currency` column the new code reads. A bad release must be caught in its
first step and held to a few hundred failed requests.

**Step 1 — Compare the strategies.** Model ten-minute steps of 60,000 requests
and a bad release that fails 4% — the figure's model, computed by
`scripts/experiments/deployment-strategies.mjs`.

```chart
type: bar
title: Requests that failed because of a 4% bug
subtitle: 10 instances, ten steps of 60,000 requests, baseline 0.5%
labels:
  - "Rolling update"
  - "Blue-green, no rollback"
  - "Blue-green, automatic rollback"
  - "Canary, no rollback"
  - "Canary, automatic rollback"
series:
  - name: Failed requests
    values: [14700, 16800, 2100, 9660, 105]
source: Model, `scripts/experiments/deployment-strategies.mjs`.
```

_Figure: The analysis, not the split, is what protects users._

Blue-green with rollback loses 2,100 at a peak of 20 instances; the canary 105
at a peak of 11 — if it can see the bug.

**Step 2 — Size the canary.** At 5% the canary takes 5 requests per second, and
so does its baseline, one fresh old-version instance. A one-sided test for two
proportions (α 0.01, power 0.9) needs 466 requests a side to separate 4% from
0.5%: 94 seconds. Separating 1% from 0.5% needs 7,750 a side: 1,550 seconds at
5%, 310 at 25%. A ten-minute first step would miss the doubling, so bake 5% for
30 minutes, then 25% and 50% for 10 each — with the analysis running every few
minutes, so a gross bug still ends the canary inside ten minutes.

**Step 3 — Build it.** Ten replicas cannot make 5%, so split by weight: an
`HTTPRoute` at 90/5/5 over stable, baseline, and canary, driven by an Argo
Rollouts canary whose analysis compares 5xx rate and p99 latency with the
baseline. On Lambda, `Canary10Percent5Minutes` gives the canary 3,000 requests
(10 per second for 300 seconds): enough for the 4% bug, not for the doubling,
which needs 775 seconds at 10% — `Canary10Percent15Minutes` covers it. Its
alarms are thresholds you set, not a comparison with a baseline.

**Step 4 — Ship the schema first.** Add `currency` as a nullable column in its
own deploy. The old code ignores it, so the canary can roll back at any step;
the column becomes required only after the release settles.

**Step 5 — Name what the canary did not solve.** Payments it wrote wrongly stay
wrong after the rollback and need a repair job, and clients on long-lived
connections stay on whichever version they reached until they reconnect.

**The result.** A 5% canary baked 30 minutes against a baseline holds a gross
bug to about a hundred failed requests and catches a doubling before widening,
for two extra instances — but cannot undo what the bad version wrote.

## In an interview

**Bring it up when** the question turns to running the design: how changes ship,
how a bad release is caught, how a schema migrates under live traffic.

**Say it in one breath:** "I'd release behind a canary: 5% of traffic to the new
version beside a baseline of the old one, compare error rate and p99 latency
long enough to get a signal, then widen to 25, 50, and 100%, rolling back
automatically on a regression — with schema changes shipped separately, expand
then contract."

**Then name the cost you are accepting:** two versions run at once, the canary
needs traffic and trustworthy metrics, and releases take longer.

**Expect these follow-ups:**

- The service gets two requests a second. Does a canary still work?
- The new version already wrote data. How do you roll back?
- What happens to WebSocket clients during the switch?

## Self-check

<details>
<summary>A 10% canary fails 30% of its requests. What does the service-wide error graph show, and why is it the wrong graph?</summary>

About 3 points above normal: the canary's failures diluted by the 90% of traffic
on the old version, small enough to pass for noise. Broken down by population,
30% against the baseline's normal rate is unmistakable.

</details>

<details>
<summary>Why compare the canary with a fresh baseline rather than the instances already serving?</summary>

Long-running instances differ from new ones in ways the release did not cause —
warm caches, grown heaps. A baseline of the old version deployed at the same
time, size, and traffic leaves the version as the only difference.

</details>

<details>
<summary>A Deployment has 8 replicas and the default rolling update. How many Pods can exist, and how many must stay available?</summary>

`maxSurge` is 25% of 8 = 2, rounded up: at most 10 Pods. `maxUnavailable` is 25%
of 8 = 2, rounded down: at least 6 available.

</details>

<details>
<summary>Blue-green rolls back in one switch. What does the switch not roll back?</summary>

Data green wrote while live, a schema change it needed, and clients held on
green by a sticky session or a long-lived connection.

</details>

## Related

- [Health Checks](./health-checks.md) — readiness gates every rollout step.
- [SLOs and Error Budgets](./slos-and-error-budgets.md) — what a release spends.
- [Observability](./observability.md) — the metrics a canary is judged by.
- [Load Balancing](../networking-and-security/load-balancing.md) — the split.
- [Data Modeling](../core-concepts/data-modeling.md#schema-evolution) — the
  schema half of a safe rollout.
- [API Gateway](../core-technologies/api-gateway.md) — an edge for the split.
- [Failover](../distributed-coordination/failover.md) — the standby switch
  blue-green rehearses.

## Sources

[^sre-book]:
    Treynor Sloss, B. "Introduction." _Site Reliability Engineering_, 2016.
    <https://sre.google/sre-book/introduction/>

[^sre-canary]:
    Warner, Davidovič, et al. "Canarying Releases." _The SRE Workbook_, 2018.
    <https://sre.google/workbook/canarying-releases/>

[^fowler-bg]:
    Fowler, M. "BlueGreenDeployment." martinfowler.com, 2010.
    <https://martinfowler.com/bliki/BlueGreenDeployment.html>

[^spinnaker]:
    Spinnaker. "Best practices for configuring canary." Spinnaker docs, 2026.
    <https://spinnaker.io/docs/guides/user/canary/best-practices/>

[^k8s-deploy]:
    The Kubernetes Authors. "Deployments." Kubernetes documentation, 2026.
    <https://kubernetes.io/docs/concepts/workloads/controllers/deployment/>

[^k8s-workloads]:
    The Kubernetes Authors. "Workload Management." Kubernetes docs, 2026.
    <https://kubernetes.io/docs/concepts/workloads/management/>

[^k8s-pod]:
    The Kubernetes Authors. "Pod Lifecycle." Kubernetes documentation, 2026.
    <https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/>

[^gateway-split]:
    Kubernetes Gateway API. "HTTP traffic splitting." Gateway API docs, 2026.
    <https://gateway-api.sigs.k8s.io/guides/traffic-splitting/>

[^argo-canary]:
    Argo Project. "Canary Deployment Strategy." Argo Rollouts docs, 2026.
    <https://argo-rollouts.readthedocs.io/en/stable/features/canary/>

[^codedeploy-configs]:
    Amazon Web Services. "Working with deployment configurations in CodeDeploy."
    AWS CodeDeploy User Guide, 2026.
    <https://docs.aws.amazon.com/codedeploy/latest/userguide/deployment-configurations.html>

[^alb-actions]:
    Amazon Web Services. "Action types for listener rules." Application Load
    Balancers User Guide, 2026.
    <https://docs.aws.amazon.com/elasticloadbalancing/latest/application/rule-action-types.html>

[^sam-gradual]:
    Amazon Web Services. "Deploying serverless applications gradually with AWS
    SAM." AWS SAM Developer Guide, 2026.
    <https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/automating-updates-to-serverless-apps.html>
