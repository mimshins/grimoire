---
title: Prompt Caching
summary:
  Reusing a model's finished work on the unchanged start of a prompt, which cuts
  cost and delay only when every byte before the change is the same.
type: concept
status: reviewed
tags: [llm, agents, caching]
last-verified: 2026-12-30
aliases: [prefix caching, context caching]
terms:
  Cache breakpoint: "#where-the-prefix-ends"
  Semantic caching: "#caching-whole-answers"
requires:
  - ../model-foundations/context-windows.md
---

# Prompt Caching

## TL;DR

- A language model computes numbers for every
  [token](../model-foundations/tokens.md#what-a-token-is) it reads. _Prompt
  caching_ keeps them, so a later request with the same start skips that work.
- Only an exact **prefix** can be reused, meaning an unbroken run from the first
  token. So stable content goes first and changing content goes last.
- A write can cost more than normal input and a read costs much less. With a
  1.25× write and a 0.1× read, one reuse already pays.
- A clock in the first line, reordered JSON keys, a changed tool list or a
  switched model can silently turn every request into a miss.
- It reuses work on the input, and the model still writes a new answer. Caching
  whole answers is a different technique with a risk of wrong answers.

## Why it matters

A model keeps no memory between calls. So a chat application or an agent
[sends the whole conversation again on every turn](../model-foundations/context-windows.md#why-every-turn-resends-everything).
An _agent_ here is a program that lets the model call tools
[in a loop](../agents/agent-loop.md), and each tool result is added to the next
prompt.

Take a conversation that starts with 10,000 tokens of instructions and grows by
2,000 tokens per turn. These are invented round numbers. By turn 50 the calls
have carried about 3 million input tokens, and most of them were read before.
The team that builds the agent Manus reports about 100 input tokens for every
output token[^manus]. At that ratio, rereading is where the input money and much
of the waiting time go.

## How it works

While a model reads a prompt, each of its layers computes two lists of numbers
for each token. They are called the _key_ and the _value_. Later tokens look at
them through
[self-attention](../model-foundations/transformers.md#self-attention). The store
that holds them during one request is the
[KV cache](./llm-inference.md#the-kv-cache). Prompt caching keeps that store
after the request ends[^openai]. The cache holds these numbers, not an answer,
and the model still processes the new tokens and writes the output[^openai].

### Why only an exact prefix

After the first layer, a token's keys and values depend on every token before it
too, because each layer mixes earlier information into the next. They never
depend on later tokens, thanks to the
[causal mask](../model-foundations/transformers.md#the-causal-mask), the rule
that stops a token from looking ahead.

Both halves matter. Two prompts with the same first 5,000 tokens get identical
numbers for those tokens, whatever follows. But if token 3 differs, every number
from token 3 onward can differ, even where the later text is the same. Olga and
Pavel ask about the same manual, but each prompt opens with the user's name. The
manual is identical in both, and none of its numbers can be reused. So a prefix
cache cannot reuse a paragraph that moved, and a
[hit](../../system-design/core-concepts/caching.md#hit-miss-and-hit-rate) always
means "the first _n_ tokens".

Serving software finds that _n_ with hashes. The open-source server vLLM cuts
the prompt into blocks of tokens. It gives each full block a hash of its own
tokens and of the previous block's hash[^vllm]. A block can therefore match only
if everything before it matched too. SGLang, another server, keeps the cached
prompts in a _radix tree_, a tree in which prompts share their common start and
then branch. When memory fills, it drops the least recently used leaf first, so
shared starts survive longest[^sglang].

### Where the prefix ends

A _cache breakpoint_ is a position that marks the end of a prefix to save. A
later request looks backward from its own breakpoints for the longest prefix
that was saved[^openai][^anthropic]. There are two ways to place one:

- **Marked.** You add a field to the block where the stable part ends.
- **Automatic.** The provider chooses, often at the end of the latest message.

A breakpoint on a block that changes each time is useless. Suppose you mark the
user's new message, which follows a long fixed system prompt. Each request then
writes a prefix that no later request has. With marked caching at Anthropic,
nothing was saved at the end of the system prompt, so the lookup finds nothing
there either[^anthropic]. Put the breakpoint at the last block that stays the
same.

As of December 2026, three providers differ like
this[^anthropic][^openai][^gemini].

|                | Anthropic (Claude API)                  | OpenAI (GPT-5.6 and later)       | Google (Gemini API)                          |
| -------------- | --------------------------------------- | -------------------------------- | -------------------------------------------- |
| How            | You opt in: one request field, or marks | On by default, marks optional    | On by default since Gemini 2.5               |
| Minimum        | 512 to 4,096 tokens, by model           | 1,024 tokens                     | 2,048 (2.5) or 4,096 (3 and 4) tokens        |
| Lifetime       | 5 minutes, or 1 hour                    | At least 30 minutes, or 12 hours | Best effort, up to 24 hours in memory        |
| Write, × input | 1.25 (5 min), 2 (1 hour)                | 1.25 (30 min), 2.5 (12 hours)    | None now, 1.25 on Gemini 4 from January 2027 |
| Read, × input  | 0.1, and 0.05 or 0.025 on some models   | 0.1, and 0.05 on some models     | 0.05 on Gemini 4, 0.1 or more on older ones  |

Some details change a design:

- Each read at Anthropic restarts the lifetime at no extra cost. A prompt below
  the minimum is processed normally and returns no error, so check the usage
  fields in the response[^anthropic].
- An Anthropic entry becomes usable only after the first response starts. If you
  send ten parallel requests at once, they can all miss[^anthropic].
- Anthropic checks at most 20 content blocks, counting backward from a
  breakpoint, and a run of parallel tool calls or results counts as one. A
  single turn that adds more can leave the earlier entry out of reach, and a
  second breakpoint fixes that[^anthropic].
- Google announced that Gemini 4 writes will cost 1.25× from January 12, 2027,
  with a minimum lifetime of 5 minutes and an opt-out. On Gemini 4, the last
  2,050 tokens or more are always recomputed[^gemini].
- From GPT-6.2, OpenAI puts the top-level `instructions` field after the input
  and never caches it. Put reusable instructions in the first developer
  message[^openai].
- Gemini 3 and 2.5 models also offer an _explicit_ cache, an object you create
  and name in later requests[^gemini].

### Order the prompt from stable to changing

Because reuse stops at the first difference, sort the content by how often it
changes:

1. Tool definitions, the descriptions of the functions the model may
   [call](./tool-calling.md#describing-a-tool).
2. The [system prompt](./prompt-engineering.md#the-system-prompt-and-roles),
   which holds your standing instructions.
3. Large shared material, such as documents and examples.
4. The conversation so far, to which you only append.
5. Whatever is new in this request: the time, request IDs, the question.

The team behind Claude Code, Anthropic's coding agent, reports the same "static
content first, dynamic content last" layout. It also reports breaking it with a
detailed timestamp in the static system prompt and with tools listed in a random
order[^claudecode].

```figure
name: prefix-reuse
alt:
  Six blocks of a prompt in a table. The reader moves or edits a block and sees
  which leading blocks are still read from the cache.
guide:
  - "**The rows** are the next request, in the order the model reads it. The
    underlined name is the selected block."
  - "**read from cache** marks blocks that match an earlier sent prompt from the
    very start."
  - "**first difference** is where the match ends. Every block after it is
    computed again, even if its own text did not change."
  - "**send request** saves this prompt. The next one then has a new clock and a
    new question."
  - "The sizes are invented. This toy has no minimum length and never expires an
    entry."
  - "Try moving the clock down to just above the question, then send. Next, edit
    the tools and watch how much is lost."
```

_Figure: One small changing block near the top costs you everything below it._

The figure opens with the clock on top, and the cache serves 0 of 15,120 tokens.
Move the clock down to just above the question and it still serves 0, because no
prompt with that order was ever sent. Send it once. The next request reads
15,000 tokens from the cache and computes only the clock and the question. Then
compare two edits. A change in the history leaves 11,000 tokens reusable, and a
change in the tools leaves none.

### What silently breaks a cache

A miss raises no error. The request succeeds, the answer looks right, and only
the bill and the delay change. Entries can also be evicted early[^gemini], so
size your [rate limits](../../system-design/reliability/rate-limiting.md) for a
cold cache.

| Cause                 | Why the prefix changes                                                                                        | What to do instead                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Clock or random ID    | A value near the top is new each time[^manus]                                                                 | Put it in the newest message                     |
| Unstable JSON         | Some languages do not keep key order, so equal objects become different text[^manus]                          | Serialize with a fixed order                     |
| Changed tool list     | Tools come first, so adding, removing or reordering one can invalidate everything[^anthropic][^openai]        | Keep the list, and limit which tools may be used |
| Switched model        | Each model has its own cache[^claudecode]                                                                     | Give another model its own conversation          |
| Edited history        | Trimming or [summarizing](../agents/context-compaction.md) old turns changes an early position[^openai]       | Append, and summarize rarely and on purpose      |
| Changed settings      | Thinking or effort settings are written into the prompt on some models[^anthropic][^gemini]                   | Choose them at the start of a session            |
| Side call, new prompt | A summary request with another system prompt and no tools shares no prefix with the conversation[^claudecode] | Reuse the same start and append the instruction  |

The damage depends on how often the cause strikes. A clock near the top misses
on every request. One summary of the history costs a single rewrite, which can
be a fair price for a shorter context.

Limiting tools has a cost in some places. At Anthropic, changing the
`tool_choice` setting keeps the cached tools and system prompt, but not the
cached messages[^anthropic].

So log the cached token count on every response, and alert when its share falls.
The Claude Code team reports treating such a drop as an incident[^claudecode].

### When a write pays for itself

Two requests share a prefix of 10,000 tokens. Without caching, you pay for
20,000 normal input tokens. With a 1.25× write and a 0.1× read, you pay for
12,500 + 1,000 = 13,500. With a 2× write it is 20,000 + 1,000 = 21,000, so one
reuse is not enough.

For the general rule, count cost in units of one normal input price for the
prefix. Let _w_ be the write price and _r_ the read price, both as multiples of
that. One write followed by _n_ reads costs _w_ + _nr_. Without caching, the
same _n_ + 1 requests cost _n_ + 1.

Caching is cheaper when _w_ + _nr_ < 1 + _n_, which rearranges to _n_ > (_w_
− 1) / (1 − _r_). In words, the extra paid for the write must be smaller than
the total saved by the reads.

| Write, _w_ | Read, _r_ | Right side | Reads needed |
| ---------- | --------- | ---------- | ------------ |
| 1.25       | 0.1       | 0.28       | 1            |
| 2          | 0.1       | 1.11       | 2            |
| 2.5        | 0.1       | 1.67       | 2            |

A write with no surcharge, _w_ = 1, never loses money. Traffic is rarely this
tidy, so a second form is useful. If a share _h_ of requests hit and every miss
writes, the average cost is _hr_ + (1 − _h_)_w_. That beats 1 only when _h_ >
(_w_ − 1) / (_w_ − _r_). At _r_ = 0.1 the hit share must be above 22% for a
1.25× write, 53% for a 2× write and 63% for a 2.5× write. These results come
from `scripts/experiments/prompt-caching.ts`, and they ignore storage fees.

### Cost over many turns

In the 50-turn conversation above, each turn reads the previous prompt from the
cache and writes only the new 2,000 tokens. With a 1.25× write and a 0.1× read,
the input cost falls from 3,050 thousand units to 431.5 thousand, about seven
times less. A unit is the price of one normal input token.

```chart
type: line
title: Total input cost of one conversation
subtitle: Thousands of normal-price tokens. Start 10,000, plus 2,000 per turn. Write 1.25×, read 0.1×.
xLabel: Turns completed
labels: ["10", "20", "30", "40", "50"]
series:
  - name: No caching
    values: [210, 620, 1230, 2040, 3050]
  - name: Every turn hits
    values: [55.5, 119.5, 203.5, 307.5, 431.5]
  - name: Every turn rewrites
    values: [262.5, 775, 1537.5, 2550, 3812.5]
source: Arithmetic, `scripts/experiments/prompt-caching.ts`.
```

_Figure: A cache that never hits costs more than no cache, because every turn
pays the write surcharge._

One miss at turn 25 would add 66,700 units, since 58,000 tokens are written
again.

### Who shares a cache

A hit is faster than a miss, so response time reveals whether a prefix was
already there. If a cache is shared between customers, an attacker can send
guesses and time them. A fast reply to a guessed contract text suggests that
somebody else has sent that text. This is a _timing side channel_: information
that leaks through how long something takes.

Providers therefore limit the sharing. As of December 2026, Anthropic never
shares between organizations, and on its own API it also separates _workspaces_,
its subdivisions of an organization[^anthropic]. OpenAI does not share across
organizations[^openai]. Google keeps implicit cache entries inside one
project[^gemini]. On your own vLLM server, a per-request _salt_, a value mixed
into the first block's hash, lets only requests with the same salt match[^vllm].

Research shows why this needed saying:

- Gu and colleagues tested 17 APIs in September and October 2024. They detected
  caching in 8, and sharing across all users in 7 of those. They report that at
  least five providers made changes after disclosure[^gu].
- A study of one API gateway, a service that forwards requests to several
  providers, found hits across its customers in tests from late 2025. By
  default, the gateway used its own provider credentials for every customer.
  Direct access to the three providers showed no cross-account
  sharing[^cacheprobe].
- A December 2026 preprint tested five open-source routers, which pick the
  server for each request. Salts stopped most hit detection. Three routers still
  sent equal text to the same server even when salts differed. An attacker could
  then detect a victim's activity, because the attacker's requests waited behind
  the victim's[^routeleak].

Isolation between organizations does not separate _your_ users from each other.
A [_tenant_](../../system-design/security/multi-tenancy.md#what-a-tenant-is) is
one of your customers. If tenants can send prompts and see timing or cached
token counts, give each a separate salt or cache key. OpenAI says that
per-customer cache keys help prevent this kind of probing[^openai].

## Trade-offs

Caching pays when a long prefix repeats within its lifetime. It gets in the way
of anything that wants to change that prefix.

| Choice                       | You gain                        | You give up                                 |
| ---------------------------- | ------------------------------- | ------------------------------------------- |
| Longer lifetime              | Hits after longer pauses        | A higher write price                        |
| Marked breakpoints           | No writes for throwaway content | Code that must move with the prompt's shape |
| Fixed tool list              | A stable start                  | Tokens for tools this turn does not need    |
| Append-only history          | Reuse of all earlier turns      | A context that keeps growing                |
| Summarizing the history      | A shorter context               | One expensive rewrite of the changed part   |
| Routing each turn to a model | A cheaper model for easy turns  | A cold cache on the model you switch to     |

A cheaper model can cost more for one turn in a long conversation[^claudecode].
It pays at least the normal input price for the whole history, while the current
model would read it at a small fraction. At turn 25 above, that history is
58,000 tokens. The current model reads it for 5,800 units. A model at a fifth of
the price has no entry for it and pays at least 11,600 to read the same text.
Compare both totals before you [route](./model-selection-and-routing.md) inside
a conversation.

A hit also needs the request to reach a machine that holds the entry. OpenAI
notes that entries live on individual machines, and that busy traffic can
overflow to others[^openai].

### Caching whole answers

A different cache stores the model's _answer_ and returns it without calling the
model. It is an ordinary [cache](../../system-design/core-concepts/caching.md)
whose key is the request.

| Kind           | Matches when                       | Saves                | Can it return a wrong answer?               |
| -------------- | ---------------------------------- | -------------------- | ------------------------------------------- |
| Prompt cache   | The first _n_ tokens are identical | Work on those tokens | No, the model still writes the answer       |
| Exact response | The whole request is identical     | The whole call       | Only a stale one                            |
| Semantic cache | The new question is _similar_      | The whole call       | Yes, when similar questions differ in truth |

A _semantic cache_ turns each question into an
[_embedding_](../retrieval/text-embeddings.md), a list of numbers that places
texts with related meanings close together. If a stored question is close
enough, above a chosen threshold, its answer is returned. "Which city is
Canada's capital?" and "What is the capital of Canada?" should match[^vcache].
"How do I enable alerts?" and "How do I disable alerts?" might match too, which
is this entry's own example of the danger.

One fixed threshold gives no guarantee about the error rate. The authors of
vCache, a 2026 research system, learn a threshold per stored question. They
report that it keeps errors under a bound the user chooses[^vcache]. Attackers
are a second problem. A 2026 paper crafted prompts that collide with a victim's
cache key, and reports an 86% hit rate at hijacking responses in its
tests[^cacheattack]. So keep semantic caches away from answers that depend on
the user, on permissions or on actions. Do not share one between tenants.

## Worked example

**The situation.** A team runs a support assistant. Every request starts with
30,000 tokens of tools, instructions and product manual, followed by a 500-token
question. They use marked caching with a breakpoint after the manual. The write
price is 1.25× for 5 minutes or 2× for 1 hour, and a read is 0.1×, as in
Anthropic's standard multipliers[^anthropic]. The traffic is a given of the
exercise. A quiet 8-hour shift has one request every 10 minutes. A busy 8-hour
shift has one per minute.

**Step 1 — Check the layout.** The tools and manual change at each release, so
they go first. The question changes every time, so it goes after the breakpoint
and is billed at 1×.

**Step 2 — Price the quiet shift.** It has 48 requests. Without caching they
cost 48 × 30,500 = 1,464,000 units. With a 5-minute lifetime, every entry
expires before the next request, so each pays 37,500 for the write plus 500.
That is 1,824,000, which is worse than no caching. With 1 hour, one write costs
60,500 and 47 hits cost 3,500 each, for 225,000.

**Step 3 — Price the busy shift.** It has 480 requests, and each arrives before
the entry expires. Without caching the cost is 14,640,000. The 5-minute cache
costs 1,714,500 and the 1-hour cache 1,737,000. Both save about 88%, and the
cheaper write wins by a little.

| Shift | No cache   | 5 minutes | 1 hour    |
| ----- | ---------- | --------- | --------- |
| Quiet | 1,464,000  | 1,824,000 | 225,000   |
| Busy  | 14,640,000 | 1,714,500 | 1,737,000 |

**Step 4 — Decide.** The team uses 1 hour for both shifts. In the busy shift it
costs 1% more than the 5-minute cache. In the quiet shift it costs 85% less than
no caching.

**Step 5 — Check the failure.** A colleague adds "Current time: 14:03:22" at the
top of the instructions. Every request now misses and pays the 1-hour write, so
the busy shift costs 29,040,000 units, almost twice as much as with no caching.
The fix is to put the time after the breakpoint, next to the question. A test
should send two requests, one after the other, and fail if the second reports no
cached tokens.

**Step 6 — Ask about answers.** Many users ask the same things, so someone
proposes a semantic cache. Answers about the manual are candidates. Answers that
depend on a user's plan or orders are excluded, and a new release must
[invalidate](../../system-design/core-concepts/caching.md#expiry-and-invalidation)
the stored ones.

**What this did not solve.** Output still costs the same and takes as long to
write. The result is a lower input bill, with a test that notices when it stops.

## In an interview

Bring it up when a design sends the same long input many times, such as chat
over a document or an agent loop. A short answer is:

> The model can keep the keys and values it computed for a prompt and reuse them
> for a later request with an identical prefix. So I order the prompt from
> stable to changing, append instead of editing, and monitor the cached token
> share.

Follow-ups to expect:

- **Is it always cheaper?** No. A write surcharge needs enough reads before the
  entry expires.
- **What leaks?** Timing, if strangers share a cache. Isolate by tenant, and
  check that routers respect it.

## Self-check

<details>
<summary>Two prompts share a 4,000-token document, but one has a different date above it. How much is reused?</summary>

Only what precedes the date. The document's keys and values depend on the date,
because it comes earlier.

</details>

<details>
<summary>A write costs 2× and a read 0.1×. You reuse a prefix exactly once. Did caching help?</summary>

No. It cost 2.1 units against 2 without caching. The second reuse makes it pay.

</details>

<details>
<summary>An agent removes unused tools on each turn to save tokens. Why can the bill rise?</summary>

Tools sit at the start of the prompt. Changing them invalidates the tools, the
instructions and the history, which are then written again.

</details>

## Related

- [LLM Inference and Serving](./llm-inference.md) — where the KV cache lives and
  what it costs in memory.
- [Tool Calling](./tool-calling.md) — the definitions that sit at the start of
  an agent's prompt.
- [Choosing and Routing Models](./model-selection-and-routing.md) — the savings
  that a model switch has to beat.
- [Caching](../../system-design/core-concepts/caching.md) — hit rate, expiry and
  eviction in general.
- [Context Engineering](../agents/context-engineering.md#ordering-for-the-cache)
  — choosing what goes in the prompt while keeping its start stable.

## Sources

[^anthropic]:
    Anthropic. "Prompt caching." Claude Developer Platform documentation.
    Accessed December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/prompt-caching>

[^openai]:
    OpenAI. "Prompt caching." OpenAI API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/prompt-caching>

[^gemini]:
    Google. "Context caching." Gemini API documentation. Accessed December 2026.
    <https://aistudio.google.com/docs/caching>

[^vllm]:
    vLLM project. "Automatic Prefix Caching." vLLM design documents. Accessed
    December 2026. <https://docs.vllm.ai/en/latest/design/prefix_caching/>

[^sglang]:
    Lianmin Zheng et al. "SGLang: Efficient Execution of Structured Language
    Model Programs." NeurIPS, 2024. <https://arxiv.org/abs/2312.07104>

[^manus]:
    Yichao Ji. "Context Engineering for AI Agents: Lessons from Building Manus."
    Manus, 2025.
    <https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus>

[^claudecode]:
    Thariq Shihipar. "Lessons from building Claude Code: Prompt caching is
    everything." Claude blog, 2026.
    <https://claude.dev/blog/lessons-from-building-claude-code-prompt-caching-is-everything/>

[^gu]:
    Chenchen Gu et al. "Auditing Prompt Caching in Language Model APIs."
    ICML, 2025. <https://arxiv.org/abs/2502.07776>

[^cacheprobe]:
    Ryan Fahey. "CacheProbe: Auditing Prompt Cache Isolation in Gateway APIs."
    SAGAI workshop at IEEE S&P, 2026. <https://arxiv.org/abs/2605.30613>

[^routeleak]:
    Mahdi Alizadeh et al. "Contention Leakage Behind Cache-Aware LLM Routers."
    arXiv, 2026. <https://arxiv.org/abs/2612.23842>

[^vcache]:
    Luis Gaspar Schroeder et al. "vCache: Verified Semantic Prompt Caching."
    ICLR, 2026. <https://arxiv.org/abs/2502.03771>

[^cacheattack]:
    Zhixiang Zhang et al. "From Similarity to Vulnerability: Key Collision
    Attack on LLM Semantic Caching." ICML, 2026.
    <https://arxiv.org/abs/2601.23088>
