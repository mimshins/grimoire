---
title: Technical Debt
summary:
  The extra work that shortcuts and outdated design add to each later change. It
  pays to remove it where code changes often.
type: concept
status: reviewed
tags: [code-design, refactoring, maintenance]
last-verified: 2026-12-25
aliases: [tech debt, code quality debt]
terms:
  Interest (technical debt): "#principal-and-interest"
  Bit rot: "#kinds-of-debt"
  Hotspot (code): "#finding-where-it-hurts"
requires:
  - ./refactoring.md
---

# Technical Debt

## TL;DR

- _Technical debt_ is a weakness inside the code or design that makes later
  changes slower or riskier. The extra work is the _interest_. The work to
  remove the weakness is the _principal_.
- Interest is charged when somebody changes the code. So ugly code that never
  changes costs little, and slightly awkward code that changes every week can
  cost a lot.
- Some debt is a deliberate choice. Much of it arrives without one, because the
  team learns something or the world around the code moves.
- Fix _hotspots_ first, which are files that are both hard to work in and often
  changed. Churn and quality scores help you find them, but they cannot decide
  for you.
- Published figures for how much time debt wastes come mostly from self-reports
  and vendors. Use your own estimate for your own code.

## Why it matters

A team ships a checkout page in a hurry. The tax logic is copied into three
places, because a shared function would have taken another week. The release
goes out on time and nobody is harmed.

A month later the tax rules change. Now somebody has to find all three copies,
change each one, and test each one. They miss one, so two screens show different
totals. Every later change pays this cost again.

The team needs a way to decide whether that week is worth spending now. It also
needs to explain the decision to people who never read the code. "The code is
messy" rarely wins that argument. "Each tax change costs us two extra days, and
we expect six of them this year" can.

## How it works

### The metaphor and its author

Ward Cunningham introduced the metaphor in 1992, in a short report about a
portfolio management program. He wrote that shipping first-time code is like
going into debt, and that a little debt speeds development if a rewrite repays
it promptly[^cunningham92]. The danger is debt that is never repaid, because
every minute spent on not-quite-right code counts as interest[^cunningham92].

In a 2009 video, Cunningham said that many bloggers had confused the metaphor
with permission to write poor code now and clean it later. He said he was never
in favor of writing code poorly. He was in favor of writing code that reflects
your current understanding of a problem, even when that understanding is
partial[^cunningham09]. He still thought borrowing was a good idea, because you
ship early, learn from the result, and then repay[^cunningham09].

In his account, the debt is the gap between the program and what the team has
since learned. You repay it by [refactoring](./refactoring.md), which means
reshaping the code without changing what it does. That only works if the first
version was clean enough to reshape[^cunningham09].

The term has widened since then. A group of researchers agreed on a definition
at a 2016 seminar. Technical debt is design or implementation that is expedient
in the short term but can make future changes more costly or
impossible[^dagstuhl]. They limited it to internal qualities, mainly how easy
the system is to maintain and evolve[^dagstuhl]. By that definition, a bug or a
missing feature that users can see is a different thing.

### Principal and interest

Two costs make up the metaphor:

- The **principal** is what it would cost to remove the weakness.
- The **interest** is the extra effort the weakness adds to work you do while it
  is still there.

Martin Fowler gives a small example. A feature would take four days in a clear
module, but takes six in a confusing one, so the interest is two days[^fowler].
Cleaning the module first would take five days. For one feature that is a loss,
nine days against six, but with two more similar features coming it pays
off[^fowler]. Three features cost 5 + 3 × 4 = 17 days with the cleanup, and 3 ×
6 = 18 without it.

The example also shows where money and code differ. A bank charges interest as
time passes. Code charges it only when you work with it, so messy code that
nobody touches can be left alone[^fowler].

> [!IMPORTANT]
> Interest is roughly _extra effort per change_ times _number of changes_. The
> ugliness of the code is only one of the two factors.

