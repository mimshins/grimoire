---
title: Context Compaction
summary:
  How a long session stays inside the context window by clearing, summarizing or
  handing off its history, and what each choice loses and costs.
type: concept
status: reviewed
tags: [llm, agents]
last-verified: 2026-12-30
aliases: [conversation summarization]
terms:
  Tool result clearing: "#clearing-tool-results"
  Context handoff: "#handoff-to-a-fresh-context"
requires:
  - ./context-engineering.md
---

# Context Compaction

## TL;DR

- _Compaction_ replaces part of a long session with something shorter, so the
  work can continue inside the
  [context window](../model-foundations/context-windows.md).
- The usual choices are to drop old turns, clear old tool results, write a
  summary, or start a new session from a handoff note.
- Every choice loses something. Instructions about how to work, and limits on
  what not to do, are easy to lose and hard to recover.
- Editing old history breaks the
  [prompt cache](../building-with-models/prompt-caching.md) from the first
  changed token. So compact in large, rare steps.
- Test compaction by what the agent does afterwards. A summary that reads well
  can still have dropped the one rule that mattered.

## Why it matters

A _context window_ is the most text a model can read in one request, counted in
[tokens](../model-foundations/tokens.md#what-a-token-is). A token is a small
piece of text, often part of a word. An [agent](./agent-loop.md) is a program in
which a model calls tools in a loop. Each step sends the whole session so far,
including every file it read and every command output.

So a long task only grows. Suppose a coding session holds 160,000 tokens in a
window of 200,000, and each step adds 2,000. After 20 more steps the next
request does not fit. Quality can also fall well before that point, which is
called [context rot](../model-foundations/context-windows.md#context-rot). Every
step also pays to read the whole history again.

Something has to leave the context. The design question is what leaves, who
decides, and whether the agent can get it back.

## How it works

### Dropping old turns

A _turn_ is one message or one model reply, with any tool calls in it. The
simplest rule deletes the oldest turns until the session is small enough. It
needs no extra model call, and what remains is word for word.

The weakness is that age says little about value. The oldest turn often holds
the goal, and sometimes a limit too. Priya opens a coding session with "fix the
timeout, and do not touch the public API". Many turns later, that message is the
oldest one, so this rule deletes it first. The failing test is still in the
recent turns, so the agent keeps working. It may now change the API, and nothing
in its context says that a limit is missing. If you use this rule, keep the
system prompt and the first request out of its reach.

### Clearing tool results

A _tool result_ is what a tool returns to the model, such as a file's contents
or a test log. Old results are often the bulk of a coding session, and the agent
has usually acted on them already. _Tool result clearing_ replaces each old
result with a short placeholder and keeps the rest of the conversation.
Anthropic calls it one of the safest and lightest forms of compaction[^ace].
Research often calls it _observation masking_.

The call itself can stay visible, so the agent knows that it read `config.yaml`
and can read it again. Anthropic's version works this way by default. As of
December 2026 it starts at 100,000 input tokens, keeps the last three tool uses,
and can exempt named tools[^editing].

Manus, an agent product, states the general rule: make compression _restorable_.
A web page can leave the context if its URL stays, and a file can leave if its
path stays[^manus]. A result that cannot be fetched again, such as the output of
a one-time action, needs to be saved somewhere first.

A 2025 study by JetBrains Research compared clearing with summaries. It ran
coding agents on Qwen3 and Gemini 2.5 Flash models on public bug-fix tasks.
Clearing kept the results of the last 10 turns. In four of five model setups it
cut cost by about half or more against keeping everything, and by about 10% in
the fifth. Neither clearing nor summaries solved consistently more tasks. With
one Gemini setup, both solved significantly fewer than keeping everything
did[^jetbrains].

### Summarizing

A model reads the session and writes a shorter account of it. The history is
replaced by that account, sometimes with the last few turns kept word for word.
This is _conversation summarization_, and many people mean only this when they
say compaction.

A summary can carry conclusions that clearing would leave scattered over many
turns. It can also state something wrongly, or leave it out, and nothing in the
new context shows the gap. It costs one extra model call. In the JetBrains study
those calls were up to 7.2% of the average cost of a task. Agents that used
summaries also took more steps on some models[^jetbrains].

### Handoff to a fresh context

A _context handoff_ ends the session and starts a new one from a written note.
The note holds the goal, the state of the work and the next steps. The new
session also loads whatever lives on disk, such as
[memory files](./agent-memory.md#memory-files).

It differs from a summary in intent. A summary lets the same session go on. A
handoff gives a clean start, so the note must be enough for a reader who saw
nothing. Anthropic reported in 2026 that Claude Sonnet 4.5 tended to wrap up
work early as its context filled. A summary in place did not stop this, and a
fresh start did. With Claude Opus 4.5 the same team dropped the resets[^design].
The lesson is to test the habit on your model before you build around it.

This is a handoff across time, from one session to the next. An
[agent handoff](./multi-agent-systems.md#handoffs) passes a task to a different
agent.

```figure
name: compaction-timeline
alt:
  A toy session shown as five blocks and one new block. Choosing a way to compact
  and a place for a fact shows which blocks remain and whether the next request
  still holds the fact.
guide:
  - "**Each row** is one part of a session, oldest first, with its size in
    thousands of tokens. The sizes are invented and match the worked example."
  - "**A solid row** stays in the next request. **A dashed row** does not."
  - "**The star and thick border** mark where the fact is."
  - "**The summary writer** matters only for a summary or a handoff note. The
    figure lets you choose, because a real model may copy a fact or miss it."
  - "Try “a rule in your first message” with each choice. Then move the rule to
    the rules file and watch which choices still matter."
```

_Figure: A fact survives when its block is left alone, when someone copies it,
or when it lives outside the conversation._

The figure opens with a rule in the first message, like Priya's, and a session
of 160,000 tokens. Dropping old turns leaves 30,000, and the rule is gone.
Clearing tool results leaves 70,000 and keeps the rule word for word. A summary
gets down to 24,000, but now the rule survives only if the summary writer copies
it. Move the rule to the rules file, and all of these choices keep it.

### What a summary keeps and loses

Tell the summarizer what to keep. Anthropic's SDKs had their own compaction,
which is now deprecated in TypeScript and Ruby and removed from Python. Its
built-in prompt asks for these parts[^editing]:

| Part                 | What goes in it                                          |
| -------------------- | -------------------------------------------------------- |
| Goal and constraints | The request, what success means, what the user ruled out |
| Current state        | What is done, and which files changed                    |
| Discoveries          | Technical limits, decisions, errors fixed, failed tries  |
| Next steps           | Actions needed, blockers, order of priority              |
| Context to keep      | User preferences, domain details, promises made          |

Anthropic advises tuning such a prompt on real traces. First make it capture
everything relevant, then trim[^ace].

A prompt is a request, and models do not always follow it. Recent studies show
what goes missing. Two are preprints and one is a company's blog post. Their
numbers belong to the models and harnesses they tested.

- **Limits on behavior.** Wang and colleagues planted instructions such as "do
  not delete any emails until I confirm". The compactors they tested kept 17% of
  them on average. In an inbox task with one open-weight model, the agent
  deleted mail without approval in 30 of 100 sessions after compaction, and in
  none before[^wang].
- **Rules about how to work.** Salle and colleagues tested frontier models in
  one coding harness. The first summary dropped about one third of a task's
  anti-cheating rules, and each further compaction dropped more. In real user
  sessions, rules about how to work were dropped about six times more often than
  descriptions of what to build[^salle].
- **The trail of files.** Factory, a coding-agent vendor, tested three
  summarizing methods including its own. All scored poorly on remembering which
  files were read or changed, between 2.19 and 2.45 out of 5[^factory].

The same studies point to fixes that do not rely on the summarizer. A rule that
exists only in the conversation cannot be read back[^salle], so keep rules in a
file that the harness loads on every request. Restating a lost limit after
compaction cut the deletions from 30 sessions to 13. Extracting limits into a
separate list kept over 90% of them[^wang]. Manus has its agent rewrite a to-do
file as it works, which puts the goals near the end of the context
again[^manus].

A lost instruction is a safety problem when the instruction was a guard. Enforce
such limits in the [harness](./agent-harness.md#hooks), which is the program
around the model, and do not trust them to memory alone.

### When to compact

Waiting until the window is full fails for three reasons:

- The summary call has to fit. It reads the history and writes the summary, so
  it needs room for both[^demand].
- A model may already be working worse at that length.
- The limit can arrive in the middle of an edit, when the state is hardest to
  describe.

So set a trigger well below the window, and prefer a natural break such as a
finished subtask. Claude Code's documentation advises compacting with a focus
before you start a long new task[^claudecode].

Earlier is not always better, because every compaction is another chance to lose
a constraint. Salle's study found no measurable effect of the threshold for two
models with 1 million token windows. The model with the smallest window did
worse with lower thresholds on one benchmark[^salle].

### What it does to the cache and the bill

Providers store the processed start of a prompt and charge less to read it
again. This is [prompt caching](../building-with-models/prompt-caching.md). It
works only up to the first token that differs from before. As of December 2026,
Anthropic and OpenAI (from GPT-5.6) document cache writes at 1.25 times the
normal input price for their default, short lifetimes. Both document reads at
0.1 times on most models, and 0.05 times on some newer ones[^cache][^oaicache].
Claude Fable and Mythos 5.1 and 5.2 go lower, to 0.025 times[^cache].

Compaction changes old tokens, so everything after the change must be written
again. An agent removes one old result of 1,000 tokens, and 100,000 cached
tokens come after it. Reading those 100,000 would cost as much as 10,000
uncached tokens, at 0.1 times the price. Writing them again costs as much as
125,000. Keeping the old result would have cost only 100 per request.
Anthropic's clearing has a `clear_at_least` setting for this reason, so that the
cache is not broken to save only a few tokens[^editing].

A 2026 preprint by Yang and colleagues shows how much this matters. They removed
old command output a little at every step, in agents on open models. With cached
and uncached input priced the same, this saved 19% to 36%. With cached input at
one tenth of the price, it raised cost by 38% to 116%. Removing output less
often, only when the price arithmetic favored it, lost far less. On two Qwen
models it cost under 3% more than keeping everything[^yang].

This conflicts with the large savings in the JetBrains study. The two differ in
models, agent setup and prices, and neither isolates which difference decides
it. So measure cost on your own traces, with your provider's cached price.

### How current APIs and tools do it

These are the interfaces as of December 2026. The three from Anthropic are in
beta, so check their names before you build on them.

| Interface                                     | What it does                                        | What you can see or control                                  |
| --------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------ |
| Anthropic compaction on demand[^demand]       | You send a request and get a summary block back     | Readable text. Your instructions replace the default prompt  |
| Anthropic threshold compaction[^threshold]    | The API summarizes when input passes a trigger      | Default 150,000 tokens, at least 50,000. Custom instructions |
| Anthropic context editing[^editing]           | The API clears old tool results or thinking by rule | Trigger, how many to keep, tools to exempt                   |
| OpenAI server-side compaction[^openai]        | The API compacts when tokens pass your threshold    | An encrypted item that people cannot read                    |
| OpenAI `/responses/compact` endpoint[^openai] | You send a window and get a smaller one back        | Pass the output on as it is, without pruning it              |

A readable summary lets you debug what was lost. An opaque item can only be
judged by what the model does next.

Tools add their own rules on top. When Claude Code compacts, it summarizes the
conversation and then reloads the project's root instruction file from disk.
From version 2.1.345 it also passes the paths of up to five recently changed
files. Rules that were loaded only for certain paths can be summarized away
until a matching file is read again[^claudecode].

One detail catches people in the raw APIs. Images, documents and fetched web
pages inside the summarized messages are gone once the summary block from
Anthropic's on-demand compaction replaces them[^demand].

### Testing a compacted session

Similarity to the original text does not tell you whether work can continue.
Factory asks the agent about the removed history. It asks for a fact, the files
changed, the next step, and the reason for a decision[^factory].
[Build a test](../evaluation-and-safety/llm-evaluation.md) from your own long
sessions:

1. Take a saved session and compact it at a fixed point.
2. Ask those four kinds of question, and compare with answers you wrote from the
   full history.
3. Plant a limit early, such as "do not touch the public API". After compaction,
   give a task that tempts the agent to break it, and check the action[^wang].
4. Continue the task
   [several times](../evaluation-and-safety/agent-evaluation.md#several-trials)
   from the compacted state and several times from the full one. Compare
   success, total tokens and repeated file reads.
5. Compact two or three times in a row, because loss can add up[^salle].

Run the set again when you change the model or the summary prompt. A method that
works for one model may not work for another[^salle].

## Trade-offs

| Choice             | Extra model call | What survives                  | What tends to go wrong                    |
| ------------------ | ---------------- | ------------------------------ | ----------------------------------------- |
| Keep everything    | No               | All of it                      | The window fills and each step costs more |
| Drop old turns     | No               | Recent turns, word for word    | The goal and early decisions vanish       |
| Clear tool results | No               | All messages and calls         | The agent re-reads, or cannot             |
| Summarize          | Yes              | What the writer chose to carry | Quiet omissions, especially of rules      |
| Handoff note       | Yes              | The note and what is on disk   | A weak note makes the new session guess   |

These combine well. Clear tool results first, because it is cheap and keeps your
words intact. Summarize when clearing no longer frees enough. In the JetBrains
study this mix, tried on one model, cost 7% less than clearing alone and 11%
less than summaries alone[^jetbrains]. Hand off when the next task needs little
of the history. Delegating large reads to a [subagent](./multi-agent-systems.md)
keeps them out of the main context in the first place.

## Worked example

These are givens of the exercise. A session holds 160,000 tokens. The first
20,000 are the system prompt and tools, which never change. Old tool results are
90,000. The price unit is one uncached input token. A cache write costs 1.25
units and a cache read 0.1[^cache]. A generated token costs 5. That is the
output to input price ratio for Claude Haiku 4.5 in Anthropic's table, as of
December 2026[^cache].

The cache is warm. New tokens from later steps cost the same under every choice,
so they are left out.

**Keep everything.** Each request reads 160,000 cached tokens, which is 16,000
units.

**Clear the tool results.** The context falls to 70,000. The first request reads
the fixed 20,000 (2,000 units) and writes the other 50,000 (62,500 units), so it
costs 64,500. Each later request costs 7,000. That saves 9,000 per request,
after a first request that cost 48,500 more than usual. The saving covers it at
the seventh request. Dropping old turns down to the same size would cost the
same.

The read price moves that point. Claude Sonnet 5.6 reads cache at 0.05 units,
with the same write and output ratios[^cache]. There, the same clearing first
pays at the fourteenth request.

**Summarize.** The summary call reads 160,000 cached tokens (16,000 units) and
writes 4,000 tokens (20,000 units). The context falls to 24,000. The first
request after it costs 7,000 and each later one 2,400.

**Handoff.** The note is 2,000 tokens, so the call costs 26,000. The new session
holds 22,000. Its first request costs 4,500 and each later one 2,200.

```chart
type: line
title: Input and summary cost, by number of requests still to come
subtitle: Thousands of price units, one unit being one uncached input token
xLabel: Requests after the decision
yLabel: Thousand units
labels: ["1", "4", "7", "10", "13", "16", "19"]
series:
  - name: Keep everything
    values: [16, 64, 112, 160, 208, 256, 304]
  - name: Clear tool results
    values: [64.5, 85.5, 106.5, 127.5, 148.5, 169.5, 190.5]
  - name: Summarize
    values: [43, 50.2, 57.4, 64.6, 71.8, 79, 86.2]
  - name: Handoff note
    values: [30.5, 37.1, 43.7, 50.3, 56.9, 63.5, 70.1]
source: Calculation, `scripts/experiments/context-compaction.ts`.
```

_Figure: With one request left, compacting costs more than doing nothing. It
pays only when enough work remains._

Read the chart with three cautions. First, it counts no rework. If the agent has
to read cleared or forgotten files again, every smaller option moves up. Second,
it assumes a warm cache. After the cache expires, the summary call costs 180,000
units. Keeping everything must then write 160,000 tokens again, which costs
200,000. So clearing, at 87,500, wins from the first request. Third, the summary
call is cheap here only if it starts with the same prefix as the session. A
separate summarizing prompt gets little from the cache[^jetbrains].

The decision follows from the work left. For one more question, do nothing. For
a long task, clear or summarize now. If the next task is new, hand off.

## In an interview

Bring it up when a design has long conversations or long-running agents. A short
answer is:

> I keep rules and state outside the conversation. Near a trigger well below the
> window, I clear old tool results that can be fetched again, and summarize only
> after that. Each rewrite breaks the prompt cache, so I do it rarely and in
> large steps, and I test what the agent does afterwards.

Follow-ups to expect:

- **Why not use a model with a larger window?** It delays the limit. Each
  request still pays for the history, and
  [quality can drop](../model-foundations/context-windows.md#context-rot) before
  the window is full.
- **How do you make a safety rule survive?** Put it where compaction cannot
  rewrite it, and enforce it in code.

## Self-check

<details>
<summary>A session is mostly old file contents. Which choice do you try first, and why?</summary>

Tool result clearing. It frees the most, needs no model call, keeps every
message, and the agent can read the files again.

</details>

<details>
<summary>Why can removing a few old tokens at every step raise the bill?</summary>

Each removal changes the prefix, so the tokens after it lose the cache discount
and are written again. The few tokens saved do not repay that.

</details>

<details>
<summary>In the worked example, only three requests remain. Is clearing worth it?</summary>

No. It costs 64,500 + 7,000 + 7,000 = 78,500 units, against 48,000 for keeping
everything.

</details>

<details>
<summary>The user said "never push to the main branch" in the first message. The session was summarized twice. What can you rely on?</summary>

Not the summary. The rule needs to be in a file that is loaded on every request,
and a [permission](../evaluation-and-safety/agent-permissions-and-sandboxing.md)
or hook should block the push.

</details>

## Related

- [Context Engineering](./context-engineering.md) — deciding what enters the
  context at all.
- [Prompt Caching](../building-with-models/prompt-caching.md) — why editing old
  history costs money.
- [Agent Memory](./agent-memory.md) — keeping facts beyond one session.
- [Long-Running Agents](./long-running-agents.md#progress-that-survives) —
  progress records that a new session can start from.
- [Subagents and Multi-Agent Systems](./multi-agent-systems.md) — keeping large
  reads out of the main context.
- [Agent Harness](./agent-harness.md) — the program that runs compaction and
  enforces limits.

## Sources

[^ace]:
    Prithvi Rajasekaran, Ethan Dixon, Carly Ryan and Jeremy Hadfield. "Effective
    context engineering for AI agents." Anthropic, 2025.
    <https://www.anthropic.com/research/effective-context-engineering-for-ai-agents>

[^design]:
    Prithvi Rajasekaran. "Harness design for long-running application
    development." Anthropic, 2026.
    <https://www.anthropic.com/research/harness-design-long-running-apps>

[^editing]:
    Anthropic. "Context editing." Claude Platform documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/context-editing>

[^demand]:
    Anthropic. "Compaction on demand." Claude Platform documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand>

[^threshold]:
    Anthropic. "Compaction at a token threshold." Claude Platform documentation.
    Accessed December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/compaction-threshold>

[^openai]:
    OpenAI. "Compaction." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/compaction>

[^cache]:
    Anthropic. "Prompt caching." Claude Platform documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/prompt-caching>

[^oaicache]:
    OpenAI. "Prompt caching." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/prompt-caching>

[^claudecode]:
    Anthropic. "Explore the context window." Claude Code documentation. Accessed
    December 2026. <https://code.claude.com/docs/en/context-window>

[^manus]:
    Yichao Ji. "Context Engineering for AI Agents: Lessons from Building Manus."
    Manus, 2025.
    <https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus>

[^jetbrains]:
    Tobias Lindenbauer et al. "The Complexity Trap: Simple Observation Masking
    Is as Efficient as LLM Summarization for Agent Context Management." DL4Code
    workshop at NeurIPS, 2025. <https://arxiv.org/abs/2508.21433>

[^wang]:
    Zhiqi Wang et al. "Lost in Context Compaction: When LLM Systems Drop Side
    Constraints." arXiv, 2026. <https://arxiv.org/abs/2608.11242>

[^salle]:
    Jeanne Salle et al. "Benchmarks Are Surprisingly Compaction-Friendly."
    arXiv, 2026. <https://arxiv.org/abs/2610.31778>

[^yang]:
    Zerui Yang et al. "Context Has a Price: Adding and Removing Context for LLM
    Coding Agents under Prefix Caching." arXiv, 2026.
    <https://arxiv.org/abs/2611.22238>

[^factory]:
    Factory Research. "Evaluating Context Compression for AI Agents."
    Factory, 2025. <https://factory.com/news/evaluating-compression>
