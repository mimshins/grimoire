---
title: SLOs and Error Budgets
summary:
  A measured target for how reliable a service must be, and the failures that
  target leaves room for — spent on change, tracked by burn rate, and defended
  by a written policy.
type: concept
status: draft
tags: [availability, alerting, operations]
last-verified: 2026-11-19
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

- An **SLI** is a measured ratio — good events over valid events. An **SLO** is
  a target for it over a window: "99.9% of requests succeed, over 30 days". An
  **SLA** is a contract that attaches consequences to missing one.
- 100% is the wrong target. The **error budget**, 1 − SLO, is the failure the
  target allows: 43.2 minutes of full outage per 30 days at 99.9%.
- The budget is permission to take risk. While it lasts, the team ships; when it
  is gone, a written **error budget policy** freezes risky launches.
- Alert on **burn rate** — how fast the budget is going — not on a fixed error
  rate: page for a fast burn, ticket a slow one, ignore blips.
- A service cannot be more available than its critical dependencies together,
  unless it degrades gracefully when one fails.

## Why it matters

Without a target, the unspoken goal is 100%, and every incident and every launch
becomes an argument settled by whoever argues harder.

And 100% is the wrong goal. Users reach a service through phones, networks, and
browsers that fail far more often than it does: on a 99% reliable smartphone, a
user cannot tell 99.99% from 99.999%[^sre-risk]. Each step closer costs more —
an increment of reliability may cost 100 times the one before[^sre-risk]. And
[change](./deployment-strategies.md) is the main source of outages, so a service
held at 100% can never be updated[^wb-slo].

