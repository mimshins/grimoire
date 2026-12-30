---
title: Estimation
summary:
  How to say when software will be done, as a range with a confidence, and keep
  that forecast apart from the date somebody wants or promises.
type: concept
status: reviewed
tags: [planning, forecasting, teamwork]
last-verified: 2026-12-30
aliases: [software estimation, effort estimation]
terms:
  Estimate and commitment: "#what-an-estimate-is"
  Planning fallacy: "#why-estimates-run-over"
  Student's syndrome: "#why-estimates-run-over"
  Three-point estimate: "#ranges-instead-of-points"
  Reference class forecasting: "#counting-past-work"
  Throughput forecast: "#counting-past-work"
  Story point: "#story-points"
---

# Estimation

## TL;DR

- An **estimate** is a prediction, a **target** is what somebody wants, and a
  **commitment** is a promise. Mixing them up turns a wish into a plan.
- People tend to predict from the plan in their head and ignore how long similar
  work took. A number heard beforehand also pulls the estimate toward it.
- Give a range with a confidence, and take its width from past results, because
  ranges guessed by experts are usually too narrow.
- If you have a history of finished items, a **Monte Carlo forecast** replays it
  thousands of times. A date computed from the average is far less safe: in the
  worked example its odds are close to even.
- Estimate only when the answer can change a decision. Small slices of work and
  frequent delivery answer many "when" questions without one.

## Why it matters

Somebody asks, "Can we ship this before the trade show?" Marketing has to book a
stand, sales has to promise customers, and another team waits for your API. All
of them need to decide something now, long before the work is done.

So you say "about ten weeks", and the number starts a life of its own. It
appears on a roadmap without the "about". A month later it is a deadline, and
the team that guessed is now late.

Lateness is common. A 2003 review of surveys found that 60% to 80% of software
projects overran their effort or schedule. The most common figure for the
average cost overrun was 30% to 40%[^surveys]. Magne Jørgensen, who co-wrote
that review, later put the average around 30%, and saw no sign that accuracy had
improved much since the 1980s[^jorgensen].

> [!NOTE]
> You may have seen far worse figures from the Standish Group's _CHAOS_ reports.
> Researchers dispute them. In the reports they studied, Standish counted a
> project as successful only when it met its first forecast of cost, time, and
> features. Eveleens and Verhoef applied those definitions to real data. An
> organization with unbiased, accurate cost forecasts scored only 59%
> "success"[^eveleens]. The score also depended heavily on whether a company
> padded its forecasts or aimed low[^eveleens]. So it says little about how well
> projects went.

## How it works

### What an estimate is

Steve McConnell separates three things that share the same sentence, "it takes
ten weeks"[^mcconnell]:

| Word       | What it is                                            | Who it comes from      |
| ---------- | ----------------------------------------------------- | ---------------------- |
| Estimate   | A prediction of how long the work will take           | The people who know it |
| Target     | A date or cost that the business would like           | Whoever has the goal   |
| Commitment | A promise to deliver a scope, at a quality, by a date | Both, after comparing  |

A target can be entirely reasonable, such as a legal deadline, and still be
impossible. A commitment may be bolder or safer than the estimate[^mcconnell],
so make that choice visible.

```mermaid
flowchart TD
    accTitle: From estimate and target to commitment
    accDescr: The estimate and the target are produced separately and compared. If there is a gap, scope, date or risk changes before anyone commits.
    E["Estimate: what is likely"] --> C{"Do they fit?"}
    T["Target: what is wanted"] --> C
    C -->|yes| K["Commitment"]
    C -->|no| N["Change scope, date<br/>or accepted risk"]
    N --> C
```

_Figure: The target never goes into the estimate. The two meet only when
somebody decides what to promise._

For the trade show, the target might be nine weeks, because the show has a date.
The estimate is ten. They do not fit, so the path goes through the lower box:
fewer features, a later event, or a risk that somebody accepts by name.
Rewriting the ten as nine makes the boxes fit, but the work is as long as
before.

Work has a range of possible outcomes, so an honest estimate is a probability
statement. "Ten weeks" hides how likely ten weeks is. McConnell's advice is to
ask, of any single number, whether it is really a target[^mcconnell].

### Why estimates run over

