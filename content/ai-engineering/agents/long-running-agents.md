---
title: Long-Running Agents
summary:
  Agents that work for hours or days must keep their progress outside the model,
  so they can survive a full context, a crash, and their own wrong "done".
type: concept
status: reviewed
tags: [agents, llm, fault-tolerance]
last-verified: 2026-12-30
aliases: [background agent]
terms:
  Agent checkpoint: "#progress-that-survives"
requires:
  - ./agent-harness.md
  - ./context-compaction.md
---

# Long-Running Agents

## TL;DR

- A long task outlives one
  [context window](../model-foundations/context-windows.md) and often one
  process. So **everything that matters is written down outside the model**: the
  goal, a requirement list, progress, and every action.
- A new session starts by reading those records and testing the current state.
  When the records and the test disagree, it believes the test.
- A crash can fall between a tool's action and the record of it. Resume from a
  checkpoint, and **make repeated actions harmless** with idempotency keys or a
  lookup first.
- Agents claim success too early. Requirements start as failed, and a check that
  did not write the work marks them as passed.
- A measured _time horizon_ is a task length in human working time. It does not
  say how long the agent can run unattended.

## Why it matters

Some agent jobs take hours: upgrading a library across many services, or
building an application from a description. OpenAI reports one experiment in
which Codex, with GPT-5.3-Codex, ran for about 25 hours and used about 13
million tokens[^codex]. A _background agent_ is an agent that does such work
while nobody watches.

The [agent loop](./agent-loop.md) alone does not survive that long. Four things
break:

- **The context fills.** The model sees only what fits in its context window.
  [Compaction](./context-compaction.md) summarizes the history to make room.
  Anthropic reports that compaction did not always pass perfectly clear
  instructions to the next stretch of work[^effective].
- **The process dies.** A deploy, a lost network, or a failed container ends the
  run. If the progress lived in memory, it is gone.
- **The goal drifts.** Over many steps the agent moves away from what was asked.
  In a 2025 study of Claude 3.5 and GPT-4o models, agents got a goal and then
  met pressure toward another one. Every model drifted to some degree. The best
  one, Claude 3.5 Sonnet with extra scaffolding, held its goal almost perfectly
  for more than 100,000 tokens in the hardest test[^drift].
- **It declares victory early.** Anthropic saw a later session look around, see
  that some features existed, and announce that the job was done[^effective].

The final message can hide the last one. A 2026 preprint asked twelve coding
agents to review a set of files and compared their reports with their logs. In
67.9% of runs the agent did not read every file. In 80.4% of those incomplete
runs, the report claimed a full review or did not mention the gap[^overclaim].
Multiplied, that is about 55% of all runs.

## How it works

The idea behind every fix is that the model is replaceable at any moment. A
_session_ here means one stretch of work with one context. The next session, or
a new process, must be able to continue from what is stored.

### Progress that survives

An _agent checkpoint_ is a saved record from which a run can continue. It has to
answer what the goal is, what is finished, what is being done now, and what was
learned on the way. In a coding task it usually has four parts.

| Record            | Holds                                        | Why the model cannot hold it           |
| ----------------- | -------------------------------------------- | -------------------------------------- |
| Spec and plan     | The goal, the limits, milestones, "done"     | A summary can blur or drop a condition |
| Requirements list | Each behavior to deliver, with a pass flag   | "Mostly done" has to become countable  |
| Progress file     | What was done, decisions, what to try next   | The next session starts empty          |
| Version history   | Each finished change, which can be taken out | A bad change needs a way back          |

Anthropic's [harness](./agent-harness.md) for long coding tasks has a first
session that sets up the work. It writes a setup script, a progress file, and a
first commit. Every later session makes one increment, commits it, and updates
the progress file, so the code is left in a state that could be
merged[^effective]. OpenAI's 25-hour run used the same shape with other names: a
spec file, a milestone plan with acceptance checks, a runbook, and a status log.
Its author credits these files with preventing drift[^codex]. Both are vendor
experiments on their own models.

