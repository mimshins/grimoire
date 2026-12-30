---
title: SLOs and Error Budgets
summary:
  A measured target for how reliable a service must be. The failures it leaves
  room for are spent on change, tracked by burn rate, and defended by a written
  policy.
type: concept
status: reviewed
tags: [availability, alerting, operations]
last-verified: 2026-12-30
aliases: [service level objectives, service level objective]
terms:
  SLI: "#sli-slo-and-sla"
  SLO: "#sli-slo-and-sla"
  SLA: "#sli-slo-and-sla"
  Nines (availability): "#the-nines"
  Error budget: "#the-error-budget"
  Error budget policy: "#error-budget-policy"
  Burn rate: "#alerting-on-burn-rate"
  Multiwindow alerting: "#multiwindow-multi-burn-rate-alerts"
  Critical dependency: "#composing-slos-across-dependencies"
  Rule of the extra nine: "#composing-slos-across-dependencies"
requires:
  - ../reliability/tail-latency.md
---

# SLOs and Error Budgets

## TL;DR

- An **SLI** is a measured ratio: good events over all events. An **SLO** is a
  target for it over a window, such as "99.9% of requests succeed, over 30
  days". An **SLA** is a contract that attaches consequences to missing one.
- 100% is the wrong target. The **error budget**, 1 − SLO, is the failure the
  target allows: 43.2 minutes of full outage per 30 days at 99.9%.
- The budget is permission to take risk. While it lasts, the team ships. When it
  is gone, a written **error budget policy** freezes risky launches.
- Alert on **burn rate**, which is how fast the budget is going, not on a fixed
  error rate. Page for a fast burn, open a ticket for a slow one, and ignore
  blips.
- A service cannot be more available than its critical dependencies together,
  unless it degrades gracefully when one fails.

## Why it matters

Priya wants to launch the new checkout on Friday. Omar is on call that weekend,
remembers the last outage, and wants to wait. Without a target, the unspoken
goal is 100%, so neither can say how much failure would be acceptable. Every
incident and every launch then becomes an argument that whoever argues harder
wins.

And 100% is the wrong goal. Users reach a service through phones, networks, and
browsers that fail far more often than it does. On a 99% reliable smartphone, a
user cannot tell 99.99% from 99.999%[^sre-risk]. Each step closer also costs
more: an increment of reliability may cost 100 times the one before[^sre-risk].
And [change](./deployment-strategies.md) is the main source of outages, so a
service held at 100% can never be updated[^wb-slo].

