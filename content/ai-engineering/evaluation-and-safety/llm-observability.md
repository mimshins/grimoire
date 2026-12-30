---
title: LLM Observability
summary:
  Recording what each model call and agent run did, and checking live answers,
  so that a wrong answer that raises no error still gets found.
type: concept
status: reviewed
tags: [llm, agents, evaluation, observability]
last-verified: 2026-12-25
aliases: [LLM tracing, LLMOps]
terms:
  Online evaluation: "#evaluating-live-traffic"
requires:
  - ./llm-evaluation.md
  - ../../system-design/operations/observability.md
---

# LLM Observability

## TL;DR

- An LLM feature can return a wrong answer quickly and with a success status. So
  latency and error charts stay green while users get bad results.
- Record each model call with its model, prompt version, token counts, cost,
  timing and finish reason. Record an agent run as a trace with one span per
  model call and tool call.
- OpenTelemetry has shared names for most of these fields. As of December 2026
  they are still in _Development_ status, so they can change.
- Prompts hold private data. Keep message content off by default, and when you
  turn it on, store it apart with its own access rules and a short lifetime.
- **Online evaluation** scores a sample of live traffic. It uses judges, user
  feedback and behavior such as retries, and every confirmed failure becomes a
  test case.

## Why it matters

Karim asks a shop's support agent whether he can return headphones that he
bought 20 days ago. The agent looks up the 2024 policy by mistake, and tells him
that the window is 14 days. The current policy would have said yes. Every step
reported success, so no chart moved.

