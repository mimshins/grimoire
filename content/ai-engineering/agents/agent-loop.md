---
title: The Agent Loop
summary:
  The repeat that turns a model into an agent, with the limits, error feedback
  and saved state that keep it from running away.
type: concept
status: reviewed
tags: [llm, agents]
last-verified: 2026-12-30
aliases: [agentic loop]
terms:
  ReAct: "#reason-act-observe"
  Agent stop condition: "#stopping"
requires:
  - ./agents-and-workflows.md
---

# The Agent Loop

## TL;DR

- An _agent loop_ calls a model, runs the tools the model asked for, appends the
  results to a message list, and repeats.
- A reply with no tool call normally ends the run. Limits on turns, tokens, time
  and money end it when the model does not.
- A failed tool is a result, too. Send the error back so the model can correct
  itself, and watch for the same call returning the same answer.
- Every turn sends the whole history again. So total input grows with the square
  of the turn count, and prompt caching shrinks the cost without changing that
  shape.
- To resume a run you need the messages, the counters and any pending tool
  calls. SDKs keep much of this for you.

## Why it matters

A model call gives you one reply. Ask it to fix a failing test and it cannot run
the test, read the result, and try again. It can only write a request such as
"run the tests", which your program has to carry out. The model's answer to the
result depends on what happened, so you cannot script the steps in advance.

The program that carries out those requests and calls the model again is the
_agent loop_. The model chooses the next step, and the loop decides whether that
step happens. Cost, safety and recovery all live there, which is why an
[agent](./agents-and-workflows.md) that misbehaves is often fixed in the loop
rather than in the model.

## How it works

The model keeps no memory between calls. The loop holds a list of _messages_
(the task, each reply, each tool result) and sends the whole list every
time[^codex]. Some APIs can store the history for you, but earlier input is
still billed on every call[^oastate]. One model reply plus the tools it asked
for is a _turn_. OpenAI's post on Codex uses the word for the whole exchange
that ends in a final answer[^codex].

```mermaid
flowchart TD
  accTitle: The agent loop
  accDescr: The model is called with the message list. A reply without tool calls ends the run. Otherwise every tool runs, every result is appended, and the loop calls the model again unless a limit or an interrupt stops it.
  A[Task in the<br/>message list] --> B[Call the model]
  B --> C{Tool calls?}
  C -- no --> D[Done]
  C -- yes --> E[Run the tools]
  E --> F[Append every<br/>result]
  F --> G{Limit or<br/>interrupt?}
  G -- no --> B
  G -- yes --> H[Stop and<br/>say why]
```

_Figure: Every path back to the model goes through the appended results._

Send the failing test through it. The first reply asks to run the tests, and the
loop appends the failure. The second asks for an edit, and the third runs the
tests again, which now pass. The fourth reply asks for nothing, so the run is
done. Three actions took four model calls, because the model learns that the
tests pass only when the loop calls it again.

The same loop in TypeScript follows. `callModel` stands for one request to your
provider, translated into three fields: the reply message, its tool calls, and
the tokens it used. The request and response shapes belong to
[tool calling](../building-with-models/tool-calling.md).