**The planning fallacy.** This is the habit of predicting that your own task
will finish sooner than similar tasks usually did. Buehler, Griffin, and Ross
asked 37 university students when they would hand in their honors thesis. For
the 33 who finished while the study kept records, the average answer was 33.9
days and the average result 55.5 days[^buehler]. Only 29.7% finished by their
own date[^buehler], which matches 11 of all 37 students. They also gave a date
for the case that "everything went as poorly as it possibly could". Fewer than
half met even that one[^buehler].

The same paper found the likely mechanism. People built the estimate from a
story about how this task would go, and set aside what had happened before. In a
later experiment, one group recalled past assignments and then had to connect
them to the current one[^buehler]:

```chart
type: bar
title: Students who finished by their own predicted time
subtitle: One computer assignment, about 40 students per group
unit: "%"
labels:
  - "No prompt"
  - "Recalled past work"
  - "Recalled it and applied it"
series:
  - name: On time
    values: [29.3, 38.1, 60]
source: Buehler, Griffin, and Ross (1994), study 4.
```

_Figure: Remembering the past helped little until people had to apply it to the
task in front of them[^buehler]._

The prompt removed the optimistic bias, but the individual predictions were no
more accurate[^buehler]. These were students on coursework, so treat the size of
the effect with care in a software team. Underestimating is also not universal.
A 2012 review found it reported more often than overestimating in engineering
and management studies, but not in psychology studies[^halkjelsvik].

**Anchoring** is the pull of a number you heard first. Løhre and Jørgensen asked
software professionals to estimate a web application. The median answer without
a prompt was 40 hours. Another group was first asked whether it would take less
than 998 hours. Their median was 160, four times as much, although most of them
thought the work would take less than 998[^lohre]. Across three experiments with
381 people, vaguer anchors and less credible sources did not weaken the
effect[^lohre]. No reliable way to undo an anchor is known, so keep budgets and
hoped-for dates away from the people who estimate[^jorgensen].

**Padding does not simply fix it.** _Parkinson's law_ says that work expands to
fill the time available, and Jørgensen warns that too-high estimates can lower
productivity for that reason[^jorgensen]. **Student's syndrome** is a related
name from _critical chain_ project management, a scheduling method. When a task
has spare time, people start only when the work feels urgent, so the spare time
is gone when a surprise arrives. The method therefore estimates each task
without that safety and puts the safety into shared buffers[^vanhoucke]. This is
the method's reasoning, and the source offers no measurement of the effect.

**The tail is long.** Work has a limit on how well it can go and none on how
badly[^mcconnell]. Flyvbjerg and colleagues studied actual against estimated
cost for thousands of IT projects.[^flyvbjerg]

- The median ratio was 1.0, so the typical project landed on budget.
- The mean ratio was 1.8, and the worst project cost 280 times its estimate.
- The overruns followed a _power law_, a distribution where extreme cases are
  far more frequent than a bell curve predicts. In part of the tail it was so
  heavy that an average has no stable value.

Ten invented projects with equal estimates show how the first two can both be
true. Nine cost exactly their estimate, and the tenth costs nine times as much.
The median ratio is 1.0, and the mean is (9 × 1 + 9) / 10 = 1.8. One project
spent the whole overrun.

Flyvbjerg's study measures the cost of IT projects of many kinds, and leaves out
cancelled ones. Its "typical project is on budget" also differs from the surveys
above, where most projects overran[^surveys]. The data sources differ, so do not
quote either as a law. What both suggest is that rare, very large misses deserve
a plan of their own.

### Ranges instead of points

Say "8 to 14 weeks, and 12 with 85% confidence" rather than "10 weeks". A
classic way to build a range for one task is the **three-point estimate**, from
the PERT planning method. You give an optimistic value _a_, a most likely value
_m_, and a pessimistic value _b_.[^davis]

$$\text{mean} = \frac{a + 4m + b}{6} \qquad \text{standard deviation} = \frac{b - a}{6}$$

PERT uses both formulas as approximations for one task.

With 2, 4, and 12 days, the mean is (2 + 16 + 12) / 6 = 5 days, one day above
the most likely value. Ten tasks like this have a most-likely total of 40 days
but a mean total of 50. Adding up "most likely" numbers therefore promises too
little.

