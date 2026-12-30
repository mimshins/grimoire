---
title: Agent Harness
summary:
  Everything around the model that makes it an agent, how much it matters next
  to the model, and how to keep it small and tested.
type: concept
status: reviewed
tags: [llm, agents]
last-verified: 2026-12-30
aliases: [harness engineering, agent scaffold]
terms:
  Agent hook: "#hooks"
requires:
  - ./agent-loop.md
  - ./context-engineering.md
---

# Agent Harness

## TL;DR

- A _harness_ is the software around the model: the loop, tools, context,
  permissions, saved state, recovery, hooks and user interface.
- With the model fixed, a harness can change results a lot. Between mature
  coding harnesses, 2026 studies mostly find small gaps in pass rate and large
  gaps in cost.
- A rule that must always hold belongs in code, such as a **hook** or a
  permission check. A prompt only asks.
- Many parts exist because a model was weak at something. Remove them one at a
  time when the model improves, and measure.
- Test a harness change on your own tasks, with repeated runs, and compare pass
  rate, behavior and cost.

## Why it matters

A language model takes text and returns text. It cannot open a file, run a test
or remember yesterday. Suppose you ask it to fix a failing test. Some other code
has to show it the files, run the commands it asks for, and feed back the
results. That code also decides what happens when the model asks to delete
something, or says "done" when nothing works.

That other code is the harness. You can often change the model with one line of
configuration, but the harness is where your engineering goes. So two questions
follow: how much can it change the outcome, and how much of it do you need?

## How it works

### What counts as a harness

People draw the line in different places, so ask which one is meant.

| Who                    | What "harness" covers                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| LangChain              | All code, configuration and execution logic that is not the model[^lc]                                                                           |
| Anthropic, one service | The loop that calls the model and routes its tool calls, apart from the session log and the _sandbox_, where commands run[^ma]                   |
| A 2026 research study  | The runtime of a [coding agent](../agentic-coding/coding-agents.md): it builds each request, runs actions, keeps state and enforces limits[^tax] |
| OpenAI                 | _Harness engineering_ is the engineers' work on environments, intent and feedback loops, including repository docs and lints[^oai]               |

The first three describe a program. The last describes a job, and it reaches
into your own repository. This entry uses the broad first meaning. An
[_evaluation harness_](../evaluation-and-safety/agent-evaluation.md) is
something else: the code that runs an agent on test tasks and scores it.

### The parts

```mermaid
flowchart TD
    accTitle: The parts of an agent harness
    accDescr: The user interface starts the loop. The loop builds the context, calls the model, checks each requested action, runs it with tools, and saves the result to the session log, which feeds the next turn.
    U["User interface"] --> L["Loop control"]
    L --> C["Context assembly"]
    C --> M(["Model"])
    M --> P["Permissions and hooks"]
    P --> T["Tools in a sandbox"]
    T --> S["Session log"]
    S --> L
```

_Figure: The model is one box. Every other box is harness, and each can be
changed without retraining anything._

Send the failing test from the opening once around. Context assembly picks the
request and the files, and the model answers that it wants to run the test. No
arrow leads from the model to the tools, so its answer is only a request until
the permission check lets it through. The session log keeps the result, and the
next turn starts from there.

| Part             | Its job                                                  | Without it                                  |
| ---------------- | -------------------------------------------------------- | ------------------------------------------- |
| User interface   | Takes the task, shows progress, lets you approve or stop | Nobody can steer a run                      |
| Loop control     | Repeats model and tool turns, and decides when to end    | One step only, or no end                    |
| Context assembly | Picks what the model reads on this turn                  | The window fills with noise                 |
| Permissions      | Allows, denies or asks before an action                  | Any request runs                            |
| Hooks            | Run your code at fixed points                            | Rules depend on the model's choice          |
| Tools, sandbox   | Read, edit and run, inside limits                        | The model can only talk                     |
| State            | Saves what happened outside the process                  | A crash loses the work                      |
| Recovery         | Turns errors and timeouts into something to act on       | One bad call ends the run or hangs it[^tax] |

