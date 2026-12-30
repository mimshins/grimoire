---
title: Code Review
summary:
  Another developer reads a change before or after it merges, which mostly
  improves maintainability and spreads knowledge, and costs waiting time.
type: concept
status: reviewed
tags: [code-review, teamwork, code-quality]
last-verified: 2026-12-30
aliases: [peer review, pull request review]
terms:
  Review nit: "#reviewing-well"
  Review turnaround time: "#waiting"
  Pair programming: "#alternatives-to-a-gate"
  Post-commit review: "#alternatives-to-a-gate"
  Ship/Show/Ask: "#alternatives-to-a-gate"
requires:
  - ./design-docs.md
---

# Code Review

## TL;DR

- In **code review**, someone other than the author reads a change. Studies
  found more problems of _maintainability_ (how easy the code is to understand
  and modify) than bugs.
- A small, self-contained change is easier to review well. The evidence that a
  smaller change means fewer bugs is weaker than the common advice suggests.
- The author's main cost is often **waiting**. When reviewers are busy most of
  their review time, the queue grows very fast.
- Say why you ask for something, and say how much it matters. Mark optional
  points so that they do not block the change.
- Let machines check format and known mistakes. Keep people for intent, design
  and whether the next reader will understand.

## Why it matters

A developer who has just written a change is a poor reader of it. Omar gives a
background worker a retry that should stop after five attempts, but his code
never counts them. He knows what he meant, so he may read the limit into the
code although it is not there. His colleague Jun has only the code and the
description, which is also all that the next maintainer will have. She asks
where the attempts are counted.

So many teams make review a gate. A _change_ is proposed as a set of edits,
often called a _pull request_, and it cannot merge until a reviewer approves it.
This gate costs the reviewer's attention and the author's time, so you need to
know what it buys.

## How it works

### What review finds

```mermaid
flowchart TD
    accTitle: One round of code review
    accDescr: The author sends a change, automated checks run, the change waits for a reviewer, the reviewer comments, and the author updates it until it is approved and merged.
    A["Author sends change"] --> C["Automated checks"]
    C --> Q["Waits for reviewer"]
    Q --> R["Reviewer reads"]
    R -->|comments| F["Author updates"]
    F --> Q
    R -->|approves| M["Merge"]
```

_Figure: Every round of comments sends the change back to wait for the reviewer
again._

Count the visits to the waiting box. A change that gets comments twice waits
three times before it merges, however short each reading is. So a reviewer who
gives all the comments in the first round can save the author a whole wait.

People often expect review to be a bug hunt. In a 2013 study at Microsoft,
Bacchelli and Bird observed, interviewed and surveyed developers, and sorted 570
review comments. Finding defects was the top stated motive. Yet defect comments
were only 14% of the sample, mostly small logic errors. Code improvements, such
as readability and unused code, were 29%[^bacchelli].

Mäntylä and Lassenius classified what reviews found in nine sessions at one
software company and 23 student sessions. A _defect_ there meant any agreed
quality problem, not only a bug. About 75% of the defects did not change what
the software visibly did. They made it harder to understand or modify[^mantyla].
The industrial reviews in this study were meetings, so the exact share may not
carry over to comments on a diff.