Means add, but spreads do not add so simply. Each of those tasks has a standard
deviation of 10/6 days, or about 1.7. If the ten tasks miss independently, their
variances add, and the total has a standard deviation of √10 × 1.7, about 5
days[^davis]. If one shared cause makes them all miss together, nothing cancels,
and it is 10 × 1.7, about 17. One standard deviation above the mean is then 67
days instead of 55. Tasks in one project often share causes, so treat the
smaller figure as optimistic.

The formula cannot repair bad inputs. Experts' minimum-to-maximum ranges are
systematically too narrow, even when they are asked for 90% confidence.
Jørgensen recommends setting the range from your own past estimation
errors[^jorgensen]. If last year's tasks ran between 0.8 and 2 times their
estimate, apply that spread to today's number. An estimate of 10 days becomes 8
to 20 days.

**The cone of uncertainty** is the picture of a range that narrows as a project
goes on. In McConnell's version, an estimate at the first idea can be off by 4
times in either direction. He calls this a best case. The range narrows only
when decisions remove variability, and a badly run project may not narrow at
all[^construx].

Todd Little tested the idea on 106 projects at one software company. The range
of actual over estimated _remaining_ time stayed about as wide at every phase. A
pessimistic-but-plausible result was still 3 to 4 times an optimistic
one[^little]. His teams also treated estimates as aggressive targets, and one
company cannot settle the question. So do not assume your range shrinks with
time. Check whether it does.

### Splitting the work

A large item hides unknown work, and splitting it forces somebody to find that
work. Ron Jeffries advises slicing until each item is very small, ideally a day
or less, and worth as much as possible on its own[^jeffries]. One test he passes
on is that a slice needs only a single acceptance test[^jeffries].

