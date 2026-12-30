---
title: Incident Response
summary:
  How a team handles a failure that is hurting users. It declares early, gives
  out roles, stops the harm before it explains it, and keeps a shared record.
type: concept
status: reviewed
tags: [operations, availability, fault-tolerance]
last-verified: 2026-12-30
aliases: [incident management, on-call]
terms:
  Incident severity: "#declaring-an-incident"
  Incident commander: "#roles"
  Incident Command System: "#roles"
  Mitigation: "#stop-the-harm-first"
  Status page: "#talking-to-people"
  On-call rotation: "#being-on-call"
  Alert fatigue: "#being-on-call"
  Game day: "#practicing"
  Chaos engineering: "#practicing"
requires:
  - ../../system-design/operations/slos-and-error-budgets.md
---

# Incident Response

## TL;DR

- An **incident** is a problem that needs an organized response, usually because
  users are being hurt. Declare it early, because standing down is cheap.
- Split the work. An **incident commander** coordinates, one group changes the
  system, one person talks to everyone else, and somebody keeps a timed log.
- **Mitigate before you diagnose.** Roll back, turn a flag off, shed load, or
  fail over. You need to know where the fault is, not why it happens.
- Look at recent changes first. In Google's count of its top eight outage
  triggers from 2010 to 2017, new binaries and new configuration made up 68%.
- People are part of the system. Page only for something a human must act on
  now, and limit how much one person is on call.

## Why it matters

A page, which is an urgent alert to one person, reports that a data center
stopped serving. The on-call engineer starts to debug. While she reads logs, a
second data center fails, a manager asks for an estimate, and a colleague pushes
a quick fix without telling her. The servers restart with the fix and die.

This is the opening story of the incident chapter in Google's book on site
reliability engineering[^managing]. Everyone works in good faith, and the
response still fails. The engineer is too busy to see the whole picture, nobody
else knows what is happening, and people change production without
coordinating[^managing].

Incident response is the agreement, made before anything breaks, about who does
what. Its goal is to shorten the time users suffer. Explaining the failure and
preventing the next one come afterward, in a written review called a
[postmortem](./postmortems.md).

## How it works

```mermaid
flowchart TD
    accTitle: The course of an incident
    accDescr: An alert or a report leads to declaring an incident, then mitigating, checking that users recovered, finding and fixing the cause, and writing a postmortem.
    A[Alert or report] --> D[Declare and<br/>assign roles]
    D --> M[Mitigate]
    M --> C{Users<br/>recovered?}
    C -->|no| M
    C -->|yes| R[Find and fix<br/>the cause]
    R --> P[Write the<br/>postmortem]
```

_Figure: The loop that matters is mitigate and check. Finding the cause comes
after users stop hurting, unless it is needed to mitigate._

### Declaring an incident

To _declare_ an incident is to say openly that a problem now has a response,
with a named lead and a place to talk. It feels like a big step, so people put
it off and keep debugging alone. Decide the conditions in advance, so that
nobody has to judge under stress. One Google team declares if any of these is
true[^managing]:

- A second team has to help.
- Customers can see the outage.
- An hour of focused work has not solved it.

Declare early. An incident that turns out to be small costs little to close,
while setting up the structure hours into a growing problem costs much
more[^managing]. In a Google case study, a team kept treating a failure as an
ordinary bug, and the disruption grew over a weekend[^wb-ir].

**Incident severity** is a label for how bad it is, which decides how many
people are woken and who is told. PagerDuty, a company that sells alerting
tools, publishes its own process. It runs from SEV-1, the worst, to SEV-5, a
cosmetic bug. SEV-2 and above get the full response, and SEV-3 is a high-urgency
page to the owning team[^pagerduty]. If you cannot choose between two levels,
take the worse one and argue about it afterward[^pagerduty].

### Roles

The roles come from firefighting. After the 1970 wildfire season in Southern
California, agencies found that they used different terms and structures on the
same fires. A joint program built the **Incident Command System** (ICS) to fix
that, and gave it its name in 1974[^firescope]. That history calls itself
unofficial, and Google's workbook gives 1968 instead. The workbook presents
Google's process and PagerDuty's as adaptations of ICS[^wb-ir].

The **incident commander** (IC) holds the overall picture, decides what happens
next, and hands out work. Whatever the commander has not delegated is still the
commander's job[^managing]. In PagerDuty's process the commander does no repairs
at all[^pagerduty], because someone deep in a log stops watching the rest.