```ts
type Call = { id: string; name: string; args: unknown };
type Message = {
  role: "user" | "assistant" | "tool";
  content: string;
  callId?: string;
  isError?: boolean;
};
type Reply = { message: Message; calls: Call[]; tokens: number };
type Tools = Record<string, (args: unknown) => Promise<string>>;
type Limits = {
  turns: number;
  tokens: number;
  ms: number;
  signal: AbortSignal;
  inbox: Message[];
};
declare function callModel(messages: Message[], tools: Tools): Promise<Reply>;

async function runAgent(task: string, tools: Tools, limits: Limits) {
  const messages: Message[] = [{ role: "user", content: task }];
  const deadline = Date.now() + limits.ms;
  let spent = 0;
  for (let turn = 1; turn <= limits.turns; turn++) {
    if (limits.signal.aborted) return { stop: "interrupted", messages };
    messages.push(...limits.inbox.splice(0)); // what the user typed meanwhile
    const reply = await callModel(messages, tools).catch(() => null); // retries go inside
    if (!reply) return { stop: "error", messages }; // keep the history
    messages.push(reply.message);
    spent += reply.tokens;
    if (reply.calls.length === 0 && limits.inbox.length === 0) {
      return { stop: "done", messages };
    }
    const results = reply.calls.map(call => runTool(tools, call));
    messages.push(...(await Promise.all(results))); // every call gets a result
    if (spent >= limits.tokens) return { stop: "tokens", messages };
    if (Date.now() >= deadline) return { stop: "time", messages };
  }
  return { stop: "turns", messages };
}

async function runTool(tools: Tools, call: Call): Promise<Message> {
  try {
    const tool = tools[call.name];
    if (!tool) throw new Error(`no tool named ${call.name}`);
    const content = await tool(call.args);
    return { role: "tool", callId: call.id, content };
  } catch (error) {
    const content = String(error); // the model reads this and adapts
    return { role: "tool", callId: call.id, content, isError: true };
  }
}
```

The limits are checked after the tool results are appended, on purpose. With the
check before the tools, the run could stop on a reply that asks for the tests.
The saved list would then end with that call. A history that holds a tool call
with no result is invalid for the Claude API, which rejects the next
request[^toolresults]. Stopping after the results keeps the saved list usable.

### Reason, act, observe