Small slices also move through the system faster.
[Little's law](../../system-design/reliability/backpressure.md#queue-time-not-queue-length)
ties the average time an item takes to how much is in progress. Waiting for
[review](./code-review.md#waiting) or a long-lived
[branch](../delivery/trunk-based-development.md#why-long-branches-hurt) is time
that nobody put in the estimate.

### Counting past work

A remedy for the planning fallacy is to look outward, at what happened to
similar work. **Reference class forecasting** does this in three steps. You pick
a group of similar past projects, get the spread of their results, and place
your project in it[^rcf]. Jørgensen reports that using similar past projects
improves accuracy[^jorgensen].

A team has its own reference class in its issue tracker. **Throughput** is the
number of items finished per week. A **throughput forecast** asks how long the
remaining items will take at that rate. Dividing the backlog by the average
throughput gives one number and throws away the bad weeks.

A _Monte Carlo_ simulation keeps them. It picks one past week at random,
subtracts that week's throughput from the backlog, and repeats until nothing is
left. One trial for 40 items might draw weeks of 4, 0, 7, 3, 5, 6, 2, 3, 6, and
5 items. After nine of them 36 items are done, and the tenth week brings 41, so
this trial says 10 weeks. The simulation does the whole thing 10,000 times. The
share of trials finished by week _n_ is your confidence for week _n_.

```ts
function weeksNeeded(history: number[], backlog: number): number {
  let done = 0;
  let weeks = 0;
  while (done < backlog) {
    done += history[Math.floor(Math.random() * history.length)];
    weeks++;
  }
  return weeks;
}
```

The function runs one trial, and it needs at least one non-zero week to stop.
Sort many results, and the value 85% of the way along is the 85% forecast.

```figure
name: throughput-forecast
alt:
  Twelve weeks of finished items, and a histogram of how many weeks ten thousand
  simulated futures need to finish the backlog, with a cut at the chosen
  confidence.
backlog: 40
confidence: 85
guide:
  - "**Top bars** are the history: items the team finished in each of the last 12
    weeks."
  - "**Lower columns** show how many of 10,000 simulated futures finished in that
    number of weeks."
  - "**Filled columns** are inside the chosen confidence. **Outlined columns**
    are the futures you accept as risk."
  - "**Other history** swaps in another invented team. The first history is the
    worked example's, and the other five come from a fixed seed."
  - "**The readout** also divides the backlog by the average. Rounding that up
    to a whole week raises its odds, most for small backlogs."
  - "Try 50%, then 95%, and watch the cut move. Then read how often the
    average-based date was met."
```

_Figure: One history gives different dates for different confidence levels. With
the first history and 40 items, the average date is close to a coin flip._

The figure opens with 40 items at 85%, and the cut stands at 12 weeks. The
average gives 10 weeks, which 54% of trials met. So two more weeks turn a coin
flip into a date that at least 85% of trials met.

The method assumes that future weeks resemble past weeks, that items are of a
similar mix, and that the backlog is complete. It also draws each week on its
own, so it rarely produces several bad weeks in a row, even if yours come
together. Each assumption can fail, so rerun the forecast every week.

### Story points

A **story point** is a unit of relative size that a team gives to a work item,
in place of hours. Ron Jeffries, an early practitioner of _Extreme Programming_
who says he may have invented them, describes the origin as he recalls
it[^jeffries]:

1. Teams first estimated each story in "ideal days", meaning days without
   interruption.
2. They multiplied by a load factor, about three, to get calendar time.
3. Stakeholders were confused that one day of work took three days.
4. So the team renamed ideal days to points, and used them mainly to decide how
   much work to take into the next iteration.

_Velocity_ is the number of points a team finishes per iteration. Adding points
up this way assumes that one 8 is as much work as four 2s. Nothing guarantees
that, so compare with your finished items. In 2019 Jeffries called predicting a
finish date with points "at best a weak idea". He also called comparing teams by
velocity harmful[^jeffries]. Each team has its own skills and its own unit, so
the numbers do not compare.

The conversation around the number has value of its own. In _planning poker_,
each developer picks a card in private and all show at once. Jørgensen finds
that the average of independent estimates tends to beat most single ones, and
that this kind of group method seems especially useful[^jorgensen]. Showing at
once stops the first voice from anchoring the rest.

### When not to estimate

The _#NoEstimates_ argument is narrower than its name. Woody Zuill asks: if an
estimate cost effort and brought no value, would you still make it? He limits
the question to the usual approximate cost in time, money, or effort, and says
there are many situations where estimates can be useful. In a reply under the
same post, he favors many small, rapid deliveries while watching what brings
value[^zuill]. Jeffries argues that estimates invite pressure to do more, and
can turn attention from value to accuracy. His alternative is to pick a near
release date, then fill it with the most valuable thin slices[^jeffries].

Jørgensen, coming from research, agrees on one point. Estimates affect the work
they predict, so ask whether you need one yet[^jorgensen].

| You probably need an estimate when        | You can probably skip it when               |
| ----------------------------------------- | ------------------------------------------- |
| The answer decides whether to do the work | The work is small and will be done anyway   |
| Money or a contract is fixed in advance   | You can ship in days and adjust             |
| Another party must plan around your date  | Priority order already answers "what next?" |

## Trade-offs

| Method                     | Needs                       | Good at                            | Weak at                               |
| -------------------------- | --------------------------- | ---------------------------------- | ------------------------------------- |
| Expert judgment            | People who know the work    | New work, fast answers             | Anchoring and optimism                |
| Three-point estimate       | Three guesses per task      | Making the long side visible       | Guessed ranges are too narrow         |
| Reference class            | Data on similar projects    | Early, large decisions             | Finding a class that is truly similar |
| Throughput Monte Carlo     | Weeks of history, a backlog | Dates and scope for a running team | New teams, changing kinds of work     |
| Fixed date, flexible scope | A priority order            | Hard deadlines                     | Scope that cannot be cut              |

Formal models are no sure upgrade over experts, and combining the two tends to
help[^surveys][^jorgensen].

Start from the throughput forecast when you have weeks of history and a stable
kind of work, and from similar projects when you do not. If the date cannot
move, forecast the scope instead.

## Failure modes

- **The estimate becomes the promise.** A single number loses its doubt as it
  travels, so a stand is booked and customers are told on the strength of a
  guess. Send the range and the confidence together.
- **Bargaining the estimate.** "Can you make it eight?" moves the number without
  changing the work. Move scope or date instead.
- **A backlog that grows.** New work and split items appear during the project.
  A forecast on today's list is then too early.
- **Judging with hindsight.** After a miss, the problem looks as if it was
  obvious. See [hindsight bias](./postmortems.md#causes-plural).
- **Measuring people by it.** Once velocity or accuracy is a score, teams
  inflate points and pad dates to protect it. This is reasoning from incentives,
  and it matches Jeffries' warning about comparing teams[^jeffries].

## Worked example

**The situation.** A team must show a new feature at a trade show in 9 weeks.
The backlog holds 40 items. In the last 12 weeks the team finished 5, 3, 6, 0,
4, 7, 2, 5, 4, 3, 6, and 3 items. In past projects the list grew by a fifth on
the way. All of these are givens of the exercise.

**Step 1 — Separate the words.** The 9 weeks are a target. Nobody has estimated
or committed anything yet, so do not start the estimate from 9.

**Step 2 — Test the naive answer.** The average is 4 items a week, so 40 items
take 10 weeks. In 10,000 trials, only 53.6% finished within 10 weeks.

**Step 3 — Read the range.** The 50% forecast is 10 weeks, the 85% forecast is
12, and the 95% forecast is 13. The chance of having all 40 items in 9 weeks is
27.2%.

**Step 4 — Add the growth.** A fifth more makes 48 items. Now the 85% forecast
is 14 weeks, and 9 weeks has a chance of 1.6%.

```chart
type: line
title: Chance of finishing all items by a given week
subtitle: 10,000 trials from the same 12-week history
unit: "%"
labels: [8, 9, 10, 11, 12, 13, 14, 15, 16]
xLabel: Weeks
series:
  - name: 40 items
    values: [7.3, 27.2, 53.6, 76.3, 90.3, 96.5, 98.8, 99.7, 99.9]
  - name: 48 items
    values: [0.1, 1.6, 9.5, 29, 53.8, 75.6, 88.9, 95.6, 98.5]
source: Simulation, `scripts/experiments/estimation.ts`.
```

_Figure: Eight extra items move the whole curve about two weeks later, and leave
almost no chance for week 9._

**Step 5 — Turn the question around.** The date cannot move, so ask what fits.
In 85% of trials, the team finished at least 30 items in 9 weeks. With growth of
a fifth, 30 items cover 25 of today's items. Commit to the 25 most important
ones, and call the other 15 a stretch with no promise. Write them down as
[out of scope](./design-docs.md#what-goes-in) for the show.

**Step 6 — Check the history.** One week delivered nothing. Without that week,
the chance for 40 items in 9 weeks jumps from 27.2% to 48.1%. Keep it unless you
know it cannot happen again, because holidays and outages do return.

**What this did not solve.** The method cannot see a risk that never appeared in
the history, such as a new vendor API. Do that piece first, and rerun the
forecast each week. **Result:** the team promises 25 items for the show at about
85% confidence, and says so in those words.

## In an interview

The question usually arrives as "How do you estimate a project?" or "Tell me
about a time you missed a deadline."

A good short answer: "I first ask what decision the number is for. I split the
work until the unknown parts show. I give a range with a confidence, based on
how similar work went, and I keep the estimate apart from the target. If the
date is fixed, I negotiate scope, and I update the forecast as we learn."

Follow-ups to expect:

- **"Your manager says it must take half that."** Keep the estimate, and discuss
  what to cut or what risk to accept.
- **"There is no history."** Use the closest similar work you know, widen the
  range, and replace it with real throughput after a few weeks.
- **"Why did you miss it?"** Name the assumption that failed and what you now do
  to notice it sooner.

## Self-check

<details>
<summary>A director says "we need it by June". What is that?</summary>

A target. The team still has to estimate without starting from June, and the two
are then compared before anyone commits.

</details>

<details>
<summary>Why is backlog ÷ average throughput a risky date to promise?</summary>

It usually sits near the middle of the possible outcomes, so it is often missed.
In the worked example it was met in only 53.6% of trials.

</details>

<details>
<summary>A team adds 25% to every task and is still late. What may explain it?</summary>

Spare time inside a task tends to be used up, through late starts or through
work that expands. The long tail also remains, because a few very large misses
are far bigger than 25%.

</details>

## Related

- [Design Docs and Decision Records](./design-docs.md) — writing the scope down
  before you size it.
- [Code Review](./code-review.md) — a common source of waiting time that
  estimates forget.
- [Postmortems](./postmortems.md) — how to learn from a miss without blame.
- [Technical Debt](../code-design/technical-debt.md) — one reason the same
  change takes longer each year.
- [Continuous Integration and Delivery](../delivery/continuous-integration.md) —
  delivering in small steps, so fewer questions need a long forecast.

## Sources

[^mcconnell]:
    Steve McConnell, "Software Estimation: Demystifying the Black Art," sample
    pages, chapter 1. Microsoft Press, 2006.
    <https://ptgmedia.pearsoncmg.com/images/9780735605350/samplepages/9780735605350.pdf>

[^buehler]:
    Roger Buehler, Dale Griffin, and Michael Ross, "Exploring the 'Planning
    Fallacy': Why People Underestimate Their Task Completion Times." Journal of
    Personality and Social Psychology 67(3), 1994.
    <https://web.mit.edu/curhan/www/docs/Articles/biases/67_J_Personality_and_Social_Psychology_366,_1994.pdf>

[^surveys]:
    Kjetil Moløkken and Magne Jørgensen, "A Review of Software Surveys on
    Software Effort Estimation." International Symposium on Empirical Software
    Engineering (ISESE), 2003, pp. 223-230. Author's copy:
    <https://static.aminer.org/pdf/PDF/000/435/238/a_review_of_surveys_on_software_effort_estimation.pdf>

[^jorgensen]:
    Magne Jørgensen, "What We Do and Don't Know about Software Development
    Effort Estimation." IEEE Software, March/April 2014.
    <https://cms.simula.no/sites/default/files/publications/Simula.simula.2440.pdf>

[^eveleens]:
    J. Laurenz Eveleens and Chris Verhoef, "The Rise and Fall of the Chaos
    Report Figures." IEEE Software, January/February 2010.
    <https://www.cs.vu.nl/~x/the_rise_and_fall_of_the_chaos_report_figures.pdf>

[^lohre]:
    Erik Løhre and Magne Jørgensen, "Numerical anchors and their strong effects
    on software development effort estimates." Journal of Systems and Software
    116, 2016.
    <https://cms.simula.no/sites/default/files/publications/files/lohre_jorgensen_-_anchors_software_estimation.pdf>

[^halkjelsvik]:
    Torleif Halkjelsvik and Magne Jørgensen, "From origami to software
    development: A review of studies on judgment-based predictions of
    performance time." Psychological Bulletin 138(2), 2012 (abstract).
    <https://pubmed.ncbi.nlm.nih.gov/22061688/>

[^vanhoucke]:
    Mario Vanhoucke, "Aggressive activity time estimates: Protecting against
    activity delays." PM Knowledge Center, 2012.
    <http://www.pmknowledgecenter.com/node/267>

[^flyvbjerg]:
    Bent Flyvbjerg, Alexander Budzier, Jong Seok Lee, Mark Keil, Daniel Lunn,
    and Dirk W. Bester, "The Empirical Reality of IT Project Cost Overruns:
    Discovering A Power-Law Distribution." Journal of Management Information
    Systems 39(3), 2022. <https://arxiv.org/pdf/2210.01573>

[^davis]:
    Ron Davis, "Stochastic Project Duration Analysis Using PERT-beta
    Distributions." San José State University, 2006.
    <https://www.sjsu.edu/cob/docs/I-06-005.pdf>

[^construx]:
    Steve McConnell, "Software Development's Cone of Uncertainty." Construx
    white paper, version 1, 2010.
    <https://www.construx.com/wp-content/uploads/2019/02/CxWhitePaper_ConeOfUncertainty.pdf>

[^little]:
    Todd Little, "Schedule Estimation and Uncertainty Surrounding the Cone of
    Uncertainty." IEEE Software, May/June 2006.
    <https://www.toddlittleweb.com/Papers/Little%20Cone%20of%20Uncertainty.pdf>

[^jeffries]:
    Ron Jeffries, "Story Points Revisited." 2019.
    <https://ronjeffries.com/articles/019-01ff/story-points/Index.html>

[^rcf]:
    Bent Flyvbjerg, "From Nobel Prize to Project Management: Getting Risks
    Right." Project Management Journal 37(3), 2006.
    <https://arxiv.org/pdf/1302.3642>

[^zuill]:
    Woody Zuill, "If You Found Estimates Bring No Value – What Would You
    Do?" 2013.
    <https://zuill.us/WoodyZuill/2013/01/25/if-you-found-estimates-bring-no-value-what-would-you-do/>
