---
title: Postmortems
summary:
  A written review of an incident that rebuilds what people knew at the time,
  finds the conditions that allowed the failure, and ends in changes that
  someone owns.
type: concept
status: reviewed
tags: [operations, teamwork, availability]
last-verified: 2026-12-30
aliases: [postmortem, incident review, blameless postmortem]
terms:
  Just culture: "#blameless"
  Root cause: "#causes-plural"
  Contributing factor: "#causes-plural"
  Hindsight bias: "#causes-plural"
  Action hierarchy: "#actions-that-change-something"
  Near miss: "#learning-across-incidents"
requires:
  - ./incident-response.md
---

# Postmortems

## TL;DR

- A **postmortem** is the written review of an
  [incident](./incident-response.md): the impact, a timed account, the causes,
  and the follow-up actions.
- **Blameless** means people can tell what they did without fear of punishment.
  They are still responsible for explaining it and for helping to fix things.
- Failures in complex systems need several conditions at once, so list
  **contributing factors** instead of hunting for one root cause.
- Judge each decision by what its maker knew then. Knowing the outcome makes it
  look more obvious than it was.
- Prefer actions that change the system over reminders and training, and track
  them until they are done.

## Why it matters

The pager goes quiet, the service is healthy again, and everyone wants to sleep.
If the story ends here, the conditions that produced the failure are all still
in place. The knowledge of how it unfolded lives in a few heads and a chat
channel, and it fades.

The tempting shortcut is a one-line answer such as "an engineer restarted the
wrong thing". It feels complete, so the analysis stops. The next engineer then
meets the same confusing graphs and the same _runbook_, a written list of steps
for a known problem.

Google's book on site reliability engineering gives three goals. Record the
incident, understand its contributing root causes, and put effective preventive
actions in place[^sre]. A team that does all three gets something lasting back
for what the outage cost.

## How it works

### Why write one

Decide before any incident which ones get a postmortem, so that nobody has to
argue for it while tired or embarrassed. The triggers in Google's book include
these[^sre]:

- Users saw downtime or degraded service beyond a set threshold.
- Any data was lost.
- An on-call engineer had to step in, for example with a rollback.
- Resolving it took longer than a set time.
- Monitoring failed, so a person found the problem.

Anyone with a stake in the event can also ask for one[^sre]. The author drafts a
timeline, asks the people involved, lists the factors, and proposes actions.
Senior engineers then review whether the impact is complete, the causes go deep
enough, and the priorities make sense[^sre]. In the book's words, "an unreviewed
postmortem might as well never have existed"[^sre].

### Blameless

A **blameless** postmortem looks for the reasons a person had incomplete or
wrong information, and does not indict the person[^sre]. It starts from the
assumption that everyone meant well and did what seemed right with what they
knew[^sre].

The reason is practical. John Allspaw, then at Etsy, argued in 2012 that an
engineer who expects a reprimand will hold back details[^allspaw]. Without the
details, nobody learns how the failure worked, so it is likely to
repeat[^allspaw].

Two accounts of one action show what is lost. An on-call engineer restarted
every copy of a service at once, and the outage got worse. Afraid of a
reprimand, the engineer writes "restarted the service". Without that fear, the
account goes on: the runbook said to restart, and the same step had worked in
March. Only the second account leads anyone to repair the runbook.

Blameless does **not** mean these things:

- **Nobody is accountable.** In Allspaw's account of Etsy, the engineers
  involved give the detailed story, help design the fixes, and teach
  others[^allspaw].
- **Actions go unnamed.** The story says what each person did and
  when[^allspaw]. Writing a role, such as "the on-call engineer", keeps
  attention on a position that anyone could have held.
- **Problems are softened.** Google's book says to state plainly where and how a
  service can be better[^sre].
- **Anything goes.** Allspaw accepts that there is a line between appropriate
  and inappropriate behavior. He says the people doing the work should help draw
  it[^allspaw].

**Just culture** is the wider idea that an organization balances safety with
accountability[^allspaw]. A 2024 paper co-written by Sidney Dekker, a safety
researcher, contrasts two forms of it[^dekker]. A _retributive_ one asks which
rule was broken and what sanction fits. A _restorative_ one asks who was hurt,
what they need, and who has the duty to meet that need[^dekker].

Be honest about the evidence. The same paper points to case studies and
evaluations that report benefits from restorative practice. It also cites a
review that found scarce empirical evidence on the benefits of just culture in
healthcare[^dekker]. So the argument for blamelessness still rests largely on
reasoning and practitioners' experience.