An SLO replaces the argument with a number agreed in advance — how unreliable
the service may be — measured by the
[monitoring](./observability.md#observability-and-monitoring) system, not by
opinion[^sre-risk].

## How it works

### SLI, SLO, and SLA

A _service level indicator_ (SLI) is a carefully defined quantitative measure of
some aspect of the service[^sre-slo]. The Workbook recommends a ratio: good
events divided by all valid events — availability, for instance, is the share of
well-formed requests that succeed[^sre-slo] — so it runs from 0% (nothing works)
to 100% (nothing is broken)[^wb-slo]. Availability counts responses that are not
5xx; latency, requests faster than a threshold; freshness, reads of data updated
within, say, 10 minutes[^wb-slo].

A _service level objective_ (SLO) is a target for an SLI[^sre-slo], over a time
window[^wb-slo]: "99.9% of checkout requests succeed, measured at the load
balancer, over a rolling 30 days".

A _service level agreement_ (SLA) is a contract with users that includes
consequences of meeting or missing the SLOs in it, most often a rebate or a
penalty. The test: ask what happens when the target is missed. If nothing
explicit happens, it is an SLO[^sre-slo]. Amazon EC2's region-level SLA, for
example, promises 99.99% monthly uptime and credits 10%, 30%, or 100% of the
month's bill when uptime falls below 99.99%, 99%, and 95%[^aws-sla]. Keep the
internal SLO tighter than any SLA. The gap gives room to respond before users
notice[^sre-slo]; some Google services contract a lower figure externally while
aiming for 99.99% inside[^calculus].

### Choosing SLIs

Start from what users care about, not from what is easy to measure[^sre-slo].
Request-driven services usually care about availability and latency; pipelines
about freshness, correctness, and coverage; storage about durability[^wb-slo].
Pick a handful — the Workbook suggests five or fewer SLI types[^wb-slo].

**Latency is a threshold at a percentile, not an average.** "99% of Get calls
complete in under 100 ms" says what the slowest users see; an average can stay
flat while the tail gets much worse[^sre-slo]. Several thresholds pin the curve:
90% under 100 ms and 99% under 400 ms[^wb-slo]
([percentiles](../reliability/tail-latency.md#percentiles-not-averages)).

**Where you measure decides what you see.** The Workbook lists four
sources[^wb-slo]:

| Measured at            | Sees                                                        | Misses                                                |
| ---------------------- | ----------------------------------------------------------- | ----------------------------------------------------- |
| Application server     | Each request's outcome, cheaply                             | Requests that never reached it; crashed servers       |
| Load balancer          | Every request that reached the service                      | Failures between the user and the balancer            |
| Synthetic probes       | Steady traffic even when real users are few[^wb-alert]      | User paths the probes do not exercise[^wb-alert]      |
| Client instrumentation | What the user experienced, even slow page scripts[^sre-slo] | Little — but it takes the most work to build[^wb-slo] |

### The nines

Availability is usually quoted in _nines_: 99.9% is three nines, and each extra
nine is a tenfold cut in allowed failure[^sre-risk]. Over a 30-day window, a
full outage may last:

| SLO    | Allowed full outage per 30 days |
| ------ | ------------------------------- |
| 99%    | 432 min (7.2 h)                 |
| 99.5%  | 216 min (3.6 h)                 |
| 99.9%  | 43.2 min                        |
| 99.95% | 21.6 min                        |
| 99.99% | 4.32 min                        |

(1 − SLO) × 43,200 minutes, from
`scripts/experiments/slos-and-error-budgets.mjs`. At 99.99%, one bad five-minute
deploy misses the month.

### The error budget

The _error budget_ is 1 − SLO: the failure the target allows over the
window[^calculus]. With a 99.9% SLO and 3 million requests in four weeks, the
budget is 3,000 failed requests; an outage that fails 1,500 of them spends half
of it[^wb-slo].

The budget is permission to take risk. While it remains, releases go out; when
it is spent, they stop. A large budget lets developers take risks; a nearly
drained one makes them ask for more testing themselves[^sre-risk]. And a team
far above its target is wasting chances to ship: the target is a maximum as well
as a minimum[^sre-risk]. The budget is blind to shape: one four-hour outage,
four one-hour outages, and a constant 0.5% error rate are treated alike, though
users feel them differently[^wb-slo].

### Error budget policy

The _error budget policy_ is the written agreement on what happens when the
budget runs out, and who acts: reliability bugs first, only reliability work
until the service is back in SLO, or a production freeze until budget
returns[^wb-slo].

The Workbook's example policy halts every change but urgent fixes and security
patches while the last four weeks are over budget, and requires a postmortem for
any incident that consumes more than 20% of the budget. If another team's
service caused the miss and that team has frozen, features may go
on[^wb-policy].

### Rolling and calendar windows

A _rolling_ window — the last 30 days, recomputed continuously — matches how
users remember: an outage on the last day of the month is not forgotten on the
first[^wb-slo], and budget grows back gradually as old failures age
out[^calculus]. A _calendar_ window — this month, this quarter — matches
planning, but mid-period no one knows how many requests are still to
come[^wb-slo]. The Workbook recommends a four-week rolling window — whole weeks,
so every window holds the same weekends — with weekly and quarterly
summaries[^wb-slo]. This entry uses 30 days to keep the arithmetic round.

### Alerting on burn rate

An SLO alert should fire for a _significant_ event — one that consumes a large
share of the budget[^wb-alert].

**A static threshold fails both ways.** Alerting when the error rate over 10
minutes exceeds the SLO's 0.1% fires on events that use 0.02% of the monthly
budget — up to 144 pages a day while the SLO is still met[^wb-alert]. Requiring
the rate to hold for an hour fixes the noise and breaks detection: a total
outage then pages after an hour, having spent 140% of the budget[^wb-alert]. And
any fixed threshold set above the SLO never sees a slow leak.

The _burn rate_ is how fast the service is spending budget relative to the SLO.
At burn rate 1 the budget runs out exactly at the end of the window; at 2, in 15
days; at 10, in 3 days; a total outage of a 99.9% service burns at 1,000 and
empties the budget in 43 minutes[^wb-alert]. The share of budget a burn spends
is burn rate × alert window ÷ budget window, so alerting on a rate above 36 for
one hour pages when 5% of a 30-day budget is gone[^wb-alert]. One burn rate is
still not enough: at 35, that rule never fires, yet the budget is gone in 20.5
hours[^wb-alert].

### Multiwindow, multi-burn-rate alerts

The Workbook's recommended rule combines several burn rates, each over a long
window that proves the burn is significant and a short window, about 1/12 as
long, that proves it is still happening[^wb-alert]. For a 99.9% SLO:

| Severity | Long window | Short window | Burn rate | Error rate over both | Budget spent |
| -------- | ----------- | ------------ | --------- | -------------------- | ------------ |
| Page     | 1 hour      | 5 minutes    | 14.4      | 1.44%                | 2%           |
| Page     | 6 hours     | 30 minutes   | 6         | 0.6%                 | 5%           |
| Ticket   | 3 days      | 6 hours      | 1         | 0.1%                 | 10%          |

Burn rates, windows, and shares are the Workbook's; the error rates are burn
rate × 0.1%. A slow burn that would still empty the budget becomes a ticket for
the next working day, and the short window stops the alert five minutes after
the errors stop, instead of an hour later[^wb-alert].

### Composing SLOs across dependencies

A _critical dependency_ is one whose failure causes the service to fail. A
service cannot be more available than all of its critical dependencies at
once[^calculus]. If their failures were independent, that bound is the product
of their availabilities: two dependencies at 99.95% cap the service at about
99.90% before its own bugs spend anything.

Hence the _rule of the extra nine_: Google's rule of thumb is that critical
dependencies offer one more nine than the service, because there are several of
them and the service has its own failures too[^calculus]. A dependency that
cannot is made less critical: a cache, failing open, store-and-forward, or
[graceful degradation](../reliability/circuit-breaker.md#when-the-breaker-is-open)
that serves a reduced answer[^calculus][^wb-slo].

Do not multiply your way out. Two zones at 99.9% look like 99.9999% on paper,
but shared dependencies, failure domains, and control planes make the zones fail
together, so the calculation deceives[^wb-slo]. How fast one component recovers
is [Failover](../distributed-coordination/failover.md#rto-and-rpo)'s subject.

## Trade-offs

**Tight against loose.** A tighter SLO protects users and costs velocity: less
budget, more freezes, more engineering spent defending it. A looser one frees
the team and lets users down earlier. If the team cannot launch, it may loosen
the SLO deliberately[^sre-risk]; if users are unhappy long before the policy
acts, the SLO is too loose[^wb-slo].

**Simple or precise alerts.** The multiwindow rule has many parameters, and a
fast burn trips all its rules at once unless alerts are suppressed[^wb-alert]. A
single burn-rate rule is easier and misses slow burns.

**Aggregate or per customer.** One SLO can hide a customer whose every request
fails; per-customer SLOs swing wildly for customers with few requests[^wb-slo].

## Failure modes

- **SLO copied from today's performance.** It locks in whatever the system does,
  possibly needing heroics to keep[^sre-slo]; today's numbers are at most a
  first draft, revised toward what users need[^wb-slo].
- **SLI measured where users are not.** Server metrics stay green while the load
  balancer, the network, or the page's own scripts fail users. Move the
  measurement toward the user[^wb-slo].
- **Too many SLOs.** Every metric in the dashboard becomes an objective and none
  wins an argument. If quoting an SLO never changes a priority, drop
  it[^sre-slo].
- **A budget with no policy.** The budget runs out and features ship anyway; the
  SLO is one more reporting metric[^wb-slo].
- **Paging on every dip.** A static threshold pages for blips no user remembers,
  and the on-call learns to ignore it — then misses the slow leak that drains
  the budget below the threshold.
- **Averaging latency.** The mean hides the slow tail that users feel; a latency
  SLI counts requests over a threshold[^sre-slo].

## In practice

- **Google SRE** sets SLOs with product owners, tracks them weekly or daily
  against a quarterly target, and stops releases when the budget is
  spent[^sre-risk]. Most Google services aim for 99.99%; some global cloud
  services aim for 99.999% internally[^calculus].
- **Amazon EC2** pairs its 99.99% region-level SLA with a 99.5% SLA for a single
  instance[^aws-sla].
- **Google's Chubby** lock service was so reliable that others assumed it never
  failed; in a quarter where real failures leave its availability above target,
  its team takes it down on purpose[^sre-slo].

## Worked example

**The situation.** An order API behind a load balancer serves 60 requests a
second. It calls a database (99.95% available) and an outside payment provider
(99.9%). The product owner wants 99.9%. These are givens of the exercise, not a
real system. The job: define the SLO, check it is reachable, and decide how to
alert and what to do when the budget runs out.

**Step 1 — Define the SLIs.** At the load balancer: responses that are not 5xx
over all requests, and requests answered in under 300 ms over all requests.

**Step 2 — Turn the target into a budget.** 60 requests a second for 30 days is
155,520,000 requests. A 99.9% SLO allows 0.1% of them to fail: 155,520 failed
requests, or 43.2 minutes of full outage.

**Step 3 — Check the dependencies.** If both are critical and fail
independently, the best the API can do is 0.9995 × 0.999 = 99.85%, below the
target before its own code fails once. So payment is made non-critical: the API
accepts the order, [queues](../core-concepts/message-queues.md) the charge, and
captures it when the provider returns. Only the database is left: 0.999 ÷ 0.9995
leaves 99.95% for the API's own code — 21.6 minutes a month for its deploys and
bugs.

**Step 4 — Alert on burn rate.** Use the three rules in the table above: page
above 1.44% errors or 0.6%, ticket above 0.1%, each over its two windows.

**Step 5 — Replay a month.** The month holds six five-minute blips at 3% errors
and three incidents: a 20-minute full outage, two hours at 5% errors, and a
three-day leak at 0.2%.

```figure
name: error-budget-burn
alt:
  A 30-day timeline for a 99.9% SLO. A line climbs as error budget is spent — a
  jump for a 20-minute outage, a step for two hours of 5% errors, and a slow
  ramp for a three-day leak. Lanes below mark the incidents and the moments an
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

_Figure: A static threshold pages for every blip and never for the leak; the
multiwindow rule pages for the two fast incidents and tickets the slow one._

The outage costs 46.3% of the budget, the 5% errors 13.9%, the leak 20.0%, and
the blips 2.1%: 82.3% in all, with 17.7% left. The static 1% threshold pages
eight times — six of them for blips — and never for the leak. The multiwindow
rule pages after 1 minute of the outage and 18 minutes of the 5% errors, raises
no alarm for the blips, and opens a ticket 1 day 12 hours into the leak.
(Numbers: `scripts/experiments/slos-and-error-budgets.mjs`.)

**Step 6 — Apply the policy.** The outage spent more than 20% of the budget, so
it gets a postmortem with a top-priority fix. Launches continue with 17.7% left.
At 99.95%, the same month empties the budget on day 11 and the freeze begins.

**The result.** Two SLIs at the load balancer, a 99.9% target made reachable by
taking payment off the critical path, and a burn-rate alert that caught every
incident without a needless page. Not solved: the aggregate SLO cannot see one
large customer whose orders all fail, and at low traffic one failure is a large
share — at 10 requests an hour, a 1,000× burn — which needs synthetic traffic or
grouped services[^wb-alert].

## In an interview

**Bring it up when** the question asks how reliable the system must be, how you
would know it is healthy, or when to stop shipping — or someone says "five
nines" without saying what is measured.

**Say it in one breath:** "I'd define availability and latency SLIs as ratios at
the load balancer, set a 99.9% SLO over a rolling four weeks, which allows about
40 minutes of full outage, alert on burn rate rather than raw error rate, and
freeze risky launches when the budget is spent."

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

The budget is 0.05% of 43,200 minutes: 21.6 minutes. A 10-minute total outage
spends 10 ÷ 21.6, about 46% of it.

</details>

<details>
<summary>Why does a rule that pages when the 5-minute error rate exceeds 1% both page too much and too late?</summary>

Too much: a five-minute blip at 3% crosses it while spending a fraction of a
percent of a 99.9% budget. Too late, or never: a 0.2% leak stays under 1%, yet
over three days spends a fifth of the budget. It watches the error rate, not the
budget.

</details>

<details>
<summary>What does the short window add to a multiwindow alert?</summary>

It checks that the budget is still being spent. The one-hour average stays high
for an hour after an outage ends; the 5-minute window drops within 5 minutes, so
the alert resets instead of paging for a problem already over.

</details>

<details>
<summary>Your service targets 99.99% and has five critical dependencies at 99.99% each. What is wrong?</summary>

Even if they fail independently, their product is about 99.95%, so the
dependencies alone break the target. Each needs about one more nine, or must be
made non-critical — cached, failed open, or degraded around.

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
    Queue 15(2), 2017.
    <https://research.google/pubs/the-calculus-of-service-availability/>

[^aws-sla]:
    Amazon Web Services. "Amazon Compute Service Level Agreement." Last updated
    May 25, 2022. <https://aws.amazon.com/compute/sla/>
