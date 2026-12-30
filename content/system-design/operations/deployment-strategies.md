---
title: Canary and Blue-Green Deployments
summary:
  Rolling, blue-green, and canary are ways to replace an old version in service.
  Each decides who sees a bad release and how fast you can undo it.
type: concept
status: reviewed
tags: [deployment, availability, fault-tolerance, kubernetes, aws]
last-verified: 2026-12-30
aliases:
  [deployment strategy, deployment strategies, canary deployment, blue/green]
terms:
  Rolling update: "#recreate-and-rolling-update"
  Blue-green deployment: "#blue-green"
  Canary release: "#canary-releases"
  Progressive delivery: "#canary-releases"
  Bake time: "#what-makes-a-canary-meaningful"
  maxSurge: "#on-kubernetes"
  maxUnavailable: "#on-kubernetes"
requires:
  - ../networking-and-security/load-balancing.md
---

# Canary and Blue-Green Deployments

## TL;DR

- A _deployment strategy_ decides how a new version replaces the old one under
  traffic. It sets how many requests a bad release reaches, and how fast you can
  take it out.
- **Rolling update:** you replace instances in batches. It needs little extra
  capacity, but everyone is exposed in the end, and rollback is another rollout.
- **Blue-green:** you run a second full environment, switch all traffic to it,
  and switch back to roll back. Rollback is instant, at twice the capacity.
- **Canary:** you send a small share of traffic to the new version and compare
  it with a baseline. You widen the share in steps and roll back automatically
  on a regression. This works only with enough traffic, the right metrics, and
  enough bake time.
- In every strategy except recreate, two versions share the data, so schema
  changes ship first.

## Why it matters

Google's SRE teams found that changes in a live system cause roughly 70% of
outages. Their answer is progressive rollouts, fast detection, and safe
rollback[^sre-book]. A deployment is the change a team makes most often.

The SRE Workbook gives the arithmetic. A release that fails 20% of requests
fails 20% of all traffic when you deploy it everywhere. On a 5% canary it fails
only 1%, because the damage is proportional to the traffic exposed[^sre-canary].
So you judge a strategy on three numbers:

- the requests that see a bad release before you catch it,
- the time to undo it,
- the extra capacity that the safety costs.

## How it works

### Recreate and rolling update