Ordinary service monitoring asks whether a request succeeded and how long it
took, which
[Observability](../../system-design/operations/observability.md#red-use-and-the-golden-signals)
covers. A _large language model_ (LLM), the kind of model that writes text one
piece at a time, can pass both questions and still fail. A made-up fact, called
a [hallucination](../model-foundations/hallucination.md), arrives as a normal
successful response. So does an answer built on an outdated document.

The behavior can also change while your code stays the same. Anthropic reports
that three infrastructure bugs degraded some Claude answers in August and
September 2025. At the worst hour, one of them affected 16% of requests to one
model. The company says its evaluations did not capture what users
reported[^postmortem].

Cost can fail quietly too. An [agent](../agents/agent-loop.md) calls a model in
a loop, so one confused run can make many calls that each succeed. You need
records that show what happened inside the run, and a way to judge whether the
result was good.

## How it works

### What to record for one call

A model reads and writes _tokens_, which are
[pieces of text](../model-foundations/tokens.md#what-a-token-is), and providers
bill by the token. For every call, store these fields.

| Field                                                                                  | Why you need it                                                                                            |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Model asked for and model that answered                                                | A short name can point to a different version later                                                        |
| [Prompt version](../building-with-models/prompt-engineering.md#templates-and-versions) | Ties a change in behavior to a change in your text                                                         |
| Input tokens                                                                           | The size of what you sent                                                                                  |
| Cached input tokens                                                                    | Input [served from a cache](../building-with-models/prompt-caching.md), billed differently                 |
| Output tokens                                                                          | What the model wrote                                                                                       |
| Reasoning tokens                                                                       | Hidden [thinking](../model-foundations/reasoning-models.md) that you also pay for                          |
| Cost                                                                                   | Computed at call time, with the prices of that day                                                         |
| Time to first token                                                                    | How long the user waits before [text appears](../building-with-models/llm-inference.md#prefill-and-decode) |
| Total time                                                                             | The whole call                                                                                             |
| Finish reason                                                                          | Why the model stopped                                                                                      |
| Feature, customer, run ID                                                              | Who to charge the cost to, and what to group by                                                            |

Token fields need care because providers count differently. In Anthropic's API,
`input_tokens` holds only the input after the last
[cache breakpoint](../building-with-models/prompt-caching.md#where-the-prefix-ends).
The total is that number plus the cache reads and the cache
writes[^anthropic-cache]. In OpenAI's API, the input total already contains the
cached and written tokens. Its documentation shows 12,000 input tokens, of which
4,000 were read from cache and 7,000 written. That leaves 1,000 ordinary
ones[^openai-cache]. Counted Anthropic's way, the input field of that same call
would hold 1,000 instead of 12,000. If one dashboard adds both providers without
converting, its numbers are wrong. Reasoning tokens are billed as output tokens
at OpenAI, even though you do not see them[^openai-reasoning].

The _finish reason_ deserves its own chart. It separates a model that finished
from one that wants your code to run a
[tool](../building-with-models/tool-calling.md). It also shows an answer that
hit your length limit, and a refusal. Anthropic returns this as `stop_reason` in
every successful response, including a refusal[^anthropic-stop]. So a refusal or
a cut-off answer never shows up in your error rate.

### What to record for an agent run

An agent run is a chain of model calls and tool calls, so one log line per call
loses the order. Record the run as a
[trace](../../system-design/operations/distributed-tracing.md#traces-and-spans).
A trace is a tree of timed steps called _spans_. The root span is the run, and
each model call and tool call is a child.

Anthropic reports that users said its research agents missed obvious
information, and the team could not see why. Full tracing in production showed
whether the cause was a bad search query, a poor source or a failing
tool[^multiagent].

The figure shows Karim's run, which is invented. The slowest step, the largest
step and the wrong step are all different.

```figure
name: agent-run-trace
alt:
  A trace of one agent run as six rows with a detail panel. Bars show time or
  tokens, and message content can be recorded or not. A wrong year in a tool
  call caused the wrong answer.
guide:
  - "**Each row** is a span. The outlined row is the whole run, and the indented
    rows are its model and tool calls."
  - "**Span names** follow the OpenTelemetry pattern with a made-up model name.
    The words in brackets are added for reading."
  - "**bars time** places each bar at its start and makes it as long as it took.
    **bars tokens** makes it as long as the tokens the call used."
  - "**Press a row** to read that span underneath. The run status is ok
    everywhere."
  - "**message content** switches between a trace that keeps only counts and
    timings and one that also keeps what was said."
  - "This run and its numbers are invented to teach how to read a trace."
  - "Try it with content not recorded. Find the slow step and the large one,
    then turn content on and find the wrong year."
```

_Figure: Timings and token counts locate slowness and cost, and finding a wrong
decision takes the content._

The slowest step is `get_order`, at 2.8 seconds. The largest is the last model
call, which reads 11,000 tokens because it now holds every old order. A team
that fixes both gets the wrong answer faster and cheaper. The mistake is in the
first model call, which asked `search_policy` for the year 2024. With content
off, that call shows only 0.9 seconds, its token counts and a normal finish.

### The OpenTelemetry names

_OpenTelemetry_ is an open standard for traces, metrics and logs. Its _semantic
conventions_ are agreed names for fields, so that different libraries and
backends mean the same thing. The conventions for generative AI moved to their
own repository in 2026, and release v0.1.0 came out on 21 November 2026. As of
December 2026 they are marked _Development_, which means names can still
change[^otel].

They define, among other things[^otel]:

- **Spans** for a model call, an agent run and a tool call. Their names start
  with the operation, such as `chat`, `invoke_agent` or `execute_tool`, and then
  name the model, agent or tool.
- **Attributes** such as `gen_ai.request.model`, `gen_ai.prompt.version`,
  `gen_ai.usage.input_tokens` and `gen_ai.response.finish_reasons`. Input
  includes cached tokens, and output includes reasoning tokens.
- **Metrics** for tokens, call duration, time to the first streamed chunk, and
  the number of model and tool calls per agent run.
- **An event**, `gen_ai.evaluation.result`, that attaches a score to the answer
  it judges.

Version v0.1.0 has no `gen_ai` attribute for your feature or your customer, so
you add your own[^otel]. Pin the convention version that your instrumentation
emits, and expect to update dashboards when you upgrade.

### Private data in prompts

A prompt can hold a name, a medical question or a whole contract. The
conventions say instrumentation should not capture instructions, inputs or
outputs by default, and should let you opt in. One pattern they describe stores
content outside the trace and puts only a reference on the span. They recommend
it for production where the content is large or sensitive[^otel]. That way the
engineers who read dashboards do not automatically read what users typed.

Use four controls together:

1. **Redact before storing.** A tool can detect names, card numbers and similar
   data and mask them. Presidio, an open-source tool of this kind, warns that
   automated detection gives no guarantee of finding everything[^presidio]. So
   redaction lowers the risk and does not remove it.
2. **Sample.** Keep content for a small share of runs, plus the runs you flag.
3. **Delete on a schedule.** Article 5 of the EU's GDPR says
   [personal data](../../system-design/security/personal-data.md#deleting-for-real)
   must be limited to what is necessary for its purpose. It must also be kept in
   identifiable form no longer than that purpose needs, with exceptions such as
   research and statistics[^gdpr]. So give content a short lifetime. Token
   counts that point to no person can live much longer.
4. **Control access.** Log who reads content.

Your store is not the only copy, because the model provider receives every
prompt. Anthropic says it deletes API inputs and outputs within 30 days. Its
exceptions include other agreements, legal duties and content flagged under its
usage policy, which it can keep for up to 2 years[^anthropic-retention]. OpenAI
says its abuse monitoring logs can hold prompts and responses for up to 30 days
by default, or longer in some cases. Some of its features, such as stored
conversations, keep data until you delete it[^openai-data]. Both offer a zero
data retention arrangement that needs approval or agreement and has
limits[^anthropic-retention][^openai-data], so read the current terms for the
endpoints you use.

These limits have a price. Anthropic says its privacy controls restricted which
conversations engineers could open, which made the 2025 bugs harder to
diagnose[^postmortem]. A user's feedback report, with consent to read that one
conversation, is one way through.

### Evaluating live traffic

A test set, built as [LLM Evaluation](./llm-evaluation.md#the-dataset)
describes, shows how the system does on inputs you chose. _Online evaluation_
scores real requests after they happen, because users ask things you did not
think of. Three signals feed it, and each is wrong in a different way.

**A sampled judge.** An [LLM judge](./llm-as-judge.md) is a model that grades
another model's answer against written rules. Run it on a random sample, outside
the request path, so it adds no delay. Add every run that looks odd, but report
the random sample separately, because a hand-picked set cannot give you a
failure rate. The judge has [biases](./llm-as-judge.md#biases), so compare it
with human labels on a small set.

**User feedback.** A thumbs-down is cheap to collect and comes only from people
who bother. Praise can mislead too. A 2025 study read the praise and complaints
that users typed into two public sets of chat logs, mostly with older models.
Praise was rare, and prompts that drew it were slightly more toxic than random
ones. The authors saw users praise a model for going along with requests it
should have refused[^feedback]. Feedback can also steer a product the wrong way.
In April 2025 OpenAI rolled back a GPT-4o update that had become flattering. It
reports that it had focused too much on short-term feedback[^sycophancy].

**[Implicit signals](../building-with-models/ai-interfaces.md#learning-from-use).**
What users do says something without a button. They rephrase the question, say
that the answer was wrong, retry, give up or call a human. These signals are
noisy, because a follow-up can mean a bad answer or a new wish. The same study
trained models with such signals and got mixed results[^feedback].

```mermaid
flowchart TD
    accTitle: From live traffic to a test case
    accDescr: Live runs are traced, then a sample and flagged runs are scored, a person confirms failures, and each confirmed failure joins the test set that gates the next release.
    A["Live runs, traced"] --> B["Random sample"]
    A --> C["Flagged runs"]
    B --> D["Judge scores"]
    C --> D
    D --> E["Person confirms"]
    E -->|"real failure"| F["New test case"]
    F --> G["Gate next release"]
    G -->|"deploy"| A
```

_Figure: A failure found in production stays useful once it becomes a test that
the next version must pass._

Karim replies "that is not what your website says", and the complaint flags his
run. A random sample of 2% would probably have missed it. The judge may even
pass the answer, because it matches the policy text that the agent retrieved. A
person who opens the run sees the year, if the content was kept. Then the new
test asks the same question and expects the current window.

Before a real conversation becomes a test case, remove personal data from it, or
write a synthetic input that triggers the same failure. For agents, also decide
whether to check the final result or the
[path](./agent-evaluation.md#outcome-or-trajectory).

### Alerts

Page on what hurts users or the budget, following
[SLOs and Error Budgets](../../system-design/operations/slos-and-error-budgets.md).
These alerts are specific to LLM features:

| Alert                       | What it catches                                            |
| --------------------------- | ---------------------------------------------------------- |
| Mean cost per task, and p99 | Loops, growing context, a lost cache                       |
| Share of refusals           | A model or prompt change that makes the model decline more |
| Share of cut-off answers    | A length limit that is now too small                       |
| Tool error rate, per tool   | A broken dependency, or arguments the model now gets wrong |
| Runs at the step limit      | Agents that loop or cannot finish                          |
| Judge failure rate          | Quality falling with no error at all                       |

Watch the mean together with a high
[percentile](../../system-design/reliability/tail-latency.md#percentiles-not-averages)
such as p99, the value that 99% of runs stay below. A few runaway runs raise the
bill while the typical run looks unchanged. An alert only tells you afterwards,
so the loop also needs a hard
[stop condition](../agents/agent-loop.md#stopping).

### Noticing a change in behavior

Researchers compared the March and June 2023 versions of GPT-4 and GPT-3.5 on
the same questions. On 500 primes and 500 composite numbers, GPT-4 fell from
84.0% to 51.1% correct when asked to reason step by step. GPT-3.5 rose from
49.6% to 76.2%. The authors partly explain the fall by the newer GPT-4 no longer
writing out its steps when asked[^chen].

How to read this is contested. Narayanan and Kapoor reviewed the first version
of the paper, which tested only primes. They added composites and concluded that
all the models mostly guessed, and that the guess had shifted. In their view the
paper shows a change in behavior and no proof of lost ability[^critique]. The
revised paper includes composites and still reports the fall. However, it draws
them from all numbers in a range, so many have small factors such as 2[^chen].
The critics had removed those easy cases[^critique]. For your product both
readings lead to the same action, because a prompt that worked can stop working.

So detect changes yourself:

- **Pin a dated model version** where the provider offers one, and record the
  model that answered.
- **Replay a fixed set** of inputs on a schedule, even when you deployed
  nothing.
- **Watch the shape of output**: length, refusal share, format errors and which
  tools get chosen. You can see these move without waiting for a complaint.
- **Mark releases on every chart**, including provider model changes, so a step
  in a curve has a suspect.

Expect one model answer to differ from the next even with
[temperature](../model-foundations/sampling-and-decoding.md#why-temperature-zero-still-varies)
at zero. So compare rates over many runs, never single answers.

### Cost per feature and customer

A provider's usage report groups by the things the provider knows. Anthropic's
analytics API, in beta as of December 2026, can group by model, workspace, API
key and the account behind a request[^anthropic-usage]. It does not know your
features or your customers. So stamp `feature` and `customer` on each span when
you make the call, compute cost from the token fields there, and sum by those
labels. A
[model gateway](../building-with-models/model-selection-and-routing.md#the-gateway)
is a convenient place, because every call passes through it. Check your sum
against the provider's bill each month, since a missing call site shows up as a
gap.

Keep customer IDs on spans and logs, and out of metric labels, because of
[cardinality](../../system-design/operations/observability.md#cardinality).

## Trade-offs

| Choice                      | What you gain                       | What you pay                                                                                                                 |
| --------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Record content              | You can see why an answer was wrong | Private data to protect, and large storage                                                                                   |
| Counts and timings only     | Little risk, cheap to keep          | Wrong answers stay unexplained                                                                                               |
| Judge every request         | No failure is missed by sampling    | A second model bill, and a judge that also errs                                                                              |
| Judge a sample              | A small, predictable cost           | Rare failures slip through                                                                                                   |
| Keep every trace            | Any user complaint can be looked up | Storage that grows with traffic                                                                                              |
| Keep slow, costly, bad ones | Less storage, the odd runs survive  | You must [buffer whole traces](../../system-design/operations/distributed-tracing.md#head-and-tail-sampling) before deciding |

A reasonable start is counts and timings for every run, plus content for a small
sample and for flagged runs. Keep less content when one leaked prompt could hurt
somebody. Judge every request only where the bad answers that a sample misses
would cost more than the second model bill.

## Worked example

**The situation.** A shop runs the support agent from the figure. It handles
20,000 runs a day. Latency and error rate are steady, and the bill rose. All
numbers here are givens of the exercise or computed from them. The price units
per million tokens are 2 for ordinary input, 0.2 for cached input and 10 for
output.

**Step 1: price one normal run.** Its three calls use 16,500 input tokens, of
which 7,000 are cached, and 510 output tokens. The cost is (9,500 × 2 + 7,000 ×
0.2 + 510 × 10) / 1,000,000 = 0.0255 units. A normal day costs 20,000 × 0.0255 =
510 units.

**Step 2: find the extra.** Grouping spans by run shows that 2% of runs now
reach the step limit, at 0.4 units each. The day costs 659.8 units. Mean cost
per run rose by 29%, to 0.033. Those 400 runs are 24% of the spend, while the
median run still costs 0.0255. So the alert belongs on the mean and p99.

**Step 3: fix the cause.** The traces of the looping runs show the same
`get_order` call repeated. The team returns only the latest orders and stops a
run that repeats a call with the same arguments. It adds one looping run to the
test set.

**Step 4: measure quality.** A judge grades a random 2% of runs, which is 400 a
day. Suppose 5% of answers are normally judged bad. The _standard error_, the
typical random swing of a measured share, is √(0.05 × 0.95 / 400) = 1.09%. The
team alerts above 5% plus three times that, which is 8.3%. A day at 6% is noise,
and a day at 9% is worth a look. Smaller changes need several days of samples.

**Step 5: keep less.** Token counts and timings stay for every run. The team
keeps content only for judged and flagged runs. It redacts that content, stores
it under a separate access list and deletes it on a schedule.

**What this did not solve.** The judge can miss the wrong policy year, because
the answer sounds right and matches the text the agent retrieved. That needs a
check that the retrieved policy is current. The result is that cost and loops
are now visible, and quality is estimated, with a known margin.

## In an interview

Bring it up whenever a design has a model in the request path. A short answer
is:

> A model can be wrong with a success status, so I trace every run with tokens,
> cost, finish reason and prompt version. I keep content opt-in and short-lived.
> I judge a random sample, collect feedback, and turn failures into tests.
> Provider retention goes into the privacy review too.

Follow-ups to expect:

- **How do you know the model changed?** Replay a fixed set on a schedule and
  watch rates of length, refusals and tool choice.
- **Why not judge everything?** Cost, and the judge's own errors. A random
  sample estimates a rate well.
- **Why not trust thumbs-down counts?** Only some users vote, and what they
  reward can differ from what is correct.
- **What would you not log?** Raw content by default, and secrets at any time.

## Self-check

<details>
<summary>Error rate and latency are normal, but users report wrong answers. What do you look at?</summary>

Traces with content for the reported runs, the judge's failure rate over time,
the finish reasons, and any change of model or prompt version.

</details>

<details>
<summary>One provider reports 500 input tokens and 9,000 cache reads. What might a dashboard get wrong?</summary>

If this provider's input field excludes cached tokens, the true input is at
least 9,500. Adding cache writes may raise it more. A dashboard that reads only
the input field shows a small fraction of it.

</details>

<details>
<summary>2% of runs cost 16 times as much as a normal one. Which alert sees it?</summary>

Mean cost per run rises by about 30%, and p99 jumps. The median does not move.

</details>

<details>
<summary>You deployed nothing, yet the share of cut-off answers doubled. How do you find out why?</summary>

Check which model answered those calls, and whether a provider release is marked
on the chart. Also check whether inputs grew or the mix of requests changed.
Then replay your fixed set. Its inputs do not change, so a rise there points at
the model or the serving side.

</details>

## Related

- [LLM Evaluation](./llm-evaluation.md) — the test set that production failures
  feed.
- [LLM as a Judge](./llm-as-judge.md) — how the automatic grader works and where
  it errs.
- [Evaluating Agents](./agent-evaluation.md) — grading a whole run.
- [The Agent Loop](../agents/agent-loop.md) — the steps a trace records.
- [Observability](../../system-design/operations/observability.md) — metrics,
  logs and traces for any service.
- [Distributed Tracing](../../system-design/operations/distributed-tracing.md) —
  how spans connect and how they are sampled.
- [SLOs and Error Budgets](../../system-design/operations/slos-and-error-budgets.md)
  — deciding what is worth an alert.

## Sources

[^otel]:
    OpenTelemetry. "Semantic Conventions for Generative AI." Release
    v0.1.0, 2026.
    <https://github.com/open-telemetry/semantic-conventions-genai/tree/v0.1.0/docs/gen-ai>

[^anthropic-cache]:
    Anthropic. "Prompt caching." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/prompt-caching>

[^anthropic-stop]:
    Anthropic. "Handling stop reasons." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons>

[^anthropic-usage]:
    Anthropic. "Usage and Cost Analytics API." Claude API documentation.
    Accessed December 2026.
    <https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api>

[^anthropic-retention]:
    Anthropic. "How long do you store my organization's data?" Anthropic Privacy
    Center, 2026.
    <https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data>

[^openai-data]:
    OpenAI. "Data controls in the OpenAI platform." API documentation. Accessed
    December 2026. <https://developers.openai.com/api/docs/guides/your-data>

[^openai-cache]:
    OpenAI. "Prompt caching." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/prompt-caching>

[^openai-reasoning]:
    OpenAI. "Reasoning models." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/reasoning>

[^postmortem]:
    Anthropic. "A postmortem of three recent issues." Engineering blog, 2025.
    <https://www.anthropic.com/engineering/a-postmortem-of-three-recent-issues>

[^multiagent]:
    Anthropic. "How we built our multi-agent research system." Engineering
    blog, 2025.
    <https://www.anthropic.com/engineering/multi-agent-research-system>

[^presidio]:
    Presidio project. "Presidio: Data Protection and De-identification SDK."
    Documentation. Accessed December 2026.
    <https://data-privacy-stack.github.io/presidio/>

[^gdpr]:
    European Union. "Regulation (EU) 2016/679 (General Data Protection
    Regulation)," Article 5. 2016.
    <https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng>

[^feedback]:
    Yuhan Liu, Michael J.Q. Zhang and Eunsol Choi. "User Feedback in Human-LLM
    Dialogues: A Lens to Understand Users But Noisy as a Learning Signal."
    EMNLP, 2025. <https://arxiv.org/abs/2507.23158>

[^sycophancy]:
    OpenAI. "Sycophancy in GPT-4o: what happened and what we're doing about
    it." 2025. <https://openai.com/index/sycophancy-in-gpt-4o/>

[^chen]:
    Lingjiao Chen, Matei Zaharia and James Zou. "How Is ChatGPT's Behavior
    Changing over Time?" arXiv, 2023. <https://arxiv.org/abs/2307.09009>

[^critique]:
    Arvind Narayanan and Sayash Kapoor. "Is GPT-4 getting worse over time?" AI
    Snake Oil, 2023.
    <https://www.normaltech.ai/p/is-gpt-4-getting-worse-over-time>
