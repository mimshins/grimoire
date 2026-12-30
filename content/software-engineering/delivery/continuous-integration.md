---
title: Continuous Integration and Delivery
summary:
  Merge small changes into one shared branch often, check each automatically,
  and keep the result ready to release, so problems surface while they are
  small.
type: concept
status: reviewed
tags: [ci-cd, testing, deployment]
last-verified: 2026-12-30
aliases: [CI/CD, continuous integration, continuous delivery]
terms:
  Integration hell: "#integrating-often"
  Deployment pipeline: "#the-pipeline"
  Build artifact: "#the-pipeline"
  Continuous deployment: "#delivery-or-deployment"
  Build cache: "#keeping-it-fast"
  Semantic merge conflict: "#merging-into-a-moving-target"
  Merge skew: "#merging-into-a-moving-target"
  DORA metrics: "#what-the-evidence-says"
---

# Continuous Integration and Delivery

## TL;DR

- _Continuous integration_ (CI) means that everyone merges into one shared
  branch at least daily, and an automated build checks each merge. A CI server
  helps, but it is not the practice.
- A _deployment pipeline_ builds the software once, then moves that same file
  through stages that check it harder and harder.
- _Continuous delivery_ keeps every version releasable. _Continuous deployment_
  goes further and releases every passing change.
- Speed is the hard part. Caching and test selection shorten the run. Batching
  changes adds capacity, but it widens the list of suspects behind a failure.
- Two changes can each pass alone and fail together. Only testing the combined
  code catches that.

## Why it matters

Two developers start from the same code and work apart for three weeks. Each
program works on its own. When they combine them, a function has moved, a data
format has changed, and both people edited the same screen. Nobody can say how
long the repair will take, because nobody has seen the combined code before.

Teams call this _integration hell_. Fowler describes it as a phase late in a
project, when time is tight, where fixing one integration bug reveals two
more[^fowler]. The longer two lines of work stay apart, the more they differ,
and the less predictable the merge becomes[^fowler].

Continuous integration shrinks each merge until it is routine. If you merge a
few hours of work, a failure points at a few hours of code. That code is also
still fresh in your mind.

## How it works

### Integrating often

CI is a habit of a team. Kent Beck developed it as part of Extreme Programming,
a way of building software, in the 1990s. Martin Fowler's account of the
practice asks for these things[^fowler]:

1. Keep everything needed to build the product in version control.
2. Automate the build, and make it run its own tests.
3. Merge into the _mainline_, the one shared branch, at least every day.
4. Check every merge to the mainline on a reference machine.
5. Fix a broken mainline immediately.

A _build_ here means everything that turns source code into a tested, runnable
program. A _CI server_ is a program that watches the mainline and runs that
build. Fowler notes that a team can do CI without one, by building each merge by
hand on a shared machine[^fowler].

The opposite setup is easy to find. A team has a server that tests every branch,
while the branches live for weeks. That team runs automated builds, but it does
not integrate continuously, because nobody else sees the work yet. Fowler calls
pulling the mainline into your branch _semi-integration_, since your changes
still have to travel the other way[^fowler].

