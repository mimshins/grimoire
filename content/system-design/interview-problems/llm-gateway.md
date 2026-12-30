---
title: Design an LLM Gateway
summary:
  One way for every team to call several model providers. The hard parts are
  limiting spend before the output length is known, and failing over safely.
type: problem
status: reviewed
tags: [llm, api, availability, capacity-planning]
last-verified: 2026-12-30
---

# Design an LLM Gateway

## TL;DR

- Run a **stateless proxy** for all model calls, with budgets in one shared
  store. Only the proxy holds the provider keys.
- **Reserve** the worst-case cost before a call and **settle** to the real cost
  after it, because nobody knows the answer's length in advance.
- Retry or switch provider only **before the first piece of the answer** reaches
  the caller.
- Two requirements decide it: keys live in one place, and callers sit in one
  region.
- With callers on several continents, run a gateway in each and lease each a
  slice of the budget.

## The problem

"Many teams in a company call large language models from several providers.
Design one internal service that all of those calls go through."

A _large language model_ is a program that continues a piece of text. A company
that sells access to one is a _provider_. You send it a _prompt_, and it charges
by the _token_, a piece of text about the size of a short word
([Tokens](../../ai-engineering/model-foundations/tokens.md)). Prompt tokens are
_input_, answer tokens are _output_, and output usually costs more.

