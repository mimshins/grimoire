---
title: Choosing and Routing Models
summary:
  How to pick a model for a task on your own evidence, send each request to a
  cheap or strong one, and keep working when a model is retired or a provider
  fails.
type: concept
status: reviewed
tags: [llm, evaluation]
last-verified: 2026-12-30
aliases: [model selection, LLM routing]
terms:
  Cost per successful task: "#cost-per-successful-task"
  Model cascade: "#cascades"
  Model router: "#routers"
  LLM gateway: "#the-gateway"
  Open-weight model: "#hosted-or-open-weights"
requires:
  - ./prompt-engineering.md
---

# Choosing and Routing Models

## TL;DR

- Drop models that break a hard limit, such as license or data location. Then
  rank the rest on a test set made from your own tasks.
- Compare **cost per successful task**, and add what a wrong answer costs you. A
  price per token hides both.
- A **cascade** asks a cheap model first and escalates when a check rejects the
  answer. The check decides both the saving and the quality.
- A **router** picks one model before the call. Compare it with the best single
  model and with a random mix, because studies find that many routers barely
  beat them.
- Models retire and providers fail. Pin versions, watch deprecation dates, and
  test the fallback before you need it.

## Why it matters

A team builds a feature on the model that tops a public ranking. The bill is
higher than planned. Many requests were easy enough for a model that costs a
tenth as much, and nobody can say which ones. Months later the provider
announces that it will switch the model off. The team has no way to tell whether
the replacement is as good.

A model is a dependency with a price, a quality level on _your_ task and an end
date. So the choice needs a method that you can run again.

## How it works

### Choosing for a task

Start by writing down real examples of the task with what a good answer looks
like. This _test set_ is your evidence, and building it well is the subject of
[LLM Evaluation](../evaluation-and-safety/llm-evaluation.md). Then work in this
order:

1. **Remove models that fail a hard limit.** These are yes-or-no questions, so
   answering them first is cheap.
2. **Run the rest on your test set** and count successes.
3. **Among those that are good enough**, compare latency and cost.