Review has other results that leave no defect behind. At Google, the stated aim
from the start was code that other developers can understand. In a 2018 case
study, developers there also expected teaching, keeping team conventions,
guarding parts of the code and preventing accidents[^sadowski]. Google also
requires approval from an _owner_ of each directory, the people responsible for
it[^sadowski]. Other repositories do this with
[code owners](../delivery/monorepo.md#what-a-large-repository-needs).

Reviewers must understand a change before they can judge it, and Bacchelli and
Bird found this to be the main difficulty[^bacchelli]. So do not count on review
to catch subtle bugs.
[Tests](../testing/testing-strategy.md#what-a-test-tells-you) run the code,
which a reader does not.

### The size of a change

A reviewer's attention is limited, so a large change tends to get less of it per
line. Google's public guide says that 100 lines is usually a reasonable size and
1,000 is usually too large. It also counts spread, since 200 lines across 50
files is usually too much. A reviewer there may reject a change for its size
alone[^smallcls].

A good small change does one thing, includes its tests and leaves the system
working. Keep a [refactoring](../code-design/refactoring.md) (a change of
structure with the same behavior) apart from a change of behavior[^smallcls].
Then the reviewer knows which lines must not alter what the program does.

How solid is the evidence behind the advice? It is observational, so it shows
what goes together rather than what causes what.

- **Comments get less useful.** In about 1.5 million comments from five
  Microsoft projects, the share of useful comments fell as a change touched more
  files. A model trained on hand-labeled comments decided what was
  useful[^bosu].
- **Each file gets less attention.** A 2026 preprint mined 330,343 pull requests
  with several files from 182 GitHub projects. Each extra file lowered the odds
  that a given file received any comment by about 8.7%[^rahman].
- **Bugs do not simply follow size.** The same study looked for files that later
  needed a bug fix. Changes of about ten files had the lowest rate, and both
  changes of two or three files and very large ones had higher rates. The
  authors call the effect small[^rahman].

The last result counts files, not lines, and later fixes are only a stand-in for
missed bugs. Still, it warns against splitting until no part makes sense alone.

### Reviewing well

Start with the description and the question of whether this change should exist
in this form. A wrong approach found after line-by-line comments wastes both
people's work. For a large design, agree on it earlier in a
[design document](./design-docs.md).

Then set a bar that can be met. Google's standard is to approve a change once it
clearly improves the health of the codebase, even if it is not perfect. It also
says that technical facts and data overrule personal preference, and that the
style guide settles style[^standard].

Write each comment so that the author can act on it:

- **Say why.** "This reads the list twice, so it doubles the database calls" can
  be checked. "Don't do this" cannot.
- **Talk about the code**, not the person[^comments].
- **Say how strongly.** Without a label, an author may treat every comment as an
  order[^comments].
- **Praise what is good**, and say why, because it teaches too[^comments].

Jun has two remarks on Omar's change: a variable has a vague name, and the retry
has no limit. Written in the same tone, they look equally urgent, although only
one of them can hurt anybody.

A **review nit** is a minor point that should not block approval. Google's guide
suggests the labels `Nit:` for polish, `Optional:` or `Consider:` for ideas and
`FYI:` for reading[^comments]. Any clear set works, as long as the team knows
which comments block.

Jun writes "Nit: `d` could be `delay`" and "Blocking: this retry has no limit,
so an outage would keep every worker busy." Now Omar knows which one he has to
fix before the merge.

### Being reviewed

The author controls most of what makes a review easy:

1. Read your own _diff_ (the list of changed lines) first, as a stranger would.
2. Write what changed and why, and say where to start reading.
3. State what you did not test and which parts you doubt.
4. Fix unclear code instead of explaining it in the review tool. A later reader
   sees the code and may never see the thread[^standard].

When you disagree, answer with your reason and ask what the reviewer is weighing
differently. If two people cannot agree, talk directly, record the result on the
change and, if needed, ask an owner or lead to decide[^standard].

Reviews can also treat authors differently. Murphy-Hill and colleagues studied
more than two million reviews by US employees of Google in the first half
of 2019. They measured _pushback_: reviews with unusually many rounds or much
time spent, a pattern that engineers had linked to needless conflict.

Between teammates, the odds of pushback were 1.21 times higher for women than
for men. (The _odds_ are the chance that something happens divided by the chance
that it does not.) Compared with White authors, they were 1.54 times higher for
Black, 1.42 for Asian and 1.15 for Hispanic or Latino authors. An author aged 60
or older had more than three times the odds of one aged 18 to 24, at the same
level and tenure[^pushback]. This is one company, and the data cannot prove that
bias caused the gaps. The authors name possible other causes, such as code
quality or, for Asian authors, writing in a second language[^pushback].

Two other studies point the same way, with limits:

- On GitHub up to 2015, women's pull requests were accepted more often overall.
  Among outsiders to a project whose gender was apparent, men's were accepted
  1.2 percentage points more often after matching similar cases. The data are
  observational, and gender was known only for some users[^terrell].
- A 2026 preprint showed 447 Microsoft engineers the same code under different
  job titles. They rated it somewhat lower under the most junior title than
  under a very senior one. This was a study task rather than real review, and
  comment counts did not change[^seniority].

One tested remedy is to hide the author. In a field experiment at Google with
5,217 reviews, reviewers could often guess who wrote the change. Attention to
the power relation between the two fell, but it became harder to simply go and
talk[^anon]. Cheaper steps are reasoning rather than tested results: agree on
written standards, ask for a reason with every block and look at who waits
longest.

### Waiting

**Review turnaround time** is how long a change waits for review, either for the
first answer or until approval. During that time the author switches to other
work, the branch drifts from the main code and dependent work stalls.

Google's study used review logs from 2014 to 2016. The median wait for first
feedback was under an hour for small changes and about five hours for very large
ones. The whole review took under four hours at the median. Earlier studies at
AMD, at Microsoft and of Chrome OS reported medians of roughly 15 to 24 hours to
approval[^sadowski].

Google's developers spent 3.2 hours a week reviewing on average, and the median
developer reviewed about four changes a week[^sadowski]. That suggests hands-on
time was much shorter than elapsed time, although the study did not measure
waiting that way.

Waiting can grow out of proportion because review is a queue. Changes arrive at
unplanned moments and line up for limited attention.
[Little's law](../../system-design/reliability/backpressure.md#queue-time-not-queue-length)
links the number waiting to the time waited. In the simplest queue model, with
one server and random arrival and service times, the mean wait is this[^mm1].

$$\text{wait} = \frac{\rho}{1-\rho} \times \text{service time}$$

Here $\rho$ is the _load_, the share of the available time that is busy. At 50%
load the wait equals one service time. At 80% it is 0.8 ÷ 0.2 = 4 service times,
and at 90% it is nine. If a change occupies the reviewers for one hour, those
last ten points of load add five hours to the average wait. At 100% or more the
queue only grows.

Size enters on both sides. A large change takes long to review, which raises the
service time. Small changes mean more of them, and each has a fixed cost:
opening it, loading the context and replying. Try it.

```figure
name: review-queue
alt:
  A line of mean review waiting time against change size for a team that writes a
  fixed number of lines a day. With a high fixed cost per change the line has a
  minimum in the middle, and very small changes never clear the queue.
size: 800
lines: 1500
hours: 4
overhead: 20
guide:
  - "**Each square** is the mean wait for one change size, in working hours. All
    sizes carry the same total lines per day."
  - "**A cross marked never** means that the team cannot keep up at that size.
    Squares on the top line wait 32 hours or more."
  - "**The outlined point** is the size you selected. The numbers below give its
    load and wait."
  - "**Fixed minutes per change** is the cost that does not depend on size. Each
    change also costs 10 minutes per 100 lines. Both are made-up inputs."
  - "**This is a model**, not a measurement. It treats all review time as one
    reviewer and assumes random arrival and review times."
  - "**The wait** is the time before review starts. It leaves out the review
    itself and any later rounds of comments."
  - "Try lowering the fixed minutes from 20 to 5. Watch the shortest wait move
    toward smaller changes."
```

_Figure: The more it costs to pick up a change, the sooner smaller changes stop
helping._

In the figure as it opens, pick 200 lines and the wait becomes _never_. The
reading has not grown: 1,500 lines still take 150 minutes a day. But 7.5 changes
at 20 fixed minutes add another 150, and the team has only 240. Now lower the
fixed cost to 5 minutes, and 200 lines has the shortest wait of all the sizes
shown.

So the advice "make changes smaller" has a condition. It works when the fixed
cost of a change is low, which is why fast checks, clear descriptions and quick
tools matter.

Teams can also shorten the wait by rule. Google asks reviewers to respond within
one business day at most, and not to break focused work to do it. A quick first
answer matters more there than a quick final approval[^speed]. A reviewer can
also approve with minor comments left open and trust the author to handle
them[^speed].

### What to automate

A comment that a tool could write wastes a human's attention, and the author
waits for it. Run these before anyone is asked to look, as part of the
[pipeline](../delivery/continuous-integration.md#the-pipeline):

- **A formatter**, which ends arguments about layout.
- **A linter** and a type checker. A _linter_ is a tool that scans source code
  for likely mistakes and broken conventions.
- **The tests**, and scans for
  [secrets](../../system-design/security/secrets-management.md#how-secrets-leak)
  and known vulnerable dependencies.

In Mäntylä and Lassenius's data, about 10% of the maintainability defects
concerned layout, and a formatter could fix most of those types[^mantyla]. At
Google, automated findings appear inside the review. Users can mark a finding
"Not useful", and checks that get many such marks are fixed or switched
off[^sadowski]. Do the same, because a noisy check teaches people to ignore all
checks.

Machines cannot yet settle whether the change solves the right problem. For AI
reviewers and for code written by agents, see
[Reviewing Agent-Written Code](../../ai-engineering/agentic-coding/reviewing-agent-code.md#automated-reviewers).

### Alternatives to a gate

A gate before merge is one choice among several.

**Pair programming** means two developers write the code together, so the second
reader works while the code appears. A 2009 meta-analysis of experiments found a
small gain in quality and pairs finishing somewhat sooner. The price was more
total effort. Results varied widely between studies, and there were signs of
_publication bias_ (positive results get published more often). A closer look
suggested that pairs were faster on simple tasks but produced lower quality. On
complex tasks, they produced higher quality for much more effort[^hannay].

**Post-commit review** means the change merges first and is read afterwards.
Some open-source projects let trusted committers work this way[^sadowski].
Nobody waits, but the code is merged before anyone reads it, and others may have
built on it.

**Ship/Show/Ask** is Rouan Wilsenach's proposal, in which the author picks a
path for each change[^ssa]:

- **Ship**: merge without review, for example a routine fix or documentation.
- **Show**: open a pull request, merge it at once, and let others comment.
- **Ask**: open a pull request and wait, when you doubt the approach.

It relies on automated checks, short-lived
[branches](../delivery/trunk-based-development.md#one-trunk) and tools such as
[feature flags](../delivery/feature-flags.md), which turn new behavior off
without a new release[^ssa]. It is a practitioner's opinion, not a studied
result.

## Trade-offs

| Way of working      | Author waits   | Second reader before release | Costs or risks                   |
| ------------------- | -------------- | ---------------------------- | -------------------------------- |
| Review before merge | Yes            | Yes                          | Queue, context switching         |
| Pair programming    | No             | Yes, the partner             | More total effort                |
| Post-commit review  | No             | Not guaranteed               | Comments arrive late             |
| Ship/Show/Ask       | Only for "Ask" | Only for "Ask"               | Depends on the author's judgment |

These rows can mix. A team can pair on the hard part, ship typo fixes and
require two reviewers for payment code. Decide by what a mistake would cost and
how easily it can be undone. Some regulated industries require approval or
review of every change[^ssa].

More reviewers are not free, because each one adds a queue. At Google, the
median change had one reviewer[^sadowski]. That describes one company with
strong ownership and tooling, so it does not prove that one is enough for you.

## Failure modes

- **Rubber stamping.** Approvals arrive in seconds on large changes. The gate
  still costs waiting but no longer reads the code. Look for it on purpose,
  because from outside it resembles a healthy, fast review.
- **Style fights.** Comments argue about taste while a design problem passes.
  Move style into tools and a written guide.
- **The single expert.** One person reviews everything in an area, so their
  queue sets the team's speed. Rotate reviewers and pair newcomers with them.
- **Late redesign.** The first objection to the approach arrives after days of
  work. Discuss the design before the code.

## Worked example

**The situation.** A team writes 1,500 changed lines a day and has 4 hours of
review time a day. Its changes are about 800 lines. Picking up a change costs 20
minutes, and reading costs 10 minutes per 100 lines. These are givens of the
exercise, as is the simple queue model above. The team wants review to stop
taking more than a day.

1. **Find the load.** There are 1,500 ÷ 800 = 1.875 changes a day. Each needs
   100 minutes, so review needs 3.1 of the 4 hours. The load is 78%.
2. **Find the wait.** The 4 review hours are spread over an 8-hour day, so one
   change occupies 3.33 working hours. The mean wait is 0.781 ÷ 0.219 × 3.33, or
   11.9 hours, which is about one and a half days.
3. **Test the obvious fix.** At 200 lines there are 7.5 changes a day, each 40
   minutes. That is 5 hours of work in 4 hours, so the queue never clears.
   Splitting alone makes things worse.
4. **Lower the fixed cost.** The team adds automated checks, a description
   template and a rule to assign one reviewer. Assume the fixed cost falls to 5
   minutes, which the team must then measure.
5. **Now split.** At 200 lines the load is 78% and the wait is 3.0 hours. At 800
   lines with the same low cost, it is 5.6 hours.

```chart
type: line
title: Mean wait for one change, by size
subtitle: 1,500 lines a day, 4 review hours a day. 10 minutes per 100 lines
unit: h
labels: ["400", "600", "800", "1200", "1600"]
xLabel: Lines per change (steps are not evenly spaced)
series:
  - name: 20 fixed minutes
    values: [30, 13.3, 11.9, 12.6, 14.2]
  - name: 5 fixed minutes
    values: [3.6, 4.5, 5.6, 7.8, 10]
source:
  Queue model, `scripts/experiments/code-review.ts`. Every input is a given of
  the exercise.
```

_Figure: With an expensive pick-up, the best size is in the middle. With a cheap
one, smaller keeps winning across this range._

6. **Check the whole feature.** Four parts of 200 lines that run one after
   another wait 4 × 3.0 = 12 hours, more than one change of 800 lines at 5.6. So
   their waits must overlap, for example because the author builds the next part
   on top while the first waits[^smallcls]. The model cannot say how much this
   saves, because it assumes that changes do not arrive in groups.
7. **Compare with more time.** Keeping the 20-minute cost and adding one review
   hour a day gives 4.4 hours at 800 lines. It helps at once, but it takes that
   hour from other work.

**The result.** The team first cuts the fixed cost, then moves to changes of a
few hundred lines that do not block each other. The model did not tell them
whether reviews became better, so they also sample merged changes and later
fixes.

## In an interview

**Bring it up when** someone asks how you keep quality, onboard people or why
delivery is slow.

**Say it in one breath:** "Review mainly protects maintainability and spreads
knowledge, so tests and linters carry much of the bug finding. I keep changes
small and self-contained, label what blocks, and watch how long changes wait."

**Expect these follow-ups:**

- How do you speed up a slow team? Measure the wait first, then review load,
  fixed cost per change and size.
- How do you handle a disagreement? Argue from facts and the written standard,
  talk directly, then ask an owner to decide and record it.
- Would you drop mandatory review? Say which changes are cheap to undo, what
  checks protect them and what your audit rules require.

## Self-check

<details>
<summary>A manager says review is the team's bug filter. What would you add?</summary>

Studies found more review findings about maintainability than about functional
defects. Review helps, but tests must carry much of the defect finding, and
review also spreads knowledge.

</details>

<details>
<summary>Review load rises from 50% to 90%. What happens to the wait in the simple queue model?</summary>

It goes from one service time to nine, because the factor is load divided by one
minus load. Real queues differ, but the sharp rise near full load is general to
random arrivals.

</details>

<details>
<summary>When can splitting a change make review slower?</summary>

When each change has a large fixed cost, so more changes add more work than the
team has time for. It is also slower when the parts must wait for each other.

</details>

## Related

- [Design Docs and Decision Records](./design-docs.md) — settle the approach
  before the code exists.
- [Reviewing Agent-Written Code](../../ai-engineering/agentic-coding/reviewing-agent-code.md)
  — what changes when a model writes the code or reviews it.
- [Continuous Integration and Delivery](../delivery/continuous-integration.md) —
  runs the checks that review should not repeat.
- [Trunk-Based Development](../delivery/trunk-based-development.md) — why slow
  review and long branches feed each other.
- [Feature Flags](../delivery/feature-flags.md) — let unfinished or risky code
  merge while it stays off.

## Sources

[^bacchelli]:
    Alberto Bacchelli and Christian Bird, "Expectations, Outcomes, and
    Challenges of Modern Code Review." ICSE 2013.
    <https://sback.it/publications/icse2013.pdf>

[^mantyla]:
    Mika V. Mäntylä and Casper Lassenius, "What Types of Defects Are Really
    Discovered in Code Reviews?" IEEE Transactions on Software
    Engineering, 2009.
    <https://aaltodoc.aalto.fi/server/api/core/bitstreams/cab054e8-0c06-47ab-8754-54bb09a0a6d3/content>

[^sadowski]:
    Caitlin Sadowski, Emma Söderberg, Luke Church, Michal Sipko and Alberto
    Bacchelli, "Modern Code Review: A Case Study at Google." ICSE-SEIP 2018.
    <https://sback.it/publications/icse2018seip.pdf>

[^smallcls]:
    Google, "Small CLs." Engineering Practices documentation. Accessed
    December 2026.
    <https://google.github.io/eng-practices/review/developer/small-cls.html>

[^bosu]:
    Amiangshu Bosu, Michaela Greiler and Christian Bird, "Characteristics of
    Useful Code Reviews: An Empirical Study at Microsoft." MSR 2015.
    <https://amiangshu.com/papers/CodeReview-MSR-2015.pdf>

[^rahman]:
    Md Shamimur Rahman, Zadia Codabux and Chanchal K. Roy, "Does Order Matter?
    An Empirical Investigation into the Impact of File Ordering on Code Review
    Effectiveness." arXiv:2609.22610, 2026. <https://arxiv.org/pdf/2609.22610>

[^standard]:
    Google, "The Standard of Code Review" and "How to handle reviewer comments."
    Engineering Practices documentation. Accessed December 2026.
    <https://google.github.io/eng-practices/review/reviewer/standard.html> and
    <https://google.github.io/eng-practices/review/developer/handling-comments.html>

[^comments]:
    Google, "How to write code review comments." Engineering Practices
    documentation. Accessed December 2026.
    <https://google.github.io/eng-practices/review/reviewer/comments.html>

[^pushback]:
    Emerson Murphy-Hill, Ciera Jaspan, Carolyn Egelman and Lan Cheng, "The
    Pushback Effects of Race, Ethnicity, Gender, and Age in Code Review."
    Communications of the ACM, 2022.
    <https://cacm.acm.org/research/the-pushback-effects-of-race-ethnicity-gender-and-age-in-code-review/>

[^terrell]:
    Josh Terrell, Andrew Kofink, Justin Middleton, Clarissa Rainear, Emerson
    Murphy-Hill, Chris Parnin and Jon Stallings, "Gender differences and bias in
    open source: pull request acceptance of women versus men." PeerJ Computer
    Science, 2017. <https://peerj.com/articles/cs-111/>

[^seniority]:
    Jenna Butler, Emerson Murphy-Hill and others, "Where AI Use Is Normalized,
    Author Seniority but Not AI Disclosure Biases Code Review."
    arXiv:2611.18572, 2026. <https://arxiv.org/pdf/2611.18572>

[^anon]:
    Emerson Murphy-Hill and others, "Engineering Impacts of Anonymous Author
    Code Review: A Field Experiment." IEEE Transactions on Software
    Engineering, 2021.
    <https://research.google/pubs/engineering-impacts-of-anonymous-author-code-review-a-field-experiment/>

[^mm1]:
    MIT OpenCourseWare, "M/M/1 Queue." 2.854 Introduction to Manufacturing
    Systems, Fall 2016.
    <https://ocw.mit.edu/courses/2-854-introduction-to-manufacturing-systems-fall-2016/927056a1af54772a587fd84ad4951e71_MIT2_854F16_Mm1Queue.pdf>

[^speed]:
    Google, "Speed of Code Reviews." Engineering Practices documentation.
    Accessed December 2026.
    <https://google.github.io/eng-practices/review/reviewer/speed.html>

[^hannay]:
    Jo E. Hannay, Tore Dybå, Erik Arisholm and Dag I. K. Sjøberg, "The
    Effectiveness of Pair Programming: A Meta-Analysis." Information and
    Software Technology, 2009. Abstract at
    <https://ebse.webspace.durham.ac.uk/ebse-bibliography/the-effectiveness-of-pair-programming-a-meta-analysis/>

[^ssa]:
    Rouan Wilsenach, "Ship / Show / Ask." martinfowler.com, 2021.
    <https://martinfowler.com/articles/ship-show-ask.html>