| Job                 | Google's name[^managing][^wb-ir] | PagerDuty's name[^pagerduty]  |
| ------------------- | -------------------------------- | ----------------------------- |
| Decide and delegate | Incident commander               | Incident commander, deputy    |
| Change the system   | Operations (Ops) lead            | Subject matter experts        |
| Tell others         | Communications lead              | Customer and internal liaison |
| Keep the record     | Commander or communications lead | Scribe                        |

Replay the opening story with these jobs filled. The manager's question goes to
the communications lead, so the engineer keeps reading logs. News of the second
data center goes to the commander, who is free to act on it. The colleague
brings the quick fix to the operations lead, who can refuse it.

One person may hold several of these in a small incident. The separation matters
most for changes, so in Google's model only the operations team modifies the
system[^managing]. A response too large for one leader splits into smaller
groups with their own leads[^managing][^pagerduty].

### Stop the harm first

The natural instinct is to find the cause and then fix it. Google's
troubleshooting chapter tells engineers to ignore that instinct in a major
outage and first make the system work as well as it can[^troubleshooting].
**Mitigation** is any action that reduces the harm, whether or not it repairs
the fault. To _roll back_ is to return to the previous version. A _feature flag_
is a switch that turns code on or off without a new release. To _shed load_ is
to refuse some requests on purpose, and to _fail over_ is to move work to a
standby copy.