Until 2022, research mostly studied reasoning and acting separately. A model
could write a _chain of thought_
([reasoning steps before the answer](../model-foundations/reasoning-models.md#chain-of-thought)),
or it could emit actions. **ReAct** (reason and act) interleaved the two. The
model writes a thought, takes an action such as a search, reads the
_observation_ that comes back, and writes the next thought[^react]. A thought
changes nothing outside. It plans, tracks progress and reacts to surprises.

The authors prompted PaLM-540B with a few worked examples. ReAct beat acting
without thoughts on both of their question and fact-checking tasks, 27.4 against
25.7 on one and 60.9 against 58.9 on the other. It did not always beat reasoning
alone: on the first task, chain of thought scored 29.4[^react]. So the lesson is
about grounding. Facts fetched from outside limit invention, while the fixed
alternation leaves less room to reason[^react].

The same paper already reports a loop problem: the model sometimes repeated its
earlier thoughts and actions and could not break out[^react]. Today's APIs
return tool calls as structured data, and many models reason before answering,
so you rarely write the thought-action format yourself.

### Stopping

The normal end is a reply with no tool call. Claude's Agent SDK and OpenAI's
Codex both end the loop there[^claudeloop][^codex]. Treat it as a claim that the
work is done, and read the reply's stop reason too. A Claude reply can also end
because it hit its output limit or because the model refused[^claudeloop]. The
OpenAI Agents SDK has the opposite case: a progress message marked
`end_turn=False` makes it call the model again[^oarun].

A _finish tool_ makes the end explicit. The model calls something like `submit`
with its result, and the loop stops on that call. SWE-agent, a research agent
that fixes code, ends this way[^swe]. You get a structured result and a clear
act of finishing. Append a result for that call too if the history will be used
again. A model can still answer in plain text and never call it, so decide
whether that ends the run or earns a reminder.

An _agent stop condition_ is any rule that ends the loop. Besides the reply
itself, these are limits you set. Missing limits are a real defect. A 2026
static analysis of 6,549 agent repositories confirmed 68 places where a feedback
path could repeat without an effective bound[^ial]. A 2025 study of multi-agent
traces also found agents that missed their termination condition, 12.4% of the
labeled failures[^mast].

| Limit  | Bounds                        | Watch out for                                           |
| ------ | ----------------------------- | ------------------------------------------------------- |
| Turns  | Number of model calls         | One turn can run many tools                             |
| Tokens | Total tokens sent and written | Count every call, not the last one                      |
| Time   | Wall-clock duration           | A check between turns cannot end a call that hangs      |
| Money  | Estimated spend               | Cost is known after a response, so you can overshoot it |

Give each model and tool call its own
[timeout](../../system-design/reliability/timeouts-and-retries.md#timeouts) as
well. Claude's Agent SDK has no turn or money limit unless you set one. It
compares spend with the money cap after each response, so the run can pass the
cap by about one response. Subagents that are still running can add
more[^claudeloop]. The OpenAI Agents SDK allows 10 turns by default and raises
an exception at the limit[^oarun].

Decide what a stopped run returns: partial work, the reason, and the saved
messages. Tools may already have acted even though the agent never said
so[^oarun].

```figure
name: agent-loop
alt:
  A step-by-step agent run fixing a failing test. The message list grows with
  each turn, a counter adds up the input tokens sent, and a turn limit set by
  the reader can stop the run early.
guide:
  - "**step** performs one model call, or runs the tools that call asked for."
  - "**turn limit** is the largest number of model calls allowed."
  - "**the tool** switches between a test that can be fixed and one that fails
    the same way every time."
  - "**Each row** is one message with a toy size in tokens. **call** and
    **result** rows with the same letter belong together."
  - "**input this call** is the size of everything sent in the latest model
    call. **input so far** adds up all calls."
  - "The script and token sizes are invented. No model runs here."
  - "Run the fixable test with a limit of 4: the test passes, yet no final
    answer arrives. Then pick the stuck test and watch what ends it."
```

_Figure: The list only grows, and every model call sends all of it._

With the fixable test and a limit of 4, the calls send 1,000, 1,500, 3,200 and
3,400 toy tokens. That is 9,100 in total, and 5,700 of them repeat what an
earlier call already sent. The stuck test returns the same `TimeoutError` every
time. Only the turn limit ends that run, because the figure counts the repeats
but does not stop on them.

### Errors go back to the model

A tool error is information. Send it back as that call's result, flagged as an
error where the API supports it, and say what to try next. Anthropic's example
is "Rate limit exceeded. Retry after 60 seconds." in place of "failed". Its
documentation also warns that the model may simply call again, so limit the
retries[^toolresults].

Errors in the call itself go the same way. Missing arguments can be returned as
an error result[^toolresults]. A tool name that does not exist raises an
exception in the OpenAI Agents SDK unless you opt in to returning it to the
model[^oarun]. A reply that cannot be parsed needs a bounded retry. SWE-agent
asks again with an error message, then keeps only the first of those errors in
the history[^swe].

One bad edit can also start a chain of patches. SWE-agent's edit tool runs a
code checker, discards an invalid edit and shows the error[^swe]. Make an empty
success visible too. SWE-agent replies "Your command ran successfully and did
not produce any output", so silence is not mistaken for failure[^swe].

### Repetition

An agent can call the same tool with the same arguments, get the same answer,
and call it again. A 2026 study by Google and university researchers defines a
_loop_ exactly that way. A repeat with a new result is not one, because
rechecking a test after an edit is normal[^deloop].

So detect it on the pair. Build a key from the tool name, the arguments in a
canonical order, and the result. In the healthy run, `run_tests` returns "1 test
fails" and later "all tests pass", which gives two keys, each seen once. In the
stuck run, `run_tests` with `TimeoutError` is one key, and its count climbs.
Counting each key also catches a cycle of two or three actions. Then act in two
stages:

1. On the second occurrence, append a note that this call already returned this
   result, and ask for a different approach.
2. On the third, stop the run or hand it to a person.

A tool that polls a slow job needs an exception. A note alone may not work. In
the same study, on a small open model (Qwen3-8B), a blocker refused repeated
calls and returned the earlier result. The model still proposed a repeat in
71.3% of tasks, against 69.8% without the blocker[^deloop].

Across six Qwen3 and Gemini models, with their history summarized, looping runs
failed more often than loop-free ones[^deloop]. That is a correlation. The same
study found that summarizing the history made loops far more common, from 29.0%
of tasks to 57.3% on Qwen3-8B[^deloop]. If you
[compact context](./context-compaction.md), keep a record of what was tried and
still run the detector.

### Parallel calls

One reply can ask for several tools. Every call needs its own result, matched by
its ID, even when it failed[^toolresults]. The sketch runs them all at once,
which is safe for reads and risky for writes. Two edits to one file can
overwrite each other. If both read `dates.py` before either saves, the second
save erases the first edit. Both results still report success, so the model
believes that both changes are in the file.

SDKs differ here. Claude's Agent SDK can run read-only tools concurrently and
runs state-changing ones one at a time[^claudeloop]. The OpenAI Agents SDK
starts all the local function calls of a turn unless you cap the number[^oarun].
The format and the controls are in
[parallel calls](../building-with-models/tool-calling.md#parallel-calls).

### Interrupting and steering

A person watching a run needs to add a detail, correct a mistake or stop it. The
safe place to act is between steps, where the history is complete.

| Intent | In the sketch      | Claude Agent SDK                         | OpenAI Agents SDK                      |
| ------ | ------------------ | ---------------------------------------- | -------------------------------------- |
| Add    | Push to `inbox`    | Send a message, read after running tools | `add_input` queues it for a later call |
| Steer  | Push to `inbox`    | `interrupt()`, then send the correction  | `steer` may interrupt the open request |
| Stop   | Abort the `signal` | `interrupt()`                            | `cancel()` on a streamed run           |
| Source |                    | [^stream]                                | [^oarun]                               |

OpenAI's documentation states that steering never stops a tool that has already
started[^oarun]. To cancel a running command, the tool itself has to accept a
cancel signal. A message that arrives as the run finishes can also be left
unread, so check the queue after the loop ends[^oarun].

### Saving state to resume

A crash or a
[wait for approval](../evaluation-and-safety/agent-permissions-and-sandboxing.md#asking-a-person)
can end the process mid-run. To continue, store:

- the **messages**, including tool results, exactly as sent
- the **counters** (turns, tokens, spend), or the limits reset
- the **pending calls** and the decisions made about them
- the **versions** of the prompt, tools and model

The OpenAI Agents SDK serializes a paused run as `RunState`, with approvals and
usage. It does not include messages still waiting in the input queue, and a
session history alone cannot restore the turn count[^oarun][^oahitl]. Claude's
Agent SDK writes each session transcript to local disk and resumes it by ID.
Resuming on another machine needs a shared session store or a copy of the
session file. Files the agent changed are not part of the session[^sessions].

Saved messages cannot tell you whether a tool ran just before the crash. If the
list ends with a call to rerun a nightly job, the process may have died before
the job started or after it finished. OpenAI's guide warns that resuming an
older snapshot can execute an approved action twice. It advises an
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
for each action[^oahitl]. Runs that last hours need more, described in
[surviving a crash](./long-running-agents.md#surviving-a-crash).

## Trade-offs

### Why cost grows with the number of turns

Take a run whose first call sends 8,000 tokens, and let each turn add 2,000.
Both numbers are invented. Call 2 sends 10,000 and call 3 sends 12,000, although
only 2,000 are new each time.

In general, let the fixed part (system prompt, tool definitions, task) be _B_
tokens. Let each turn add _d_ tokens of model output and tool results. Call
number _t_ sends _B_ + (_t_ − 1)_d_ tokens, because it repeats everything before
it. Adding the calls of an _n_-turn run gives:

$$\text{input} = nB + d\,\frac{n(n-1)}{2}$$

The second term grows with the square of _n_. With _B_ = 8,000 and _d_ = 2,000,
ten turns send 170,000 tokens. Forty turns send 1,880,000, so four times the
turns cost eleven times the input.

[Prompt caching](../building-with-models/prompt-caching.md) lets the provider
reuse the unchanged start of a request. As of December 2026, a cache write costs
1.25 times the input price and a read 0.1 times. That holds for Claude's
5-minute cache and for OpenAI's GPT-5.6 and later. Some models read for even
less[^claudecache][^oacache]. Call _t_ then writes only the new _d_ tokens and
reads the rest:

$$\text{input cost} = 1.25\,(B + (n-1)d) + 0.1\left((n-1)B + d\,\frac{(n-1)(n-2)}{2}\right)$$

The unit is the price of one ordinary input token. The first part, the writes,
grows in a straight line. The reads still grow with the square, at a tenth of
the price. So ten turns cost 46,900 units and forty cost 286,900, about six
times as much.

These figures assume every call finds the cache. It needs an exactly matching
prefix, so keep the earlier messages unchanged and append at the end[^codex]. It
also expires: a long pause means paying to write it again. Trimming or
summarizing old turns cuts the growth and breaks the cached prefix once. See the
[context budget](./context-engineering.md#the-context-budget) and
[clearing tool results](./context-compaction.md#clearing-tool-results).

### Your loop or an SDK

| Concern          | Your own loop     | Claude Agent SDK[^claudeloop]                                                            | OpenAI Agents SDK[^oarun]                |
| ---------------- | ----------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- |
| Loop and results | You write it      | Built in                                                                                 | Built in                                 |
| Default limits   | Whatever you code | None on turns or money                                                                   | 10 turns                                 |
| At the limit     | Your return value | An error result with cost and session ID, then an exception if `query()` was single-shot | An exception, or your handler's fallback |
| Tools            | Yours             | Built-in file, shell and web tools, plus yours                                           | Yours and hosted tools                   |
| Approval         | You write it      | Permission modes, hooks and a callback                                                   | Pauses with `interruptions`[^oahitl]     |

An SDK saves the tedious parts, and in exchange its defaults become your
behavior. Write your own loop when you need control over every message. The
prompts, tools and checks around a loop form the
[agent harness](./agent-harness.md).

### Tight or loose limits

A tight limit cuts off hard tasks. A loose one lets a lost run spend for longer.
SWE-agent's authors capped each task at $4 and submitted whatever existed at the
cap. With GPT-4 Turbo in 2024, 93.0% of solved tasks finished before the cap,
against 69.0% of all tasks. So they suspected that a bigger budget would add
little[^swe]. Measure where your own successful runs end, and set the limit
somewhat above that point.

## Worked example

**The situation.** A team builds an agent that repairs a failing nightly data
job: it reads logs, edits code and reruns tests. The givens of the exercise are
_B_ = 8,000 and _d_ = 2,000 tokens, of which 500 are model output. A typical
repair takes 10 turns. The model is Claude Haiku 4.5, at $1 per million input
tokens and $5 per million output tokens in December 2026[^claudecache]. The team
wants no run to cost more than a few tens of cents.

1. **Price a typical run.** Ten turns cost 46,900 input units, or $0.047, plus
   5,000 output tokens, or $0.025. Total $0.072. Without caching it would be
   $0.195.
2. **Set the turn limit.** 25 turns leaves room for two and a half typical runs.
   A run that reaches it costs $0.207 with caching and $0.863 without.
3. **Add a money limit.** Set it at $0.25. The turn limit should bite first, and
   the money limit covers runs whose tool output is far larger than _d_. The
   check happens after a response, and response 25 costs about 1 cent here.
4. **Watch the pause.** A person may need to approve the fix. At turn 25 the
   history is 56,000 tokens. Writing it again after the cache expires costs
   about $0.07, against under 1 cent for a warm call. One such pause can
   therefore push a 25-turn run past the $0.25 money limit.
5. **Handle the stuck run.** The test fails the same way after each rerun. Count
   the call-and-result pair, add a note at the second, and stop at the third.
   Without this, the run burns all 25 turns.
6. **Save after each turn.** Store messages, turn count and spend. Give the
   "rerun job" action an idempotency key, so a resumed run cannot start it
   twice.

**What this did not solve.** Limits bound the damage and say nothing about
whether the fix is right. That takes a
[check outside the model](../agentic-coding/verification-loops.md), such as the
test itself. The result is a run that ends on its own, on a repeat, at 25 turns
or at about 25 cents.

## In an interview

Bring it up whenever a design has a model that acts. A short answer is:

> The loop calls the model with the message list, runs the requested tools,
> appends the results and repeats until a reply has no tool call. I bound it by
> turns, time and money, return errors as results, and save the list so the run
> can resume. Cost grows with the square of the turns because each call resends
> the history.

Follow-ups to expect:

- **Does caching make the cost linear?** No. Writes grow linearly and reads
  still grow with the square, at a tenth of the price.
- **How do you detect a stuck agent?** Count identical call and result pairs.
- **What happens at the turn limit?** Return the partial work and the reason,
  with every tool call answered.

## Self-check

<details>
<summary>Why does the loop append a result even when a tool fails?</summary>

The model needs the error to choose a different step, and the Claude API rejects
a history with an unanswered tool call.

</details>

<details>
<summary>A run of 20 turns is extended to 40. What happens to uncached input?</summary>

It grows by more than double, because the second term follows the square of the
turns. With the example's numbers it goes from 540,000 to 1,880,000 tokens.

</details>

<details>
<summary>An agent runs the tests five times. Is it stuck?</summary>

Not necessarily. A repeat counts only when the same call returns the same
result, and tests rerun after an edit can return something new.

</details>

<details>
<summary>A run crashes and resumes from its saved messages. What can go wrong?</summary>

A tool may have acted just before the crash without its result being saved, so
the resumed run can do it again. An idempotency key per action prevents the
duplicate.

</details>

## Related

- [Agents and Workflows](./agents-and-workflows.md) — when a loop is worth it
  compared with fixed steps.
- [Tool Calling](../building-with-models/tool-calling.md) — the format of calls
  and results inside each turn.
- [Long-Running Agents](./long-running-agents.md) — runs that outlast one
  process or one context.
- [Computer and Browser Use](./computer-use.md) — the loop when each tool call
  is a click or a keystroke on a screen.

## Sources

[^react]:
    Shunyu Yao et al. "ReAct: Synergizing Reasoning and Acting in Language
    Models." ICLR, 2023. <https://arxiv.org/abs/2210.03629>

[^claudeloop]:
    Anthropic. "How the agent loop works." Claude Agent SDK documentation.
    Accessed December 2026.
    <https://code.claude.com/docs/en/agent-sdk/agent-loop>

[^toolresults]:
    Anthropic. "Handle tool calls." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls>

[^stream]:
    Anthropic. "Send messages to a running agent." Claude Agent SDK
    documentation. Accessed December 2026.
    <https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode>

[^sessions]:
    Anthropic. "Work with sessions." Claude Agent SDK documentation. Accessed
    December 2026. <https://code.claude.com/docs/en/agent-sdk/sessions>

[^claudecache]:
    Anthropic. "Prompt caching." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/prompt-caching>

[^oarun]:
    OpenAI. "Running agents." OpenAI Agents SDK documentation. Accessed
    December 2026.
    <https://openai.github.io/openai-agents-python/running_agents/>

[^oahitl]:
    OpenAI. "Human-in-the-loop." OpenAI Agents SDK documentation. Accessed
    December 2026.
    <https://openai.github.io/openai-agents-python/human_in_the_loop/>

[^oacache]:
    OpenAI. "Prompt caching." OpenAI API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/prompt-caching>

[^codex]:
    Michael Bolin. "Unrolling the Codex agent loop." OpenAI, 2026.
    <https://openai.com/index/unrolling-the-codex-agent-loop/>

[^oastate]:
    OpenAI. "Conversation state." OpenAI API documentation. Accessed
    December 2026.
    <https://developers.openai.com/api/docs/guides/conversation-state>

[^swe]:
    John Yang et al. "SWE-agent: Agent-Computer Interfaces Enable Automated
    Software Engineering." NeurIPS, 2024. <https://arxiv.org/abs/2405.15793>

[^deloop]:
    Tianle Chen et al. "DeLoop: Repeated Actions as Self-Supervision for
    Long-Horizon Agents." arXiv, 2026. <https://arxiv.org/abs/2610.19376>

[^mast]:
    Mert Cemri et al. "Why Do Multi-Agent LLM Systems Fail?" NeurIPS Datasets
    and Benchmarks, 2025. <https://arxiv.org/abs/2503.13657>

[^ial]:
    Xinyi Hou et al. "When Agents Do Not Stop: Uncovering Infinite Agentic Loops
    in LLM Agents." arXiv, 2026. <https://arxiv.org/abs/2607.01641>