The service in the middle is often called an
[LLM gateway](../../ai-engineering/building-with-models/model-selection-and-routing.md#the-gateway):
an [API gateway](../core-technologies/api-gateway.md) that understands model
calls. An API is the set of requests a program accepts. Forwarding bytes is
easy, but these things pull against each other:

- A budget must be checked **before** a call, but the price is known only
  **after** it, because the model decides how long to answer.
- Teams want one interface, so that changing provider is a setting. Providers
  differ in ways an interface cannot fully hide.
- Every call crosses the gateway, so it must fail **less often** than any
  provider.
- Cost and debugging need a record of every call, while prompts may hold private
  data.

## Requirements

**It must** do these things:

- offer one API for models from at least three providers
- keep the _provider keys_, the secrets that spend the company's money, out of
  application code
- limit each team in tokens per minute, and in money per day and month
- pass an answer on while the model is still writing it, called _streaming_
- switch to a backup when a provider fails
- record what each call used and cost, per team and per feature
- let a team turn on prompt logging for debugging

**How well.** These are givens of the exercise:

- 40 teams make 2 million calls a day, and the busiest hour runs at five times
  the average.
- A call averages 4,000 input and 500 output tokens. Callers cap the output at
  4,000.
- A million input tokens cost 3 money units, and a million output tokens 15.
  These are not any provider's prices.
- The gateway adds under 50 ms to 99 of 100 calls.
- It is available 99.95% of the time, so about 22 minutes of failure in 30 days.
- A team may overrun its budget by about 1%, never without bound.

**Out of scope:**
[running your own models](../../ai-engineering/building-with-models/llm-inference.md),
[choosing a model for each task](../../ai-engineering/building-with-models/model-selection-and-routing.md#routers),
and filtering harmful content.

**Assumptions,** each worth saying aloud:

- _All callers run in one cloud region,_ a group of data centers in one area.
  Many companies start that way, and it is the first thing to ask.
- _The company runs no models._ So the scarce things are money and the
  provider's _quota_, the most it accepts per minute.
- _A visible failure beats a silent change._ A caller can handle an error, but
  cannot detect a setting that was dropped on the way.

## Estimates

**Calls.** 2,000,000 ÷ 86,400 seconds ≈ 23 a second, so the peak is **about 116
a second**. _Decides:_ this is a small load. The design is about correctness
more than scale.

**Open calls.** Assume the first token arrives after 1 s and the model then
writes 50 tokens a second, a guess to replace with a measurement. A call then
lasts 11 s, so 116 × 11 ≈ **1,270 calls are open** at the peak. _Decides:_ the
server must hold thousands of waiting connections cheaply.

**Money.** An average call costs 4,000 × 3 / 1,000,000 + 500 × 15 / 1,000,000 =
**0.0195 units**. A day is 39,000 units and 30 days are 1.17 million. _Decides:_
1% of a month is 11,700 units, so limits are worth real work.

**Tokens.** 116 × 4,500 × 60 ≈ **31 million a minute** at the peak. _Decides:_ a
backup provider needs quota of this order, arranged in advance.

**Worst case of one call.** 0.012 for the input, plus 4,000 × 15 / 1,000,000 for
a full-length answer, is **0.072 units**, 3.7 times the average cost. _Decides:_
the gateway may set this much aside, but must give the rest back.

**Records.** At 1 KB a call, usage records are 2 GB a day. At about 4 bytes a
token, a full prompt and answer are 18 KB, or 36 GB a day for all calls.
_Decides:_ keep records long. Prompt text is large and sensitive, so it gets its
own rules. `scripts/experiments/llm-gateway.ts` checks these figures.

## Three solutions

Every design has to solve three problems first.

**One interface, and where it leaks.** The gateway takes one request shape: a
model name, messages, an output limit, and _tools_. A tool is a
[function the model may ask the caller to run](../../ai-engineering/building-with-models/tool-calling.md).
A small _adapter_ per provider translates it. The model name is an alias, such
as `summarize-default`. Configuration maps it to a real model.

Translation works for plain text, and leaks in three places:

- **Tools.** A field can be accepted and ignored. Anthropic's OpenAI-compatible
  interface ignores `strict`, so tool arguments may not match the declared
  shape[^compat].
- **Reasoning.** Some models think before answering and return opaque data for
  the next call. Gemini 3 and 4 reject a function-calling turn that lacks their
  _thought signatures_[^signatures]. As of December 2026, Claude's API drops
  thinking blocks that the receiving model cannot read[^opus].
- **Caching.** Providers charge less for a prompt that starts like an earlier
  one
  ([Prompt Caching](../../ai-engineering/building-with-models/prompt-caching.md)),
  and they differ in how you ask for it. That compatibility interface does not
  support it at all[^compat].

So offer the common shape and a **native pass-through** beside it. There the
caller sends the provider's own format, and the gateway only adds keys, limits,
and records. In the common shape, **reject** a field that an adapter cannot
honor, because a silent drop shows up weeks later as worse answers.

**Reserve, then settle.** Each team has a per-minute token limit, which protects
the shared quota, and a daily money limit. The per-minute one is usually a
[token bucket](../reliability/rate-limiting.md#token-bucket), an allowance that
refills steadily.

Charging when a call ends is the obvious design, and it fails. The search team
has 1.00 unit left today when its nightly job starts a hundred calls together.
Each call sees 1.00 unit, so all of them run. At the average cost they spend
1.95 units, almost twice what was left. So charge twice:

1. **Reserve.** Estimate the input tokens, add the output limit, price both, and
   subtract that from the budget. Use the highest rate that can apply, such as a
   cache write. If the request has no output limit, set one.
2. Call the provider.
3. **Settle.** Read the real usage from the response and give back the
   difference.

With 1.00 unit left, a call takes 0.072 and leaves 0.928. It ends having used
0.0195, so 0.0525 comes back and 0.9805 remains. When the hundred calls arrive
together, 13 holds fit. They leave 0.064, so the fourteenth call is refused
until a running one settles.

_Reasoning tokens_, a model's hidden thinking, are billed as
output[^oai-reasoning]. OpenAI and Anthropic count them inside the output
limit[^oai-chat][^thinking], so the hold covers them.

Reserving has a price. A team with 10 units left can have only 138 calls open,
although 10 units pay for 512 average calls. A lower output limit narrows the
gap. When a request sets no limit, LiteLLM, an open-source gateway, holds 16,384
output tokens, or the model's maximum if that is lower. At 16,384, the hold here
is 13 times the average cost. LiteLLM also says its hold does not make a budget
a hard ceiling[^hold]. Providers count their own limits differently. As of
December 2026, a high output limit does not count against Anthropic's per-minute
output limit[^limits]. OpenAI warns that one can cause rate limit
errors[^oai-limits].

**One quota for everybody.** A provider limits the whole company account. A cap
on one Anthropic workspace, a part of the account, adds no quota[^limits]. So
also keep one bucket per provider and model, reserved in the same step as the
team's, with a share for urgent work. A `429`, "too many requests", from a
provider means wait or use the backup.

**Streaming and fallback.** A streamed answer is one HTTP response that arrives
in pieces over many seconds. The gateway forwards each piece at once, so the
user can start reading, and watches for the usage counts. Three traps follow:

- **The status goes first.** A stream can return `200 OK`, meaning success, and
  then carry an error event[^anthropic-errors].
- **The usage can be lost.** OpenAI's final usage piece may not arrive if the
  stream is interrupted[^oai-chat]. Estimate from the text forwarded, and mark
  the record as an estimate. Hidden reasoning is not in that text, so for a
  reasoning model charge the whole hold.
- **A closed tab may keep costing.** Closing the provider connection stops
  billing for only some providers, as the hosted gateway OpenRouter
  documents[^openrouter]. Where it works, close it and settle as for lost usage.
  Elsewhere, keep reading to the end and settle from the real usage. LiteLLM
  settles a cancelled request at its input cost[^hold], which can miss billed
  output.

A _fallback_ sends a failed call elsewhere: retry the same provider after a
short random delay, then try the backup. Do either **only while the caller has
received nothing**. If the stream breaks after "You can return the lamp within",
the user has already read those words. A second model cannot reliably finish the
first one's sentence. Anthropic suggests a new request that asks to continue
from the partial text, and says tool calls and thinking cannot be partly
recovered[^anthropic-stream]. That choice belongs to the application, so end the
stream with a clear error.

Switching to another model has two more costs:

- **Different answers.** Prompts are tuned to one model. Fall back only to a
  model that the owning team has
  [tested](../../ai-engineering/evaluation-and-safety/llm-evaluation.md#comparing-two-versions),
  and say in the response which model answered.
- **A cold cache.** Assume cache reads cost 0.1 times the input price and writes
  1.25 times[^anthropic-cache]. A 40,000-token history then costs 0.012 to read
  and 0.15 to write again, 12.5 times as much. Anthropic also leaves cache reads
  out of its input limit[^limits], so a backup can need far more quota.

A [circuit breaker](../reliability/circuit-breaker.md) stops calls to a provider
that keeps failing, and tries again later. Retry in one layer only. If callers
and gateway each try three times, one call becomes
[nine](../reliability/timeouts-and-retries.md#retry-amplification).

### Solution 1 — A shared library with a config service

Put the common code in a **library** that each application includes. A **config
service** hands every copy the alias table, limits, and provider keys. It reads
the keys from a
[_secrets manager_](../security/secrets-management.md#storing-and-delivering), a
store built for secrets.

**One call:**

1. The application calls the library with an alias.
2. The library reserves from its own share of the team's budget. It needs a
   share because a team's running copies cannot see each other.
3. It translates the request and calls the provider directly.
4. It settles, and puts a usage record on a
   [queue](../core-concepts/message-queues.md), a buffer that another program
   reads later.
5. Every 10 s, often enough to keep unseen spend small, it reports its spend to
   the config service, which answers with a fresh share.

```mermaid
flowchart TD
    accTitle: A shared library with a config service
    accDescr: Each application holds the library, which gets keys and limits from a config service, calls providers directly, and sends usage records to a queue.
    C[Config service] -->|keys, limits, shares| L[Library inside<br/>each application]
    L -->|spend every 10 s| C
    L -->|model call| P[Providers]
    L -->|usage record| Q[[Queue]]
```

_Figure: No model call passes through a server of yours, but every application
holds the provider keys._

- **Good at:** adding no network step and no central point of failure. If the
  config service stops, each copy keeps its last settings. It needs a cap on how
  often it may renew its own share, or the limit stops holding.
- **Costs:** a library per programming language, and a fix lands only when all
  40 teams upgrade. Spend between reports is unseen, about 23 units per 10 s at
  the company's peak.
- **Breaks when:** keys must stay out of applications. Any process with the
  library can use the key with no limit and no record. A poisoned release also
  reaches everyone. In March 2026, two LiteLLM releases on PyPI, Python's
  package index, carried code built to steal credentials, LiteLLM
  reported[^incident].

### Solution 2 — A stateless proxy with a shared counter store

In Solution 1, every application could read the provider keys. To take them
away, make the gateway a server of its own, a _proxy_, which receives each
request and forwards it. It is _stateless_: no instance keeps anything another
would need. So a
[load balancer](../core-concepts/networking-essentials.md#load-balancers-layer-4-and-layer-7),
which spreads requests over identical servers, can send any request to any
instance. Three things sit beside it:

- A **counter store** such as [Redis](../core-technologies/redis.md), a fast
  in-memory database, holds every budget, so all instances see one number.
- A **config store** holds aliases, limits, and team keys. Instances keep a
  copy.
- A **usage queue** feeds a ledger, the database of record for cost.

Each team gets a _gateway key_ that names it and works only at the gateway.
Provider keys never leave. Where a provider allows it, give each team its own
project and key behind the gateway. Then spend is visible per team, and teams do
not
[share a prompt cache](../../ai-engineering/building-with-models/prompt-caching.md#who-shares-a-cache).

**One call:**

1. The application sends the request with its gateway key.
2. An instance checks the key and finds the real model behind the alias.
3. It reserves in the counter store as one
   [atomic operation](../concurrency-and-transactions/atomic-operations.md): it
   checks what is left and subtracts, with no other request in between.
   Otherwise two instances could both see 0.10 units and both take 0.072. The
   _hold_, the amount set aside, is saved under the request ID and attempt
   number with an expiry time.
4. It adds the provider key, calls the provider, and streams the pieces back.
5. It settles the hold to the real cost and queues a usage record.

```mermaid
sequenceDiagram
    accTitle: One call through the stateless proxy
    accDescr: The proxy reserves cost in the counter store, calls the provider, streams the answer back, settles the difference and queues a usage record.
    participant A as Application
    participant G as Gateway
    participant S as Counter store
    participant P as Provider
    participant Q as Usage queue
    A->>G: request, team key
    G->>S: reserve 0.072
    S-->>G: allowed
    G->>P: request, provider key
    P-->>G: pieces and usage
    G-->>A: pieces
    G->>S: settle at 0.0195
    G-)Q: usage record
```

_Figure: The store is asked before the answer and after it. The caller waits
only for the first._

Look at the gap between the two messages to the store. For about 11 seconds, the
budget is short by 0.072, although this average call will cost 0.0195. Every
other instance sees the smaller number, which is what keeps the calls from
overrunning together. The gap is also the risk, because an instance that dies
inside it never sends the second message.

A team out of budget gets status `429`, and the provider is never called. A
retry or a fallback takes a new hold.

A long call renews its hold. A dead instance cannot, so its holds expire. The
provider may have billed those calls, so a background job charges each expired
hold in full, as an estimate. One of six instances has about 212 calls open at
peak, so this overcharges by at most about 15 units. The provider's invoice
corrects it.

- **Good at:** one place for keys, limits, and records, and one deployment to
  fix a bug. The store sees 2 × 116 = 232 operations a second, which is light.
- **Costs:** a service on the path of every call, with someone on call for it.
- **Breaks when:** callers are far away but a provider is near them. The detour
  can add
  [150 ms a round trip](../core-concepts/numbers-to-know.md#the-latency-ladder),
  three times the delay budget. It also breaks when prompts may not leave their
  country, since all pass through one region.

**How many instances, and how slow?** For short requests, LiteLLM advises about
100 a second per four-worker instance, and saw delay climb sharply above
that[^bench]. The peak of 116 needs two. Run six across three _availability
zones_, separate data centers in one region, so that losing a zone leaves four.
At 100 requests a second, version 1.110.0 added at most 47 ms to 99 of 100
non-streamed requests in a November 2026 test[^bench]. That is barely inside 50
ms, but six instances each carry about 19. The test used a fake model and short
prompts, so measure yours.

### Solution 3 — Data planes near callers, leased budgets

Split the gateway in two. The **data plane** carries calls, and one runs in each
region near the callers. The **control plane** decides settings and budgets, and
runs once
([control plane and data plane](../core-technologies/api-gateway.md#control-plane-and-data-plane)).

A central counter would now cost a long round trip on every call. So the control
plane **leases** budget: an instance gets a slice that it may spend alone until
a set time.

**One call:**

1. An instance holds a slice of team A's budget, say 1 unit for 60 s, which the
   control plane already subtracted from the ledger. A short lease lets a block
   take effect within about a minute.
2. A nearby application calls that instance.
3. The instance reserves against its slice in memory, with no network call.
4. It calls the provider, streams the answer, settles, and queues the record.
5. When the slice runs low or expires, it reports the spend, returns the rest,
   and asks again.

```mermaid
flowchart TD
    accTitle: Regional data planes with leased budgets
    accDescr: A central control plane sends configuration and budget leases to a gateway in each region, which serves local callers and reports usage back.
    C[Control plane<br/>budget ledger]
    C -->|config, leases| E[Gateway, Europe]
    C -->|config, leases| U[Gateway, US]
    E -->|usage| C
    U -->|usage| C
    A[Callers in Europe] --> E
    B[Callers in US] --> U
    E --> P[Providers]
    U --> P
```

_Figure: Calls stay in their region. Only configuration, leases, and usage cross
to the center._

Slices are subtracted when granted, so together they cannot exceed the budget. A
lease that ends with no report counts as spent, and the provider's quota is
leased the same way. The cost is **stranded money**. With 12 instances and
slices of 1 unit, up to 12 units of a team's budget can sit unused. That is 24%
of a 50-unit day. So shrink the slice to the smaller of 1 unit and what remains
÷ 24, twice the instance count. With 12 units left, a slice is at most 0.5, and
all 12 slices together hold at most 6. In general, the slices hold at most about
half of what is left.

If the control plane fails, each data plane serves with its last settings, a
property AWS (Amazon Web Services) calls
[_static stability_](../distributed-coordination/service-discovery.md#when-the-registry-fails)[^static].
Leases are what runs out, so each instance needs a rule for that moment.

- **Good at:** short paths for far callers, and other regions keep working when
  one is lost. Prompts can stay in their region, if the provider processes them
  there.
- **Costs:** a lease protocol and several deployments. A blocked team keeps
  spending until its leases end.
- **Breaks when:** instances are many and budgets small. With 1.2 units left, a
  slice is 0.05, which is less than the 0.072 that one call must reserve. So
  calls are refused while money remains.

## Comparison

| Requirement              | 1. Library                 | 2. Stateless proxy       | 3. Regional planes               |
| ------------------------ | -------------------------- | ------------------------ | -------------------------------- |
| Keys out of applications | No                         | Yes                      | Yes                              |
| Budget overshoot         | Unreported spend           | Estimates, store outages | Estimates, and stranded money    |
| Added delay, one region  | None                       | Under 50 ms              | Under 50 ms                      |
| Added delay, far callers | None                       | A long round trip        | Small                            |
| Blocking a team          | At the next report         | At once                  | When leases end                  |
| Fixing a bug             | 40 teams upgrade           | One deployment           | One rollout per region           |
| Center fails             | Calls continue             | Calls stop unless spread | Calls continue while leases last |
| Parts to run             | Config service and records | Proxy, stores, queue     | The same per region, plus leases |

## Recommendation

**Pick Solution 2.** Two requirements decide it. Keys must stay out of
application code, which rules out the library. Callers are in one region, so a
central counter is a millisecond away, and leases would solve a problem you do
not have.

**Choose differently when:**

- **A few teams that trust each other** call one or two providers. Use a library
  and the providers' own limits, and add a proxy later.
- **Callers span continents, or prompts must stay in a region.** Use Solution 3.
  Start with Solution 2 in each region with a fixed share of each budget, and
  add leases when fixed shares waste too much.

### Records, logs, and caching

**Usage records.** Write one per **attempt**, because a call with a retry and a
fallback may be billed three times. Each holds the request ID and attempt, team
and feature, provider and model, and status and timings. It holds fresh input,
cache reads, cache writes, output and reasoning tokens, then the price table
version, cost, and whether usage was estimated. Keep tokens as well as money, so
that cost can be recomputed when a price was wrong. The queue keeps a slow
ledger from slowing calls. It may deliver a record twice, so the ledger keys on
request ID and attempt. Keeping 13 months, to compare a month with the same one
last year, is about 790 GB.

**Prompt logs.** Store **no prompt text by default**. When a team turns it on,
mask names and card numbers, encrypt, keep a sample, limit who reads, and delete
on a schedule. Masking misses things, which is why the other controls exist
([private data in prompts](../../ai-engineering/evaluation-and-safety/llm-observability.md#private-data-in-prompts)).
Keep request bodies out of error logs and traces too. Thirty days of everything
would be 1.1 TB, and a 1% sample 11 GB.

**Caching.** A provider's cache hit needs an identical start of the
prompt[^anthropic-cache], so the gateway must not add timestamps to it or
reorder tools. A cache of **whole answers** skips the call. Offer it only for
identical requests, only where a team asks, and never across teams, because an
answer can hold private data. Matching merely similar questions can return a
[wrong answer](../../ai-engineering/building-with-models/prompt-caching.md#caching-whole-answers).

## Failure modes

- **The gateway is down.** Every AI feature stops. Run several instances in
  several zones, release changes to a few first, and let open streams finish
  before stopping an instance. A spare provider key in applications would undo
  the first requirement.
- **The counter store is down.** Refusing all calls, _failing closed_, stops
  every AI feature. Allowing them, _failing open_, risks about 1,350 units in
  ten minutes at peak, 0.12% of a month. So fail open, limit each instance to a
  sixth of each team's per-minute limit, and alert. Teams that need a hard stop
  fail closed. Afterwards, and after a
  [failover](../core-technologies/redis.md#replication-and-sentinel) that loses
  writes, rebuild the counters from the ledger.
- **A provider is slow.** Open calls pile up. Set
  [timeouts](../reliability/timeouts-and-retries.md#choosing-a-timeout) on the
  first piece and on silence between pieces, and cap open calls per provider. A
  short limit on the whole call would cut healthy long answers.
- **The backup is overloaded too.** All traffic arrives at once. Arrange quota
  beforehand, and
  [drop low-priority work first](../reliability/rate-limiting.md#load-shedding).
- **The gateway is compromised.** It holds every key and sees every prompt, and
  nobody can take back a prompt that has leaked.
  [Pin dependency versions](../security/software-supply-chain.md#pinning-and-updating),
  restrict where it can connect, and alert on provider spend that no record
  explains.

## In an interview

**Open with** these questions: Where do callers run? Must a budget be a hard
stop? Do teams need provider-specific features? May prompts be stored?

**Say it in one breath:** "A stateless proxy holds the provider keys. It
reserves each call's worst-case cost, then settles from real usage. It falls
back only before the first token, and records every attempt."

**Expect these follow-ups:**

- _Is the budget exact?_ No. It depends on the input estimate, the price table,
  and the usage that reaches you. Compare with the invoice.
- _The gateway dies after reserving?_ Charge the expired hold in full.

## Self-check

<details>
<summary>Why does the gateway reserve before a call instead of charging after it?</summary>

Calls that start together would all see the same untouched budget and all run.
Reserving makes each call visible to the next, and the unused part comes back.

</details>

<details>
<summary>A provider fails after half of an answer was streamed. What should the gateway do?</summary>

End the stream with a clear error and record the attempt. The user has read part
of one model's answer, and another call would not continue it reliably. The
application decides whether to start again.

</details>

## Related

- [Rate Limiting](../reliability/rate-limiting.md) — the algorithms behind the
  limits, and counting across servers.
- [Prompt Caching](../../ai-engineering/building-with-models/prompt-caching.md)
  — why a switch of model is expensive.
- [LLM Observability](../../ai-engineering/evaluation-and-safety/llm-observability.md)
  — what to record for a call, and how to guard it.
- [Design a Rate Limiter](./rate-limiter.md) — how many gateway instances share
  one limit.

## Sources

[^compat]:
    Anthropic. "OpenAI SDK compatibility." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk>

[^signatures]:
    Google. "Thought signatures." Gemini API documentation, generateContent
    version. Accessed December 2026.
    <https://aistudio.google.com/docs/thought-signatures?generate-content=true>

[^opus]:
    Anthropic. "Claude Opus 5.6 migration guide." Claude API documentation.
    Accessed December 2026.
    <https://platform.claude.com/docs/en/models/opus-5-6/migration-guide>

[^limits]:
    Anthropic. "Rate limits." Claude API documentation. Accessed December 2026.
    <https://platform.claude.com/docs/en/api/rate-limits>

[^oai-limits]:
    OpenAI. "Rate limits." OpenAI API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/rate-limits>

[^hold]:
    LiteLLM. "Budget reservation." LiteLLM documentation, 2026.
    <https://docs.litellm.ai/docs/proxy/budget_reservation>

[^anthropic-errors]:
    Anthropic. "Claude API errors." Claude API documentation. Accessed
    December 2026. <https://platform.claude.com/docs/en/api/errors>

[^anthropic-stream]:
    Anthropic. "Streaming messages." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/streaming>

[^thinking]:
    Anthropic. "Thinking." Claude API documentation. Accessed December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/thinking>

[^oai-reasoning]:
    OpenAI. "Reasoning models." OpenAI API documentation. Accessed
    December 2026. <https://developers.openai.com/api/docs/guides/reasoning>

[^oai-chat]:
    OpenAI. "Create chat completion." OpenAI API reference. Accessed
    December 2026.
    <https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create>

[^openrouter]:
    OpenRouter. "API Streaming." OpenRouter documentation. Accessed
    December 2026. <https://openrouter.ai/docs/api_reference/streaming>

[^anthropic-cache]:
    Anthropic. "Prompt caching." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/prompt-caching>

[^incident]:
    LiteLLM. "Security Update: Suspected Supply Chain Incident." LiteLLM
    blog, 2026. <https://docs.litellm.ai/blog/security-update-march-2026>

[^bench]:
    LiteLLM. "Benchmarks." LiteLLM documentation, 2026.
    <https://docs.litellm.ai/docs/benchmarks>

[^static]:
    Weiss, Becky and Mike Furr. "Static stability using Availability Zones."
    Amazon Builders' Library, 2019.
    <https://builder.aws.com/content/3K9SiqiJ369TGkkGzqPM95BuYWI/static-stability-using-availability-zones>