### Causes, plural

A **root cause** is the single fault that, on this view, produced everything
else. A **contributing factor** is any condition that helped the incident happen
or last. The difference matters because it decides how many things you repair.

Richard Cook, a physician who studied how complex systems fail, argues that
overt failure needs several faults together[^cook]. Each is necessary and none
is enough alone, so he holds that isolating one root cause is not
possible[^cook]. In his account, naming a root cause reflects a social and
cultural need to blame something specific for the outcome[^cook].

**Five Whys** is the best-known way to find a root cause: ask "why" about each
answer, about five times. It has real attractions. It is simple, it is widely
taught, and it pushes people past the first answer to a more distant one[^card].
Google's own action-item advice suggests it, or another method, to find which
contributing causes to target[^lunney].

Its critics point at the shape of the result:

- **One chain.** Alan Card, writing on patient safety, shows that two teams can
  follow different, equally valid chains from one event. A chain therefore shows
  a narrow slice of the causes[^card].
- **The end is not special.** Nothing makes the last answer the best place to
  act. Sometimes a check close to the harm prevents more[^card].
- **"Why" asks for a culprit.** Allspaw says that "why" leads easily to "who".
  "How" leads to the conditions and to a story of what happened[^hows].

The first problem needs only two questions to appear. Why did the nightly backup
fail? The disk was full. Why? One team answers that old backups were never
deleted. Another answers that no alert watched the free space. Both answers are
true, and each leads to a different repair, but a chain follows only one.

Card concludes that Five Whys should be abandoned as a tool for root cause
analysis, especially in patient safety. He still sees a use for it in
teaching[^card]. A fair use in software is as an opening prompt, as long as you
branch at every "why" and stop for no special number. That is this entry's view,
not a studied result.

**Hindsight bias** is the belief, after you know an outcome, that it was more
predictable than it was before[^roese]. It makes the warning signs look loud and
the wrong turn look obvious. Cook calls it the main obstacle to accident
investigation, especially of expert work[^cook]. One thing that can reduce it is
asking people to consider other causes that could explain the outcome[^roese].

Try it on an invented incident. Judge each decision first with only what its
maker knew, and only then look at the rest.

```figure
name: hindsight-timeline
alt:
  A timeline of an invented checkout outage. The reader picks one of three
  decisions and judges it, first seeing only what its maker knew and then seeing
  everything learned later.
guide:
  - "**The marked row** is the decision you are judging."
  - "**At the time** shows only the facts its maker had. A hidden row says
    whether it had not happened yet or was true but unknown to them."
  - "**Afterwards** shows everything. Rows tagged as learned later are the facts
    hindsight adds."
  - "**Your verdicts** are kept for each decision and each view, so you can
    compare them."
  - "Judge all three at the time before you look afterwards. Watch whether the
    restart still looks careless once you have read only what the engineer had."
```

_Figure: The same decision can look sensible or foolish, depending on facts that
its maker did not have._

Look at decision 3, the restart, _at the time_. The engineer has a rollback that
changed nothing, a runbook that says to restart, and a restart that worked in
March. The hidden rows are of two kinds. "Has not happened yet" covers what
followed the restart. "True, but not known to them" covers the moved report and
the smaller connection pool. The second kind is worth collecting, because a team
can make those facts visible next time.

The way to fight the bias is to write the timeline before any judgment. Take the
times from logs, chat, and deployment records. Then ask each person what they
saw at each turning point, what they expected, and what they were trying to
do[^hows]. Ask before you show them the data that explains it all, and read
their story back to check it[^hows].

Watch your verbs. "Should have noticed" and "failed to check" describe a world
the person never saw. "Saw X, believed Y, did Z" describes theirs.

### What goes in the document

Google defines a postmortem as a record of the incident, its impact, the actions
taken to mitigate or resolve it, the causes, and the follow-ups[^sre]. A compact
layout is enough for most teams:

| Part                  | What it answers                                     |
| --------------------- | --------------------------------------------------- |
| Summary               | What happened, in a few sentences anyone can follow |
| Impact                | Who was hurt, how badly, and for how long           |
| Timeline              | What happened and what people knew, with times      |
| Contributing factors  | Which conditions allowed it and prolonged it        |
| What helped, and luck | What limited the harm, by design or by chance       |
| Actions               | What will change, who owns it, and how to check     |