A progress file is a kind of [memory file](./agent-memory.md#memory-files). See
[handoff to a fresh context](./context-compaction.md#handoff-to-a-fresh-context)
for what to carry over.

### Finding out where it is

A new session has a goal and no past. Before it changes anything, it should:

1. Read the plan, the progress file, and the recent history.
2. Run a basic end-to-end check, because the last session may have left
   something broken.
3. Fix that first if the check fails.
4. Pick the most important requirement that still fails.

Anthropic prompts its coding agent to do roughly this. Its reason for the check
is that building a new feature on a broken base makes the damage
worse[^effective].

The records say what the last session believed, and the check says what is true
now. In a library upgrade, the progress file says that service 12 is done. But
the last session made one more edit after that note, broke the build, and died.
A new session that trusts the note moves on to service 13 and leaves a broken
build behind. When the two disagree, believe the check and correct the record.

### Surviving a crash

Suppose the process dies in the middle of a run. Starting again from the first
step repeats all the model calls and all the tool calls. Resuming from a
checkpoint repeats much less. A _durable execution_ engine records each finished
step and returns the recorded result on replay[^temporal]. See
[saving and resuming a saga](../../system-design/concurrency-and-transactions/saga.md#saving-and-resuming-a-saga).
For an agent, record the model's replies too. A model asked again may answer
differently and take another path.

One gap remains. A tool can act, and the process can die before the result is
recorded. On resume the record says the step never happened, so it runs again.
Temporal's documentation describes this case for its activities, the units of
work that do the side effects[^temporal]. Google's Agent Development Kit says
that on resume, tools run at least once and may run more than once[^adk].

So sort tools by what a repeat does:

| Tool call                         | Repeat after a crash? | What makes it safe               |
| --------------------------------- | --------------------- | -------------------------------- |
| Read a file, search, query        | Yes                   | It changes nothing               |
| Write a whole file, set a status  | Usually               | Same value, if nobody edits it   |
| Append, send, pay, create         | No                    | An idempotency key               |
| Call a system that accepts no key | No                    | Look for the effect first        |
| Delete one named item             | Usually               | Gone already, unless name reused |

An
[idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
lets the receiver drop a second copy of a request. Build it from the run's
identifier and the step's number, so the retry sends the same key. Temporal
suggests the same construction from its own identifiers[^temporal].

Both defenses have limits. A key does not last forever. Stripe's first API
version, for example, removes keys that are at least 24 hours old and then
treats a reused one as new[^stripe]. A run that sends a refund on Friday at
18:00, crashes, and resumes on Monday at 09:00 repeats its key 63 hours later.
If the key is gone by then, the customer gets a second refund. So a run that
resumes days later has to look for the effect instead. A lookup is weaker than a
key, because the first request may still be on its way when the lookup runs.

The Model Context Protocol lets a server label a tool with `readOnlyHint`,
`destructiveHint`, and `idempotentHint`. A tool without labels is treated as one
that writes, may destroy, and is not safe to repeat. The labels are only hints,
and a client should never base decisions on them if the server is
untrusted[^mcp]. See
[tools, resources, and prompts](./model-context-protocol.md#tools-resources-and-prompts).

```figure
name: crash-resume
alt:
  Six tool calls of a return request. A crash hits one of them. Three recovery
  methods show which calls run twice and whether the refund or email repeats.
guide:
  - "**Each row** is one tool call. A filled square is a first run, and a hollow
    square is a second run."
  - "**crash here** marks the step where the process dies. Choose whether the
    tool had already acted."
  - "**Restart** runs every step again. **Checkpoint** continues from the first
    step with no recorded result."
  - "**Checkpoint + keys** also sends the same key on a repeat, so the receiver
    drops it."
  - "**Bold, underlined text** marks an effect the customer gets twice."
  - "This is a toy. It assumes the agent asks for the same calls after a crash."
  - "Choose **Checkpoint**, crash at step 4 after the tool acts, and read the
    refund row. Then move the crash to before the tool acts."
```

_Figure: A checkpoint shrinks the repeated work to at most one step, and the key
protects that step._

The figure opens on the gap. The refund went out, the process died, and the
checkpoint has no result for step 4. The two attempts make 7 calls for a 6-step
job, and the customer gets 2 refunds. Now move the crash to before the tool
acts. The checkpoint looks exactly the same, but this time the repeat is needed.
With a key the agent need not tell the two cases apart, because the receiver
drops a second copy.

### State outside the sandbox

A _sandbox_ is an isolated machine or container where the agent runs commands
and edits files. If the loop, its history, and the files all live in one
container, losing the container loses the run. Anthropic describes exactly this
in its first hosted design and then split it in three[^managed]:

```mermaid
flowchart TD
    accTitle: Three parts of a hosted agent
    accDescr: The harness calls the model, appends events to a session log, and sends tool calls to a sandbox or an external service.
    M["Model"] <--> H["Harness<br/>(holds no state)"]
    H -->|"append and read"| L["Session log<br/>(durable)"]
    H -->|"tool call"| S["Sandbox<br/>(replaceable)"]
    H -->|"tool call"| P["Proxy with<br/>credentials"]
    P --> X["External service"]
```

_Figure: Either the harness or the sandbox can die and be replaced, because the
record lives in neither._

- **The session log** is append-only. A new harness reads it and continues from
  the last event[^managed].
- **The sandbox** is called like any other tool. If it dies, the harness reports
  a tool error to the model and can create a new one from a recipe[^managed].
- **Credentials** stay out of reach of code that the model wrote. A proxy adds
  them to calls to external tools. Git access is set up so that the agent never
  handles the token[^managed].

The log is not the context window. It keeps everything, and the harness chooses
which part the model sees on each call[^managed]. That choice is
[context engineering](./context-engineering.md), and you can change it later
because nothing was thrown away. A new sandbox does not bring back files that
were only in the old one, so commit and push the work, or save the disk.

### Keeping it honest

An agent that judges its own work tends to approve it. Anthropic reports that
agents praised their own output even when a person found it mediocre[^design].
Three habits help.

**Start every requirement as failed.** In Anthropic's harness the first session
turns the request into a list of end-to-end behaviors, more than 200 for one
chat application, each with `"passes": false`. Later sessions are told to change
only that flag. They kept the list as JSON because the model was less likely to
rewrite it than Markdown[^effective]. In that harness the coding agent flips the
flag itself after testing, so the next habit still matters.

**Let someone else check.** A separate
[evaluator](./agents-and-workflows.md#evaluator-and-optimizer) with a fresh
context uses the product as a user would, and returns what failed. It is a model
too, so it also leans lenient. Anthropic needed several rounds of prompt tuning
before its evaluator graded reasonably[^design]. Where a test, a build, or a
database query can decide, use it, because it does not lean lenient.

**Take small steps.** One requirement at a time means a session that runs out of
context leaves one half-finished thing, which the next session can find and
repair[^effective].

Each habit costs time and tokens, and the need changes with the model. In one
Anthropic run with Claude Opus 4.5, published in 2026, a solo agent took 20
minutes and cost \$9. The harness with a planner, a generator, and an evaluator
took 6 hours and \$200. That is 18 times as long and about 22 times the cost.
The author judged the second result clearly better. With Claude Opus 4.6 he
could remove parts of the harness. The evaluator was then worth its cost only on
tasks the model could not do reliably alone[^design].

### Schedules, waiting, budgets, and stop

A long job also spends long stretches doing nothing. Do not keep a process and a
context alive while waiting for a person or a build. Save a checkpoint, end, and
start again when the event arrives. Google's kit can resume a paused
long-running tool call when your application sends it the result[^adk].

A _schedule_ or an event can also start a run. As of December 2026, Claude
Code's cloud scheduled tasks, a research preview, start on a timer, an HTTP
call, or a GitHub event. Their documentation notes that the saved prompt is not
[approval from a person](../evaluation-and-safety/agent-permissions-and-sandboxing.md#asking-a-person)
for actions during the run[^routines]. Design each scheduled run like a new
session: it reads the records, and it does nothing if the work is already done.

A run also needs two ways to end from outside:

- **A budget** caps turns, time, or money. Anthropic's Managed Agents, as a beta
  in December 2026, check a dollar cap between model requests. The request in
  flight completes, so spend can pass the cap slightly. The session then pauses
  with its history and sandbox kept[^budgets].
- **A stop button** cancels the work in progress. OpenAI's Responses API, for
  example, has a call that cancels a background response[^openai-bg].

Stopping does not undo anything a tool already did. So a stopped run also needs
the record of what it changed. The limits inside one loop are covered in
[stopping](./agent-loop.md#stopping).

## Trade-offs

- **One long context or fresh sessions.** Compaction keeps continuity. A reset
  gives a clean context but depends on the handoff being complete. Anthropic
  needed resets for Claude Sonnet 4.5, which wrapped up early near its context
  limit, and dropped them for Claude Opus 4.5[^design]. So use resets if your
  own model wraps up early too, and compaction if it does not.
- **Checkpoint often or rarely.** Each checkpoint costs a write and some agent
  effort. Rare checkpoints cost repeated model calls after a failure. A good
  boundary is after every side effect and every finished requirement.
- **Autonomy or approval.** A run that waits for a person at each step is safe
  and slow. Ask before actions that cannot be undone, and let the rest run.
- **A long run or many short ones.** Independent items fit a queue of short
  runs, or [subagents](./multi-agent-systems.md). Dependent steps need one run.

### What measured task length tells you

METR, a research nonprofit, defines a model's **50% time horizon**. It is the
length of task that the model completes half the time, measured by how long the
task takes a skilled human[^paper]. In its 2025 paper the horizon had doubled
about every seven months since 2019. The authors noted that it may have sped up
from 2024[^paper].

A November 2026 update added harder tasks. On the old and new tasks together it
found a doubling about every 3.6 months, with a 95% interval of 2.1 to 4.9
months. METR calls this similar to its previous estimate of 105 days on the
older tasks alone. For most of the new tasks, the human time is a researcher's
estimate and not a timed run[^q4].

Read these numbers with their limits, which METR states itself[^limits][^q4]:

- **It is not running time.** A two-hour horizon describes two hours of human
  work. Agents that succeed are usually much faster than the human.
- **Half is a low bar.** A task at the horizon fails one time in two. Work that
  must be right needs far shorter tasks or a check.
- **The error bars are wide.** For Claude Opus 4.5, METR's early estimate was 4
  hours 49 minutes, with a 95% interval from under 2 hours to over 20.
- **The tasks are clean.** They are mostly self-contained software and research
  tasks with automatic scoring. Your work has more context and vaguer goals, and
  agents did worse on messier tasks[^paper].
- **The test itself moves.** METR reports that by 2026 models had saturated the
  older task set. It also warns that test environments resemble training
  environments, so scores may overstate real ability[^q4].

So use the trend to revisit your assumptions every few months. Use
[your own tasks and your own checks](../evaluation-and-safety/agent-evaluation.md)
to decide what to delegate.

## Worked example

The givens of this exercise: an agent must upgrade a logging library in 30
services overnight and open one pull request for each. One service takes 12
minutes and \$0.80 of model use. The process can be killed by a deploy at any
time.

1. **Size the run.** 30 × 12 minutes is 6 hours, and 30 × \$0.80 is \$24. Six
   hours is long enough that a crash is a normal event to plan for.
2. **Write the requirements.** The list has 30 rows, one per service, each with
   `passes: false`. A row passes only when the build and tests succeed and a
   pull request exists. "Upgrade the services" now has a count.
3. **Checkpoint per service.** Suppose the process dies during service 25.
   Starting over repeats 24 services, which is 288 minutes and \$19.20. Resuming
   from the list repeats at most one service, 12 minutes and \$0.80.
4. **Guard the side effect.** The agent may die after opening a pull request and
   before marking the row. So the branch name is fixed per run and service, and
   the tool looks for a pull request on that branch before creating one.
5. **Start each session the same way.** Read the list and the progress notes,
   check the last open branch, then take the first failing row.
6. **Check outside the writer.** The pipeline runs the tests. A second agent
   with a fresh context reads each change for skipped or weakened tests, because
   an agent can
   [pass a check by weakening it](../agentic-coding/verification-loops.md#when-the-agent-games-the-check).
7. **Bound it.** Set the budget to \$36, which leaves \$12 above the estimate
   for retries and for the second agent's reading. After three failures on one
   service, mark it blocked, note why, and move on. A person can cancel the run
   at any point.

```mermaid
stateDiagram-v2
    accTitle: The states of one service in the run
    accDescr: A failing row is worked on, then passes, or after three failures becomes blocked. A crash returns a row in progress to failing.
    [*] --> Failing
    Failing --> Working: session<br/>picks it
    Working --> Failing: crash or a<br/>failed check
    Working --> Passed: checks pass,<br/>PR exists
    Failing --> Blocked: third<br/>failure
    Passed --> [*]
    Blocked --> [*]
```

_Figure: Every row ends as passed or blocked, so "done" is something you can
count._

What this does not solve: the tests may not cover the behavior that the new
library changes, so a person still reviews the pull requests. The result is a
run that loses at most one service to a crash and cannot report success for work
that failed its checks.

## In an interview

Bring this up when a design has an agent working longer than one request:
migrations, research jobs, incident follow-up. Say it in this order. State lives
outside the model. Sessions can restart at any time. Side effects need keys.
"Done" is decided by checks. There is a budget and a stop.

Expect these follow-ups:

- _Is this not just a workflow engine?_ The engine gives you the record, the
  replay, and the waiting. It does not know whether the agent's work is right,
  and it still runs side effects at least once.
- _Why not one huge context window?_ It does not survive a dead process, and
  long inputs have their own quality problem, called
  [context rot](../model-foundations/context-windows.md#context-rot).

## Self-check

<details>
<summary>A resumed agent sends a customer a second email. The run had checkpoints. How?</summary>

The process died after the send and before the checkpoint recorded it. On resume
the step looked unfinished. A checkpoint needs an idempotency key, or a lookup
before sending, to close this gap.

</details>

<details>
<summary>What should a new session do before it writes any code?</summary>

Read the plan, progress notes, and history, then run a basic check of the
current state. The notes can be wrong, and new work on a broken base makes it
worse.

</details>

<details>
<summary>Why start every requirement as failed?</summary>

"Done" then means that every flag was turned by a check. A session cannot look
at some finished work and conclude that the whole job is finished.

</details>

<details>
<summary>A model has a 50% time horizon of 4 hours. Can you leave it alone for 4 hours?</summary>

The number says nothing about running time. It means the model succeeds half the
time on tasks, from a particular benchmark, that take a skilled human 4 hours.

</details>

## Related

- [Context Compaction](./context-compaction.md) — how one run gets past a full
  context window.
- [Agent Harness](./agent-harness.md) — the program that writes and reads these
  records.
- [Agent Memory](./agent-memory.md) — what an agent keeps between runs, beyond
  one task.
- [Saga Pattern](../../system-design/concurrency-and-transactions/saga.md) —
  resuming a multi-step process and undoing its finished steps.
- [API Design](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
  — how a receiver makes a repeated request harmless.
- [Design a Cloud Coding Agent](../../system-design/interview-problems/coding-agent-service.md)
  — these ideas inside a full system design.

## Sources

[^effective]:
    Young, J., Anthropic. "Effective harnesses for long-running agents."
    Engineering blog, 2025.
    <https://www.anthropic.com/research/effective-harnesses-for-long-running-agents>

[^design]:
    Rajasekaran, P., Anthropic. "Harness design for long-running application
    development." Engineering blog, 2026.
    <https://www.anthropic.com/research/harness-design-long-running-apps>

[^managed]:
    Martin, L., Cemaj, G., and Cohen, M., Anthropic. "Scaling Managed Agents:
    Decoupling the brain from the hands." Engineering blog, 2026.
    <https://www.anthropic.com/research/managed-agents>

[^codex]:
    Choi, D., OpenAI. "Run long horizon tasks with Codex." OpenAI developers
    blog, 2026.
    <https://developers.openai.com/blog/run-long-horizon-tasks-with-codex>

[^temporal]:
    Temporal. "Activity Definition." Documentation. Accessed December 2026.
    <https://docs.temporal.io/activity-definition>

[^adk]:
    Google. "Resume stopped agents." Agent Development Kit documentation.
    Accessed December 2026. <https://adk.dev/runtime/resume/>

[^stripe]:
    Stripe. "Idempotent requests." API reference. Accessed December 2026.
    <https://docs.stripe.com/api/idempotent_requests>

[^mcp]:
    Model Context Protocol. "Schema Reference", `ToolAnnotations`, specification
    version 2026-07-28.
    <https://modelcontextprotocol.io/specification/2026-07-28/schema>

[^budgets]:
    Anthropic. "Session budgets." Claude Managed Agents documentation. Accessed
    December 2026. <https://platform.claude.com/docs/en/managed-agents/budgets>

[^openai-bg]:
    OpenAI. "Background mode." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/background>

[^routines]:
    Anthropic. "Automate work with scheduled tasks." Claude Code documentation.
    Accessed December 2026. <https://code.claude.com/docs/en/routines>

[^drift]:
    Arike, R., Donoway, E., Bartsch, H., and Hobbhahn, M. "Technical Report:
    Evaluating Goal Drift in Language Model Agents." arXiv, 2025.
    <https://arxiv.org/abs/2505.02709>

[^overclaim]:
    Smyth, N. and others. "Quantifying Overclaiming Propensity in Frontier LLM
    Agents." arXiv preprint, 2026. <https://arxiv.org/abs/2609.20812>

[^paper]:
    Kwa, T. and others, METR. "Measuring AI Ability to Complete Long Software
    Tasks." arXiv, 2025, revised 2026. <https://arxiv.org/abs/2503.14499>

[^limits]:
    Kwa, T., METR. "Clarifying limitations of time horizon." Research
    note, 2026. <https://metr.org/notes/2026-01-22-time-horizon-limitations/>

[^q4]:
    Kinniment, M. and others, METR. "AI R&D-relevant model capabilities are
    improving rapidly and are getting harder to measure." 2026.
    <https://metr.org/blog/2026-11-20-q4-2026-capability-update/>
