---
title: Flaky Tests
summary:
  A flaky test passes and fails on the same code, so a large suite turns red
  without a bug, and the usual cure of retrying can hide a real one.
type: concept
status: reviewed
tags: [testing, concurrency]
last-verified: 2026-12-30
aliases: [flaky test, test flakiness]
terms:
  Test order dependency: "#where-flakiness-comes-from"
  Test quarantine: "#retries-and-quarantine"
requires:
  - ./testing-strategy.md
---

# Flaky Tests

## TL;DR

- A _flaky test_ passes on one run and fails on another, although the code did
  not change.
- Small rates add up. With 1,000 tests that each fail 0.1% of the time, correct
  code gets a red build 63% of the time.
- The common causes are waiting wrongly for asynchronous work, concurrency
  between threads, and tests that depend on the order they run in.
- A retry hides noise and also hides real races, because it asks only for one
  pass. So record every retry.
- Move a known flaky test out of the blocking suite, with a named owner and a
  deadline. Then fix the cause by controlling time, order, and shared state.

## Why it matters

A team runs its tests before it merges a change, and a red result means "do not
merge yet". That rule works only while red means something is wrong. A flaky
test breaks it, because its failure says nothing certain about the change.

Priya changes how a queue marks orders as paid. One unrelated test fails, so she
presses "run again", and it passes. A week later she edits the same code, and a
test of the queue fails. She presses again, it passes, and she merges. This time
her change had added a race, and some orders now stay unpaid.

People learn this habit. It costs time on every false alarm, and it also teaches
them to dismiss true alarms. Google reported in 2016 that engineers sometimes
dismissed a failure as flaky, and later found that the code had caused
it[^micco].

## How it works

### What a flaky test costs

Suppose each test in a suite fails on correct code with probability _p_, which
is its _flake rate_. Assume for now that the failures are independent, so one
test failing says nothing about another.

1. One test passes with probability 1 − _p_.
2. A build is green only if all _n_ tests pass, which has probability (1 −
   _p_)<sup>_n_</sup>.
3. So correct code gets a red build with probability 1 − (1 −
   _p_)<sup>_n_</sup>.

The exponent is what hurts. A test that fails once in 1,000 runs looks fine on a
laptop, but 1,000 such tests make most builds red.

```chart
type: line
title: Builds that are red although the code is correct
subtitle: No retries, independent failures, by number of tests
unit: "%"
labels: ["100", "300", "1,000", "3,000", "10,000"]
xLabel: Tests in the suite (steps are not evenly spaced)
series:
  - name: Flake rate 0.01%
    values: [1, 3, 9.5, 25.9, 63.2]
  - name: Flake rate 0.1%
    values: [9.5, 25.9, 63.2, 95, 100]
  - name: Flake rate 1%
    values: [63.4, 95.1, 100, 100, 100]
source: Model, `scripts/experiments/flaky-tests.ts`.
```

_Figure: A rate that is harmless in a small suite makes a large suite red most
of the time._

Turned around, the formula gives a budget. Say you want under 1% false red
builds from 1,000 tests. Each test may then fail about 0.001% of the time at
most, which is once in 100,000 runs.

Real failures are often not independent. A 2026 study analyzed 10,000 or more
runs of the test suite in each of 36 Java and Python projects[^systemic]. It
found that 77% of the flaky tests belonged to clusters that tended to fail in
the same runs. Only 14 of the projects had such a cluster, though. Network
problems and unstable external services were the most common themes. When tests
fail together, the same flake rate per test gives fewer red builds than the
formula predicts. Each red build then holds more failures, and one fix may
repair a whole cluster.

Large companies report the same pressure. These are their own measurements of
their own systems:

- At Google in 2016, about 1.5% of all test runs gave a flaky result, and almost
  16% of tests showed some flakiness. About 84% of the changes from passing to
  failing that its servers saw involved a flaky test[^micco].
- A Google analysis in 2017 found flaky runs in 0.5% of small tests, 1.6% of
  medium tests, and 14% of large tests over one week[^listfield]. Size here is a
  label that the author of the test chose. The same analysis found that
  flakiness also rose with the memory a test used.