"Roughly", because some debt can cost you without any planned change. The 2016
definition calls debt an actual or _contingent_ liability[^dagstuhl], meaning
one that may come due later. A quiet module becomes expensive on the day its
library stops getting security fixes and you must change it.

```mermaid
flowchart TD
    accTitle: Deciding what to do with a piece of debt
    accDescr: If the code will not change, leave it and write it down. If it will change and the extra cost outweighs the repair, fix it with the next change. Otherwise keep paying the interest.
    A[Weak spot found] --> B{Will this code<br/>need changes?}
    B -->|no| C[Leave it<br/>and write it down]
    B -->|yes| D{Interest ahead<br/>above principal?}
    D -->|yes| E[Fix it with<br/>the next change]
    D -->|no| F[Keep paying<br/>the interest]
```

_Figure: The first question is about the future of the code, and its current
quality comes second._

Run the copied tax logic from the opening through it. The code will change,
because the team expects six tax changes this year. At two extra days each, that
is 12 days of interest. If the shared function still costs a week, five working
days, the path ends at "fix it with the next change". With only two changes
ahead, the interest is four days, and paying it is cheaper.

### Kinds of debt

Debt differs in how it arrived. Fowler splits it on two questions, whether it
was deliberate and whether it was prudent[^quadrant].

|              | Deliberate                                    | Inadvertent                              |
| ------------ | --------------------------------------------- | ---------------------------------------- |
| **Prudent**  | "We must ship now and deal with consequences" | "Now we know how we should have done it" |
| **Reckless** | "We don't have time for design"               | "What's Layering?"                       |

The quotes in the cells are Fowler's own examples[^quadrant]. _Layering_ means
splitting a program into levels, such as screens, business rules, and storage.

- **Deliberate and prudent** debt is a real trade. You get the release sooner
  and you accept a known cost[^quadrant].
- **Deliberate and reckless** debt comes from a team that knows better and
  rushes anyway. Fowler's view is that people underestimate how quickly clean
  design starts to save time[^quadrant].
- **Inadvertent and prudent** debt is the surprising one. Good teams learn while
  they build, so they later see what the design should have been. Fowler calls
  this inevitable[^quadrant].

Nobody chooses the inadvertent kinds, and some debt has no author at all. Code
that was fine when written becomes harder to change as languages, libraries, and
needs move on[^google]. This slow decay is often called _bit rot_. The bits do
not change. What changes is the world the code has to fit.

Google's engineering survey, as described in 2023, lists ten categories of debt
that slow engineers down[^google]. Code quality is only one of them. Others
include unfinished migrations, missing documentation, poor
[tests](../testing/testing-strategy.md), dead code, unstable dependencies, and a
team that lacks the needed knowledge[^google].

### Finding where it hurts

A large codebase has more weak spots than any team can fix. Because interest is
charged per change, the version history is the first place to look. It records
which files change often, which is called _churn_.

A _hotspot_ is a file where high churn meets code that is hard to work in. Adam
Tornhill promotes the idea, and so does CodeScene, the company where he
works[^codered]. CodeScene sells an analysis tool. Its documentation says that
the tool ranks problems by how the team works with the code, because some debt
is neither urgent nor important[^hotspots].

A first version needs only Git and file length, a crude stand-in for complexity.
Feed this function the output of
`git log --since=12.months --no-renames --name-only --format=`:

```ts
function hotspots(log: string, lines: Map<string, number>) {
  const changes = new Map<string, number>();
  for (const file of log.split("\n")) {
    // Skips blank lines, and files that no longer exist.
    if (lines.has(file)) changes.set(file, (changes.get(file) ?? 0) + 1);
  }
  return [...changes]
    .map(([file, n]) => ({ file, score: n * lines.get(file)! }))
    .sort((a, b) => b.score - a.score);
}
```

