---
title: Feature Flags
summary:
  A runtime switch that separates deploying code from releasing it, so you can
  turn a feature on for some users, and off again, without a deploy.
type: concept
status: reviewed
tags: [deployment, availability, testing]
last-verified: 2026-12-30
aliases: [feature toggles, feature toggle, feature flag]
terms:
  Release flag: "#four-kinds-of-flag"
  Kill switch: "#four-kinds-of-flag"
  Experiment flag: "#four-kinds-of-flag"
  Permission flag: "#four-kinds-of-flag"
  Percentage rollout: "#how-a-flag-is-evaluated"
  Stale flag: "#removing-flags"
requires:
  - ./trunk-based-development.md
---

# Feature Flags

## TL;DR

- A _feature flag_ is a condition in the code whose answer comes from
  configuration. So you can deploy code today and release it later.
- Server SDKs usually keep all the rules in memory and decide locally. Changes
  reach them by streaming or polling, and each call has a fallback value in
  code.
- A _percentage rollout_ hashes the flag name with the user ID. The same user
  gets the same answer, and different flags pick different users.
- Decide once per request and pass the decision on, or two services may
  disagree.
- Every flag adds a second path to test. Give each one an owner and a removal
  date, and never reuse a name.

## Why it matters

A team finishes half of a new checkout flow. It can keep that work on a separate
branch for weeks, which makes the eventual merge painful. It can also merge the
work into the [shared trunk](./trunk-based-development.md#one-trunk) and
[deploy it](./continuous-integration.md#delivery-or-deployment) behind a switch
that stays off. The second choice is what flags are for[^hodgson].

The same switch helps after the launch. If the new flow misbehaves at 3 a.m.,
turning it off is a configuration change, with no build and no rollout.

The price is that configuration now picks which behavior runs. An old or wrong
switch can break production as thoroughly as a bad release.

## How it works

### Deploying is not releasing

To _deploy_ is to put new code on the servers. To _release_ is to let users see
its behavior. Without flags, both happen at the same moment. With a flag, the
new code arrives switched off, and you release it by changing
configuration[^hodgson].

The place in the code that asks, usually an `if`, is the _toggle point_. A
useful convention is that "off" means the old behavior and "on" means the
new[^hodgson]. Then "turn it off" always means "go back to what worked".

A flag guards only the code behind it. A crash at startup or a broken schema
change reaches everyone anyway, so flags work beside a
[canary release](../../system-design/operations/deployment-strategies.md#canary-releases)
and do not replace it.

### Four kinds of flag

Pete Hodgson sorts flags by how long they live and how often the answer
changes[^hodgson]. The sorting is one practitioner's model, and it is useful
because each kind needs different care.

| Kind                | Question it answers               | Typical life             | Answer differs     |
| ------------------- | --------------------------------- | ------------------------ | ------------------ |
| **Release flag**    | Is this unfinished work visible?  | Days to weeks            | By deploy          |
| **Experiment flag** | Which variant does this user see? | As long as the test runs | By user            |
| **Ops flag**        | Should the system do this now?    | Short, or permanent      | By operator action |
| **Permission flag** | May this user use the feature?    | Possibly years           | By user            |

- A _release flag_ lets incomplete code ship to production. Hodgson says it
  should generally not stay much longer than a week or two, though one that
  holds back a product feature may stay longer[^hodgson]. In his model, its
  answer is typically the same for the whole life of a deployed
  version[^hodgson]. This page uses the name more widely, also for a flag that
  you change without a deploy or roll out by user share.
- An _experiment flag_ puts each user in a group and keeps them there, so that
  you can compare the groups.
- A _kill switch_ is a long-lived ops (operations) flag that turns off something
  non-vital, such as a recommendations panel under heavy load. Hodgson compares
  it to a [circuit breaker](../../system-design/reliability/circuit-breaker.md)
  that a person operates[^hodgson].
- A _permission flag_ gives a feature to some users, such as paying customers.
  It is product logic that happens to use flag machinery, so treat its changes
  like access changes.

One feature can pass through several kinds. A recommendations panel may start
behind a release flag, move to an experiment, and end with a kill
switch[^hodgson].

### How a flag is evaluated

The program that asks uses a library from the flag system, called an _SDK_. It
passes three things: the flag's name (its _key_), facts about the request (the
_context_, such as user ID and country), and a default. The SDK then applies the
flag's rules.

There are two places to apply them.

**In the server, from a local copy.** A server SDK downloads every rule when it
starts, and then keeps the copy up to date. Each check is a function call in
memory. In LaunchDarkly, the service streams changes over an open
connection[^ld-sdk]. Unleash's server SDKs instead _poll_: they ask for changes
on a timer, every 15 seconds by default[^unleash-sdks].

**In a remote service.** The caller sends the context and receives only the
answer. Browser and mobile SDKs commonly work this way, because anyone can
inspect what runs on their own device. A full rule set there could expose
sensitive data[^ld-sdk][^unleash-arch].

```mermaid
flowchart TD
    accTitle: Local and remote flag evaluation
    accDescr: The flag service sends all rules to a server SDK, which decides in memory. A browser instead sends its context to the service and receives only the result.
    F["Flag service"]
    S["Server SDK<br/>rules in memory"]
    B["Browser SDK<br/>cached answers"]
    R["Request in your server"]
    F -->|"rules and<br/>changes"| S
    R -->|"key, context,<br/>default"| S
    S -->|"value"| R
    B -->|"context"| F
    F -->|"values<br/>only"| B
```

_Figure: A server holds the rules and asks nobody per request. A browser holds
only its own answers._

A remote call for every server request would add network delay and make the flag
service a part of your request path. So local evaluation is the usual choice on
servers. It can also keep user data inside your application, as Unleash's
backend SDKs do[^unleash-arch]. LaunchDarkly's SDKs also report the context to
the service, except for the attributes that you mark as private[^ld-sdk].

The price is a short delay. The arrow from the flag service to the server SDK
works in the background, and no request waits for it. With a poll every 15
seconds, a server can go on using the old rule for about that long after you
change it.

#### Percentage rollouts

A _percentage rollout_ turns a flag on for a share of users. Picking at random
on each request would make the page change between two clicks. Instead, the SDK
hashes something stable, turns the hash into a number called a _bucket_, and
compares it with the percentage.

```ts
import { createHash } from "node:crypto";

function isOn(flagKey: string, userId: string, percent: number): boolean {
  const hash = createHash("sha256").update(`${flagKey}.${userId}`).digest();
  return hash.readUInt32BE(0) % 10_000 < percent * 100;
}
```

The bucket is a number from 0 to 9,999. Imagine that Nina's is 1,234 for
`new-checkout`. At 5% the limit is 500, so she sees the old page on every click.
At 20% the limit is 2,000, and she gets the new one. At 50% she still has it.

This gives two properties without storing anything per user. The same user gets
the same answer on every server. Also, raising the percentage only adds users,
because nobody's bucket moves.

The flag key belongs in the hash. With the user ID alone, a user with a low
bucket is in the first 5% of every rollout. That group would meet every new
feature first, and two experiments would always contain the same people. Real
systems mix in a per-flag value. LaunchDarkly hashes the flag key, a per-flag
salt, and the user's key[^ld-eval]. Unleash hashes the user ID with a group ID
that defaults to the flag's name[^unleash-stick].

```figure
name: flag-buckets
alt:
  Two grids of one hundred users, one for each of two flags. A slider sets the
  rollout percentage, and a checkbox removes the flag name from the hash, after
  which both grids select the same users.
percent: 20
guide:
  - "**Each grid** is the same 100 users, in the same positions, for one flag."
  - "**A solid square** has the flag. **An empty square** does not."
  - "**A hole in a square** means that user has both flags."
  - "**A heavy border** marks a user whose answer changed in your last step."
  - "The hash here is MurmurHash3, a different one from the code above. The
    behavior is the same."
  - "Raise the percentage and watch that no user loses a flag. Then untick the
    flag name and watch the two grids become identical."
```

_Figure: Without the flag name in the hash, every rollout starts with the same
users._

At 20%, `new-checkout` reaches 21 of the 100 users, `new-search` reaches 20, and
3 users have both. Chance alone predicts about 4, which is 20% of 20%. Untick
the flag name, and the same 19 users get both features. If those two features
clash, all 19 meet the problem, and nobody has only one feature to compare with.

Choose the hashed ID with care. A user ID keeps a person stable across devices.
A session or device ID works before sign-in, but the answer can change at
sign-in. Unleash returns a random bucket when it has neither a user nor a
session ID, so nothing sticks[^unleash-stick].

### One decision per request

A request may cross a web server, a pricing service, and an email worker. If
each one asks for itself, they can disagree:

- A rule change reaches one process before another.
- One service has the user ID and another does not.
- Two SDKs hash differently. As of August 2026, OpenFeature's maintainers
  reported this for percentage splits across the SDKs of flagd, their own flag
  engine[^of-update].

Omar opens the checkout just after `new-checkout` was turned on. The web service
has the new rule, and the pricing service does not. He gets the new page with a
price for the old flow. Neither service reports an error, because each one
followed the rules that it had.

So decide once, where the request enters, and send the result with the request.
[Trace context propagation](../../system-design/operations/distributed-tracing.md#context-propagation)
already carries data between services. The W3C `baggage` header is specified for
application values like this[^baggage].

```mermaid
sequenceDiagram
    accTitle: One flag decision shared by two services
    accDescr: The entry service evaluates the flag once and sends the result to the pricing service, so both use the same variant.
    participant U as User
    participant W as Web service
    participant P as Pricing service
    U->>W: checkout
    Note over W: evaluate new-checkout once
    W->>P: price request, new-checkout = on
    P-->>W: price for the new flow
    W-->>U: new checkout page
```

_Figure: The service at the entrance decides, and the others follow._

A header from outside is input that anyone can forge. Remove incoming flag
values at your public entrance, and do not send private data across it in
`baggage`[^baggage]. For work that outlives the request, such as a queued job,
store the decision in the message. Otherwise the worker may run it under rules
that changed in between.

### A/B experiments

An _A/B test_ shows variant A to one group and variant B to another, then
compares one measure. An example is the share of users who buy. An experiment
flag does the splitting.

**Assign at random.** The groups must differ only in what you changed. A hash of
user ID and experiment ID gives a repeatable random split. In tests reported by
Microsoft authors in 2009, the hash function mattered: several popular ones
produced correlations between experiments[^kohavi].

**Size the test before you start.** A result is _statistically significant_ when
a difference that large would be unlikely if both variants behaved the same. A
_false positive_ is a significant result when nothing differs, and _power_ is
the chance of detecting a real difference. For a 5% false-positive rate (95%
confidence) and 80% power, a rule of thumb is $n = 16\sigma^2/\Delta^2$ users
per variant[^kohavi]. $\sigma^2$ is the variance of the measure, and $\Delta$ is
the smallest change you care about. Because $\Delta$ is squared, detecting half
the change takes four times the users.

**Do not stop when it first looks good.** A standard significance test assumes
that you fixed the sample size in advance. _Peeking_ means checking repeatedly
and stopping at the first significant result. It raises the rate of false
positives far above the 5% you chose[^johari]. The chart simulates an _A/A
test_, where both groups get the same thing, so every "winner" is false.

```chart
type: line
title: False winners when you check an A/A test repeatedly
subtitle: 40,000 simulated tests of 20 days, 5% conversion, 2,000 users per group per day
unit: "%"
labels: [1, 2, 4, 5, 10, 20]
xLabel: Times checked (steps are not evenly spaced)
series:
  - name: Tests that reported a winner
    values: [5.1, 8.5, 12.7, 14.4, 19.6, 25]
source: Simulation, `scripts/experiments/feature-flags.ts`.
```

_Figure: Twenty looks turn a 5% false-positive rate into one in four._

Either read the result once, at the planned size, or use a _sequential_ method
that is designed for continuous monitoring[^johari].

### Testing with flags

One flag gives two behaviors. $n$ independent on/off flags give $2^n$
combinations, so 10 flags give 1,024 and 20 give more than a million. You cannot
test them all.

Hodgson argues that you do not need to, because most flags do not interact. He
suggests testing[^hodgson]:

1. The production settings, plus the flags you are about to turn on.
2. The same release with those flags off, which is your way back.
3. Optionally, all flags on, to catch surprises early.

That is an argument from practice, and it fails when two flags touch the same
code or data. For those, test all their combinations on purpose. Keeping the
[number of live flags low](#removing-flags) does more than any test plan.

To test code, give it the decision as a plain value and keep the flag SDK
outside[^hodgson]. A test then passes `true` or `false`, and no flag server is
involved.

### Removing flags

A _stale flag_ is one whose question is settled but whose code is still there:
the rollout reached 100%, or the experiment ended. The dead branch still has to
be read and maintained, which makes it
[technical debt](../code-design/technical-debt.md#principal-and-interest).

How long do flags really live, and what do teams do about it? None of the
sources below measures how much harm an old flag does.

- A 2026 preprint mined the histories of Kubernetes and GitLab. Half of the
  flags in Kubernetes were still active after 734 days, against 185 days in
  GitLab. In both, additions ran ahead of removals. The author suggests that
  release rhythm explains much of the gap, because both medians are about six
  release cycles[^ternava].
- DoorDash engineers report more than 56,000 flags, of which 1,659 were stale in
  May 2026. They count a flag as stale after 90 days without a change, if it is
  still in code and not excluded[^doordash].
- In a practitioner survey with 20 responses, 10 said they limit the number of
  flags at least half the time. Only one said the same of "time bombs", tests
  that fail after a flag's expiry date[^mahdavi].

Removal is rarely urgent, so useful habits give it an owner and a deadline:

- Record an owner, a kind, and an expiry date when you create the flag.
- Create the removal ticket in the same change.
- Fail the build, or raise an alert, when a release flag passes its date.
- Cap the number of live flags, so that adding one means removing one[^hodgson].
- Delete in order. First fix the value, then deploy code without the check, and
  only then delete the flag in the service.

The order matters because old instances may still be asking. If the flag
vanishes first, they fall back to the default, which is often "off".

### When the flag service is down

With local evaluation, a running process keeps its cached rules and goes on
deciding. The SDK keeps trying to reconnect. You lose the ability to _change_
flags until it does[^ld-sdk].

A new process is the weak spot. It may start during the outage, after an
[autoscaling](../../system-design/operations/autoscaling.md) event or a crash,
and have no rules at all. Then each check returns the default from your code.
OpenFeature, an open standard for flag APIs, requires exactly that: an
evaluation never throws, and returns the caller's default when anything goes
wrong[^openfeature].

At 14:00 Lea pulls a kill switch, and the running instances hide the
recommendations panel. At 14:05 the flag service fails, and they still hide it.
At 14:10 autoscaling adds an instance that has never seen the rules. If the
default in the code is "panel on", that instance shows the panel again, under
the same load that made Lea turn it off.

So the default is a production decision:

- Choose the value that is safe with no information, usually the old behavior.
- Ask what a kill switch does here. If the default is "feature on", a restarted
  instance ignores the switch you pulled.
- For flags that must survive, keep a copy outside the process. LaunchDarkly's
  server SDKs can use Redis or DynamoDB for this[^ld-sdk]. Most Unleash server
  SDKs can start from a local file that you supply[^unleash-sdks].
- Alert when SDKs run on old rules or defaults, because nothing else looks
  broken.

## Trade-offs

| Choice                        | You gain                            | You pay                                          |
| ----------------------------- | ----------------------------------- | ------------------------------------------------ |
| Flag in a config file         | Review and history, no new service  | A change needs a deploy or a reload[^hodgson]    |
| Flag service, local decisions | Fast checks, changes in seconds     | A new system to run, and rules copied everywhere |
| Flag service, remote calls    | Rules and lists stay on the service | Network delay and a dependency per check         |
| No flag, a canary only        | No extra code path                  | Coarse control, by instance or traffic share     |
| Branch until ready            | Nothing unfinished in production    | Late, large merges                               |

Prefer configuration in version control when the answer changes rarely, as
Hodgson advises[^hodgson]. Move to a flag service when someone must change an
answer quickly, or without a developer.

**OpenFeature** separates your code from the vendor. Your code calls one API,
and a _provider_ plugin connects it to the flag system behind[^openfeature].
Version 0.9.0 of its specification arrived in July 2026[^of-spec], and SDKs were
still catching up as of August 2026[^of-update]. A common API does not move your
rules, and it does not make two systems bucket users alike.

## Failure modes

- **A reused flag (Knight Capital, 2012).** Knight, a US broker, deployed new
  code that reused the flag of an old function called Power Peg. That function
  had been unused since 2003 but could still run. The new code did not reach one
  of eight servers, so there the flag woke the old code[^knight].
  - In about 45 minutes the router sent millions of orders, and Knight lost over
    $460 million[^knight].
  - Before the market opened, 97 automated emails mentioned "Power Peg
    disabled". They were not designed as alerts, and nobody acted on
    them[^knight].
  - To fix it, staff removed the new code from the seven good servers. That made
    it worse, because the repurposed flag then triggered the old code there
    too[^knight].
  - The U.S. regulator's order also found missing deployment review and missing
    risk controls. Knight settled without admitting or denying the
    findings[^knight]. The flag was one link in a chain.
- **Dead code left callable.** Delete the old path once nothing should use it,
  and give every new meaning a new name.
- **Unreviewed changes.** A flag change can alter production as much as a deploy
  does, so limit and log who changes what.
- **A switch nobody has pulled.** A kill switch that was never tried may no
  longer work. Try it now and then.

## Worked example

**The situation.** These are the givens of the exercise. A shop rebuilds its
checkout. A web service renders it, and a pricing service computes totals. Today
5% of users who reach checkout buy. The team wants to detect a change of 10% of
that rate, in either direction. Each day 8,000 new users reach checkout.

**Step 1 — Name the flags by kind.** `new-checkout` is a release flag that will
serve as the experiment flag, with an owner and an expiry date.
`checkout-recommendations-off` is a kill switch for a costly panel, with the
default chosen so that a blind instance hides the panel. The release flag
defaults to off, which means the old checkout.

**Step 2 — Bucket with the flag key.** Start at 5% to catch errors. The shop
also rolls out `new-search`. With 100,000 simulated users at 5% each, hashing
the user ID alone puts the same 5,004 people in both rollouts. With the flag key
in the hash, only 243 people get both, close to the 250 that chance predicts.

**Step 3 — Decide once.** The web service evaluates `new-checkout` and sends the
value to pricing. A user never sees the new page with old totals during a rule
change.

**Step 4 — Size the experiment.** The rate is $p = 0.05$, so the variance is
$p(1-p) = 0.0475$. A 10% relative change is $\Delta = 0.005$. Then $n = 16
\times 0.0475 / 0.005^2 = 30{,}400$ users per variant. At 50/50, each variant
gains 4,000 users a day, so the sample needs about 8 days.

**Step 5 — Plan the reading.** Move the flag to 50% and count users from that
moment. Weekend users may behave differently, so run whole weeks[^kohavi]. Plan
14 days, because one week gives only 28,000 users per variant. Read the result
once, and watch error rates daily as a safety check. That check may stop a
broken variant early. It may not declare a winner.

**Step 6 — Remove it.** If the new checkout wins, set it to 100%, deploy code
without the check and without the old flow, then delete the flag.

**What the flag did not solve.** Both flows write orders to one database, so the
schema must serve both. A user who switches devices before signing in may see
both variants. A kill switch does not undo orders that were already charged.

**The result.** The team releases by configuration, both services agree, and the
experiment has 56,000 users per variant by day 14, above the 30,400 it needs.

## In an interview

**Bring it up when** the question involves shipping a risky change, launching to
a subset of users, degrading under load, or running an experiment.

**Say it in one breath:** "I'd put the new path behind a flag that defaults to
the old one. Servers evaluate locally from a copy of the rules. A hash of flag
key and user ID gives a stable percentage rollout. I'd decide once where the
request enters, and remove the flag after the launch."

**Then name the cost you are accepting.** Two paths to test and maintain, and a
configuration system that can now break production.

**Expect these follow-ups:**

- The flag service is down and a new instance starts. What does it do?
- How do two services avoid different answers for one request?
- Why hash, and why include the flag's name?
- How do you stop old flags from piling up?
- The A/B test looks significant on day two. Do you ship?

## Self-check

<details>
<summary>A rollout goes from 10% to 30%. Can a user who had the feature lose it?</summary>

No, as long as the hash function and its input stay the same: flag key, any
salt, and user ID. The user's bucket does not move, and the threshold only rose.
Lowering the percentage can remove the feature. So can an SDK upgrade that
changes the bucketing, as one did in OpenFeature's flagd providers in
2026[^of-update].

</details>

<details>
<summary>The flag service fails. Which instances are affected most?</summary>

The ones that start during the outage with no stored rules. Running instances
keep deciding from their cached copy. New ones return the defaults written in
code.

</details>

<details>
<summary>Why is it wrong to stop an A/B test when it first reaches significance?</summary>

The usual 5% false-positive rate holds for one look at a sample size fixed in
advance. Each extra look gives chance another opportunity to cross the line.

</details>

## Related

- [Trunk-Based Development](./trunk-based-development.md) — the way of working
  that release flags make possible.
- [Canary and Blue-Green Deployments](../../system-design/operations/deployment-strategies.md)
  — controls exposure by instance and traffic, where a flag controls it by user.
- [Continuous Integration and Delivery](./continuous-integration.md) — the
  pipeline that deploys the code a flag later releases.
- [Technical Debt](../code-design/technical-debt.md) — how to weigh the cost of
  flags that stay.
- [Incident Response](../working-in-a-team/incident-response.md) — when turning
  a flag off is the fastest way to stop the harm.
- [Shipping Frontend Assets](../../frontend-engineering/frontend-in-practice/shipping-frontend-assets.md#tabs-from-last-week)
  — browser tabs that still run old code after a release.

## Sources

[^hodgson]:
    Hodgson, P. "Feature Toggles (aka Feature Flags)." martinfowler.com, 2017.
    <https://martinfowler.com/articles/feature-toggles.html>

[^ld-sdk]:
    LaunchDarkly. "Choosing an SDK type." LaunchDarkly documentation. Accessed
    December 2026.
    <https://launchdarkly.com/docs/sdk/concepts/client-side-server-side>

[^unleash-arch]:
    Unleash. "Unleash architecture overview." Unleash documentation, 2026.
    <https://docs.getunleash.io/get-started/unleash-overview>

[^unleash-sdks]:
    Unleash. "SDK overview." Unleash documentation. Accessed December 2026.
    <https://docs.getunleash.io/sdks>

[^ld-eval]:
    LaunchDarkly. "Flag evaluation rules in server-side SDKs." LaunchDarkly
    documentation. Accessed December 2026.
    <https://launchdarkly.com/docs/sdk/concepts/flag-evaluation-rules>

[^unleash-stick]:
    Unleash. "Stickiness." Unleash documentation, 2026.
    <https://docs.getunleash.io/concepts/stickiness>

[^of-update]:
    Norris, J. "OpenFeature Mid-2026 Update: Platform-Native Feature Flags, a
    New TC Member, and Spec v0.9.0." OpenFeature blog, 2026.
    <https://openfeature.dev/blog/openfeature-mid-2026-update/>

[^of-spec]:
    OpenFeature. "Specification v0.9.0." GitHub release, 29 July 2026.
    <https://github.com/open-feature/spec/releases/tag/v0.9.0>

[^baggage]:
    W3C. "Propagation format for distributed context: Baggage." W3C Candidate
    Recommendation Snapshot, 30 May 2024. <https://www.w3.org/TR/baggage/>

[^kohavi]:
    Kohavi, Longbotham, Sommerfield, Henne. "Controlled experiments on the web:
    survey and practical guide." Data Mining and Knowledge Discovery, 2009.
    <https://ai.stanford.edu/~ronnyk/2009controlledExperimentsOnTheWebSurvey.pdf>

[^johari]:
    Johari, Pekelis, Walsh. "Always Valid Inference: Continuous Monitoring of
    A/B Tests." Operations Research 70(3), 2022. Preprint read, 2019 revision:
    <https://arxiv.org/abs/1512.04922>

[^ternava]:
    Tërnava, X. "Feature Toggle Dynamics in Large-Scale Systems: Prevalence,
    Growth, Lifespan, and Benchmarking." arXiv preprint, 2026.
    <https://arxiv.org/abs/2604.15872>

[^doordash]:
    Chandratre, Datar. "Automating Feature Flag Cleanup at Scale with
    Multi-Agent LLM Systems: An Industrial Experience at DoorDash." ICSME 2026,
    Industry Track (accepted). arXiv preprint.
    <https://arxiv.org/abs/2610.31351>

[^mahdavi]:
    Mahdavi-Hezaveh, Dremann, Williams. "Software Development with Feature
    Toggles: Practices used by Practitioners." Empirical Software Engineering
    26, 2021. Preprint read: <https://arxiv.org/abs/1907.06157>

[^openfeature]:
    OpenFeature. "Flag Evaluation API." OpenFeature specification. Accessed
    December 2026.
    <https://openfeature.dev/specification/sections/flag-evaluation>

[^knight]:
    U.S. Securities and Exchange Commission. "In the Matter of Knight Capital
    Americas LLC." Release No. 34-70694, 2013.
    <https://www.sec.gov/files/litigation/admin/2013/34-70694.pdf>