- GitHub reported in 2020 that 1 in 11 commits in its main codebase had a red
  build from a flaky test. It then built a system that reruns a failed test,
  keeps the build green if the failure proves flaky, and records it. The figure
  fell to 1 in 200[^github]. So the drop counts red builds avoided, which is not
  the same as flaky tests repaired.

### Where flakiness comes from

A test is flaky when something that decides its result is not fixed by the code
and the test. The first large study read 201 commits that likely fixed flaky
tests in 51 Apache projects[^luo]. It could classify 161 of them, and three
causes led:

- **Async wait** (45%). The test starts work that finishes later, and does not
  wait for it properly. A typical case is a fixed pause, such as two seconds,
  which is sometimes too short.
- **Concurrency** (20%). Threads interleave in an order nobody planned, which
  includes
  [data races](../../system-design/concurrency-and-transactions/concurrency-primitives.md#races-and-the-critical-section)
  and deadlocks.
- **Test order dependency** (12%). The result depends on which tests ran before,
  because tests share state such as a static variable, a file, or a database
  row.

The other causes it found were leaked resources, the network, the clock, input
and output, random numbers, floating point, and collections with no fixed order.

Do not compare the percentages across studies. Each found its flaky tests in a
different way and counted a different thing: fix commits, tests, or issue
reports. The categories differ too. For example, the SAP study counts timeouts
as their own cause, and the Apache study has no such category.

| Study                            | What it examined                                        | Leading causes                                                               |
| -------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Luo and others, 2014[^luo]       | 161 classified fix commits, Apache projects             | Async wait 45%, concurrency 20%, order 12%                                   |
| Lam and others, 2019[^lam]       | 422 flaky tests found by reruns in 82 Java projects     | Order dependency 50.5%, everything else 49.5%                                |
| Gruber and others, 2021[^gruber] | 7,571 flaky tests found by 400 runs in Python projects  | Order dependency 59%, test infrastructure 28%, everything else 13%           |
| Berndt and others, 2026[^hana]   | 559 fixed flaky-test reports from the SAP HANA database | Concurrency 23%, timeouts 16%, brittle assertions and configuration 10% each |

The two rerun studies shuffled the test order on purpose, so they are good at
finding order dependencies and weaker at finding rare timing faults. The authors
of the Java study say that their tool likely missed many of the other
kind[^lam]. In the SAP study, language models assigned most of the labels. On 50
reports that the authors labeled by hand, the agreement was substantial but far
from complete[^hana].

The source of the randomness is not always in the test. In the Apache study, 24%
of the fixes changed the code under test, and 94% of those fixed a bug
there[^luo]. So a flaky test is sometimes the only witness of a real defect.

The same study found that 78% of the flaky tests were flaky from the day they
were written[^luo]. That makes the moment a test is added a cheap place to catch
it.

### Telling a flake from a bug

The usual definition is narrow and practical: the same code gave both a pass and
a failure[^micco]. A rerun can prove it, because one pass after one failure is
enough. It cannot prove the opposite.

If a failure happens with probability _f_ on each run, then _k_ reruns all fail
with probability _f_<sup>_k_</sup>. A test that fails 90% of the time still
fails three reruns in a row 73% of the time, and looks like a broken build. The
Python study looked at flakiness that does not come from test order. It
estimated that 170 passing reruns are needed to be 95% sure that a test is not
flaky in this way[^gruber].

A pass on a rerun also leaves the important question open. It shows that the
outcome is not fixed, and says nothing about where the randomness lives. To find
out, change one condition at a time. In 2020, GitHub described rerunning a
failed test three ways[^github]:

- in the same process, where a pass points to randomness or a race,
- in the same process with the clock moved into the future, which exposes wrong
  assumptions about dates,
- on a different host, where a pass after the other two failed points to order
  dependency or shared state.

```mermaid
flowchart TD
    accTitle: Triage of a failed test
    accDescr: A failed test is rerun. If it never passes, treat it as a bug in the change. If it passes, record it and ask whether the change could cause it. If so, investigate before merging, and if not, assign it to an owner.
    A[Test fails] --> B[Rerun on same code]
    B -->|never passes| C[Treat as a real bug]
    B -->|passes| D[Record as flaky]
    D --> E{Could this change<br/>cause it?}
    E -->|yes| F[Investigate<br/>before merge]
    E -->|no| G[Assign an owner]
```

_Figure: A pass on rerun starts the investigation. It does not end it._

Both of Priya's failures passed on a rerun, so both are recorded as flaky. They
part at the second question. The first test had nothing to do with her change,
so it goes to an owner. The second checked the code she had just edited, so it
needs a look before the merge.

History helps, but it can mislead too. A study read 10,000 builds of the
Chromium browser. There, a failed test ran again up to five times, and a pass on
any rerun did not fail the build[^haben]. Of the tests that revealed a real
regression at some point, 38.3% had also been flaky in other builds. A rule such
as "ignore tests that have flaked before" would therefore throw away many true
alarms.

### Retries and quarantine

A _retry_ runs a failed test again and accepts a pass. With _r_ retries a test
fails the build only if all _r_ + 1 attempts fail. If attempts are independent,
a flake rate of _p_ becomes _p_<sup>_r_+1</sup>. So 1,000 tests at 0.1% with one
retry give a red build only 0.1% of the time.

The same arithmetic applies to a real bug that shows up only sometimes. Say your
change adds a race that fails one test in 20% of runs. Without retries the build
catches it 20% of the time. With one retry it catches it 4% of the time, so the
racing test passes in 96% of such builds. The retry cannot tell your race from
noise, because both look like "failed once, then passed".

```figure
name: flaky-suite
alt:
  Two grids of 100 builds. The first shows how many builds of correct code turn
  red because of flaky tests. The second shows how many builds that contain a
  race catch it. Adding retries removes crossed cells from both grids.
rate: 0.1
tests: 1000
retries: 0
race: 20
guide:
  - "**Each grid** stands for 100 builds, rounded to whole builds. The heading
    above it gives the exact share."
  - "**A crossed cell** is a red build and an empty cell is a green one."
  - "**The left grid** is correct code, so every crossed cell there is a false
    alarm."
  - "**The right grid** is code with a race in one test. An empty cell there is
    a build in which that test passed, so the race was missed. Red results from
    other flaky tests are left out, because they say nothing about the race."
  - "**Race fails** is how often the racing test fails in a single run."
  - "**This is a model** in which every attempt is independent. Real retries
    often are not."
  - "Start with no retries and add one. Watch the left grid clear, which is what
    you wanted, and the right grid clear too."
```

_Figure: The retry that removes the false alarms removes most of the true ones._

The figure opens with 63 crossed cells on the left and 20 on the right. One
retry clears the left grid, and the right one keeps 4. A second retry has almost
nothing left to remove on the left, but it takes 3 of those 4. So at this flake
rate, every retry after the first mostly costs you detection.

Retries are still a reasonable tool if their results stay visible. Playwright, a
browser testing tool, leaves retries off by default. When they are on, it
reports a test that failed and then passed as "flaky", apart from
"passed"[^playwright]. Whatever tool you use, keep that record and act on it. A
retry without a record turns a signal into silence.

_Test quarantine_ moves a known flaky test out of the set that can block a
merge. The test keeps running where its results are recorded, and somebody has
to repair it. The gain is that other people's builds stop failing for this
reason. The price is that the behavior it checked is now unguarded. Google's
2016 description of its automatic quarantine warns that it could easily hide a
real race[^micco].

So a quarantine needs limits, or it becomes a place where tests are forgotten:

- **An owner**, a named person or team, assigned when the test moves. GitHub's
  2020 system opened an issue for each high-impact flaky test. It assigned the
  people who last changed the test or the related code[^github].
- **A deadline**. Martin Fowler suggests a limit on time, such as a week, or on
  count, such as eight tests at once[^fowler].
- **An outcome**. At the deadline the owner fixes the test, replaces it with a
  better one, or deletes it and says which behavior is no longer checked.

### Fixing the cause

Each common cause has a matching repair: take control of the thing that varies.

**Wait for the event, not for the clock.** A fixed pause guesses how long work
takes, and a loaded build machine breaks the guess. In the Apache study, all 20
fixes that added or lengthened a pause only made failure less likely. Of 42
fixes that used a wait for a condition, 23 removed the flakiness[^luo].
[Poll for the state you need](../../frontend-engineering/frontend-in-practice/testing-user-interfaces.md#waiting-without-sleeping),
or await a signal from the code, with a generous upper limit.

```ts
// Flaky: hopes that the worker finishes within 100 ms.
await queue.publish(order);
await sleep(100);
expect(await store.status(order.id)).toBe("paid");

// Waits for the result itself, and gives up after 5 seconds.
await queue.publish(order);
await until(async () => (await store.status(order.id)) === "paid", 5_000);

async function until(done: () => Promise<boolean>, limitMs: number) {
  const end = performance.now() + limitMs;
  while (!(await done())) {
    if (performance.now() > end) throw new Error(`not done in ${limitMs} ms`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
```

Picture a worker that takes 40 ms on a laptop and 130 ms on a loaded build
machine. The first version passes on the laptop. On the build machine it looks
after 100 ms, finds no `paid` yet, and fails although the code is right. A pause
of 200 ms would move the limit and slow down every run. The second version goes
on soon after the status changes, on either machine.

**Control time.** A test that reads the real clock behaves differently at
midnight, at month end, or on a slow machine. Pass the clock in as a parameter,
so the test chooses the moment. Many test tools also offer fake timers. Jest,
for example, replaces `setTimeout` and related functions so that the test
advances time by hand[^jest]. The
[wall clock and the monotonic clock](../../system-design/distributed-coordination/time-and-clocks.md#two-clocks-on-every-machine)
are different things, and a fake must cover the one your code reads.

**Control order.** One test inserts a user and leaves the row behind. A later
test expects an empty table. It passes alone and fails after the first, so the
test that turns red is not the one at fault. Each test should create the state
it needs and remove it afterwards, or get a fresh copy. Then shuffle the order
in your builds, so a hidden dependency shows up early. Go's `-shuffle` flag does
this, is off by default, and reports the random seed so that you can repeat a
failing order[^go].

**Control shared resources.** Give each test its own data, temporary directory,
and network port. Replace a remote service you do not control with a
[test double](./test-doubles.md), a stand-in that answers as you tell it. Keep a
smaller set of tests against the real service, because a double can drift from
it.

**Control randomness.** Seed generators and print the seed on failure. Do not
assert an order that the code does not promise.

**Then check the fix.** One green run proves little. Take a test that used to
fail 2% of the time. If it still did, 149 green runs in a row would happen less
than 5% of the time. So such a streak is good evidence that the rate fell. It
does not show that the rate is zero. To get the same confidence that it is below
0.2%, you need about 1,500 green runs.

## Trade-offs

| Response             | What you get               | What it costs                               | Use it when                                  |
| -------------------- | -------------------------- | ------------------------------------------- | -------------------------------------------- |
| Fix the cause        | A trustworthy test         | Investigation time, sometimes a lot         | Always the goal                              |
| Retry and record     | Fewer false alarms today   | Rare real bugs pass, and builds take longer | Large tests with noise you cannot remove yet |
| Retry silently       | Green builds               | Nobody learns that anything is wrong        | Avoid it                                     |
| Quarantine           | The build unblocks at once | That behavior is unguarded until the fix    | A test fails often and has an owner          |
| Delete               | No noise and no upkeep     | The check is gone for good                  | Another test already covers the behavior     |
| Write a smaller test | Fewer moving parts to vary | Less proof that the parts work together     | The large test checked local logic           |

Two questions are still open in practice. The first is how much flakiness is
acceptable. Meta's engineers argued in 2020 that all real tests are flaky to
some degree, so the useful measure is how flaky each one is[^meta]. That is one
company's position, and it leads to thresholds and scores rather than a rule of
zero. The second is effort. GitHub found that only 0.4% of its flaky tests had
failed 100 times or more. So it spends human attention on the tests with the
most impact[^github]. A team with a small suite may reasonably fix every one.

## Worked example

**The situation.** A team's [merge build](../delivery/continuous-integration.md)
runs 2,000 tests. History shows that 30 of them fail about 2% of the time each
on correct code, and the rest are stable. A developer's change adds a race that
fails its new test in 10% of runs. These are givens of the exercise. The team
wants builds it can believe without letting the race in.

**Step 1 — Measure the damage.** Only the 30 tests matter, so the chance of a
false red build is 1 − 0.98<sup>30</sup>, which is 45.5%. Nearly every second
correct change is blocked.

**Step 2 — Try the quick answer.** Two retries turn each 2% rate into 0.0008%,
and false red builds drop to 0.024%. The same setting catches the new race only
if it fails three times in a row, which happens 0.1% of the time. Even across 20
builds, the chance of ever seeing it is 2%. Without retries it is 87.8%.

**Step 3 — Quarantine the known 30 instead.** Move them out of the blocking
suite, run them in a separate job that records results, and give each one an
owner and a date. Retries stay off for the blocking suite. The 30 known rates no
longer block anyone, and the new race is caught in 10% of builds.

**Step 4 — Attack new flakiness at the door.** A 10% chance per build is still
weak. So the build runs every new or changed test 30 times. A race that fails
10% of runs then shows up with 95.8% probability, and the author sees it before
merging. This catches only what appears in 30 runs on that machine.

**Step 5 — Repair by cause.** The owners rerun each quarantined test with
shuffled order, with a moved clock, and alone on a fresh host. Each answer
points to a repair from [Fixing the cause](#fixing-the-cause). A test returns to
the blocking suite after 149 green runs.

**What this did not solve.** The 30 quarantined behaviors can break unnoticed
until their tests return. A race that fails once in 10,000 runs will very likely
pass the 30-run check. It needs other tools, such as review of the shared state
or [tests that generate many inputs](./property-based-testing.md).

```chart
type: bar
title: Three policies on the same build
subtitle: Givens of the worked example, independent runs
unit: "%"
labels: ["No action", "2 retries everywhere", "Quarantine and 30 runs"]
series:
  - name: Correct code, build red
    values: [45.5, 0.024, 0]
  - name: Race caught before merge
    values: [10, 0.1, 95.8]
source:
  Model, `scripts/experiments/flaky-tests.ts`. The zero assumes that no other
  test in the blocking suite flakes. "Caught" means that the racing test fails.
```

_Figure: Only the third policy lowers the false alarms and also raises the
chance of stopping the race._

**The result.** The team has no blanket retries, 30 owned tests in quarantine,
and 30 runs for each new test. Builds are believable again, and the race will
very likely be stopped.

## In an interview

**Bring it up when** the talk turns to test suites, build pipelines, or a team
that no longer trusts red builds.

**Say it in one breath:** "A small flake rate per test compounds across the
suite. I would measure it, quarantine the worst tests with an owner and a
deadline, and fix causes by controlling time, order, and shared state. Retries
need to be recorded, because they also hide real races."

**Show the arithmetic** with round numbers: 1,000 tests at 0.1% gives 63% false
red builds.

**Expect these follow-ups:**

- How do you know a failure is flaky and not a bug?
- Would you turn on automatic retries? What would you log?
- What stops the quarantine from growing forever?
- A test passes alone and fails in the full run. Where do you look?

## Self-check

<details>
<summary>A suite has 500 tests, and each fails 0.2% of the time on correct code. Is a red build surprising?</summary>

No. Green needs all 500 to pass, which has probability 0.998<sup>500</sup>,
about 37%. So about 63% of builds are red, assuming the failures are
independent.

</details>

<details>
<summary>Why can one retry let a real bug through?</summary>

It passes the test if either attempt passes. A race that fails 20% of runs fails
both attempts only 4% of the time, so the race goes unnoticed in the other 96%.

</details>

<details>
<summary>A test passes alone and fails in the full suite. What is the likely cause?</summary>

Order dependency or another shared resource. Some earlier test leaves state
behind, or this test relies on state that only another test creates. Shuffle the
order, record the seed, and look at static variables, files, ports, and database
rows.

</details>

## Related

- [What to Test, and Where](./testing-strategy.md) — why larger tests cost more,
  and how to place a check at a smaller level.
- [Test Doubles](./test-doubles.md) — stand-ins that remove the network and
  other services from a test.
- [Property-Based Testing and Fuzzing](./property-based-testing.md) — random
  inputs with a seed, so a failure can be repeated.
- [Concurrency Primitives](../../system-design/concurrency-and-transactions/concurrency-primitives.md)
  — the locks and atomic operations that remove a race.
- [Time, Clocks, and Ordering](../../system-design/distributed-coordination/time-and-clocks.md)
  — why two reads of a clock can surprise a test.
- [Timeouts, Retries, and Jitter](../../system-design/reliability/timeouts-and-retries.md)
  — retries in production, where they also have a cost.
- [Verification Loops](../../ai-engineering/agentic-coding/verification-loops.md)
  — a coding agent that acts on test results is misled by flaky ones.

## Sources

[^micco]:
    John Micco. "Flaky Tests at Google and How We Mitigate Them." Google Testing
    Blog, 2016.
    <https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html>

[^listfield]:
    Jeff Listfield. "Where do our flaky tests come from?" Google Testing
    Blog, 2017.
    <https://testing.googleblog.com/2017/04/where-do-our-flaky-tests-come-from.html>

[^github]:
    Jordan Raine. "Reducing flaky builds by 18x." The GitHub Blog, 2020.
    <https://blog.github.com/engineering/engineering-principles/reducing-flaky-builds-by-18x/>

[^meta]:
    Machalica, Chmiel, Swierc, Sakevych. "How do you test your tests?"
    Engineering at Meta, 2020.
    <https://engineering.fb.com/2020/12/10/developer-tools/probabilistic-flakiness/>

[^luo]:
    Luo, Hariri, Eloussi, Marinov. "An Empirical Analysis of Flaky Tests."
    FSE 2014.
    <https://mir.cs.illinois.edu/marinov/publications/LuoETAL14FlakyTestsAnalysis.pdf>

[^lam]:
    Lam, Oei, Shi, Marinov, Xie. "iDFlakies: A Framework for Detecting and
    Partially Classifying Flaky Tests." ICST 2019.
    <https://mir.cs.illinois.edu/marinov/publications/LamETAL19iDFlakies.pdf>

[^gruber]:
    Gruber, Lukasczyk, Kroiß, Fraser. "An Empirical Study of Flaky Tests in
    Python." ICST 2021. <https://arxiv.org/abs/2101.09077>

[^hana]:
    Berndt, Bach, Baltes. "Flaky Tests in a Large Industrial Database Management
    System: An Empirical Study of Fixed Issue Reports for SAP HANA." FTW 2026.
    <https://arxiv.org/abs/2602.03556>

[^systemic]:
    Parry, Kapfhammer, Hilton, McMinn. "Systemic Flakiness: A Study of Flaky
    Test Failure Co-Occurrence Using Java and Python Projects." IEEE
    Transactions on Software Engineering, 2026.
    <https://philmcminn.com/publications/parry2026b.pdf>

[^haben]:
    Haben, Habchi, Papadakis, Cordy, Le Traon. "The Importance of Discerning
    Flaky from Fault-triggering Test Failures: A Case Study on the Chromium CI."
    arXiv, 2023. <https://arxiv.org/abs/2302.10594>

[^fowler]:
    Martin Fowler. "Eradicating Non-Determinism in Tests."
    martinfowler.com, 2011.
    <https://martinfowler.com/articles/nonDeterminism.html>

[^playwright]:
    Playwright. "Retries." Accessed December 2026.
    <https://playwright.dev/docs/test-retries>

[^jest]:
    Jest. "Timer Mocks." Accessed December 2026.
    <https://jestjs.io/docs/timer-mocks>

[^go]:
    The Go Authors. "Command go: Testing flags." Accessed December 2026.
    <https://pkg.go.dev/cmd/go>