An SLO replaces the argument with a number that says how unreliable the service
may be. You agree on it in advance, and the
[monitoring](./observability.md#observability-and-monitoring) system measures
it, so opinion does not[^sre-risk].

## How it works

### SLI, SLO, and SLA

A _service level indicator_ (SLI) is a carefully defined quantitative measure of
some aspect of the service[^sre-slo]. The Workbook recommends a ratio: good
events divided by all events[^wb-slo]. Availability, for instance, is the share
of well-formed requests that succeed[^sre-slo]. So the ratio runs from 0%
(nothing works) to 100% (nothing is broken)[^wb-slo]. Each kind of SLI counts
something different[^wb-slo]:

- availability counts responses that are not 5xx,
- latency counts requests faster than a threshold,
- freshness counts reads of data updated within, say, 10 minutes.

A _service level objective_ (SLO) is a target for an SLI[^sre-slo], over a time
window[^wb-slo]. An example is "99.9% of checkout requests succeed, measured at
the load balancer, over a rolling 30 days".

A _service level agreement_ (SLA) is a contract with users that includes
consequences of meeting or missing the SLOs in it. A rebate or a penalty is the
easiest consequence to recognize, but there are others. To test which you have,
ask what happens when the target is missed. If nothing explicit happens, it is
almost certainly an SLO[^sre-slo]. Amazon EC2's region-level SLA, for example,
commits to 99.99% monthly uptime for instances spread over at least two zones.
It credits 10%, 30%, or 100% of the month's EC2 bill in that region when uptime
falls below 99.99%, 99%, and 95%[^aws-sla]. Keep the internal SLO tighter than
any SLA, so that you have room to respond before users notice[^sre-slo]. Some
Google services contract a lower figure externally while they aim for 99.99%
inside[^calculus].

### Choosing SLIs

Start from what users care about, not from what is easy to measure[^sre-slo].
Each kind of system has its usual concerns[^wb-slo]:

- request-driven services: availability and latency,
- pipelines: freshness, correctness, and coverage,
- storage: durability.

Pick a handful of SLIs. The Workbook suggests five or fewer SLI types[^wb-slo].

**Latency is a threshold at a percentile, not an average.** "99% of Get calls
complete in under 100 ms" puts a bound on all but the slowest 1% of calls. An
average can stay flat while the tail gets much worse[^sre-slo]. Several
thresholds pin the curve: 90% under 100 ms and 99% under 400 ms[^wb-slo]
([percentiles](../reliability/tail-latency.md#percentiles-not-averages)).

**Where you measure decides what you see.** The Workbook lists four
sources[^wb-slo]:

| Measured at            | Sees                                                        | Misses                                                |
| ---------------------- | ----------------------------------------------------------- | ----------------------------------------------------- |
| Application server     | Each request's outcome, cheaply                             | Requests that never reached it, and crashed servers   |
| Load balancer          | Every request that reached the service                      | Failures between the user and the balancer            |
| Synthetic probes       | Steady traffic even when real users are few[^wb-alert]      | User paths the probes do not exercise[^wb-alert]      |
| Client instrumentation | What the user experienced, even slow page scripts[^sre-slo] | Little — but it takes the most work to build[^wb-slo] |

### The nines

People usually quote availability in _nines_: 99.9% is three nines, and each
extra nine is a tenfold cut in allowed failure[^sre-risk]. Over a 30-day window,
a full outage may last:

| SLO    | Allowed full outage per 30 days |
| ------ | ------------------------------- |
| 99%    | 432 min (7.2 h)                 |
| 99.5%  | 216 min (3.6 h)                 |
| 99.9%  | 43.2 min                        |
| 99.95% | 21.6 min                        |
| 99.99% | 4.32 min                        |

(1 − SLO) × 43,200 minutes, from
`scripts/experiments/slos-and-error-budgets.ts`. At 99.99%, one bad five-minute
deploy misses the month.

### The error budget

The _error budget_ is 1 − SLO: the failure the target allows over the
window[^calculus]. With a 99.9% SLO and 3 million requests in four weeks, the
budget is 3,000 failed requests. An outage that fails 1,500 of them spends half
of it[^wb-slo].

The budget is permission to take risk. While it remains, releases go out, and
when you have spent it, they stop. A large budget lets developers take risks. A
nearly drained one makes them ask for more testing themselves[^sre-risk]. A team
far above its target is also wasting chances to ship, because the target is a
maximum as well as a minimum[^sre-risk]. The budget is blind to shape. Over 30
days, it treats one four-hour outage, four one-hour outages, and a constant
error rate of about 0.5% alike, though users feel them differently[^wb-slo].

### Error budget policy

The _error budget policy_ is the written agreement on what happens when the
budget runs out, and who acts. It may say, for example[^wb-slo]:

- reliability bugs come first,
- only reliability work happens until the service is back in SLO,
- or production freezes until budget returns.

The Workbook's example policy halts every change but urgent fixes and security
patches while the last four weeks are over budget. It also requires a
[postmortem](../../software-engineering/working-in-a-team/postmortems.md) for
any incident that consumes more than 20% of the budget. If another team's
service caused the miss and that team has frozen, features may go
on[^wb-policy].

### Rolling and calendar windows

A _rolling_ window is the last 30 days, recomputed continuously. It matches how
users remember, because an outage on the last day of the month is not forgotten
on the first[^wb-slo]. The budget also grows back gradually as old failures age
out[^calculus]. A _calendar_ window, such as this month or this quarter, matches
planning. But in the middle of the period nobody knows how many requests are
still to come[^wb-slo]. The Workbook recommends a four-week rolling window with
weekly and quarterly summaries. Four weeks are whole weeks, so every window
holds the same weekends[^wb-slo]. This entry uses 30 days to keep the arithmetic
round.

### Alerting on burn rate

An SLO alert should fire for a _significant_ event — one that consumes a large
share of the budget[^wb-alert].

**A static threshold fails both ways.** Suppose you alert when the error rate
over 10 minutes exceeds the SLO's 0.1%. The alert fires on events that use 0.02%
of the monthly budget, up to 144 pages a day while the SLO is still
met[^wb-alert]. If you require the rate to hold for an hour, you fix the noise
and break detection. A total outage then pages after an hour, when it has spent
140% of the budget[^wb-alert]. And any fixed threshold set above the SLO never
sees a slow leak.

The _burn rate_ is how fast the service is spending budget relative to the
SLO[^wb-alert]:

- At burn rate 1 the budget runs out exactly at the end of the window.
- At 2 it runs out in 15 days.
- At 10 it runs out in 3 days.
- A total outage of a 99.9% service burns at 1,000 and empties the budget in 43
  minutes.

The share of budget that a burn spends is burn rate × alert window ÷ budget
window. A bad deploy that fails 5% of requests on a 99.9% service burns at 5 ÷
0.1 = 50. If it lasts two hours of the 720 in 30 days, it spends 50 × 2 ÷ 720 =
13.9% of the budget. The formula also turns a budget share into a threshold. An
alert on a rate above 36 for one hour pages when 5% of a 30-day budget is
gone[^wb-alert]. One burn rate is still not enough. At 35, that rule never
fires, yet the budget is gone in 20.5 hours[^wb-alert].

### Multiwindow, multi-burn-rate alerts

The Workbook's recommended rule combines several burn rates. Each one uses two
windows. A long window proves that the burn is significant. A short window,
about 1/12 as long, proves that it is still happening[^wb-alert]. For a 99.9%
SLO:

| Severity | Long window | Short window | Burn rate | Error rate over both | Budget spent |
| -------- | ----------- | ------------ | --------- | -------------------- | ------------ |
| Page     | 1 hour      | 5 minutes    | 14.4      | 1.44%                | 2%           |
| Page     | 6 hours     | 30 minutes   | 6         | 0.6%                 | 5%           |
| Ticket   | 3 days      | 6 hours      | 1         | 0.1%                 | 10%          |

Burn rates, windows, and shares are the Workbook's, and the error rates are burn
rate × 0.1%. A slow burn that would still empty the budget becomes a ticket for
the next working day. The short window stops the alert five minutes after the
errors stop, instead of an hour later[^wb-alert].

At steady traffic, two cases show why the first rule needs both windows. A
five-minute blip at 3% errors is over 1.44% in the short window. The hour that
contains it averages only 3% × 5 ÷ 60 = 0.25%, so the rule stays quiet. Then
comes a full outage of 20 minutes, which the team fixes. Ten minutes later, the
last hour still averages 20 ÷ 60 = 33% errors. But the last five minutes have
none, so this rule no longer fires.

### Composing SLOs across dependencies

A _critical dependency_ is one whose failure causes the service to fail. A
[service](../../software-engineering/architecture/microservices.md) cannot be
more available than all of its critical dependencies at once[^calculus]. If
their failures were independent, that bound is the product of their
availabilities. For example, two dependencies at 99.95% cap the service at about
99.90% before its own bugs spend anything. Each may be down for 21.6 minutes in
30 days. Together that is about 43 minutes, the whole budget of a 99.9% service.

This leads to the _rule of the extra nine_. Google's rule of thumb is that
critical dependencies offer one more nine than the service. The reason is that
there are several of them, and the service has its own failures too[^calculus].
If a dependency cannot offer that, make it less critical[^calculus][^wb-slo]:

- use a cache,
- [fail open](./health-checks.md#load-balancer-health-checks),
- use store-and-forward,
- use
  [graceful degradation](../reliability/circuit-breaker.md#when-the-breaker-is-open)
  that serves a reduced answer.

Do not multiply your way out. Two zones at 99.9% look like 99.9999% on paper.
But shared dependencies, failure domains, and control planes make the zones fail
together, so the calculation deceives[^wb-slo]. For how fast one component
recovers, see [Failover](../distributed-coordination/failover.md#rto-and-rpo).

## Trade-offs

**Tight against loose.** A tighter SLO protects users but costs velocity: it
gives less budget, more freezes, and more engineering spent defending it. A
looser one frees the team but lets users down earlier. If the team cannot
launch, it may loosen the SLO deliberately[^sre-risk]. If users are unhappy long
before the policy acts, the SLO is too loose[^wb-slo].

**Simple or precise alerts.** The multiwindow rule has many parameters, and a
fast burn trips all its rules at once unless you suppress alerts[^wb-alert]. A
single burn-rate rule is easier, but it misses slow burns. Choose it only if
something else watches the remaining budget. A burn just below a threshold of 36
empties it in less than a day, so a weekly look is too late.

**Aggregate or per customer.** One SLO can hide a customer whose every request
fails. Per-customer SLOs, however, swing wildly for customers with few
requests[^wb-slo]. A customer who sends 20 requests a month drops to 95% with
one failure. So give the large customers their own SLO, and keep the small ones
in the aggregate.

## Failure modes

- **SLO copied from today's performance.** It locks in whatever the system does,
  and you may need heroics to keep it[^sre-slo]. Today's numbers are at most a
  first draft, which you revise toward what users need[^wb-slo].
- **SLI measured where users are not.** Server metrics stay green while the load
  balancer, the network, or the page's own scripts fail users. This one is easy
  to miss, because the budget and the alerts trust the same blind SLI. Move the
  measurement toward the user[^wb-slo].
- **Too many SLOs.** Every metric in the dashboard becomes an objective, and
  none wins an argument. If quoting an SLO never changes a priority, drop
  it[^sre-slo].
- **A budget with no policy.** The budget runs out and features ship anyway, so
  the SLO is just one more reporting metric[^wb-slo].
- **Paging on every dip.** A static threshold pages for blips that no user
  remembers, and the
  [on-call](../../software-engineering/working-in-a-team/incident-response.md#being-on-call)
  engineer learns to ignore it. Then they miss the slow leak that drains the
  budget below the threshold.
- **Averaging latency.** The mean hides the slow tail that users feel[^sre-slo].
  So a latency SLI counts the requests that are faster than a
  threshold[^wb-slo].

## In practice

- **Google SRE** sets SLOs with product owners, tracks them weekly or daily
  against a quarterly target, and stops releases when the budget is
  spent[^sre-risk]. Most Google services aim for 99.99%, and some global cloud
  services aim for 99.999% internally[^calculus].
- **Amazon EC2** pairs its 99.99% region-level SLA with a 99.5% SLA for a single
  instance[^aws-sla].
- **Google's Chubby** lock service was so reliable that others assumed it never
  failed. In a quarter where real failures leave its availability above target,
  its team takes it down on purpose[^sre-slo].

## Worked example

**The situation.** An order API behind a load balancer serves 60 requests a
second. It calls a database (99.95% available) and an outside payment provider
(99.9%). The product owner wants 99.9%. These are givens of the exercise, not a
real system. You have to define the SLO, check that it is reachable, and decide
how to alert and what to do when the budget runs out.

**Step 1 — Define the SLIs.** At the load balancer: responses that are not 5xx
over all requests, and requests answered in under 300 ms over all requests.

**Step 2 — Turn the target into a budget.** 60 requests a second for 30 days is
155,520,000 requests. A 99.9% SLO allows 0.1% of them to fail: 155,520 failed
requests, or 43.2 minutes of full outage.

**Step 3 — Check the dependencies.** If both are critical and fail
independently, the best the API can do is 0.9995 × 0.999 = 99.85%. That is below
the target before its own code fails once. So make payment non-critical: the API
accepts the order, [queues](../core-concepts/message-queues.md) the charge, and
captures it when the provider returns. Only the database is left, and 0.999 ÷
0.9995 leaves 99.95% for the API's own code. That is 21.6 minutes a month for
its deploys and bugs.

**Step 4 — Alert on burn rate.** Use the three rules in the table above. Page
above 1.44% errors or 0.6%, and open a ticket above 0.1%, each over its two
windows.

**Step 5 — Replay a month.** The month holds six five-minute blips at 3% errors.
It also holds three incidents: a 20-minute full outage, two hours at 5% errors,
and a three-day leak at 0.2%.

```figure
name: error-budget-burn
alt:
  A 30-day timeline for a 99.9% SLO. A line climbs as error budget is spent. It
  jumps for a 20-minute outage, steps for two hours of 5% errors, and ramps
  slowly for a three-day leak. Lanes below mark the incidents and the moments an
  alert rule pages or opens a ticket.
slo: "99.9"
rule: static
guide:
  - "**The line** is the share of the 30-day budget spent so far. The dashed
    line is 100%: above it the SLO is missed."
  - "**The errors lane** shows each blip as a thin gray mark and each incident
    as an amber block, lettered A, B, C."
  - "**The alerts lane** marks a page as a filled square and a ticket as an
    outlined one. The list below gives each incident's cost and delay."
  - "Try the static threshold, then the multiwindow rule: the needless pages go
    away and the leak finally raises a ticket. Then set the SLO to 99.95% and
    watch the budget run out on day 11."
```

_Figure: A static threshold pages for every blip and never for the leak. The
multiwindow rule pages for the two fast incidents and tickets the slow one._

The costs are:

- the outage: 46.3% of the budget,
- the 5% errors: 13.9%,
- the leak: 20.0%,
- the blips: 2.1%.

That is 82.3% in all, with 17.7% left. The static 1% threshold pages eight
times, six of them for blips, and never for the leak. The multiwindow rule pages
after 1 minute of the outage and 18 minutes of the 5% errors. It raises no alarm
for the blips, and it opens a ticket 1 day 12 hours into the leak. The model
opens no ticket within three days of a page, so that one incident does not alert
twice. (Numbers: `scripts/experiments/slos-and-error-budgets.ts`.)

**Step 6 — Apply the policy.** The outage spent more than 20% of the budget, so
it gets a postmortem with a top-priority fix. Launches continue with 17.7% left.
At 99.95%, the same month empties the budget on day 11 and the freeze begins.

**The result.** You now have two SLIs at the load balancer and a 99.9% target.
The target is reachable because payment is off the critical path. A burn-rate
alert also caught every incident without a needless page. Two things are not
solved. The aggregate SLO cannot see one large customer whose orders all fail.
And at low traffic one failure is a large share (at 10 requests an hour, a
1,000× burn), which needs synthetic traffic or grouped services[^wb-alert].

## In an interview

**Bring it up when** the question asks how reliable the system must be, how you
would know it is healthy, or when to stop shipping. Bring it up too when someone
says "five nines" without saying what is measured.

**Say it in one breath:** "I'd define availability and latency SLIs as ratios at
the load balancer. I'd set a 99.9% SLO over a rolling four weeks, which allows
about 40 minutes of full outage. I'd alert on burn rate rather than raw error
rate, and freeze risky launches when the budget is spent."

**Then name the cost:** every nine cuts the budget tenfold and needs one more
nine from each critical dependency, and the freeze slows feature work.

**Expect these follow-ups:**

- Why not 100%? What does each extra nine cost?
- Where would you measure the SLI, and what would that miss?
- Why page on burn rate instead of "error rate above 1%"?
- Your dependency offers 99.9% and you need 99.9%. What now?

## Self-check

<details>
<summary>A service has a 99.95% SLO over 30 days. How long may it be fully down, and what does a 10-minute total outage cost?</summary>

The budget is 0.05% of 43,200 minutes, which is 21.6 minutes. A 10-minute total
outage spends 10 ÷ 21.6, about 46% of it.

</details>

<details>
<summary>Why does a rule that pages when the 5-minute error rate exceeds 1% both page too much and too late?</summary>

It pages too much because a five-minute blip at 3% crosses the threshold. Yet
that blip spends only a fraction of a percent of a 99.9% budget. It pages too
late, or never, because a 0.2% leak stays under 1%, yet over three days spends a
fifth of the budget. The rule watches the error rate, not the budget.

</details>

<details>
<summary>What does the short window add to a multiwindow alert?</summary>

It checks that the budget is still being spent. The one-hour average stays high
for an hour after an outage ends. The 5-minute window drops within 5 minutes, so
the alert resets instead of paging for a problem that is already over.

</details>

<details>
<summary>Your service targets 99.99% and has five critical dependencies at 99.99% each. What is wrong?</summary>

Even if they fail independently, their product is about 99.95%, so the
dependencies alone break the target. Each needs about one more nine, or you must
make it non-critical: cache it, fail open, or degrade around it.

</details>

## Related

- [Tail Latency](../reliability/tail-latency.md) — the percentiles a latency SLI
  is stated at, and why the tail is what users feel.
- [Failover](../distributed-coordination/failover.md) — how fast a failed
  component recovers, which decides how much budget each failure spends.
- [Observability](./observability.md) — the metrics and alerting the SLIs and
  burn-rate rules are built on.
- [Health Checks](./health-checks.md) — the probes that steer traffic away from
  failures, and that can serve as a synthetic SLI.
- [Canary and Blue-Green Deployments](./deployment-strategies.md) — releasing
  change in a way that spends less of the budget when it goes wrong.
- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md#load-shedding)
  — refusing some requests on purpose, which spends budget to protect the rest.

## Sources

[^sre-slo]:
    Jones, Wilkes, Murphy, Smith. "Service Level Objectives." In _Site
    Reliability Engineering_, O'Reilly, 2016.
    <https://sre.google/sre-book/service-level-objectives/>

[^sre-risk]:
    Alvidrez, Roth. "Embracing Risk." In _Site Reliability Engineering_,
    O'Reilly, 2016. <https://sre.google/sre-book/embracing-risk/>

[^wb-slo]:
    Thurgood, Ferguson, Hidalgo, Beyer. "Implementing SLOs." In _The Site
    Reliability Workbook_, O'Reilly, 2018.
    <https://sre.google/workbook/implementing-slos/>

[^wb-alert]:
    Thurgood et al. "Alerting on SLOs." In _The Site Reliability Workbook_,
    O'Reilly, 2018. <https://sre.google/workbook/alerting-on-slos/>

[^wb-policy]:
    Thurgood. "Example Error Budget Policy." In _The Site Reliability Workbook_,
    O'Reilly, 2018. <https://sre.google/workbook/error-budget-policy/>

[^calculus]:
    Treynor, Dahlin, Rau, Beyer. "The Calculus of Service Availability." ACM
    Queue 15(2), 2017. <https://sre.google/static/pdf/calculus_of.pdf>

[^aws-sla]:
    Amazon Web Services. "Amazon Compute Service Level Agreement." Last updated
    May 25, 2022. <https://aws.amazon.com/compute/sla/>