| Hard limit    | What to ask                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| License       | May your product use this model in this way? [Open weights](#hosted-or-open-weights) come with terms                   |
| Privacy       | How long does the provider keep prompts, and may it train on them?                                                     |
| Data location | Where is the request processed and where is data stored?                                                               |
| Context       | Does your longest input fit in the [context window](../model-foundations/context-windows.md), with room for an answer? |
| Capability    | Does it read images, call tools or follow a [schema](./structured-outputs.md#the-schema), if the task needs it?        |

Privacy answers differ by provider, endpoint and contract, so read them rather
than assume. As of December 2026, OpenAI says it does not train on API data
unless you opt in. It keeps abuse-monitoring logs, which can contain prompts,
for up to 30 days by default, or longer in cases such as a legal requirement.
Excluding that content needs its approval. It also documents regional storage
and processing options with their own eligibility rules[^oai-data]. Google says
it uses content sent to the unpaid Gemini API to improve its products, and human
reviewers may read it. For paid use it says it does not. Users in the European
Economic Area, Switzerland and the United Kingdom get the paid data terms either
way[^gemini-terms].

### Cost per successful task

Providers price [tokens](../model-foundations/tokens.md), but you pay to get
tasks done. A cheaper model may write longer answers, need more turns as an
agent, or fail more often.

_Cost per successful task_ is all the money spent on a set of tasks, divided by
the number that succeeded. "All" includes input and output tokens, reasoning
tokens, retries and any checking. Take these givens: each attempt by model A
costs 1.0 units and succeeds on 50% of tasks. Model B costs 1.6 and succeeds on
90%.

| Model | Spend on 100 tasks | Successes | Cost per successful task |
| ----- | ------------------ | --------- | ------------------------ |
| A     | 100                | 50        | 2.00                     |
| B     | 160                | 90        | 1.78                     |

B costs 60% more per attempt and less per success. This number still ignores
what happens to the failures. If a wrong answer reaches a customer or costs a
person ten minutes, add that cost too, as the [worked example](#worked-example)
does.

Measure latency for the whole task, at the
[percentiles](../../system-design/reliability/tail-latency.md#percentiles-not-averages)
your users feel.

### Why public leaderboards mislead

A leaderboard ranks models on _its_ prompts, judged _its_ way. If people vote,
the warmer of two replies may win, while your program needs three correct fields
from an email. Your task has other inputs and another definition of success, so
the order can differ.

The ranking itself can also be pushed. Arena, formerly Chatbot Arena, ranks
models by human votes between two anonymous answers. A 2025 study, "The
Leaderboard Illusion", reported that some providers tested many private variants
and published only the best. It found 27 from Meta before the Llama 4 release.
It also reported that proprietary models were shown more often, which gave their
makers more data to tune on[^illusion].

Arena disputed much of this. It says any provider may test variants under a
published policy. It estimates that 50 private tests add about 11 rating points
at 3,000 votes, and that the gain fades as fresh votes arrive[^arena]. Treat the
size of the effect as contested. Use a leaderboard to build a shortlist, and let
your test set decide.

### Cascades

A _model cascade_ calls a small model first, runs a _check_ on the answer, and
calls a large model only when the check rejects it. The check can be a schema
validation, a unit test or a
[second model that judges](../evaluation-and-safety/llm-as-judge.md) the answer.
It can also be the model's own
[confidence](../model-foundations/hallucination.md#calibration), which is not
reliable without testing.

```mermaid
flowchart TD
    accTitle: A two-step cascade
    accDescr: A request goes to the small model, a check reads the answer, and only a rejected answer goes on to the large model.
    Q["Request"] --> S["Small model"]
    S --> C{"Check passes?"}
    C -->|yes| A["Return answer"]
    C -->|no| L["Large model"]
    L --> A
```

_Figure: Every request pays for the small model and the check, and escalated
ones pay for the large model too._

In units, the cost of the figure's two paths is:

`cost per task = small + check + (share escalated × large)`

Say a small call costs 1 unit, a check 0.5 and a large call 10. The cascade is
then cheaper than the large model while less than 85% of requests escalate. The
share that escalates has two sources. Bad answers that the check catches go up,
and so do good answers that it rejects by mistake.

Quality has one extra source of error. A bad answer that the check accepts goes
straight to the user. An email mentions two order numbers, and the small model
extracts the wrong one. If the check notices, the email costs 1 + 0.5 + 10 =
11.5 units. If it does not, the email costs 1.5, like an accepted right one. So
a weak check makes the cascade look cheap, because it escalates little, while it
lets failures through.

```figure
name: cascade-check
alt:
  Three sliders set how often a small model is right and how good the check is.
  Four bars split 100 tasks by which model answered and whether the answer is right,
  and a table compares the cascade with one large model.
guide:
  - "**small model right** is the share of tasks the small model solves."
  - "**check catches** is the share of bad answers the check rejects. **check
    rejects** is the share of good answers it rejects by mistake."
  - "**The four bars** split 100 tasks. The top two stopped at the small model,
    and the bottom two went to the large model."
  - "**model cost** is units per task for calls and checks. **with failures** adds
    50 units for each wrong answer."
  - "The large model is fixed at 90% right, a small call costs 1, a large call 10
    and a check 0.5. These are givens, and the large model's rate is assumed to be
    the same on escalated tasks."
  - "Try lowering “check catches” to 20%. Watch the model cost fall while the
    cost with failures rises past the large model."
```

_Figure: A cascade is only as good as its check, and the model bill alone hides
that._

The figure opens with a check that catches 80% of bad answers. Look at the
second bar, the small model's wrong answers that reach the user: 6 of 100. Lower
the slider to 20% and that bar grows to 24, while the model cost falls from 4.60
to 2.80. The large model costs 10, so the bill looks excellent. The other two
columns show the loss. Only 74.7% come out right, against 90%, and the cost with
failures is 15.45 against 15.00.

The assumption in that figure is generous. Tasks the small model fails are
likely to be harder than average, so measure the large model's success on the
escalated ones.

The known study is FrugalGPT, from 2023. It trained a small scoring model as the
check. On three datasets it matched the best single model of the time while
cutting model cost by 98%, 73% and 59%[^frugal]. The spread matters more than
the largest figure, since each task had its own result. A 2024 benchmark,
RouterBench, simulated cascades with a check that knew the right answer and then
added errors to it. With few errors the cascade beat every single model, and as
errors grew its performance could fall quickly[^routerbench].

Cascades also add latency, because an escalated request waits for both models.
Two models do not share a [prompt cache](./prompt-caching.md), so you may pay to
cache a long prefix twice.

### Routers

A _model router_ reads the request and picks one model _before_ any answer
exists. It can be a rule ("classification goes to the small model"), a small
trained classifier, or another model. It makes one large call or one small call,
so it avoids the wait of a cascade. It also has less to go on, because it must
guess difficulty from the question.

RouteLLM, published at ICLR 2025, trained routers on human votes between models.
The router estimates how likely the strong model is to win, and a threshold sets
how much goes to it. The authors routed between GPT-4 and Mixtral 8x7B and
measured the saving against a _random_ router of the same quality. On one
benchmark their best router needed 3.66 times fewer GPT-4 calls, at 95% of
GPT-4's score. On two others the factor was about 1.4 to 1.5, at 92% and 87% of
that score. Trained only on the votes, the routers did no better than chance on
those two until extra labeled data was added[^routellm].

Later evaluations are less encouraging:

| Study                                                                         | What it found                                                                                                                           |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| RouterBench, 2024[^routerbench]                                               | On its main tasks, no simple learned router clearly beat a random mix of good models at the same cost. On a retrieval dataset, they did |
| LLMRouterBench, 2026[^llmrb]                                                  | Top methods gained up to 4% accuracy over the best single model, or cut cost up to 31.7% at equal accuracy. Several did not             |
| "Dynamic LLM Routers are Often Misguided", preprint, October 2026[^misguided] | None of six commercial routers beat a random choice between two well-chosen models at the same cost                                     |

RouterBench and LLMRouterBench also show a large gap between real routers and an
_oracle_, a router that knows in hindsight which model would succeed. The 2026
preprint doubts that a router can reach much of it. On a well-chosen pair of
models, its authors' own router stayed within noise of a random
choice[^misguided]. All of this was measured mostly on single questions from
public benchmarks. Your traffic may be easier to split, for example when two
request types arrive on different endpoints. Then a rule is a router with
nothing to train.

Keep two baselines next to any router: the best single model, and a random split
between two models at the same cost. The random split is harder to beat than it
sounds. Send half of the requests to a model that costs 1 unit and is right 70%
of the time. Send the other half to one that costs 10 and is right 90%. A coin
now gives you 80% for 5.5 units. A router that spends 5.5 units and also reaches
80% has added nothing over the coin.

### The gateway

Without one, every service holds its own provider keys, writes its own retry
code and logs differently. An _LLM gateway_ is a proxy that all model calls pass
through. It is an
[API gateway](../../system-design/core-technologies/api-gateway.md) that
understands model calls, and you can host one or rent one.

```mermaid
flowchart TD
    accTitle: Model calls through a gateway
    accDescr: Services send every model call to one gateway, which calls the primary model and falls back to a second model when that fails.
    S["Your services"] -->|gateway key| G["LLM gateway"]
    G -->|provider key| P["Primary model"]
    G -.->|if it fails| F["Fallback model"]
```

_Figure: One place holds the provider keys and sees every call, so its outage or
leak reaches every service._

| Job           | What it gives you                                                                                                                                        |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One interface | Services change models by configuration                                                                                                                  |
| Keys          | Provider keys stay in one place, and each team gets its own gateway key                                                                                  |
| Limits        | Budgets and [rate limits](../../system-design/reliability/rate-limiting.md) per team or key                                                              |
| Fallback      | A failed call goes to another model, as in LiteLLM[^litellm-fallback], or provider[^openrouter]                                                          |
| Logging       | Tokens, cost and latency per request, the raw material of [LLM observability](../evaluation-and-safety/llm-observability.md#what-to-record-for-one-call) |

A gateway costs money or work, adds a network step, and becomes a single point
of failure. As of December 2026, OpenRouter's standard plan passes through token
prices and charges 5.5%, with a minimum fee, when you buy credits by
card[^openrouter]. For a self-hosted example, take LiteLLM's test on four
instances with a fake model. It reports added latency of 2 ms at the median and
13 ms at the 99th percentile. Another test on the same page has spend tracking
on. At 100 requests per second on one instance, it reports 47 ms at the 99th
percentile. At 200 it reports 651 ms[^litellm-bench]. These are the vendor's
tests, so measure yours. A gateway also sees every prompt, which puts its logs
and its operator inside your privacy review.

### Surviving retirements and outages

**Pin the version.** A model name can be a fixed snapshot or an _alias_ that
moves to newer releases. Google says its stable Gemini models usually do not
change. Its `latest` alias moves to each new release after two weeks' notice by
email. That alias can point to a preview or experimental release[^gemini]. Pin a
[fixed version](../evaluation-and-safety/llm-observability.md#noticing-a-change-in-behavior)
in production, so that behavior changes when you decide. Even then, identical
requests can
[vary](../model-foundations/sampling-and-decoding.md#why-temperature-zero-still-varies).

**Watch the dates.** A retired model stops answering. These were the published
minimum notice periods in December 2026:

| Provider  | Notice before retirement                                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Anthropic | At least 60 days for publicly released models. Cloud partners such as Amazon Bedrock set their own dates[^anthropic-dep]                                     |
| OpenAI    | At least 6 months for generally available models and 3 for specialized variants, unless safety or compliance forces less. Previews may get 2 weeks[^oai-dep] |

Sixty days is short if your test set does not exist yet. With one, a migration
can be a run, a comparison and a
[prompt](./prompt-engineering.md#templates-and-versions) update.

**Test the fallback.** A second model is only a fallback if your prompts,
schemas and tools work on it. Run the test set on it regularly, and send it a
small share of real traffic so that keys, quotas and code paths stay alive. A
second region of the same provider may share the failure, and a second provider
costs more integration work. Use
[timeouts and retries](../../system-design/reliability/timeouts-and-retries.md)
for brief errors and a
[circuit breaker](../../system-design/reliability/circuit-breaker.md) to stop
calling a model that keeps failing. Decide in advance what the product does when
no model answers.

### Hosted or open weights

A _hosted_ model is one you call through a provider's API. An _open-weight
model_ is one whose parameters you can download and run yourself. That alone
says nothing about its training data or code, and "open" does not mean free of
terms. Meta's Llama 3.3 license, for example, requires a "Built with Llama"
notice when you redistribute it or a product containing it. Companies above 700
million monthly users at its release need a separate license[^llama].

Open weights make sense when:

- data must stay on machines you control,
- you must keep one exact model for years,
- you need to [fine-tune](./fine-tuning-and-distillation.md) more deeply than a
  hosted service allows,
- or your load is high and steady enough to keep the hardware busy.

The last one is arithmetic. Say a server costs 4 units an hour and can write
1,000 tokens per second, both givens. At full load that is 3.6 million tokens an
hour, or 1.11 units per million. At 10% load it is 11.11. Against an API at 3
units per million, the server wins only above 37% average load, before counting
the people who run it. [LLM Inference and Serving](./llm-inference.md) covers
what sets the throughput.

## Trade-offs

| Design             | Cost                        | Latency                  | What can go wrong                    | Use when                                           |
| ------------------ | --------------------------- | ------------------------ | ------------------------------------ | -------------------------------------------------- |
| One large model    | Highest per call            | One call                 | You overpay for easy requests        | Volume is low or failures are expensive            |
| Rule-based routing | Mixed                       | One call                 | A request type changes over time     | The types are known from the endpoint or the input |
| Learned router     | Mixed, plus the router      | One call, plus the guess | It guesses wrong and nothing notices | It beats both baselines on your data               |
| Cascade            | Small, check and some large | Two calls when escalated | The check accepts bad answers        | A cheap and reliable check exists                  |

Start with one model. Each further model is one more thing to test at every
prompt change and retirement, so the saving has to pay for that work.

## Worked example

**The situation.** A product extracts fields from support emails. A large model
is right on 90% of emails at 10 units each. A small model costs 1 unit and is
right on 70%. A check costs 0.5 units. A wrong extraction that gets through
costs a support agent 50 units of time. These are givens of the exercise. The
team asks whether a cascade is worth building.

**Step 1: Price the check you have.** On the test set, the check catches 80% of
bad answers and rejects 10% of good ones. Escalated: 10% of the 70 good answers
is 7, and 80% of the 30 bad ones is 24. So 31 of 100 escalate, and each task
costs 1 + 0.5 + 0.31 × 10 = 4.6 units.

**Step 2: Count what comes out wrong.** The check lets 6 bad answers through.
The large model gets 10% of the 31 escalated ones wrong, which is 3.1. That
makes 9.1 wrong per 100, against 10 for the large model alone.

**Step 3: Compare a weaker check.** A check that catches only 40% escalates 19
of 100, so the model bill drops to 3.4. But 19.9 answers come out wrong.

| Design     | Right | Model cost | Cost per successful task | Model cost plus failures |
| ---------- | ----- | ---------- | ------------------------ | ------------------------ |
| Large only | 90.0% | 10.00      | 11.11                    | 15.00                    |
| Good check | 90.9% | 4.60       | 5.06                     | 9.15                     |
| Weak check | 80.1% | 3.40       | 4.24                     | 13.35                    |

The weak check wins on cost per successful task and loses badly to the good
check once failures have a price.

**Step 4: Find where the answer flips.** The price of a failure decides. At 50
units both checks still beat the large model alone. The weak check stops doing
so when a wrong answer costs about 67 units. At 100 units it costs 23.30 per
task, against 20.00 for the large model and 13.70 for the good check.

**Step 5: Break the assumption.** Suppose the large model gets only 70% of the
escalated emails right, because they are the hard ones. With the good check,
quality falls to 84.7%, below the large model's 90%. At 50 units per failure the
cascade still wins, at 12.25 against 15.00. Above about 102 units it loses. The
test set must say how hard the escalated emails are.

**Step 6: Check latency.** Take 1 s for the small model, 0.3 s for the check and
4 s for the large one. The mean falls from 4 s to 2.54 s. An escalated email,
though, takes 5.3 s.

**What this did not solve.** It did not say how to build the test set. It gives
the team a case for building the cascade with the good check. That case depends
on the price of a failure and on how well the large model does on escalated
emails.

## In an interview

Bring it up when a design calls a model at volume, or when someone says "use the
best model". A short answer is:

> I filter on hard limits, then measure the candidates on our own examples and
> compare cost per successful task, including what a failure costs. I add a
> cascade or router only if it beats one good model on that data.

Follow-ups to expect:

- **When does a cascade cost more than it saves?** When nearly every request
  escalates, or when the check lets through failures that are expensive.
- **The provider is down. What happens?** The gateway sends traffic to a
  fallback that already passed the test set, or the product degrades in a
  planned way.

## Self-check

<details>
<summary>Model A costs 2 units per task and succeeds 40% of the time. Model B costs 4 and succeeds 90%. Which is cheaper per success?</summary>

B. A costs 2 / 0.4 = 5 units per success and B costs 4 / 0.9, about 4.4.

</details>

<details>
<summary>A small call costs 1, a check 1, a large call 10. At what escalation share do the bills match?</summary>

At 80%, because 1 + 1 + 0.8 × 10 = 10. Below that share the cascade's bill is
lower. Quality still needs its own test.

</details>

<details>
<summary>What is the difference between a router and a cascade?</summary>

A router picks a model before any answer exists. A cascade reads the small
model's answer and then decides whether to escalate.

</details>

## Related

- [Structured Outputs](./structured-outputs.md) — a schema gives a cascade its
  cheapest check, though only for form.
- [LLM Inference and Serving](./llm-inference.md) — what running open weights
  involves.
- [Design an LLM Gateway](../../system-design/interview-problems/llm-gateway.md)
  — the gateway worked through as an interview design.

## Sources

[^frugal]:
    Lingjiao Chen, Matei Zaharia and James Zou. "FrugalGPT: How to Use Large
    Language Models While Reducing Cost and Improving Performance." arXiv, 2023.
    <https://arxiv.org/abs/2305.05176>

[^routellm]:
    Isaac Ong et al. "RouteLLM: Learning to Route LLMs with Preference Data."
    ICLR, 2025. <https://arxiv.org/abs/2406.18665>

[^routerbench]:
    Qitian Jason Hu et al. "RouterBench: A Benchmark for Multi-LLM Routing
    System." arXiv, 2024. <https://arxiv.org/abs/2403.12031>

[^llmrb]:
    Hao Li et al. "LLMRouterBench: A Massive Benchmark and Unified Framework for
    LLM Routing." Findings of ACL, 2026. <https://arxiv.org/abs/2601.07206>

[^misguided]:
    Sam Wang et al. "Dynamic LLM Routers are Often Misguided." arXiv
    preprint, 2026. <https://arxiv.org/abs/2610.02762>

[^illusion]:
    Shivalika Singh et al. "The Leaderboard Illusion." NeurIPS, Datasets and
    Benchmarks Track, 2025. <https://arxiv.org/abs/2504.20879>

[^arena]:
    Arena Team. "Our Response to 'The Leaderboard Illusion' Writeup."
    Arena, 2025. <https://arena.ai/blog/our-response>

[^oai-data]:
    OpenAI. "Data controls in the OpenAI platform." API documentation. Accessed
    December 2026. <https://developers.openai.com/api/docs/guides/your-data>

[^gemini-terms]:
    Google. "Gemini API Additional Terms of Service." Accessed December 2026.
    <https://aistudio.google.com/docs/terms>

[^litellm-fallback]:
    LiteLLM. "Fallbacks (Provider Failover)." Documentation. Accessed
    December 2026. <https://docs.litellm.ai/docs/proxy/reliability>

[^openrouter]:
    OpenRouter. "Frequently Asked Questions." Documentation. Accessed
    December 2026. <https://openrouter.ai/docs/faq>

[^litellm-bench]:
    LiteLLM. "Benchmarks." Documentation. Accessed December 2026.
    <https://docs.litellm.ai/docs/benchmarks>

[^gemini]:
    Google. "Gemini models." Gemini API documentation. Accessed December 2026.
    <https://aistudio.google.com/docs/models>

[^anthropic-dep]:
    Anthropic. "Model deprecations." Claude Platform documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/about-claude/model-deprecations>

[^oai-dep]:
    OpenAI. "Deprecations." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/deprecations>

[^llama]:
    Meta. "Llama 3.3 Community License Agreement." 2024.
    <https://dev.meta.ai/llama/llama3_3/license>