Several parts have their own entries. They are [the loop](./agent-loop.md), its
[stop conditions](./agent-loop.md#stopping),
[the context budget](./context-engineering.md#the-context-budget),
[compaction](./context-compaction.md),
[tool definitions](../building-with-models/tool-calling.md#describing-a-tool),
[MCP servers](./model-context-protocol.md), [skills](./agent-skills.md),
[memory](./agent-memory.md), [subagents](./multi-agent-systems.md) and
[crash recovery](./long-running-agents.md#surviving-a-crash).
[Agent Permissions and Sandboxing](../evaluation-and-safety/agent-permissions-and-sandboxing.md)
covers the permission and sandbox parts.

The figure below runs one invented task with a problem at each step, to show
what each part is for.

```figure
name: harness-parts
alt:
  A six-step scripted agent run. Six switches turn harness parts on and off, and
  each step shows either how that part caught the problem or the failure that
  got through.
guide:
  - "**The switches** turn one harness part on or off. A dashed border means
    off."
  - "**Each numbered step** is what happens in the run: the model's action or a
    crash."
  - "**A single line** beside an outcome means the part caught the problem."
  - "**A double line with FAILURE** means the problem got through."
  - "The run is scripted and each step is independent. Real failures cascade."
  - "Try switching off “stop hook” alone. Every earlier step still succeeds, and
    the run ends with a broken fix."
```

_Figure: In this script, each part answers one kind of failure._

Without the error return or the session log, the run dies or starts again from
zero, and you notice. Without permissions, the damage leaves the run, because
the force push overwrites a teammate's commits. Without the stop hook, the run
ends normally, so nothing tells you that the fix is broken.

### Hooks

The system prompt says "never force-push", and for 39 turns the agent obeys. On
turn 40 it amends a commit that it has already pushed. The next push is
rejected, so the agent asks for `git push --force`. A prompt is text that the
model reads and weighs against everything else, so it may skip the rule.

A _hook_ is your own code that the harness runs at a fixed point of the loop.
Typical points are before a tool call, after a tool call, and when the model
wants to stop[^claude-hooks][^codex-hooks]. A hook can log the event, add text
to the context, or block the action.

A hook runs whether or not the model remembers. Claude Code's documentation
states the aim directly: certain actions always happen, without relying on the
model to choose them[^claude-hooks]. So put each rule where it fits:

- **Must always or never happen:** a hook or a permission rule. Format after an
  edit, or block a write to a secrets file.
- **Needs judgment:** the prompt or an instruction file. "Prefer small changes"
  has no exit code.

In Claude Code, a hook before a shell command receives the call as JSON. Exit
code 2 blocks the call and sends your message back to the model[^claude-hooks].
Codex also supports exit code 2 for this[^codex-hooks].

```bash
#!/usr/bin/env bash
# If the input cannot be read, block: a broken hook should not let calls pass.
command=$(jq -er '.tool_input.command') || exit 2
case "$command" in
  *"push --force"* | *"push -f"*)
    echo "Force push is blocked. Add a new commit instead." >&2
    exit 2 ;;
esac
```

On turn 40 the command matches the first pattern, so the push never runs. The
model reads the message and can put its change in a new commit instead of the
amended one. This catches only the simplest form. `git push origin main --force`
and `git push origin +main` also force, and both pass the check. Real protection
belongs on the server. Hooks also have gaps of their own:

- In Claude Code, on most events a crash or a timeout lets the action proceed.
  Since version 2.1.295, a command hook can set `onFailure: "block"` to stop the
  action instead. The setting has no effect on stop hooks[^claude-ref].
- In Codex, an error, timeout or malformed reply from a pre-tool hook can let
  the tool run. Its documentation calls tool hooks a guardrail and not a
  complete enforcement boundary[^codex-hooks].

Both behaviors are as of December 2026, so check your version.

A hook at the stop point can refuse to let the agent finish
[until tests pass](../agentic-coding/verification-loops.md). Give it a way out.
Claude Code overrides such a hook after eight blocks in a row with no tool call
between them[^claude-hooks].

### How much the harness matters

The clean test keeps the model fixed and changes the harness. An early study did
that for SWE-agent, a coding agent built around an interface designed for
models. On SWE-bench Lite, a set of real GitHub issues, GPT-4 Turbo solved 11%
with a plain shell and 18% with the full interface[^swe]. Removing single
features also cost points.

```chart
type: bar
title: Same model, different interface
subtitle: SWE-bench Lite issues solved by GPT-4 Turbo, 2024
unit: "%"
labels:
  - "Full SWE-agent"
  - "Editor without a syntax check"
  - "Full history kept"
  - "Viewer shows whole files"
  - "Plain shell only"
series:
  - name: Solved
    values: [18, 15, 15, 12.7, 11]
source: Yang et al., SWE-agent, Tables 1 and 3.
```

_Figure: A check on each edit and a smaller view of the files both raised the
score of an unchanged model._

That model is old now. On Terminal-Bench 2.0, a set of command-line tasks, its
authors ran Claude Opus 4.5 in three harnesses. Their own one-tool harness,
Terminus 2, solved 57.8% of tasks. Claude Code solved 52.1% and OpenHands 51.9%,
each with a reported margin of 2.5 to 2.9 points either way[^tbench].

LangChain reports that its own agent rose from 52.8% to 66.5% on that benchmark
with the same model, GPT-5.2-Codex. It changed the system prompt, the tools,
hook-like middleware and how much the model reasoned at each stage[^lc-tune].
That is a vendor's result, tuned by reading failures on the same benchmark that
scored it.

Independent studies from 2026 give a calmer picture:

- **Pass rate often barely moves.** Pan and colleagues ran eight models in
  Claude Code, Codex and Pi, a harness with four tools. In half of their 72
  comparisons, success rates were within 5 points, while cost differed by up to
  5.1 times[^tax].
- **Repeat runs matter.** Liu and Han ran seven models in Claude Code,
  mini-SWE-agent and OpenCode. No harness led on all models. On the 45 hardest
  tasks of SWE-bench Verified, swapping the harness changed about as many task
  results as running again. Swapping the model changed about twice as
  many[^rerun]. So a task that only the second harness solves might also have
  passed on a second run of the first.
- **Pairs can still differ a lot.** In the same study, one harness trailed the
  others by 8 to 9 points with one model and led one by 14 with another[^rerun].

Not every study agrees. Liu and Han quote one where five harnesses on one model
span 27.4 points. In that study, a harness scored 19.1% with a minimal
connection to the benchmark and 73.4% with a full one[^rerun]. So a large spread
may partly measure the test setup.

A reasonable reading is that both pictures hold. A harness that lacks something
the task needs, such as a timeout for hung commands, can lose tasks on long
runs[^tax]. Once harnesses cover the basics, the model tends to decide more of
the pass rate than the harness does. The harness still decides much of the bill,
which providers count in [_tokens_](../model-foundations/tokens.md), small units
of text. It re-sends its instructions, tool definitions and history on every
call[^tax].

## Trade-offs

### Build, SDK, or finished agent

| Choice         | You get                                                                                                 | You own                              | Fits when                                          |
| -------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------- |
| Your own loop  | Full control of every turn                                                                              | Every part in the table above        | The task is short, or the loop is the product      |
| Agent SDK      | A ready loop with tools, sessions and human approval, such as OpenAI's or Anthropic's[^oa-sdk][^cl-sdk] | Your tools, rules, hosting and tests | The agent lives inside your application            |
| Finished agent | A complete product such as a coding agent                                                               | Instructions, hooks and skills       | The work looks like what the product was built for |

OpenAI's SDK documentation suggests calling the model API directly when you want
to own the loop and state, or when the work is short[^oa-sdk]. A hosted service
is a further step: the vendor runs the loop and keeps the session for you[^ma].

Start with the least you have to maintain, which is often a finished agent with
a few hooks. Do not assume that a model needs its own vendor's harness either.
In the study by Pan and colleagues, the vendor's harness cost more than the
small one, Pi, in 17 of 21 comparisons on three benchmarks. It never led the
best other choice on success by a margin the data could confirm[^tax].

### Shrinking the harness

Every part encodes a belief about what the model cannot do, and such beliefs
expire. Anthropic added _context resets_, which restart the agent with a written
handoff, because Claude Sonnet 4.5 tended to wrap up early near its context
limit. With Claude Opus 4.5 the behavior was largely gone, and the resets had
become dead weight[^ma][^apps].

A part that no longer helps still costs tokens, latency and code to maintain.
Pan and colleagues turned on subagents in Codex with one model, GPT-5.6 Sol. On
Terminal-Bench 2.0, cost tripled and success showed no detectable gain[^tax].

To find such parts:

1. Write down what failure each part is there to stop.
2. When the model changes, remove one part and run your tests again.
3. Keep the removal if results hold, and record why.

Change one part at a time. Anthropic reports that after cutting a harness back
radically, it could not tell which pieces had mattered[^apps]. The same post
found that a separate reviewing agent paid off only for tasks beyond what the
model did reliably alone[^apps].

Some parts do not compensate for a weak model. A permission boundary, a saved
session and a stop control protect you from crashes and mistakes. A better model
makes those rarer and not impossible. The three steps above cannot judge such a
part. If no run crashes during your tests, removing the session log changes no
score. Keep a part when a single failure without it would be unacceptable.

### Testing a harness change

A harness is software, so test it like software, with one difference: the model
may behave differently on each run.

- **[Unit tests](../../software-engineering/testing/testing-strategy.md#levels-and-sizes)**
  cover the deterministic code. Feed your hook the JSON for a forbidden command
  and assert that it exits with 2.
- **Behavior checks** assert what the agent did, such as "ran the tests before
  finishing". Google's engineers suggest starting from one real mistake and
  tracking pass rates over many runs[^google].
- **Task benchmarks** of your own past work measure the outcome and the cost.

Run the old harness twice before you compare it with the new one. The gap
between those two runs is your noise. At the noise level Liu and Han measured, a
13-point difference on 45 tasks is detected only about half the time[^rerun].
Then read the transcripts of tasks that changed result, because a score does not
say why. [LLM Evaluation](../evaluation-and-safety/llm-evaluation.md) covers
scoring methods.

## Worked example

**The situation.** Your team runs its own agent that fixes small bugs. The
harness has a planning step before coding and a stop hook that runs the tests. A
newer model arrives, and you wonder whether both are still needed. The numbers
below are givens of the exercise.

**Step 1: Fix the test set.** Take 40 past bugs with a known failing test.
Record the outcome, whether the agent ran the tests itself, and tokens per task.

**Step 2: Switch the model first.** Run the unchanged harness with the new model
twice. You get 29 and 31 of 40 solved, and 4 tasks changed result between the
runs. That is the noise.

**Step 3: Remove one part, then the other.**

| Harness           | Solved of 40 | Tokens per task | Ran tests before finishing |
| ----------------- | ------------ | --------------- | -------------------------- |
| Unchanged, run 1  | 29           | 900,000         | 40 of 40                   |
| Unchanged, run 2  | 31           | 900,000         | 40 of 40                   |
| Without planning  | 30           | 640,000         | 40 of 40                   |
| Without stop hook | 30           | 870,000         | 33 of 40                   |

```mermaid
flowchart TD
    accTitle: Deciding whether to remove a harness part
    accDescr: Remove one part and rerun the tasks. If a required behavior breaks or results fall beyond the noise, keep the part. Otherwise remove it and watch production.
    A["Remove one part"] --> B["Rerun the same tasks"]
    B --> C{"Required behavior<br/>still holds?"}
    C -->|"no"| K["Keep the part"]
    C -->|"yes"| D{"Worse than<br/>the noise?"}
    D -->|"yes"| K
    D -->|"no"| R["Remove and watch"]
```

_Figure: A part stays if removing it breaks a required behavior, even when the
score looks the same._

**Step 4: Decide on planning.** Without it, 30 tasks pass, inside the 29 to 31
range of the unchanged harness. Tokens fall by 260,000 of 900,000, about 29%.
Remove it. Forty tasks could easily miss a loss of a few tasks, so watch real
runs.

**Step 5: Decide on the hook.** The solve count looks fine, but 7 of 40 runs
finished without running any test. Your team requires that check, so the hook
stays. It is a rule, and rules do not depend on the model's habits.

**The result.** The harness loses its planning step, saves about 29% of tokens
and keeps its test guarantee. The 40 past tasks do not cover new kinds of work.

## In an interview

**Bring it up when** a design has an agent that acts on real systems.

**Say it in one breath:** "The model proposes actions. The harness builds its
context, runs tools behind permission checks, saves state and decides when to
stop. Hard rules go in code. I keep the parts small and test each change against
repeated runs."

**Then name the cost you are accepting.** Each part adds tokens, latency and
maintenance, and may go stale with the next model.

**Expect these follow-ups:**

- How much is the model and how much is the harness? Say what was held fixed and
  how noisy the measurement was.
- Where do you enforce "never touch production"? In credentials and permissions,
  with a hook as an extra guard.
- How do you know a change helped? Paired runs on the same tasks, plus a rerun
  of the old version.

## Self-check

<details>
<summary>A rule says "never commit secrets". Why is a line in the system prompt not enough?</summary>

The model reads it as one input among many and may not follow it. A hook or a
server-side check does not depend on the model remembering. A hook still needs
care, since a crash or a timeout may let the action through.

</details>

<details>
<summary>Harness B scores 5 points above harness A on 40 tasks, one run each. What do you conclude?</summary>

Very little. Repeat runs of one unchanged setup differ too, and 40 tasks are too
few to see a gap of that size reliably. Rerun both, compare the gap with the
noise, and read the tasks that changed.

</details>

<details>
<summary>A new model arrives. How do you find harness parts to delete?</summary>

List the failure each part prevents. Remove one part at a time, rerun your tasks
and behavior checks, and compare with the noise between two unchanged runs.

</details>

## Related

- [The Agent Loop](./agent-loop.md) — the cycle that the rest of the harness
  surrounds.
- [Context Engineering](./context-engineering.md) — how to choose what the model
  reads on each turn.
- [Context Compaction](./context-compaction.md) — what the harness does when the
  window fills.
- [Long-Running Agents](./long-running-agents.md) — saved progress and resets
  for work that outlasts one session.
- [Tool Calling](../building-with-models/tool-calling.md) — how a model asks the
  harness to act.
- [Timeouts, Retries, and Jitter](../../system-design/reliability/timeouts-and-retries.md)
  — the rules for recovery when a model or tool call fails.

## Sources

[^lc]:
    Vivek Trivedy, LangChain. "The Anatomy of an Agent Harness." 2026.
    <https://www.langchain.com/blog/the-anatomy-of-an-agent-harness>

[^lc-tune]:
    Vivek Trivedy, LangChain. "Improving Deep Agents with harness
    engineering." 2026.
    <https://www.langchain.com/blog/improving-deep-agents-with-harness-engineering>

[^ma]:
    Lance Martin, Gabe Cemaj, Michael Cohen, Anthropic. "Scaling Managed Agents:
    Decoupling the brain from the hands." 2026.
    <https://www.anthropic.com/research/managed-agents>

[^apps]:
    Prithvi Rajasekaran, Anthropic. "Harness design for long-running application
    development." 2026.
    <https://www.anthropic.com/research/harness-design-long-running-apps>

[^oai]:
    Ryan Lopopolo, OpenAI. "Harness engineering: leveraging Codex in an
    agent-first world." 2026. <https://openai.com/index/harness-engineering/>

[^google]:
    Taylor Mullen, Christian Gunderman, Google. "The Anatomy of Harness
    Engineering: How to Evaluate, Iterate, and Guard AI Coding Agents." 2026.
    <https://developers.googleblog.com/the-anatomy-of-harness-engineering-how-to-evaluate-iterate-and-guard-ai-coding-agents/>

[^swe]:
    Yang, Jimenez, Wettig, Lieret, Yao, Narasimhan, Press. "SWE-agent:
    Agent-Computer Interfaces Enable Automated Software Engineering."
    NeurIPS 2024. <https://arxiv.org/abs/2405.15793>

[^tbench]:
    Merrill, Shaw, et al. "Terminal-Bench: Benchmarking Agents on Hard,
    Realistic Tasks in Command Line Interfaces." 2026, Table 2.
    <https://arxiv.org/abs/2601.11868>

[^tax]:
    Pan, Yang, Arabzadeh, Chiang, Stoica, Zaharia. "HarnessTax: How Much Does
    the Harness Matter for Coding Agents?" arXiv preprint, 2026.
    <https://arxiv.org/abs/2612.05657>

[^rerun]:
    Yangze Liu, Zhongyi Han. "What Does a Harness Buy? Tokens, Mostly." arXiv,
    version 3, 2026. The authors report acceptance at ICLR 2027.
    <https://arxiv.org/abs/2610.04433>

[^claude-hooks]:
    Anthropic. "Automate actions with hooks." Claude Code documentation.
    Accessed December 2026. <https://code.claude.com/docs/en/hooks-guide>

[^claude-ref]:
    Anthropic. "Hooks reference." Claude Code documentation. Accessed
    December 2026. <https://code.claude.com/docs/en/hooks>

[^codex-hooks]:
    OpenAI. "Hooks." Codex documentation. Accessed December 2026.
    <https://learn.chatgpt.com/docs/hooks>

[^oa-sdk]:
    OpenAI. "OpenAI Agents SDK." Documentation. Accessed December 2026.
    <https://openai.github.io/openai-agents-python/>

[^cl-sdk]:
    Anthropic. "Agent SDK overview." Claude Code documentation. Accessed
    December 2026. <https://code.claude.com/docs/en/agent-sdk/overview>