Record _luck_ separately. A thing that saved you by chance is a defense you do
not have, and writing it down keeps it from looking like a design.

Publish to the widest audience that can learn from it, and keep user data
out[^sre].

### Actions that change something

Actions differ in how much they rely on a person remembering to do the right
thing. An **action hierarchy** ranks them by that. The one below comes from
patient safety, and it was modeled on the _hierarchy of controls_ used in worker
safety[^rca2]. That older ranking puts removing a hazard and engineering
barriers above work rules and protective gear. The higher ones depend less on
what people do[^niosh]. The software examples are this entry's own.

| Strength     | Kinds of action, from the source[^rca2]                   | A software example                               |
| ------------ | --------------------------------------------------------- | ------------------------------------------------ |
| Stronger     | Forcing functions, simpler processes, standard equipment  | A deploy tool that cannot restart every instance |
| Intermediate | Redundancy, checklists, software enhancements, more staff | Schedule changes shown in the deploy log         |
| Weaker       | Warnings, double checks, new policies, training           | An alert that asks a person to step in           |

A _forcing function_ is a design that makes the wrong step impossible, such as
tubing that fits only the correct socket[^rca2]. The report asks for at least
one stronger or intermediate action in each review. Weaker ones are often still
needed, but alone they are unlikely to bring a lasting improvement[^rca2].

In practice the weak ones are common. A study coded 1,137 recommendations from
227 root cause analyses of serious events in the public health system of
Victoria, Australia[^hibbert]:

```chart
type: bar
title: Strength of 1,137 recommendations after serious healthcare events
subtitle: Victoria, Australia, analyses from 2010 to 2015
unit: "%"
labels: [Strong, Medium, Weak]
series:
  - name: Share of recommendations
    values: [8, 44, 48]
source: Hibbert and others, International Journal for Quality in Health Care, 2018.
```

_Figure: Almost half of the recommendations were weak, and fewer than one in ten
were strong._

The most frequent types were reviewing or improving a policy document, and
training. In 72% of the analyses there was no strong recommendation at
all[^hibbert]. An expert rated each recommendation by its type, so the study
does not show which ones prevented harm. It is also healthcare, so borrow the
question for your own action list and leave the numbers behind.

A good action is also precise. Google's advice is to make each one actionable,
specific, and bounded, so that you can tell when it is finished[^lunney]. Start
with a verb. Their poor example is "Investigate monitoring for this scenario".
The better one is "Add alerting for all cases where this service returns >1%
errors"[^lunney]. Give each action one owner, a date, and a way to check that it
worked[^rca2].

Then finish them. Google's authors report that the most common shortcoming they
see is lack of follow-up[^lunney]. They also found that open second-priority
actions had waited almost as long as open fourth-priority ones[^lunney].

Public data is thin. One 2026 preprint followed incident follow-up work at
Wikimedia over ten years[^pope]:

- Of 810 follow-up tasks, about 73% were resolved, 11% were abandoned, and the
  rest were still open. Other tasks were resolved less often, at 62%, largely
  because more of them were closed as duplicates or invalid[^pope].
- Among closed tasks, the median follow-up was open 68 days, against 29 days for
  other tasks. A quarter of the follow-ups took longer than 447 days[^pope].
- Follow-ups marked High were resolved 88% of the time, and those marked Low
  43%. The mark is the last one each task had[^pope].

It is one organization with unusually public records, and a closed task does not
prove the change reached production[^pope]. So measure your own.

### Learning across incidents

One postmortem fixes one story. Many together show what keeps recurring, such as
a tool that is easy to misuse or an alert that is always missing. Google tags
its postmortems with extra fields so that tools can find such themes, and teams
run reading clubs on old ones[^sre].

**MTTR**, the _mean time to recovery_, is the average time from the start of
user impact to recovery. It looks like a natural score for this work. It
misleads, because most incidents are short and a few are very long, so the
average swings with whichever long ones occur[^davidovic].

Suppose a team has ten incidents in a quarter. Nine last 20 minutes and one
lasts 480, so the average is (9 × 20 + 480) ÷ 10 = 66 minutes. In the next
quarter all ten last 20 minutes, and MTTR falls to 20. That looks like a great
success, but the team may only have been spared the long one.

Štěpán Davidovič of Google tested this by simulation on public incident data
from three companies[^davidovic]. For each company, he drew two random groups of
incident durations, each half the size of its 2019 count. He shortened every
incident in one group by 10%, and repeated this 100,000 times:

| Simulated outcome                                       | Company A | Company B | Company C |
| ------------------------------------------------------- | --------- | --------- | --------- |
| Shortened group had the _worse_ average                 | 38%       | 40%       | 20%       |
| Nothing shortened, yet 30 minutes "better" or more seen | 19%       | 23%       | 10%       |

The median had the same problem, so his advice is to measure a narrower thing
that matches the question you have[^davidovic]. The VOID is a database of public
incident reports, run in 2022 by the company Verica. Its report that year
reached the same view of MTTR with data from 12 companies[^void]. It also
compared duration with severity for ten companies. Most of the periods it
studied showed no correlation, and the correlations that did appear were mostly
weak[^void].

A **near miss** is an event that could have caused harm and did not. Someone
stops a command aimed at the production database a second before pressing Enter,
for example. Near misses are cheap lessons, but they are easy to ignore.

In an experiment, 24 NASA managers and 178 students read about a space mission.
They rated a project manager who got lucky much like one who simply succeeded.
The same decisions that ended in failure were rated worse[^dillon]. So a near
miss can read as a success and get no review.

A patient safety report recommends ranking a near miss by how bad it could
plausibly have been and how likely that was. The serious ones get the same
review as real harm[^rca2]. In software, the VOID report in 2022 called this a
young practice and noted that it is not simple to decide what counts[^void].

## Trade-offs

**Depth against cost.** A thorough review takes hours from busy people, and some
will question whether it is worth it[^sre]. Triggers agreed in advance, and a
short form for small events, keep the cost in proportion.

**Blamelessness against consequences.** The same patient safety report keeps
some events, such as criminal or deliberately unsafe acts, out of the learning
review. It asks each organization to define them and say who handles
them[^rca2]. Do that in advance, or people cannot tell what a postmortem may
lead to.

**More actions against simplicity.** Cook warns that remedies aimed at "human
error" usually add [coupling](../code-design/coupling-and-cohesion.md) and
complexity, which creates new ways to fail[^cook]. A short list that gets done
beats a long one that does not, and removing something is often an action. So
pick a few factors to act on, and say which ones you accept.

## Worked example

**The situation.** An online shop takes about 200 checkout attempts a minute.
Its checkout service runs several copies, called instances, that share one
primary database. Each instance keeps a _connection pool_, a fixed set of open
database connections. On Friday, 6 November, checkouts start to fail. Everything
here, including every number, is a given of the exercise. Your job is to write
the postmortem.

The postmortem follows, as the team would publish it.

**Summary.** On Friday, checkout failed for part of its users from 14:04 to
14:33. A finance report, moved to the afternoon the day before, slowed the
database. Each checkout query held its connection longer, so new requests found
none free. A full restart then made failures much worse for four minutes.

**Impact.** Checkout ran degraded for 29 minutes. The failed attempts are:

- 14:04 to 14:19: 15 minutes at 8%, so 240 attempts.
- 14:19 to 14:23: 4 minutes at 60%, so 480 attempts.
- 14:23 to 14:33: 10 minutes at 8%, so 160 attempts.

That makes 880 failed attempts out of 5,800, about 15%. The four minutes after
the restart account for more than half of them. At 8%, those minutes would have
cost 64 attempts instead of 480.

**Timeline.**

| Time      | What happened and what was known                                           |
| --------- | -------------------------------------------------------------------------- |
| Thu 16:00 | The report owner moves the finance report to 14:00 for same-day numbers.   |
| Fri 13:50 | A checkout release ships.                                                  |
| 14:00     | The report starts on the primary database. Nobody on call knows it moved.  |
| 14:04     | First checkouts fail, waiting for a connection.                            |
| 14:06     | The alert on checkout errors pages the engineer.                           |
| 14:11     | The engineer rolls back the 13:50 release, the only recent change in view. |
| 14:16     | Rollback finished. Errors do not change.                                   |
| 14:19     | Following the runbook, the engineer restarts all instances at once.        |
| 14:19     | All instances reconnect together. The database refuses many, and 60% fail. |
| 14:23     | Connections settle. Failures return to 8%.                                 |
| 14:24     | A database engineer joins and lists the longest-running queries.           |
| 14:33     | The report is stopped. Checkout is back to normal.                         |

**Contributing factors.**