Merging daily means that a feature lands before it is finished. Teams hide the
unfinished part, for example behind a
[feature flag](./feature-flags.md#deploying-is-not-releasing). How to branch
around this is the subject of
[Trunk-Based Development](./trunk-based-development.md#one-trunk).

### The pipeline

One build that runs every check is too slow to wait for. A _deployment pipeline_
splits it into stages. The first, the _commit stage_, takes a few minutes: it
compiles, runs fast tests, and produces a package. Later stages run slower
checks on that package, and only versions that pass can move toward
production[^patterns]. _Production_ is the system that real users use.

The package is the _build artifact_: a container image, a compiled binary, or an
archive. Humble's first rule for pipelines is to build it only once, so that
what you release is what you tested[^patterns]. If each environment rebuilds
from source, a newer library or compiler can slip in between test and release. A
failure in production could then come from code that no test ever saw.

So identify the artifact by a
[hash of its content](../../system-design/networking-and-security/checksums.md),
and promote that exact file from stage to stage. Settings that differ between
environments, such as a database address, stay outside it. Humble also advises
deploying the same way to every environment, so the release script is rehearsed
many times before production[^patterns].
[Infrastructure as Code](./infrastructure-as-code.md) keeps the environments
themselves alike.

```mermaid
flowchart TD
    accTitle: A deployment pipeline
    accDescr: A merge triggers the commit stage, which stores one artifact. That same artifact goes through acceptance tests and a staging environment before production.
    A["Merge to mainline"] --> B["Commit stage:<br/>build, fast tests"]
    B --> C[("Artifact store")]
    C --> D["Slower tests"]
    D --> E["Staging"]
    E --> F["Production"]
    B -->|"fail"| G["Revert or fix"]
    D -->|"fail"| G
```

_Figure: The artifact is built once, and every later stage tests that same
file._

A merge that compiles but fails the slower tests shows what the arrows mean. Its
artifact exists already, and it stays in the store without ever reaching
staging. The repair is a new merge, so it enters at the top, gets an artifact of
its own, and passes every stage again.

Order the checks so that a failure arrives early. Suppose a lint check (a scan
of the code for likely mistakes) takes 1 minute and fails 6% of runs. An
end-to-end test takes 20 minutes and fails 3%. Assume the two fail independently
and the run stops at the first failure. Lint first costs 1 + 0.94 × 20 = 19.8
minutes on average. The other order costs 20 + 0.97 × 1 = 20.97. In general, run
first the check with the most failures per minute.

### Delivery or deployment

The two terms share the abbreviation CD, so say which one you mean. _Continuous
delivery_ means that the software can go to production at any time, and a person
decides when. _Continuous deployment_ means that every change that passes the
pipeline goes there automatically. You can have delivery without deployment,
when the business prefers to release less often, but not the other way
round[^fowlercd].

Automatic release needs a safe way to put a new version in front of users. A
[rolling update](../../system-design/operations/deployment-strategies.md#recreate-and-rolling-update),
a
[blue-green switch](../../system-design/operations/deployment-strategies.md#blue-green),
or a
[canary release](../../system-design/operations/deployment-strategies.md#canary-releases)
limits what a bad version can do. A database change needs extra care, because
[two versions run at once](../../system-design/operations/deployment-strategies.md#two-versions-at-once).

### Keeping it fast

People merge often only when the answer comes back quickly. Fowler cites the
Extreme Programming guideline of a ten-minute build[^fowler]. Splitting tests
across machines shortens the wait. Caching and test selection go further and
skip work.

**Caching.** A _build cache_ stores the output of a build step under a key made
from everything the step reads. When the key matches, the step is skipped and
the output is fetched. Bazel keys each step on its inputs, output names, command
line and environment variables[^bazel]. Gradle reuses task outputs when the
inputs have not changed[^gradle].

```ts
import { createHash } from "node:crypto";

type Step = {
  command: string;
  env: Record<string, string>;
  inputs: Record<string, string>; // file path -> hash of its content
};

function cacheKey({ command, env, inputs }: Step): string {
  const parts = [
    command,
    Object.entries(env).sort(),
    Object.entries(inputs).sort(),
  ];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
```

The danger is an input the key does not list, such as a tool version or a file
fetched from the network. Tomas upgrades the compiler on the CI machines. The
command, the environment and the source files are the same, so the key above is
the same too. The cache returns the file that the old compiler made. The run is
green, and nothing says that the new compiler never touched this code.

Bazel's documentation makes safe reuse conditional on the build being
_reproducible_, which means the same inputs give the same output[^bazel]. A
shared cache is also a place to plant a bad file. Both Bazel and Gradle describe
letting only CI machines write to it[^bazel][^gradle].

**Test selection.** Run only the tests that a change can affect. The simple
method follows the dependency graph: if a test depends on a changed file, even
indirectly, run it. In a large shared repository that can still be thousands of
tests, which is why
[affected-target detection](./monorepo.md#what-a-large-repository-needs) is a
subject of its own.

Engineers at Facebook, now Meta, trained a model to predict which of those tests
would fail. In their paper it selected fewer than a third of the tests the graph
selected. It still reported over 95% of test failures, and over 99.9% of faulty
changes. The infrastructure cost of testing fell by half[^meta]. Those numbers
come from one company's codebase. A selector like this can miss a failure, so
plan a later full run that catches what it skipped.

A [flaky test](../testing/flaky-tests.md), one that passes and fails on the same
code, hurts test selection too. The team had to separate flaky results from real
failures, because a model trained on flaky results predicted very poorly[^meta].

### Merging into a moving target

Your change passed against the mainline as it was when the run started. Other
people merge while you wait. A _textual conflict_, where two people edit the
same lines, is reported by Git. A _semantic merge conflict_ is not: the text
merges cleanly and the program is wrong[^fowler]. One person renames a function
`f`, and another adds a new call to the old name. This gap is also called _merge
skew_[^bors]. An
[older study of open-source histories](../../ai-engineering/agentic-coding/parallel-coding-agents.md#conflicts-git-does-not-see)
shows how often it happens.

```mermaid
sequenceDiagram
    accTitle: Two changes pass alone and fail together
    accDescr: Changes A and B each pass checks against version 1 of the mainline. A renames a function f, B adds a call to the old name, and after both merge the build fails.
    participant A as Change A
    participant M as Mainline
    participant B as Change B
    A->>M: passes on v1
    B->>M: passes on v1
    A->>M: renames f: v2
    B->>M: calls old f
    Note over M: v3<br/>fails to build
```

_Figure: Both changes were green, and neither was ever tested with the other._

Look at the moment when A merges. The mainline becomes v2, and B's green result
still describes v1. Nothing warns its author. One more run of B on top of v2
would have found the call to the old `f` before the merge.

Uber measured this in its Android and iOS repositories over nine months. With 2
pending changes that touched related code, the chance of a real conflict was 5%.
With 16 it was 40%[^uber].

A _merge queue_ closes the gap: it tests each change on top of the changes ahead
of it, and merges only what passes.
[Parallel Coding Agents](../../ai-engineering/agentic-coding/parallel-coding-agents.md#one-integrating-branch)
explains the queue.

A plain queue that tests one change at a time is limited by the pipeline. Uber
works through an example: at 30 minutes per run and 1,000 changes a day, the
last change in line waits over 20 days[^uber]. One answer is to test a _batch_
of changes in one run. A green run merges them all. A red run says that at least
one is bad, so the queue splits the batch and tests the halves. Uber's system
takes a different route and runs several predicted combinations in
parallel[^uber].

```figure
name: merge-lane
alt:
  A lane that tests changes in batches. Choosing the batch size, pipeline duration
  and share of bad changes shows the suspects behind one red run and how many
  changes are decided per day at each batch size.
batch: 8
minutes: 30
bad: 5
guide:
  - "**Squares with a question mark** are the changes tested in one run. If that run
    is red, any of them may be the cause."
  - "**Each row** is a batch size. Its number is how many changes the lane can
    merge or reject in an 8-hour day, at the settings above."
  - "**The arrow** marks your batch size. Bar lengths compare the rows with each
    other, so read the numbers when you change the duration."
  - "**Assumptions:** one lane, and faults that are independent and always
    caught. A red batch splits in half until each bad change is alone. Real
    queues differ."
  - "Set bad changes to 5% and look for the best row. Then set it to 30% and watch
    the order of the rows turn over."
```

_Figure: Batching multiplies capacity while bad changes are rare, and lowers it
when they are common._

The reason is arithmetic. A 30-minute pipeline has room for 16 runs in 8 hours.
A batch of 8 costs one run when it is green. At 5% bad changes, all 8 are good
with a chance of 0.95⁸, or 66%, so about a third of the first runs are red. With
the splitting, the model needs 3.2 runs per batch on average. So 16 runs decide
16 ÷ 3.2 × 8 = 40 changes, against 16 when each change runs alone.

At 30% bad changes, almost every batch of 8 is red, and it needs 10 runs on
average. The same 16 runs then decide about 13 changes, fewer than without
batches.

**When the mainline breaks anyway**, treat it as the team's first priority.
Others are building on broken code. Fowler's advice is that reverting the faulty
commit is usually the best fix, unless the repair is obvious[^fowler]. A revert
restores a known good state quickly, and the author can then debug without
blocking anyone. Not everyone has to stop. A couple of people are usually
enough[^fowler].

### What the evidence says

DORA (DevOps Research and Assessment) is a long-running research program on
software delivery. Its _DORA metrics_ are five measures for one application or
service, as of December 2026[^dora]:

| Group       | Metric                          | What it measures                                               |
| ----------- | ------------------------------- | -------------------------------------------------------------- |
| Throughput  | Change lead time                | Time from commit to running in production                      |
| Throughput  | Deployment frequency            | How often you deploy                                           |
| Throughput  | Failed deployment recovery time | Time to recover from a deployment that needed immediate action |
| Instability | Change fail rate                | Share of deployments that need immediate action                |
| Instability | Deployment rework rate          | Share of deployments that are unplanned, caused by an incident |

The set has changed, so check which version a report uses. DORA began with four
measures. In 2023 it replaced _time to restore service_ with failed deployment
recovery time. The new measure leaves out outages with other causes, such as a
data center failure. In 2024 DORA added the rework rate[^history]. Recovery time
was once a stability measure, and DORA now counts it under throughput[^history].

DORA reports that the metrics predict better organizational performance, and
that for most teams speed and stability go together rather than trading
off[^dora].

Read that claim with its limits:

- DORA's research is built on survey questions, and DORA does not share the raw
  data[^faq]. Answers that move together in a survey do not prove that one thing
  causes the other.
- Sallin and colleagues wrote in 2021 that teams often collect these numbers by
  hand or by survey, with few data points[^sallin].
- DORA warns against making a metric a target, because people then game it. It
  also warns against comparing very different applications[^dora].
- The metrics say how changes flow. They do not say whether the changes were
  worth making. That is an inference from their definitions.

For CI itself, Soares and colleagues reviewed 101 studies published from 2003
to 2019. They found positive associations, for example with productivity and
better testing. They also found negative ones, such as extra effort for
developers and false confidence in weak tests. However, 42.5% of the studies
gave no explicit criteria for which projects used CI[^soares]. So "CI improves
quality" is plausible and widely reported, but it rests on studies that do not
agree on what CI is.

## Trade-offs

| Choice                 | You gain                             | You pay                                                               |
| ---------------------- | ------------------------------------ | --------------------------------------------------------------------- |
| Test before merge      | A mainline that stays green          | A wait for every change, and a queue at high volume                   |
| Test after merge       | No waiting to merge                  | A broken mainline that others build on, until someone reverts         |
| Batches in the queue   | More changes per run                 | More suspects per red run, and extra runs to find the bad one         |
| Test selection         | Shorter, cheaper runs                | Some failures show up later, in a full run                            |
| Shared build cache     | Skipped work on every machine        | A cache to secure, and wrong output if an input is missing from a key |
| Continuous deployment  | Small releases and fast feedback     | You must trust the automated checks and be able to roll back          |
| Long branches, late CI | Unfinished work stays out of the way | Large merges of unpredictable length, and late discovery of conflicts |

You can combine the first two rows. Put the checks that are fast and fail often
before the merge. Move a slow check after it only when the queue cannot keep up,
and when somebody will revert as soon as that check fails.

CI is not free, and it does not fit everyone. Fowler says it suits a committed
and skilled team with good tests. A classical open-source project, with one or
two part-time maintainers and many contributors they barely know, is a poor fit.
Such projects led to feature branches and
[pull requests](../working-in-a-team/code-review.md)[^fowler].

## Failure modes

- **A green build that means nothing.** If the tests check little, merging often
  only spreads bugs faster. Fowler calls self-testing code a condition for
  CI[^fowler].
- **A mainline that stays red.** Once people expect it, they stop reading
  failures, and new faults hide behind old ones.
- **[A trusted pipeline, attacked](../../system-design/security/software-supply-chain.md#the-pipeline-is-a-target).**
  The pipeline runs code from changes while it holds the keys to production, so
  attackers increasingly target it[^owasp]. Give each job only the access it
  needs[^pbac].

## Worked example

**The situation.** A team sends 40 changes a day to its mainline through one
merge queue. The pipeline takes 30 minutes: build 8, unit tests 4, integration
tests 10, and end-to-end tests 8. About 5% of changes are bad. The working day
is 8 hours. These are givens of the exercise, and the model's assumptions from
the figure apply.

**Step 1 — Count one at a time.** The day holds 480 / 30 = 16 runs, so the lane
decides 16 changes. That is far below 40, and the queue grows without end.

**Step 2 — Try batching.** The model gives the best result at a batch of 8, with
about 40 changes a day. That only equals the arrivals, so the lane would be busy
all day with no room for a bad morning. A third of the first runs would be red,
each with 8 suspects.

**Step 3 — Shorten the run.** Cache the build (8 minutes becomes 3). Select
affected tests (unit 4 becomes 2, integration 10 becomes 5). Move the end-to-end
tests out of the queue, to run after the merge. The queue now takes 10 minutes.
These new timings are givens, and you would measure your own. The chart still
assumes that the queue catches every bad change, although some now slip through
to the end-to-end run.

```chart
type: bar
title: Changes the lane can decide in one day
subtitle: 5% of changes bad, 8-hour day. The team sends 40 a day
labels: ["batch 1", "batch 2", "batch 4", "batch 8", "batch 16", "batch 32"]
series:
  - name: 30-minute pipeline
    values: [16, 27, 36, 40, 39, 38]
  - name: 10-minute pipeline
    values: [48, 80, 109, 120, 118, 113]
source: Model, `scripts/experiments/continuous-integration.ts`.
```

_Figure: A shorter pipeline gives more room than any batch size does._

**Step 4 — Choose the batch.** With a 10-minute run, one change at a time
decides 48 a day. Arrivals would fill 40 of 48, or 83% of the lane, which leaves
little room for a burst. A batch of 2 decides 80, so the lane is half busy, and
a red run has only 2 suspects. Take the batch of 2.

**Step 5 — Handle the tests you moved.** Run the end-to-end tests back to back
on the latest mainline. Queue runs take 10 minutes, so at most one batch lands
during an 8-minute run. A red run therefore points at one batch of at most 2
changes, if the tests are not flaky. Revert that batch. A release then takes the
artifact whose end-to-end run passed, not a fresh build.

**Step 6 — Name what this did not solve.**

- A fault that no test checks still passes, so releases still need a gradual
  rollout and monitoring.
- Test selection can skip a test that mattered. A nightly full run bounds how
  long that stays hidden.

**The result.** A 10-minute queue with batches of 2 handles twice the team's
load, keeps two suspects per red run, and releases only tested artifacts.

## In an interview

**Bring it up when** the question is how a change reaches production safely, or
how a team or a repository keeps moving as it grows.

**Say it in one breath:** "Everyone merges small changes into the mainline
daily. A fast stage builds one artifact and runs quick tests, and that same
artifact is promoted through slower checks. A queue tests changes in
combination, and a red mainline gets reverted first and debugged second. All of
this needs tests you trust and a pipeline somebody owns."

**Expect these follow-ups:**

- Why not rebuild for each environment?
- How can two passing changes break the mainline?
- The pipeline takes an hour. What do you do first?
- How could a team game its delivery metrics?

## Self-check

<details>
<summary>A team's server tests every branch, and branches live for two weeks. Is that continuous integration?</summary>

No. The server checks each branch alone, so nobody's work meets anybody else's
until the merge. CI is defined by merging into the mainline often.

</details>

<details>
<summary>Two changes each pass, and the mainline fails after both merge. What happened, and what prevents it?</summary>

A semantic merge conflict: the text merged, but the meaning did not fit, and
neither change was tested with the other. A merge queue prevents it by testing
each change on top of the ones ahead of it, as far as the tests can see.

</details>

<details>
<summary>When does a bigger batch lower throughput?</summary>

When bad changes are common. Most batches are then red, and each red batch costs
extra runs to split. In the model, at 30% bad changes, one at a time is at least
as good as a batch of 2. It also beats every larger batch.

</details>

## Related

- [Trunk-Based Development](./trunk-based-development.md) — the branching habits
  that make daily merging possible.
- [Feature Flags](./feature-flags.md) — how unfinished work can sit in the
  mainline without reaching users.
- [Canary and Blue-Green Deployments](../../system-design/operations/deployment-strategies.md)
  — the last stage, where the artifact meets real traffic.
- [What to Test, and Where](../testing/testing-strategy.md) — which tests belong
  in the fast stage and which later.
- [Flaky Tests](../testing/flaky-tests.md) — the failures that make people
  ignore a red build.
- [Parallel Coding Agents](../../ai-engineering/agentic-coding/parallel-coding-agents.md)
  — the merge queue, and what happens when many agents feed it.

## Sources

[^fowler]:
    Martin Fowler. "Continuous Integration." martinfowler.com, revised 2024.
    <https://martinfowler.com/articles/continuousIntegration.html>

[^fowlercd]:
    Martin Fowler. "Continuous Delivery." martinfowler.com, 2013, updated 2014.
    <https://martinfowler.com/bliki/ContinuousDelivery.html>

[^patterns]:
    Jez Humble. "Patterns." continuousdelivery.com. Accessed December 2026.
    <https://continuousdelivery.com/implementing/patterns/>

[^bazel]:
    Bazel. "Remote Caching." Accessed December 2026.
    <https://bazel.build/remote/caching>

[^gradle]:
    Gradle. "Build Cache." Gradle User Manual. Accessed December 2026.
    <https://docs.gradle.org/current/userguide/build_cache.html>

[^meta]:
    Machalica, Samylkin, Porth, Chandra. "Predictive Test Selection."
    ICSE-SEIP 2019. <https://arxiv.org/pdf/1810.05286>

[^uber]:
    Ananthanarayanan et al. "Keeping Master Green at Scale." EuroSys 2019.
    <https://www.masoud.io/docs/eurosys19.pdf>

[^bors]:
    Bors. "Bors-NG." Project home page, deprecated since 2023. Accessed
    December 2026. <https://bors.tech/>

[^dora]:
    Nathen Harvey. "DORA's software delivery performance metrics." DORA, updated
    January 2026. <https://dora.dev/guides/dora-metrics/>

[^history]:
    Nathen Harvey. "A history of DORA's software delivery metrics." DORA,
    January 2026. <https://dora.dev/insights/dora-metrics-history/>

[^faq]:
    DORA. "Frequently asked questions." Accessed December 2026.
    <https://dora.dev/faq/>

[^sallin]:
    Sallin, Kropp, Anslow, Quilty, Meier. "Measuring Software Delivery
    Performance Using the Four Key Metrics of DevOps." XP 2021.
    <https://doi.org/10.1007/978-3-030-78098-2_7>

[^soares]:
    Soares, Sizilio, Santos, da Costa, Kulesza. "The Effects of Continuous
    Integration on Software Development: a Systematic Literature Review."
    Empirical Software Engineering, 2022. Preprint:
    <https://arxiv.org/abs/2103.05451>

[^owasp]:
    OWASP. "Top 10 CI/CD Security Risks." Accessed December 2026.
    <https://owasp.org/projects/top-10-cicd-security-risks>

[^pbac]:
    OWASP. "CICD-SEC-5: Insufficient PBAC (Pipeline-Based Access Controls)."
    Accessed December 2026.
    <https://owasp.github.io/www-project-top-10-ci-cd-security-risks/CICD-SEC-05-Insufficient-PBAC>