_Recreate_ stops every old instance before it starts new ones. Kubernetes's
`Recreate` kills all existing
[Pods](../core-technologies/kubernetes.md#objects-and-desired-state)
first[^k8s-deploy]. You get a brief outage, but only one version ever runs.
Choose it when versions cannot coexist, for example because of an incompatible
schema[^k8s-workloads].

A _rolling update_ replaces instances in batches, so old and new serve together
throughout. It is the default for Kubernetes Deployments[^k8s-workloads]. It
needs only a small surge of extra instances, but exposure grows batch by batch
until it reaches everyone. To roll back, you roll out the old version again
(`kubectl rollout undo`)[^k8s-deploy]. A rolling update judges nothing, because
it moves on whenever new instances report ready.
[Readiness](./health-checks.md#liveness-readiness-and-startup) means that an
instance can take traffic, not that it answers correctly. A checkout release can
start cleanly and then fail 4% of its requests. It is ready on every instance,
so the rollout carries it to all of them.

### Blue-green

_Blue-green deployment_ keeps two production environments, as identical as
possible. Blue is live. You deploy the new release to green and test it there,
and then the router sends every request to green. To roll back, you switch the
router back[^fowler-bg]. The cutover needs no downtime, but it takes twice the
resources. Everyone also meets the new version at once, so you can compare only
before with after, not side by side[^sre-canary]. After you switch back, you
still have to deal with the transactions that green handled while it was
live[^fowler-bg].

### Canary releases

The SRE Workbook defines _canarying_ as a partial and time-limited deployment of
a change together with its evaluation. The canary runs the change, the control
runs the rest, and the evaluation decides whether the rollout
continues[^sre-canary]. A _canary release_ runs that loop in stages. A small
first stage watches the clearest signals, such as crashes and failed requests,
and larger stages follow as each one passes[^sre-canary]. Without the
evaluation, a canary is only a slow rollout.

Software can make each decision: widen on a pass, and set the canary's weight to
zero on a regression. This practice is called _progressive delivery_. It is the
SRE book's progressive rollout, detection, and rollback, automated[^sre-book].

### Feature flags

A [feature flag](../../software-engineering/delivery/feature-flags.md) separates
the launch of a feature from the release of a binary. The code ships dark, and
configuration turns features on one at a time. If one misbehaves, you switch it
off without a new release[^sre-canary]. Flags do not replace a strategy, because
they guard only the code behind them. They work alongside it (see also
[branch by abstraction](../../software-engineering/architecture/strangler-fig.md#branch-by-abstraction)).

### What makes a canary meaningful

**Enough traffic.** A handful of queries gives no signal. The higher the request
rate and the more uniform the requests, the sooner the sample is
representative[^sre-canary]. Spinnaker asks for at least 50 data points per
metric and suggests starting from three hours of analysis[^spinnaker].
Performance defects often show only under heavy load, so an off-peak canary can
miss them[^sre-canary].

**A baseline, not the fleet.** A service-wide dashboard averages the canary
away, so break every metric down by population[^sre-canary]. It is better still
to compare with a _baseline_: fresh instances of the current version. You deploy
them at the same time and size as the canary and give them the same traffic.
Then cache warm-up and heap growth touch both sides equally[^spinnaker]. Next to
instances that have run for days, a canary with an empty cache can look slow
even when its code is fine.

**Metrics that mean a user problem.** HTTP status and latency map most directly
to what users feel. CPU is noisy and erodes trust in the process. You can
exclude 4xx codes, since users cause many of them. Keep to a dozen metrics at
most[^sre-canary]. Spinnaker recommends
[latency, errors, and saturation](./observability.md#red-use-and-the-golden-signals)[^spinnaker].
Judge latency at a high percentile, because a mean hides a slow tail.

**Bake time.** _Bake time_ is how long each step holds before it widens. It must
fit the release cadence. It must also be at least as long as the interval of
every metric you judge. An hourly metric cannot evaluate a 30-minute
canary[^sre-canary].

```figure
name: rollout-exposure
alt:
  Ten instances over ten steps of a rollout, each with its version. It shows the
  traffic share and error rate per step, and the requests a bug failed.
guide:
  - "**Each column** is one step of 60,000 requests, t0 to t9."
  - "**Solid squares** serve the old version, **thick hollow squares** the new,
    **thin outlines** take no traffic. The right-hand stack is the extra
    instances: surge, green environment, or canary."
  - "**The middle meter** is the percent of traffic to the new version, **the
    bottom one** the error rate users see. A **dashed line** marks a rollback."
  - "The bug is on at the start. Compare the strategies, then go back to the
    canary and set its rollback to none."
```

_Figure: With automatic rollback, a canary limits a bad release to a sliver of
traffic. Blue-green undoes it at once, at twice the fleet, and a rolling update
exposes everyone._

The figure opens on a canary whose new version fails 4% of requests, where the
old one fails 0.5%. At t1 it takes 5% of the step's 60,000 requests, which is
3,000, and the bug fails 105 of them. The error rate of the whole service moves
only from 0.5% to 0.7%. The comparison notices, and at t2 all traffic is back on
the old version.

Now choose blue-green. It also rolls back after one step, but all 60,000
requests met the bug, so 2,100 failed.

### Two versions at once

[Old and new code run together](../../frontend-engineering/frontend-in-practice/shipping-frontend-assets.md#tabs-from-last-week),
and even blue-green shares the database. Imagine a release that adds a required
`currency` column in the same deploy as the canary that fills it. The canary
works. The old version still takes 95% of the traffic and knows nothing about
the column, so its inserts fail. A rollback makes this worse, because then only
the old version is left. So plan each of these for both versions:

- **Schemas** change on their own, before the code that needs them, by
  [expand and contract](../core-concepts/data-modeling.md#schema-evolution)[^fowler-bg]:
  - First, make the schema support both versions.
  - Next, deploy and check it as a rollback point.
  - Then deploy the application.
  - Remove the old support later.
- **Contracts** must be
  [compatible both ways](../core-concepts/api-design.md#changing-the-contract).
- **Long-lived connections** stay on the backend a balancer pinned them to
  ([connections versus requests](../networking-and-security/load-balancing.md#connections-versus-requests))
  until they close. A weight change moves only new ones.
- **Stateful workloads** are on their own. To canary a StatefulSet you need your
  own mechanism, which is outside the scope of core Kubernetes[^k8s-workloads].

### On Kubernetes

Two settings pace a Deployment's `RollingUpdate` strategy, and they cannot both
be zero[^k8s-deploy]:

- `maxSurge` is the number of Pods allowed above the desired count (default 25%,
  rounded up).
- `maxUnavailable` is the number of Pods allowed to be unavailable (default 25%,
  rounded down).

With 10 replicas you get up to 13 Pods, with at least 8 available. A new Pod
counts once it has been ready for `minReadySeconds`[^k8s-deploy]. With
`readinessGates`, a controller outside the Pod can add conditions that it must
meet[^k8s-pod]. Kubernetes only reports a stalled rollout
(`ProgressDeadlineExceeded`, after 600 seconds by default). It leaves the
rollback to a higher-level tool[^k8s-deploy].

**Blue-green** follows from how a Service finds Pods: by label[^k8s-workloads].
You run Deployments labeled `version: blue` and `version: green`, and switch the
Service's selector.

**A canary by replica ratio** runs stable and canary Deployments behind one
Service through a shared label. The replica counts set the
split[^k8s-workloads], so with 10 replicas the smallest step is one Pod,
10%[^argo-canary].

Finer splits need **weighted routing**. A Gateway API `HTTPRoute` lists
`backendRefs` whose weights split traffic in proportion, and you roll back by
changing a weight[^gateway-split].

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
canary) and `pause` (for a duration, or until promoted). A background analysis
runs alongside, and it aborts the rollout when it fails[^argo-canary].

### On AWS

AWS CodeDeploy shifts ECS and Lambda traffic by a deployment configuration.
`ECSCanary10Percent5Minutes` shifts 10%, then the rest five minutes later.
`LambdaLinear10PercentEvery1Minute` shifts 10% a minute. Behind a Network Load
Balancer, the only predefined choice is `ECSAllAtOnce`[^codedeploy-configs]. An
Application Load Balancer splits a rule's traffic over **weighted target
groups**, such as a blue group and a green one. Their weights go from 0 to
999[^alb-actions]. For Lambda, AWS SAM wires in CodeDeploy, which rolls back
when a CloudWatch alarm fires or a pre- or post-traffic test
fails[^sam-gradual].

```yaml
CheckoutFunction:
  Type: AWS::Serverless::Function
  Properties:
    Handler: index.handler
    Runtime: nodejs24.x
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
canary: you split the traffic instead of switching it[^sre-canary].

At a few requests a second a canary waits long for a signal, so prefer
blue-green there. In the [worked example](#worked-example), the canary needs 466
requests to show even a gross bug. At 2 requests a second, a 5% canary collects
them in 466 ÷ 0.1 = 4,660 seconds, or 78 minutes.

## Failure modes

- **Too small or too short.** The canary sees too few requests to tell a
  doubling of errors from noise, or the bug shows only at peak. The
  [worked example](#worked-example) sizes one.
- **Compared with the whole service.** 20% failures on 5% of traffic is a 1%
  rise on the dashboard[^sre-canary]. Compare canary with baseline.
- **A schema the old version cannot read.** A rollback then breaks the service
  instead of saving it.
- **A rollback that cannot undo data.** When you switch back, you restore the
  code, but you still have to deal with the transactions the new version
  handled[^fowler-bg].
- **Blue-green's idle half.** It costs a full fleet. If you do not keep the idle
  environment current, you can no longer trust it as a rollback target.
- **Sticky clients.** An ALB with target group stickiness sends a request with
  an `AWSALBTG` cookie to the group the cookie names[^alb-actions]. So a
  rollback by weights alone can leave those clients on the bad version. Nor does
  an ALB fail over from an unhealthy weighted group[^alb-actions].

## In practice

- **Google** stages canaries and budgets their risk against the
  [error budget](./slos-and-error-budgets.md#the-error-budget)[^sre-canary].
- **Spinnaker's** automated canary analysis scores canary against baseline and
  suggests starting thresholds of 75 (marginal) and 95 (pass)[^spinnaker].

## Worked example

**The situation.** These are the givens of the exercise. A checkout API runs on
10 instances at 100 requests per second and fails 0.5% of them. The next release
adds a `currency` column that the new code reads. You must catch a bad release
in its first step and hold it to a few hundred failed requests.

**Step 1 — Compare the strategies.** Model ten-minute steps of 60,000 requests
and a bad release that fails 4%. This is the figure's model, computed by
`scripts/experiments/deployment-strategies.ts`.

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
source: Model, `scripts/experiments/deployment-strategies.ts`.
```

_Figure: The analysis, not the split, is what protects users._

Blue-green with rollback loses 2,100 requests at a peak of 20 instances. The
canary loses 105 at a peak of 11, if it can see the bug.

**Step 2 — Size the canary.** At 5% the canary takes 5 requests per second, and
so does its baseline, one fresh old-version instance. A one-sided test for two
proportions (α 0.01, power 0.9) needs 466 requests a side to separate 4% from
0.5%, which takes 94 seconds. To separate 1% from 0.5%, it needs 7,750 a side:
1,550 seconds at 5%, or 310 at 25%. A ten-minute first step would miss the
doubling, so bake 5% for 30 minutes, then 25% and 50% for 10 each. Run the
analysis every few minutes, so that a gross bug still ends the canary inside ten
minutes.

**Step 3 — Build it.** Ten replicas cannot make 5%, so split by weight. Use an
`HTTPRoute` at 90/5/5 over stable, baseline, and canary. An Argo Rollouts canary
drives it through the separately installed Gateway API plugin[^argo-gateway].
Its analysis compares 5xx rate and p99 latency with the baseline. On Lambda,
`Canary10Percent5Minutes` gives the canary 3,000 requests (10 per second for 300
seconds). That is enough for the 4% bug but not for the doubling, which needs
775 seconds at 10%, and `Canary10Percent15Minutes` covers it. The alarms on
Lambda are thresholds you set, not a comparison with a baseline.

**Step 4 — Ship the schema first.** Add `currency` as a nullable column in its
own deploy. The old code ignores it, so the canary can roll back at any step.
The column becomes required only after the release settles.

**Step 5 — Name what the canary did not solve.** Payments that the canary wrote
wrongly stay wrong after the rollback and need a repair job. Clients on
long-lived connections stay on the version they reached until they reconnect.

**The result.** A 5% canary baked 30 minutes against a baseline holds a gross
bug to about a hundred failed requests. It also catches a doubling before it
widens, for two extra instances. It cannot undo what the bad version wrote.

## In an interview

**Bring it up when** the question turns to running the design. Examples are how
changes ship, how a bad release is caught, or how a schema migrates under live
traffic.

**Say it in one breath:** "I'd release behind a canary, with 5% of traffic on
the new version beside a baseline of the old one. I'd compare error rate and p99
latency long enough to get a signal. Then I'd widen to 25, 50, and 100%, and
roll back automatically on a regression. Schema changes would ship separately,
expand then contract."

**Then name the cost you are accepting:** two versions run at once, the canary
needs traffic and trustworthy metrics, and releases take longer.

**Expect these follow-ups:**

- The service gets two requests a second. Does a canary still work?
- The new version already wrote data. How do you roll back?
- What happens to WebSocket clients during the switch?

## Self-check

<details>
<summary>A 10% canary fails 30% of its requests. What does the service-wide error graph show, and why is it the wrong graph?</summary>

The graph shows about 3 points above normal. The 90% of traffic on the old
version dilutes the canary's failures, so the rise is small enough to pass for
noise. Broken down by population, 30% against the baseline's normal rate is
unmistakable.

</details>

<details>
<summary>Why compare the canary with a fresh baseline rather than the instances already serving?</summary>

Long-running instances differ from new ones in ways the release did not cause,
such as warm caches and grown heaps. A baseline of the old version, deployed at
the same time and size and given the same traffic, leaves the version as the
only difference.

</details>

<details>
<summary>A Deployment has 8 replicas and the default rolling update. How many Pods can exist, and how many must stay available?</summary>

`maxSurge` is 25% of 8 = 2, rounded up: at most 10 Pods. `maxUnavailable` is 25%
of 8 = 2, rounded down: at least 6 available.

</details>

<details>
<summary>Blue-green rolls back in one switch. What does the switch not roll back?</summary>

It does not roll back the data that green wrote while it was live, or a schema
change that green needed. It also does not move the clients that a sticky
session or a long-lived connection holds on green.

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
- [Strangler Fig Migration](../../software-engineering/architecture/strangler-fig.md)
  — the same gradual shift, used to replace a whole system.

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
    <https://gateway-api.sigs.k8s.io/guides/user-guides/traffic-splitting/>

[^argo-canary]:
    Argo Project. "Canary Deployment Strategy." Argo Rollouts docs, 2026.
    <https://argo-rollouts.readthedocs.io/en/stable/features/canary/>

[^argo-gateway]:
    Argo Project. "Progressive Delivery with the Kubernetes Gateway API." Argo
    Rollouts Gateway API plugin docs, 2026.
    <https://rollouts-plugin-trafficrouter-gatewayapi.readthedocs.io/en/latest/>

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