```mermaid
flowchart TD
    accTitle: Factors behind the checkout outage
    accDescr: The moved report, its use of the primary database, and a smaller pool together starved checkout. Missing visibility prolonged it, and the restart step made it worse.
    A[Report moved to<br/>14:00, on the<br/>primary] --> D[Checkout cannot<br/>get a connection]
    C[Pool cut from<br/>40 to 20] --> D
    H[Job changes<br/>missing from<br/>deploy log] -->|made it last| D
    D --> E[Runbook says<br/>restart everything]
    E --> G[Reconnect storm,<br/>60% fail]
```

_Figure: No single box explains the outage, because the failure and its length
needed several conditions together._

The boxes answer three different questions. The moved report and the smaller
pool explain why checkout failed. The missing log entry helps explain why it
lasted: the engineer was paged at 14:06, and nobody looked at the queries until
14:24. The runbook explains why 8% became 60%.

- The report ran against the primary database, where its long queries competed
  with checkout. At 03:00 the competition did not show.
- The pool had been cut from 40 to 20 connections per instance the month before,
  which left less spare capacity.
- Schedule changes did not appear in the deploy log, so the responder saw only
  the release.
- No alert or dashboard showed which queries were slowing the database.
- The runbook said to restart. That had worked in March, for a different fault,
  and it did not say to do one instance at a time.