A file of 2,000 lines that changed 3 times scores 6,000. One of 400 lines that
changed 40 times scores 16,000, so you read the smaller file first. The score
only orders your reading list, so ask the people who work in the top files what
slows them. Leave out
[lock files](../../system-design/security/software-supply-chain.md#pinning-and-updating)
and generated files, which can rank high although nobody edits them by hand. A
renamed file also starts again from zero here, because `--no-renames` counts its
old name separately.

#### What the studies support

- **Churn relates to defects.** On Windows Server 2003, churn measures scaled by
  figures such as component size predicted defect density well. Unscaled churn
  measures predicted it poorly[^churn]. This is one product at one company, it
  measured defects rather than effort, and the function above uses unscaled
  counts.
- **Low scores go with slower work.** A 2022 study covered 39 company codebases
  and 30,737 files. Files that CodeScene's "Code Health" score rated worst had
  about 15 times more defects per file than healthy ones. Resolving an issue
  took 124% longer on average[^codered].

```chart
type: bar
title: Average development time per issue, by code health
subtitle: Healthy files = 100. 39 proprietary codebases, 6 to 12 months each
labels: ["Healthy", "Warning", "Alert"]
series:
  - name: Relative time
    values: [100, 178, 224]
source:
  Computed from Table 3 of [Tornhill and Borg](https://arxiv.org/abs/2203.04374) by
  `scripts/experiments/technical-debt.ts`.
```

_Figure: In one vendor-led study, issues in low-scoring files stayed in
development about twice as long._

Read that result with care:

- One of its two authors works for the company that sells the score, the score
  is proprietary, and the codebases belong to that company's
  customers[^codered].
- It is observational. The authors note that they cannot prove the direction of
  cause[^codered].
- "Development time" is elapsed time from starting a ticket to its commits, as
  recorded in the tracker and Git. It is not measured effort[^codered].
- The effect on time was small to medium in statistical terms, and only 1.14% of
  files were in the worst group[^codered].

#### What a score cannot tell you

Static analysis tools read code without running it and report rule violations,
often with an estimate of the debt. Those reports need checking:

- A study of 33 Java projects from Apache tested SonarQube rules. Classes with
  violations changed slightly more often than clean ones, and the difference was
  at most small. For faults, the difference was negligible[^sonar].
- Big code collects more of everything. In a study of one C++ telecommunications
  system, popular object-oriented metrics predicted faults. The link disappeared
  once class size was held constant[^size].
- Google tested 117 candidate metrics against what engineers reported, for three
  kinds of debt: code degradation, missing expertise, and needed migrations. No
  single metric predicted the reports, and linear models explained less than 1%
  of the variation. A more complex model found some problem areas but missed
  most of them[^google].

Google's authors suggest one possible reason. Engineers compare the code with a
better version that could exist, and a metric sees only the code that
exists[^google].

### Paying it down

There are three common ways to repay, and teams often mix them.

| Approach              | How it works                                 | Fits                                   | Risk                                           |
| --------------------- | -------------------------------------------- | -------------------------------------- | ---------------------------------------------- |
| With each change      | Clean the code you have to touch anyway      | Debt inside busy files                 | Cannot reach problems larger than one task     |
| A fixed share of time | Reserve part of every week or cycle for debt | A steady backlog of medium-sized items | The share goes to whatever is easiest          |
| A project of its own  | Plan, staff, and schedule a repair           | Migrations and architectural problems  | Value arrives late, and the project can be cut |

**With each change** is Fowler's usual advice. You pay a little on each feature,
so the effort lands in the files you modify most[^fowler]. It needs no
permission if it stays small. It also needs
[tests](./refactoring.md#code-without-tests) that show the behavior did not
change.

**A fixed share** protects the work from deadline pressure. In a 2023 post on
Shopify's engineering blog, one of its developers proposes a 25% rule[^shopify].
It gives 10% to small cleanups during daily work, 10% to items that take days,
and 5% to planning the larger ones.

The post reports no measured result, so treat the numbers as a starting point.
An [error budget](../../system-design/operations/slos-and-error-budgets.md) does
a similar job for reliability, with a measured trigger.

**A project** suits debt that cannot be removed in slices small enough to hide
inside features. Prefer to replace a system piece by piece, as in a
[strangler fig migration](../architecture/strangler-fig.md), because each piece
delivers value even if the work stops.

Some debt should stay. Code that will be deleted next quarter has no future
interest. Google's authors say plainly that zero debt is not the goal[^google].

### Explaining it to others

People who do not read code can still judge a trade, if you give them one. State
it in their terms:

- **What it slows:** "every change to pricing"
- **By how much:** "about three extra hours each, by our
  [estimate](../working-in-a-team/estimation.md)"
- **How often:** "we changed pricing 20 times last year"
- **The cost to fix:** "about one week"
- **What else is at risk:** "two of those changes caused wrong prices"

Now the listener can do the sum. Twenty changes at three hours are 60 hours a
year, against about one week, or 40 hours, to fix it. If pricing changes as
often next year, and the repair removes the extra hours, it pays for itself
within the year.

Keep a short list of known debt with these fields. Record deliberate debt the
day you take it, with the condition for repaying it.

Be careful with industry figures, which are often repeated as if somebody had
measured them.

| Source                           | What it reports                                                            | Why it is weak                                              |
| -------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Besker and colleagues, 2019      | Developers reported wasting 23% of their time on debt, on average[^besker] | Self-reports from 43 developers in a few chosen companies   |
| Stripe survey, 2018              | 13.5 hours of a 41.1-hour week on technical debt[^stripe]                  | A company's survey, with guesses about an average colleague |
| Google survey, described in 2023 | Which kinds of debt hindered engineers, tracked every quarter[^google]     | No share of time, and small samples for single teams        |

The Besker study is the most careful of these about time. It asked repeatedly
over several weeks, and company averages still ranged from 18% to 52%[^besker].
Its authors warn that developers may not judge the wasted time
correctly[^besker].

A number can also grow as it travels. The Stripe report puts technical debt at
13.5 hours, which is 33% of its week. It puts all maintenance, including
debugging and refactoring, at 17.3 hours, which is 42%[^stripe]. The Code Red
paper above cites the report for "up to 42%" wasted on technical debt[^codered].

## Trade-offs

Taking on debt is sometimes right:

| You gain                                         | You accept                                      |
| ------------------------------------------------ | ----------------------------------------------- |
| An earlier release, and feedback from real users | Extra effort on every later change to that code |
| No design work for a product that may be dropped | A rush later if the product succeeds            |
| Time to learn before choosing a structure        | A shape that other code starts to depend on     |

The last row is why some debt is much more expensive to repay than to take. A
shortcut behind a narrow interface stays local. A shortcut in a data model or a
public API spreads to everything that uses it, so the principal grows with each
new user. Low [coupling](./coupling-and-cohesion.md) keeps the principal small.
So take the debt when the early release teaches you something and the shortcut
can stay behind one interface.

Nobody sends a bill, so both interest and principal are estimates, and Fowler
warns that their accuracy is low[^fowler].

## Worked example

**The situation.** A team has 80 hours this quarter for cleanup. Six areas of
their online shop are candidates. All numbers below are givens of the exercise.
The team estimated the extra hours and repair costs, and counted the changes in
the last year's history. They assume next year looks similar, and that a repair
removes all the extra effort.

| Area         | Changes a year | Extra hours per change | Hours to fix |
| ------------ | -------------- | ---------------------- | ------------ |
| checkout     | 48             | 2                      | 40           |
| pricing      | 20             | 3                      | 40           |
| search       | 30             | 1                      | 20           |
| reports      | 4              | 4                      | 30           |
| tax rules    | 1              | 6                      | 60           |
| old importer | 0              | 8                      | 50           |

**Step 1: compute the yearly interest.** Multiply changes by extra hours.
Checkout costs 96 hours a year, pricing 60, search 30, reports 16, tax rules 6,
and the old importer nothing. The total is 208 hours.

**Step 2: try the instinct.** The importer is the worst code, at 8 extra hours a
change, so people want it gone. Picking by ugliness selects the importer and
reports. That spends all 80 hours and saves 16 hours a year, so it takes five
years to pay back.

**Step 3: pick by interest against cost.** Try the choices below.

```figure
name: debt-budget
alt:
  Six areas of code with their changes a year, extra hours per change, and hours
  to fix. Choosing areas within an 80 hour budget shows the hours saved in a year.
  Fixing checkout and pricing saves 156 hours, while fixing the two ugliest areas
  that fit saves 16.
guide:
  - "**uses** is how many changes the area gets a year. **+h** is the extra time the
    debt adds to one change."
  - "**fix h** is the principal. The first bar shows how much of the 80 hour
    budget you have spent."
  - "**saves** marks an area you chose to fix. **pays** marks interest you keep
    paying. The second bar shows the share of the 208 hours you removed."
  - "**A dimmed button** means that area no longer fits in the budget."
  - "Press **worst code first**, then **best set**. Watch the second bar while
    the first stays full."
```

_Figure: The same 80 hours save almost ten times more when they go to code that
changes._

The best set is checkout and pricing. It saves 156 hours a year, so it pays back
in a little over six months. Sorting by changes picks checkout and search, which
saves 126 hours and leaves 20 hours unused. A simple ranking can miss the best
combination, because repairs come in fixed sizes.

**Step 4: test the estimates.** Suppose a repair removes only half of the extra
effort. The best set then saves 78 hours a year, just under its cost of 80. The
choice is still the best one, but the payback moves past a year. Say so when you
propose it.

**Step 5: choose how to pay.** Checkout breaks even after 20 changes, about five
months at its current pace. Do it in slices, together with the next features
there. Pricing breaks even after about 13 changes. Add tests around the current
behavior first, then refactor.

**Step 6: record what stays.** Write down the importer and the tax rules, with a
condition to look again, such as "tax rules change twice in a quarter".

**What this did not solve.** The arithmetic ignores risk, such as a wrong total
on an invoice or a forced change to the importer. Either can move an item up the
list.

**The result.** Spending 80 hours on checkout and pricing removes up to 156 of
208 hours of yearly interest.

## In an interview

**Bring it up when** the question is how you balance features with quality. It
also fits a story about a refactoring you argued for.

**Say it in one breath:** "Debt is extra cost on later changes. So I rank it by
how often the code changes and how bad it is. I fix hotspots inside feature work
and leave quiet code alone."

**Then show the judgment.** Give one case where you took debt on purpose. Name
what you gained, what you wrote down, and what triggered repayment.

**Expect these follow-ups:**

- How do you convince a product manager to spend time on it?
- Why not trust a tool's debt number?
- When is a rewrite justified?
- How do you stop new debt without stopping delivery?

## Self-check

<details>
<summary>A file is badly written and has not changed in two years. Should you fix it?</summary>

Usually not, because it charges no interest while nobody works in it. Fix it if
a change is coming. Fix it too if its risk cannot wait, such as a security flaw
in an unsupported library.

</details>

<details>
<summary>What did Cunningham mean by debt, and what did he not mean?</summary>

He meant the gap between the code and the team's current understanding, repaid
by refactoring. He did not mean writing poor code on purpose.

</details>

<details>
<summary>A tool reports 400 days of technical debt. What do you do with that number?</summary>

Treat it as an estimate of rule violations, not of your interest. Cross the
findings with churn, check the top files with the people who work there, and
estimate the cost per change for those.

</details>

## Related

- [Refactoring](./refactoring.md) — how to repay debt without changing behavior.
- [Coupling and Cohesion](./coupling-and-cohesion.md) — what decides how far a
  change spreads, and so how much interest it costs.
- [What to Test, and Where](../testing/testing-strategy.md) — the safety net
  that repayment needs.
- [Strangler Fig Migration](../architecture/strangler-fig.md) — repaying a
  system-sized debt in slices.
- [Code Review](../working-in-a-team/code-review.md) — the point where a team
  can catch new debt before it merges.

## Sources

[^cunningham92]:
    Ward Cunningham. "The WyCash Portfolio Management System." OOPSLA '92
    Experience Report, 1992. <http://c2.com/doc/oopsla92.html>

[^cunningham09]:
    Ward Cunningham. "Ward Explains Debt Metaphor." Transcript of a 2009 video,
    by June Kim and Lawrence Wang.
    <https://wiki.c2.com/?WardExplainsDebtMetaphor> Accessed December 2026.

[^dagstuhl]:
    Avgeriou, Kruchten, Ozkaya, Seaman, editors. "Managing Technical Debt in
    Software Engineering." Dagstuhl Reports 6(4), Seminar 16162, 2016.
    <https://drops.dagstuhl.de/storage/04dagstuhl-reports/volume06/issue04/16162/DagRep.6.4.110/DagRep.6.4.110.pdf>

[^fowler]:
    Martin Fowler. "Technical Debt." martinfowler.com, 2019.
    <https://martinfowler.com/bliki/TechnicalDebt.html>

[^quadrant]:
    Martin Fowler. "Technical Debt Quadrant." martinfowler.com, 2009.
    <https://martinfowler.com/bliki/TechnicalDebtQuadrant.html>

[^google]:
    Ciera Jaspan, Collin Green. "Defining, Measuring, and Managing Technical
    Debt." IEEE Software, May/June 2023.
    <https://doi.org/10.1109/MS.2023.3242137>

[^hotspots]:
    CodeScene. "Hotspots." CodeScene documentation. Accessed December 2026.
    <https://codescene.io/docs/guides/technical/hotspots.html>

[^churn]:
    Nachiappan Nagappan, Thomas Ball. "Use of Relative Code Churn Measures to
    Predict System Defect Density." ICSE 2005.
    <https://www.st.cs.uni-saarland.de/edu/recommendation-systems/papers/ICSE05Churn.pdf>

[^codered]:
    Adam Tornhill, Markus Borg. "Code Red: The Business Impact of Code Quality."
    TechDebt 2022. <https://arxiv.org/abs/2203.04374>

[^sonar]:
    Valentina Lenarduzzi, Nyyti Saarimäki, Davide Taibi. "Some SonarQube Issues
    have a Significant but Small Effect on Faults and Changes. A large-scale
    empirical study." Journal of Systems and Software 170, 2020. Preprint:
    <https://arxiv.org/abs/1908.11590>

[^size]:
    Khaled El Emam, Saida Benlarbi, Nishith Goel. "The Confounding Effect of
    Class Size on the Validity of Object-oriented Metrics." National Research
    Council Canada, 1999.
    <https://ehealthinformation.ca/web/default/files/wp-files/1062.pdf>

[^besker]:
    Terese Besker, Antonio Martini, Jan Bosch. "Software Developer Productivity
    Loss Due to Technical Debt: A replication and extension study examining
    developers' development work." Journal of Systems and Software 156, 2019.
    <https://research.chalmers.se/publication/511450/file/511450_Fulltext.pdf>

[^shopify]:
    John DeWyze. "The 25 Percent Rule for Tackling Technical Debt." Shopify
    Engineering, 2023.
    <https://shopify.engineering/technical-debt-25-percent-rule>

[^stripe]:
    Stripe. "The Developer Coefficient." 2018.
    <https://stripe.com/files/reports/the-developer-coefficient.pdf>