| Action                                                                               | Helps when                                  | Can fail because                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------- |
| [Roll back](../../system-design/operations/deployment-strategies.md) the last change | The change caused it                        | Old code cannot read data the new one wrote |
| [Turn a flag off](../delivery/feature-flags.md#four-kinds-of-flag)                   | The faulty path sits behind a flag          | The off path is rarely exercised            |
| [Shed load](../../system-design/reliability/rate-limiting.md#load-shedding)          | Demand is more than the system can serve    | Refused requests are still user harm        |
| [Fail over](../../system-design/distributed-coordination/failover.md)                | The fault is confined to one copy or region | The standby shares the fault or lacks room  |

Google calls actions such as rolling back or moving traffic away from a region
_generic mitigations_, and says to build them before you need them[^wb-ir]. They
are blunt and can cause other disruption[^wb-ir]. Their value is that you only
need to know _where_ the fault is, not why it happens[^wb-ir]. Before you act,
save what you will need later, such as logs from a broken
server[^troubleshooting]. And where a bug is corrupting data, stopping the
system can be better than leaving it up[^troubleshooting].

Choose actions below and watch the shaded area grow.

```figure
name: incident-timeline
alt:
  An incident the reader steers. A chart shades the share of failing requests
  over time, a log lists each action with its minute, and a line compares
  diagnosing first with rolling back first for the chosen cause.
cause: release
guide:
  - "**What really broke** picks the hidden cause. A real responder does not
    know it until somebody diagnoses it."
  - "**The shaded area** is user harm: the share of requests failing times the
    minutes. One full-outage minute means every request failing for one minute."
  - "**The log** shows when each action took effect. The dashed line is now."
  - "**The last line** replays two scripted strategies for the same cause."
  - "All durations are invented givens of a toy model. Keep the release bug and
    roll back first. Then pick the old bad record and do the same, and watch ten
    minutes go to waste."
```

_Figure: Rolling back first halves the harm when the release is the cause, and
adds harm when it is not._

With the release bug, a rollback ends the outage at minute 15. That is 15
minutes at 40% failing, or 6 full-outage minutes. Diagnosing first moves the end
to minute 30 and the harm to 12. With the old bad record, the rollback only
delays the real fix by 10 minutes, which costs 4. A right guess saves 6 here and
a wrong one costs 4, so the guess does not have to be certain.

### Finding the cause under pressure

A working system tends to keep working until something changes it, so ask what
touched it last[^troubleshooting]. Changes include new code, new configuration,
a flag, and a shift in traffic. This pays off only if deployments and
configuration changes are logged where responders can see them, ideally drawn on
the error graphs[^troubleshooting].

Google's figures back the habit up. A _trigger_ is the event that sets a failure
off, which is not the same as its cause. Google ranked the top eight outage
triggers in thousands of its postmortems from 2010 to 2017[^wb-pm]. Among those
eight, a new binary made up 37%, a new configuration 31%, and hardware only
2%[^wb-pm].

To tell a trigger from a cause, ask what would still be broken if the event had
not happened. In the Google Cloud outage [described below](#in-practice), the
trigger was a policy record with blank fields. The code that could not handle
one was already there[^gcp]. Without that record the service would have kept
running, and the next blank one would have crashed the same code.

Beware of familiar stories. A common trap is to assume that today's failure has
last month's cause[^troubleshooting]. Write down each idea, the test you ran,
and the result, so that nobody repeats it[^troubleshooting].

### Keeping a shared log

Every responder needs the same picture. Google's commander keeps a _living
incident document_ that several people can edit, with the most important facts
at the top[^managing]. PagerDuty gives the job to a scribe, who notes key
actions, status reports, and findings in the chat as they happen[^pagerduty].

Write the time on each line. A useful entry says who did what, when, and what
happened next: "10:15, Leo finished the checkout rollback. 10:17, errors still
at 40%." Whoever joins at 10:20 will not suggest a rollback. The times also let
you line up an action with a change in the graphs, and they become the raw
material of the [postmortem](./postmortems.md). Keep the document somewhere that
does not depend on the system that is broken[^managing].

### Talking to people

Customers, support staff, and managers need news, and each one who asks the
engineers directly interrupts the repair. So one role speaks for the incident,
and everyone else sends questions there[^managing][^wb-ir].

A **status page** is a public page that says what is broken and what the company
is doing about it. PagerDuty's guideline is a useful starting point[^pagerduty]:

- Say that you are investigating within 5 minutes of starting the response, even
  if you know little. Use a template.
- Describe who is affected as soon as you know.
- During the first two hours, update at least every 20 minutes, and say when the
  next update will come.
- When you close, confirm recovery and state any data loss.

Host the page where your own failure cannot reach it. In June 2025 Google
Cloud's first public report took about an hour, because the status
infrastructure was down with everything else[^gcp].

### Handing over

An incident can outlast a working day, and a tired commander decides badly. Hand
over live, on a call or in person. In Google's description, the outgoing
commander briefs the new one and says explicitly that they are now in command.
The outgoing commander stays until the other confirms, and the others are
told[^managing]. Without that step, two people or nobody may think they lead.

The same applies between on-call shifts without an incident. Tell the next
person what is still open and what is likely to come back[^pagerduty].

### Being on call

To be _on call_ is to be the person who must respond when the system needs a
human, also outside working hours. An **on-call rotation** is the schedule that
passes this duty around a team. Often a primary takes the pages, and a secondary
catches what the primary misses[^oncall].

The load has to be bearable for years. Google's 2016 book gives these figures
for its own site reliability engineers (SREs). They are one company's targets,
not a law of nature[^oncall]:

- At least 50% of an engineer's time goes to engineering work, and at most 25%
  to being on call.
- With two people always on call and week-long shifts, one site needs at least 8
  engineers, each on call one week in four. With two sites, each needs at
  least 6.
- An incident takes 6 hours on average once you count the follow-up, so two of
  them fill a 12-hour shift. The limit is therefore 2 incidents per shift.
- Typical response times are 5 minutes for user-facing services and 30 minutes
  for less urgent ones.

The 2018 workbook keeps the target of at most 2 incidents per shift. For a
rotation with a page or more per day, it advises shifts of at most 12
hours[^wb-oncall]. Teams on several sites can "follow the sun" and avoid night
shifts[^oncall].

A page wakes Ines at 03:00 because a nightly job is slow, and the job finishes
without her. After two weeks of this she silences the phone before she reads it.
The next page is about checkout.

**Alert fatigue** is what happens when so many alerts are noise that people stop
taking any of them seriously. Frequent low-priority alerts can cause serious
ones to get less attention[^oncall]. So every page should ask for an action that
only a human can take, right now[^wb-oncall][^pagerduty]. Alerting on
[symptoms](../../system-design/operations/observability.md#alerting-on-symptoms)
and on
[burn rate](../../system-design/operations/slos-and-error-budgets.md#alerting-on-burn-rate),
the speed at which the error budget is being spent, both serve that rule.

### Practicing

A process that is used only in real emergencies is forgotten by the next
one[^managing]. So rehearse it:

- **Role play.** In Google's "Wheel of Misfortune", a game master presents an
  outage, and the players say what they would check or do[^wheel].
- **Game day.** A planned exercise that breaks or simulates breaking a real
  system, with responders in their roles. Google runs a yearly disaster drill,
  and PagerDuty injects failures on Fridays, typically with a trainee as
  commander[^oncall][^wb-ir].
- **Chaos engineering.** Experiments that inject failures to test a stated
  expectation. You pick a measurable _steady state_, such as the error rate, and
  predict that it holds. Then you introduce a fault, such as a dead server, and
  look for a difference from a group without the fault. Keep the number of
  affected users small[^chaos].

Rehearse the mitigations too. An untried rollback is only a hope.

## Trade-offs

**Ceremony against speed.** For a fault that one engineer can revert in five
minutes, the full structure is overhead. Google's workbook suggests taking only
the parts your organization needs[^wb-ir]. Add a named lead, at the latest, when
a second person starts to change the system.

**Fast global controls against safety.** A switch that reaches every server in
seconds mitigates fast and can also break everything fast. The second Cloudflare
incident below shows it.

**A simple score against its noise.** It is tempting to judge the process by
MTTR, the mean time to recovery. Incident durations vary so much that this
average can move by chance and hide a real improvement[^davidovic].
[Postmortems](./postmortems.md#learning-across-incidents) shows the evidence.

## Failure modes

- **Everyone debugs, nobody leads.** Several people change things at once, and
  no one can tell which change did what. A study of incidents at Microsoft Teams
  lists uncoordinated actions by several on-call engineers among its causes of
  slow mitigation[^ghosh].
- **The mitigation does not exist.** Nobody has permission to disable the
  feature, or the rollback is manual and slow. The same study found delays from
  missing permissions, approvals, and slow rollouts[^ghosh].
- **The mitigation makes it worse.** Restarting everything at once sends a wave
  of requests to a dependency, which is a
  [thundering herd](../../system-design/reliability/thundering-herd.md). The
  outage then grows, where the first two only prolong it. Bring capacity back
  gradually.

## In practice

Three reports, written by the operators themselves, show where these ideas are
hard to apply.

**Cloudflare, 18 November 2025.** A database permission change made a
configuration file double in size, and the software that reads it on every
server failed[^cf-nov]. The file was rebuilt every five minutes, sometimes good
and sometimes bad, so the service kept recovering and failing. The team first
suspected an attack, partly because the status page, hosted elsewhere, happened
to fail too. The fix was to stop the file from spreading and put an earlier
version back. Core traffic mostly recovered about three hours after the impact
began[^cf-nov].

**Cloudflare, 5 December 2025.** While rolling out protection against a security
flaw, engineers used a kill switch, a setting that turns something off, to
disable an internal test rule. The switch spread to every server within seconds
and hit an old bug that nothing had exercised. An automated alert declared the
incident within 3 minutes, and reverting the change ended it after about 25
minutes[^cf-dec].

**Google Cloud, 12 June 2025.** A policy record with blank fields reached code
that had no [error handling](../code-design/error-handling.md) and no feature
flag. The service that checks API requests crashed in every region. Engineers
found the cause within 10 minutes and finished rolling out a switch that
disabled the faulty path within 40. In some large regions, restarting tasks then
overloaded a database they all depend on. The worst case, one US region, took up
to about 2 hours 40 minutes[^gcp].

Two studies of many incidents show that the action that stops the harm is often
not a code fix. Ghosh and colleagues classified 152 high-severity incidents in
Microsoft Teams from 2021 to 2022[^ghosh]. Rollback led at 22.4%, then
infrastructure changes such as failover at 21.1%. Another team made the fix in
15.8%, and a code fix accounted for only 7.9%[^ghosh].

The authors report that code or configuration bugs caused about 40% of these
incidents, yet nearly 80% were mitigated without a code or configuration fix. A
rollback does not count as such a fix. Fixing code or configuration by hand also
took longer to mitigate than rolling back[^ghosh]. A later study of Microsoft's
generative AI services found rollback in 15.2% of mitigations and code fixes in
7.6%[^yan]. Both cover one company, so treat the shares as a picture of it
rather than of your system.

## Worked example

**The situation.** An online shop ships a release of its checkout service. From
that moment, 40% of checkout requests fail. The alert pages the on-call engineer
5 minutes later. Reading logs well enough to name the cause takes 15 minutes,
and a rollback takes 10. The service has a 99.9% availability target over 30
days. All of these are givens of the exercise. Harm is counted in full-outage
minutes, so one of them is a minute with every request failing.

**Step 1 — Size the budget.** A 99.9% target allows 0.1% of 43,200 minutes, or
43.2 full-outage minutes per 30 days. Five minutes at 40% failing has already
spent 2.

**Step 2 — Declare and assign.** Customers can see it, so it is an incident. The
on-call engineer takes command, asks a teammate to operate, and asks a second to
write the log and post to the status page.

**Step 3 — Ask what changed.** The log of deployments shows a release minutes
before the errors began. That is evidence, not proof.

**Step 4 — Decide whether to roll back before knowing.** Call the chance that
the release is the cause _p_. Rollback takes _r_ = 10 minutes and diagnosis
takes _d_ = 15 minutes. Compare the two orders:

- If the release is the cause, rolling back first saves the 15 minutes of
  diagnosis.
- If it is not, rolling back first wastes 10 minutes.

So rolling back first wins on average when _p_ × _d_ > (1 − _p_) × _r_. That
means _p_ > _r_ / (_r_ + _d_) = 0.4. A release that shipped just before the
errors can reasonably get a _p_ above that.

The rule is only as good as its assumptions. Rolling back is safe and does no
harm of its own. The same share of requests fails until the right action takes
effect. Diagnosis always finds the cause in 15 minutes, and a rollback that does
not help teaches nothing. One engineer does one thing at a time.

**Step 5 — Check the cost of each order.** The script runs both orders against
five causes.

```chart
type: bar
title: User harm by cause and by first move
subtitle: Full-outage minutes, lower is better. All inputs are givens
labels:
  - New release
  - Flag setting
  - Region database
  - Old bad record
  - Traffic surge
series:
  - name: Diagnose first
    values: [12, 8.8, 11.2, 20, 13.5]
  - name: Roll back first
    values: [6, 12.8, 15.2, 24, 16.5]
source:
  Toy model, `scripts/experiments/incident-response.ts`. The surge ends by
  itself at minute 60, and shedding load refuses 10% of requests until then.
```

_Figure: A blind rollback saves 6 minutes in one case and costs 3 or 4 in the
others._

For the release bug, rolling back first costs 6 full-outage minutes, about 14%
of the monthly budget. Diagnosing first costs 12, about 28%.

**Step 6 — Use the second pair of hands.** Reading logs changes nothing, so the
commander need not choose. The operator rolls back while another engineer
diagnoses. If the rollback fails to help, the diagnosis is already 10 minutes
along.

**Step 7 — Close the loop.** The operator confirms that the error rate is back
to normal, and the communications lead posts recovery. The commander stands the
team down and names an owner for the postmortem.

**What this did not solve.** The bug still exists, so releases wait for a fix. A
rollback is unsafe if the old release cannot read data that the new one wrote. A
cheaper reversible action goes first when it fits. Turning a flag off takes 2
minutes, so it costs only 2.8 when the flag is the cause.

## In an interview

**Bring it up when** a design question asks how you operate the system or handle
an outage, or what happens when a deployment fails. It also answers behavioral
questions about a production problem you handled.

**Say it in one breath:** "I'd declare early and name an incident commander. We
mitigate first, usually by rolling back the latest change or turning its flag
off, while someone else diagnoses. One person updates customers, we keep a timed
log, and a blameless postmortem follows."

**Expect these follow-ups:**

- The rollback did not help. What next?
- When would you not roll back?
- How do you keep on-call from burning people out?

## Self-check

<details>
<summary>Why should the incident commander not be the one typing the fix?</summary>

Deep technical work takes all of one person's attention. The commander has to
watch the whole response: who is doing what, whether the plan still makes sense,
and who needs to be told. PagerDuty's process therefore gives the commander no
repair tasks.

</details>

<details>
<summary>A rollback takes 20 minutes and diagnosis takes 5. When is rolling back first worth it?</summary>

When the chance that the change is the cause is above 20 / (20 + 5) = 0.8. A
slow rollback and a quick diagnosis make a blind rollback expensive. This is
also a reason to make rollbacks fast.

</details>

<details>
<summary>A team gets paged ten times a night and most pages need no action. What is wrong, and what do you change?</summary>

This invites alert fatigue, so real problems can get less attention. Remove or
downgrade every page that needs no immediate human action, alert on symptoms
users feel, and group alerts so that one fault pages once.

</details>

## Related

- [Postmortems](./postmortems.md) — what happens after the harm stops: the
  causes, and the changes that follow.
- [SLOs and Error Budgets](../../system-design/operations/slos-and-error-budgets.md)
  — how much harm an incident may cost, and when to page.
- [Canary and Blue-Green Deployments](../../system-design/operations/deployment-strategies.md)
  — releases that limit the harm and make rollback quick.
- [Feature Flags](../delivery/feature-flags.md) — the switches that turn a
  faulty path off without a deployment.

## Sources

[^managing]:
    Stribblehill, A. "Managing Incidents." Site Reliability Engineering, chapter
    14, Google, O'Reilly, 2016.
    <https://sre.google/sre-book/managing-incidents/>

[^oncall]:
    Spadaccini, A. "Being On-Call." Site Reliability Engineering, chapter 11,
    Google, O'Reilly, 2016. <https://sre.google/sre-book/being-on-call/>

[^wheel]:
    Widdowson, A. "Accelerating SREs to On-Call and Beyond." Site Reliability
    Engineering, chapter 28, Google, O'Reilly, 2016.
    <https://sre.google/sre-book/accelerating-sre-on-call/>

[^troubleshooting]:
    Jones, C. "Effective Troubleshooting." Site Reliability Engineering, chapter
    12, Google, O'Reilly, 2016.
    <https://sre.google/sre-book/effective-troubleshooting/>

[^wb-ir]:
    Mace, Oertel, Thorne, Chakrabarti, with Ma and Yang. "Incident Response."
    The Site Reliability Workbook, chapter 9, Google, O'Reilly, 2018.
    <https://sre.google/workbook/incident-response/>

[^wb-oncall]:
    Cook, Smollett, Spadaccini, Donnelly, Ma, Plasky, with Thorne and Yang.
    "On-Call." The Site Reliability Workbook, chapter 8, Google, O'Reilly, 2018.
    <https://sre.google/workbook/on-call/>

[^wb-pm]:
    Google. "Results of Postmortem Analysis." The Site Reliability Workbook,
    appendix C, O'Reilly, 2018.
    <https://sre.google/workbook/postmortem-analysis/>

[^pagerduty]:
    PagerDuty. "Incident Response Guide": roles, severity levels, during an
    incident, external communication, being on call, and alerting principles.
    Accessed December 2026.
    <https://docs.pagerduty.com/ops-guides/incident-response-guide>

[^firescope]:
    FIRESCOPE. "History of ICS" (an unofficial working history). California
    Governor's Office of Emergency Services. Accessed December 2026.
    <https://firescope.caloes.ca.gov/SiteCollectionDocuments/ICS%20History%20and%20Progression.pdf>

[^ghosh]:
    Ghosh, Shetty, Bansal, Nath. "How to Fight Production Incidents? An
    Empirical Study on a Large-scale Cloud Service." SoCC 2022.
    <https://www.microsoft.com/en-us/research/wp-content/uploads/2022/09/3542929.3563482.pdf>

[^yan]:
    Yan et al. "An Empirical Study of Production Incidents in Generative AI
    Cloud Services." ISSRE 2025, arXiv:2504.08865.
    <https://arxiv.org/pdf/2504.08865>

[^cf-nov]:
    Prince, M. "Cloudflare outage on November 18, 2025." Cloudflare, 2025.
    <https://blog.cloudflare.com/18-november-2025-outage/>

[^cf-dec]:
    Knecht, D. "Cloudflare outage on December 5, 2025." Cloudflare, 2025.
    <https://blog.cloudflare.com/5-december-2025-outage/>

[^gcp]:
    Google Cloud. "Multiple GCP products are experiencing Service issues"
    (incident report). Google Cloud Service Health, 2025.
    <https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW>

[^davidovic]:
    Davidovič, Š. "Incident Metrics in SRE: Critically Evaluating MTTR and
    Friends." Google, O'Reilly, 2021.
    <https://sre.google/resources/practices-and-processes/incident-metrics-in-sre/>

[^chaos]:
    "Principles of Chaos Engineering." Last updated March 2019. Accessed
    December 2026. <https://principlesofchaos.org/>