**The decisions, as they looked then.** The rollback was reasonable, because the
release was the only visible change and
[rolling back first](./incident-response.md#stop-the-harm-first) is usual. The
restart followed the written procedure and a past success. Moving the report was
reasonable too, since its owner had seen only quiet night runs.

**What helped, and luck.** The error alert fired within two minutes of the first
failures. By luck, a database engineer was free to join.

**Actions.** Priority goes to those that remove a factor.

| Action                                                                                                             | Strength     | Owner              | Due    | Done when                                |
| ------------------------------------------------------------------------------------------------------------------ | ------------ | ------------------ | ------ | ---------------------------------------- |
| Run reports on a [read replica](../../system-design/core-concepts/replication.md) with a login the primary rejects | Stronger     | Data team lead     | 20 Nov | The primary refuses that login in a test |
| Make the restart tool proceed one batch at a time, with a health check                                             | Stronger     | Platform engineer  | 4 Dec  | An all-at-once restart is refused        |
| Show job schedule changes in the deploy log                                                                        | Intermediate | Platform engineer  | 27 Nov | A test change appears there              |
| Alert on the time spent waiting for a connection                                                                   | Weaker       | Checkout on-call   | 13 Nov | A test with a full pool pages            |
| Rewrite the runbook step to check for long queries first                                                           | Weaker       | Checkout team lead | 9 Nov  | A drill follows it                       |

The alert only tells a person sooner, so it ranks as a warning. It is still
worth having. A reminder to "announce schedule changes" was rejected, because it
relies on memory and the deploy log action covers it.

**After publishing.** The owners put the five actions in their trackers. The
team reviews them weekly until each "done when" is shown.

**What this did not solve.** The team still does not know why the pool was cut,
or whether 40 is right. A replica can lag, so finance must accept slightly old
numbers. The next surprise will come from a different combination.

**The result.** Several harmless-looking conditions combined, and the strongest
fixes change what the system allows.

## In an interview

**Bring it up when** a behavioral question asks about a mistake or an outage. It
also fits a design discussion about how the team operates the system.

**Say it in one breath:** "We write a blameless postmortem for incidents that
meet agreed triggers. I start with a timeline of what people knew, list the
contributing factors, and choose a few owned actions that change the system."

**Then name the cost.** The review takes real time, and it is worthless if the
actions are never finished.

**Expect these follow-ups:**

- Tell me about an incident you caused. Say what you knew, what you did, and
  what changed in the system.
- Does blameless mean no accountability?
- How do you make sure action items get done?
- Why not just find the root cause?
- How do you know your reliability is improving?

## Self-check

<details>
<summary>A draft says "the engineer should have noticed the report job". What is wrong, and how do you rewrite it?</summary>

It judges with hindsight. The job moved the day before and was not in the deploy
log, so the engineer had no signal. Write what they saw and did, and add the
missing signal as a contributing factor.

</details>

<details>
<summary>What does "blameless" still require of the person whose action triggered the incident?</summary>

A full, honest account of what they did, saw, expected, and assumed. Often also
help with the fix and with teaching others. It removes punishment for good-faith
action, not the duty to explain it.

</details>

<details>
<summary>Why can a team's MTTR fall while nothing about its response improved?</summary>

Incident durations are very uneven, and a team has few incidents. The average
therefore depends on whether a few long ones happened to occur. In Davidovič's
simulation, an apparent gain of 30 minutes or more came by chance in 10% to 23%
of runs.

</details>

<details>
<summary>Rank these actions: "remind people to check", "block the unsafe command", "add a checklist".</summary>

Blocking the command is stronger, because it works whether or not anyone
remembers. The checklist is intermediate. The reminder is weaker, and alone it
is unlikely to bring a lasting improvement.

</details>

## Related

- [Incident Response](./incident-response.md) — the handling that a postmortem
  reviews, including the shared timed log it builds on.
- [SLOs and Error Budgets](../../system-design/operations/slos-and-error-budgets.md)
  — how much harm is acceptable, and a trigger for reviews.
- [Observability](../../system-design/operations/observability.md) — the signals
  whose absence so often appears among the factors.
- [Canary and Blue-Green Deployments](../../system-design/operations/deployment-strategies.md)
  — a common stronger action, which limits how far a bad change reaches.
- [Technical Debt](../code-design/technical-debt.md) — where postmortem actions
  compete with other work for time.

## Sources

[^sre]:
    Lunney, Lueder. "Postmortem Culture: Learning from Failure." Site
    Reliability Engineering, chapter 15, Google, O'Reilly, 2016.
    <https://sre.google/sre-book/postmortem-culture/>

[^allspaw]:
    Allspaw. "Blameless PostMortems and a Just Culture." Etsy, Code as
    Craft, 2012. <https://www.etsy.com/codeascraft/blameless-postmortems>

[^dekker]:
    Boskeljon-Horst, Steinmetz, Dekker. "Restorative Just Culture: An
    Exploration of the Enabling Conditions for Successful Implementation."
    Healthcare 12(20), 2024.
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC11507443/>

[^cook]:
    Cook. "How Complex Systems Fail." Cognitive Technologies Laboratory,
    University of Chicago, 1998 to 2000. <https://how.complexsystems.fail/>

[^card]:
    Card. "The problem with '5 whys'." BMJ Quality & Safety 26(8), 2017.
    <https://qualitysafety.bmj.com/content/26/8/671>

[^hows]:
    Allspaw. "The Infinite Hows (or, the Dangers Of The Five Whys)." 2014.
    <https://www.kitchensoap.com/2014/11/14/the-infinite-hows-or-the-dangers-of-the-five-whys/>

[^roese]:
    Roese, Vohs. "Hindsight Bias." Perspectives on Psychological Science
    7(5), 2012. <https://doi.org/10.1177/1745691612454303>

[^lunney]:
    Lunney, Lueder, Beyer. "Postmortem Action Items: Plan the Work and Work the
    Plan." ;login: 42(1), USENIX, 2017.
    <https://sre.google/static/pdf/login_spring17_09_lunney.pdf>

[^rca2]:
    National Patient Safety Foundation. "RCA2: Improving Root Cause Analyses and
    Actions to Prevent Harm." 2015.
    <https://www.med.unc.edu/ihqi/wp-content/uploads/sites/463/2018/07/RCA2-National-Patient-Safety-Foundation.pdf>

[^niosh]:
    National Institute for Occupational Safety and Health. "Hierarchy of
    Controls." CDC, 2024, updated 2026.
    <https://www.cdc.gov/niosh/hierarchy-of-controls/about/index.html>

[^hibbert]:
    Hibbert and others. "Are root cause analyses recommendations effective and
    sustainable? An observational study." International Journal for Quality in
    Health Care 30(2), 2018 (abstract). <https://doi.org/10.1093/intqhc/mzx181>

[^pope]:
    Pope, Sillito. "Characterizing Post-Incident Software Evolution."
    arXiv:2610.27380, 2026. <https://arxiv.org/pdf/2610.27380>

[^davidovic]:
    Davidovič. "Incident Metrics in SRE: Critically Evaluating MTTR and
    Friends." O'Reilly, 2021.
    <https://sre.google/static/pdf/IncidentMeticsInSre.pdf>

[^void]:
    Nash and others. "The VOID Report 2022." Verica, 2022. Copy read at
    <https://static.isthisit.nz/artifacts/blog/2022_Void_Report.pdf>

[^dillon]:
    Dillon, Tinsley, Rogers. "Near-Miss Evaluation Bias as an Obstacle to
    Organizational Learning: Lessons from NASA." Academy of Management annual
    meeting, 2006. <https://ntrs.nasa.gov/citations/20060047554>
