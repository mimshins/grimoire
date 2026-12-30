---
title: Subagents and Multi-Agent Systems
summary:
  Splitting work across agents with separate contexts buys room and parallel
  speed, and costs extra tokens and shared knowledge.
type: concept
status: reviewed
tags: [llm, agents]
last-verified: 2026-12-30
aliases: [subagent, multi-agent system]
terms:
  Agent handoff: "#handoffs"
  A2A protocol: "#agents-from-different-owners"
requires:
  - ./agent-loop.md
  - ./context-engineering.md
---

# Subagents and Multi-Agent Systems

## TL;DR

- A _subagent_ is an agent that another agent starts for one task. It works in
  its own context and returns a short report.
- You gain a clean context, parallel work and a narrower set of tools. You lose
  what the parent knows and did not write down.
- Split where parts need little from each other. Reading and checking split
  well, while several agents writing one thing tend to clash.
- Extra agents mean extra tokens. Studies that hold the budget equal often find
  that one agent does as well or better.
- The _A2A protocol_ lets agents from different owners send each other tasks
  without sharing their memory or tools.

## Why it matters

An [agent](./agent-loop.md) is a model that calls tools in a loop, and
everything it reads stays in its context. Suppose it searches twenty files to
find one function. All twenty stay in front of the model while it writes the
fix, which takes room and can
[lower quality](../model-foundations/context-windows.md#context-rot).
Independent investigations that each take several steps also queue up behind one
another.

A second agent solves both problems, because it can do the searching in a
separate context and hand back only the answer. The new problem is that it knows
only what it was told. Two agents told half the story each can produce two
halves that do not fit.

## How it works

### Subagents

The agent you talk to is the _lead_, and the agents it starts are its _workers_,
or subagents. Starting one looks like a
[tool call](../building-with-models/tool-calling.md) to the lead: the input is a
task, and the result is text. Behind it, a whole agent loop runs.

Claude Code's documentation gives reasons to do this. It keeps search results
and logs out of the main conversation. It limits which tools a worker can use.
It can also send simple work to a cheaper model[^ccsub]. A tool limit is a
safety measure too. A reviewer with no tool that can write, including a shell,
cannot edit by mistake.

A subagent usually starts without the lead's conversation. This is the point of
it, and also the cost. The lead may know that the user rejected one library an
hour ago, and the worker will happily propose it unless the task says so. Some
tools can also _fork_ a subagent that inherits the conversation, as Claude Code
does[^ccsub].

### The shapes

Four arrangements cover most designs. The names differ between vendors.

| Shape             | Who decides the next step          | Fits when                                        |
| ----------------- | ---------------------------------- | ------------------------------------------------ |
| Lead with workers | The lead plans and merges          | Parts are independent and each returns a report  |
| Chain of handoffs | Whoever holds the conversation     | One request needs one specialist at a time       |
| Team of peers     | Each agent claims from a task list | Long parts that need messages between workers    |
| Debate            | Agents answer, then criticize      | Rarely: test it against plain repeated answering |

**Lead with workers** is the common one. Anthropic's Research feature works this
way: a lead plans, starts several searchers at once, and combines what they
find[^research]. The code-level pattern is
[orchestrator and workers](./agents-and-workflows.md#orchestrator-and-workers).

```mermaid
sequenceDiagram
    accTitle: A lead with two workers
    accDescr: The lead plans and sends each worker its own brief. The workers work at the same time in separate contexts and return short reports, which the lead checks and merges into one answer.
    actor User
    participant Lead
    participant A as Worker A
    participant B as Worker B
    User->>Lead: Question
    Note over Lead: Plan and split
    Lead->>A: Brief 1
    Lead->>B: Brief 2
    Note over A,B: Both work at once,<br/>each in its<br/>own context
    A-->>Lead: Short report
    B-->>Lead: Short report
    Note over Lead: Check and merge
    Lead-->>User: Answer
```

_Figure: A worker starts from its brief, and only its report comes back._

The two reports are all that the lead learns from its workers. If Worker A read
nineteen of twenty files and does not say so, nothing in the lead's context
shows the gap. The lead can then merge the report as if it covered all twenty.

**Team of peers** keeps workers alive across many tasks. Claude Code has such
agent teams, experimental as of December 2026. Teammates claim tasks from a
shared list and message each other. The documentation warns that two teammates
who edit one file overwrite each other[^teams].
[Parallel Coding Agents](../agentic-coding/parallel-coding-agents.md) covers
running many coding agents on one repository.

**Debate** asks several model instances to answer, read the others' answers and
revise. A 2025 study tested five debate methods on nine benchmarks with four
models from 2024. It compared them with one model that thinks step by step, and
with a majority vote over several such answers. Debate often failed to beat
these, even when it used more computation, although it usually beat asking for
the answer directly. Mixing two different models in a debate helped[^debate].

A related shape has one agent produce and a second one check, which is
[evaluator and optimizer](./agents-and-workflows.md#evaluator-and-optimizer).
Cognition reports that its code reviewer works best when it does not share the
author's context. One reason it gives is that the reviewer must reason backward
from the code[^working].

### Handoffs

A _handoff_ moves the conversation itself to another agent. In a support system,
a first agent reads the question and hands it to a refund agent, which then
talks to the user. In the OpenAI Agents SDK, the model sees each handoff as a
tool, such as `transfer_to_refund_agent`. By default the new agent sees the
entire history, and an input filter can remove parts of it[^handoffs].

To tell a handoff from a subagent, ask who speaks to the user next. A subagent
call returns control to the caller. After a handoff, control stays with the new
agent, which sees the history unless a filter removes it. Anthropic advises a
full handoff only when the specialist must talk to the user directly[^fold].
Also treat the history as data you are sending somewhere, because the SDK's
documentation notes that compacting it does not remove sensitive
content[^handoffs]. A handoff between sessions of the _same_ work, to escape a
full context, is
[a context handoff](./context-compaction.md#handoff-to-a-fresh-context).

### Writing the task

The brief is all the worker knows, so vague briefs fail. Anthropic reports that
short instructions such as "research the semiconductor shortage" made its
workers repeat each other's searches. Its fix was to give each worker an
objective, an output format, guidance on tools and sources, and clear
boundaries[^research]. A good brief also carries the choices already made.

```text
Objective: Find every caller of `send_invoice` that ignores its error.
Why: We are making the error type stricter and must fix these callers.
Already decided: Errors propagate. Do not suggest retries.
Scope: services/billing only. Another agent covers services/orders.
Tools: search and read. Do not edit.
Return: one line per caller as path:line and what it does with the error.
State what you did not check.
```

Ask for a return that the lead can act on without redoing the work:

- the answer first, in a fixed shape
- evidence the lead can check, such as file paths, links or test output
- what was not done or not verified
- for large results, a file path instead of the content

The last point matters because every retelling loses detail. Anthropic advises
that workers store large outputs and return a reference, so the lead does not
copy them through its own context[^research]. To the lead the report is input
rather than an order. Claude Code labels it that way and says that instructions
inside it carry no authority[^ccsub].

The opposite mistake is also real. Cognition reports that its managing agents
tended by default to prescribe too much, which backfired when the manager knew
little about the codebase[^working]. State the goal and the fixed choices, and
leave the method open unless you know it.

### Agents from different owners

So far one team owns every agent. Now suppose your travel agent must book
through an airline's agent. You cannot read its prompt or call its tools, and
you should not have to.

The _Agent2Agent_ (A2A) protocol covers this case. Its specification describes
communication between independent agents that may be opaque to each other. They
need no access to each other's internal state, memory or tools[^a2aspec]:

1. The remote agent publishes an _Agent Card_, a JSON document with its
   identity, skills, address and required authentication. One standard place for
   it is `/.well-known/agent-card.json`.
2. The client sends a message. The remote agent may answer directly, or create a
   _task_ with an ID and a status.
3. A task can work for a long time. It can also pause to ask for more input or
   for authorization.
4. Results come back as _artifacts_, such as a document or structured data.

Your travel agent finds the airline's card and asks for a seat to Lisbon on 4
May. The airline's agent creates a task, and later pauses it to ask for the
passenger's name. Your agent answers, and the ticket comes back as an artifact.
How the airline chose the seat stays hidden.

The same operations map to JSON-RPC, gRPC and plain HTTP with JSON[^a2aspec].
Version 1.0 shipped in March 2026[^aaif]. An Agent Card can be signed, so a
client can check who published it. Signing is optional[^a2aspec]. As of December
2026 the latest release is the patch 1.0.1, from May 2026[^a2arel].

Google launched A2A in April 2025 and then donated it to the Linux Foundation.
On 17 August 2026 it joined the Agentic AI Foundation, which also hosts the
[Model Context Protocol](./model-context-protocol.md)[^aaif]. A technical
steering committee runs the project. As of December 2026, nine companies hold
one seat each[^gov]. MCP connects an agent to tools and data. A2A connects an
agent to another agent that decides for itself how to do the work[^a2aspec].

A signature proves who published a card. It does not make the remote agent's
output safe, so check it as you would any outside input.
[Prompt Injection](../evaluation-and-safety/prompt-injection.md) covers the
defenses.

## Trade-offs

### What it costs

Every worker needs its own instructions, reads its own material and writes a
report that the lead reads again. The reports from real systems are not on the
same scale, so read each with its unit:

| Source                        | What was measured                   | Reported cost                              |
| ----------------------------- | ----------------------------------- | ------------------------------------------ |
| Anthropic, 2025[^research]    | Its research system, against a chat | About 15 times the tokens (one agent: 4)   |
| Claude Code docs[^teams]      | Agent teams against one session     | Significantly more, growing with team size |
| Kim et al., 2025–2026[^scale] | Four team designs against one agent | 1.6 to 6.2 times the turns of reasoning    |

Anthropic also reports that its team beat a single agent by 90.2% on an internal
research test. The lead was Claude Opus 4 and the workers were Claude Sonnet 4.
It reports too that token use alone explained 80% of the variation in scores on
a browsing benchmark[^research]. So part of a team's gain can come from spending
more tokens, and a [fair test](../evaluation-and-safety/agent-evaluation.md)
gives one agent the same amount.

### When a team does worse than one agent

A study from Google and MIT gave one agent and four team designs the same
prompts and tools, in 260 configurations over six benchmarks[^scale]. The
authors say the computing budget was matched too, although the teams still took
more turns. _Independent_ agents work alone and have their answers concatenated.
_Centralized_ ones report to a lead, _decentralized_ ones debate, and _hybrid_
ones do both. These are changes relative to one agent:

| Task                                     | Independent | Centralized | Decentralized | Hybrid |
| ---------------------------------------- | ----------- | ----------- | ------------- | ------ |
| Financial analysis, parts split          | +57%        | +80.8%      | +74.5%        | +73.1% |
| Planning, each step needs the one before | −70%        | −50.3%      | −41.5%        | −39.1% |

On the software benchmark, SWE-bench Verified, all four were slightly to clearly
worse, from −2% to −15%, on a sample of only 20 tasks. The authors also report
that extra agents tended to hurt once one agent alone already succeeded more
than about 45% of the time. They call this their firmest finding. The models
were from the GPT-5, Gemini 2 and Claude 3.7 to 4.5 families, so newer ones may
shift these numbers.

A Stanford study gave both designs the same budget of reasoning tokens on
questions that need several facts in a row. One agent matched or beat five team
designs across three model families[^budget]. One exception is instructive. In a
test on one model, the authors replaced 70% of the text it worked from with junk
or mask symbols. A team working step by step then did better, which suggests
that splitting work can help when one context goes bad.

### Writes and reads

In 2025, Cognition argued against parallel agents because actions carry implicit
decisions. Two workers who each build part of a game can pick two visual
styles[^dont]. In 2026 the same author reported systems that work, on one
condition: extra agents contribute judgment while writing stays with one
agent[^working].

Anthropic moved in a similar direction. Its October 2026 guide compares designs
in several enterprise deployments. One agent that loads
[instructions on demand](./context-engineering.md#loading-on-demand) often did
better than domain subagents. It won on quality, and often on cost and
latency[^fold]. It keeps subagents for three cases: context that is measurably
bloated, independent parallel work, and tool or instruction conflicts. It also
warns against giving each human team its own subagent. That copies the
organization chart into the system, as
[Conway's law](../../software-engineering/architecture/microservices.md#conways-law)
predicts.

The earlier patterns post names the same weakness in the lead-with-workers
shape. A finding that matters to a sibling must travel through the lead. After
several such relays, key details are often lost or summarized away[^patterns].

## Failure modes

A 2025 study labeled 1,642 run logs from seven open-source multi-agent
frameworks. Their failure rates ran from 41% to 86.7%. It sorted the failures it
found into three groups. About 44% came from system design and 32% from agents
misaligned with each other. Weak checking made up the other 24%[^mast]. The
study did not compare against a single agent, and its systems and models are
older now.

| Failure                 | What you see                             | What limits it                             |
| ----------------------- | ---------------------------------------- | ------------------------------------------ |
| Duplicated work         | Two workers run the same searches        | A scope line that names who covers what    |
| Contradictory choices   | Parts that each work and do not fit      | Decide shared points before splitting      |
| Errors spreading        | A wrong claim becomes a premise          | Require evidence, check before merging     |
| Endless activity        | Agents keep replying to each other       | A time budget or another stop[^patterns]   |
| Early "done"            | A verifier approves after a shallow look | Name the tests it must run                 |
| Shared resource clashes | One worker overwrites another            | One owner per file, or [compare-and-set][] |

Duplicated work and endless activity show up on the bill. A wrong claim that
becomes a premise is harder to see, because the final answer can still look
finished. An early "done" from the verifier removes the check that could have
caught it.

Errors spread differently by shape. The Google and MIT study estimated an error
factor from run logs, with one agent as 1. It defines the factor as the extra
work that coordination failures cause. It got 17.2 for independent teams and 4.4
for teams with a lead that checks. The share of failed tasks differed far less,
at about 1.1 to 1.3 times that of one agent[^scale].

[compare-and-set]:
  ../../system-design/concurrency-and-transactions/atomic-operations.md#compare-and-set

To debug any of these you need to
[see which agent said what to whom](../evaluation-and-safety/llm-observability.md#what-to-record-for-an-agent-run),
so record one [trace](../../system-design/operations/distributed-tracing.md)
across the lead and its workers.

## Worked example

**The situation.** A coding agent must move six modules to a new error type.
Each module takes 4 minutes and 20,000 tokens. A lead spends 1 minute and 4,000
tokens on a plan and 1 minute on merging. Each worker costs 8,000 tokens to
brief and 3,000 to report. Each module also reuses the error format chosen by
the one before, and two such modules built by different workers always clash.
The lead redoes a clashing module, and then every later module that copied it.
All of these are givens of a toy model, computed by
`scripts/experiments/multi-agent-systems.ts`. It assumes the lead catches every
clash, which favors the team. It also ignores that one agent's context grows as
it goes, which counts against the single agent.

**Step 1 — Price one agent.** Six modules in a row take 24 minutes and 120,000
tokens, with no conflicts.

**Step 2 — Price the naive team.** Six workers run at once, then the lead finds
that the last five modules must be redone, one after another. That takes 26
minutes and 290,000 tokens. It is slower than one agent and uses 2.4 times the
tokens. Set the figure to "each on the one before" with 6 workers to see it.

```figure
name: agent-team
alt:
  A timeline comparing one agent with a lead and workers on six parts, with a
  table of time, tokens and conflicts for both.
guide:
  - "**P1 to P6** are the six parts of the task, placed where they run in time."
  - "**The empty blocks in the lead's row** are planning and merging."
  - "**A dashed block with !** is a part the lead redoes, because it was built
    apart from a part it depends on, or depends on a redone part."
  - "**The table** compares both designs. All costs are invented, so read the
    direction and not the values."
  - "Choose two pairs and compare 2 workers with 3. With 2, each pair stays
    inside one worker and nothing is redone."
```

_Figure: A team pays off when the split follows the dependencies, and pays for
each dependency it cuts._

The figure opens on an easier task, where only P3 needs P2 and P5 needs P4. With
3 workers, both pairs fall across two workers. The lead redoes P3 and P5, and
the team needs 18 minutes and 197,000 tokens. With 2 workers, each pair stays
together, and the team needs 14 minutes and 146,000 tokens. Six workers also
take 14 minutes, but they use 230,000 tokens. So choose the split first, and let
it decide the number of workers.

**Step 3 — Remove the dependency.** The modules depend on one decision, the
error format. Let the lead settle it first, which costs about one module: 4
minutes and 20,000 tokens. Then the six workers are independent, assuming the
written format really covers every case. The total is 10 minutes and 210,000
tokens.

**Step 4 — Decide what you are buying.** The team now saves 14 minutes for
90,000 extra tokens, 1.75 times the single agent. That is worth it when someone
is waiting. For a job that runs overnight, one agent is the better choice.

**Step 5 — Write the briefs.** Each names its module, pastes the agreed format,
forbids edits outside the module and asks for the test output.

**Step 6 — Check before merging.** The lead runs the whole test suite, or one
reviewer with a clean context reads the combined change. A worker's "done" is a
claim until then.

**What this did not solve.** Workers that edit one repository at once still need
[separate copies](../agentic-coding/parallel-coding-agents.md#one-worktree-each)
of it, and the model cannot tell you whether step 3's format was complete. The
naive team lost on time and tokens. Settling the shared choice first made it
faster, at a known price.

## In an interview

Bring it up when a design has more work than fits one context, or parts that can
run at the same time. A short answer is:

> I start with one agent. I add subagents for reading or checking that would
> flood its context, or for parts that do not depend on each other. Writing
> stays in one place, and I measure both designs on the same tasks.

Follow-ups to expect:

- **Why is a multi-agent score not enough?** The team usually spent more tokens.
  Compare against one agent with the same budget, or one that answers several
  times[^debate][^scale].
- **What goes in the brief?** Goal, decisions already made, boundaries, tools
  and the shape of the answer.
- **Handoff or subagent?** A handoff moves the conversation, a subagent returns
  to the caller.
- **MCP or A2A?** Tools and data against another owner's agent.

## Self-check

<details>
<summary>What does a subagent give you, and what does it lose?</summary>

It gives a clean context, the chance to run in parallel and a narrower set of
tools. It loses everything the parent knows that the brief does not say.

</details>

<details>
<summary>Six workers each write one module and the results do not fit. What do you change first?</summary>

Settle the shared choices before splitting, or put dependent modules in one
worker. More messages between workers treat the symptom.

</details>

<details>
<summary>A team scores higher than one agent. What must you check before adopting it?</summary>

How many tokens and attempts each used. With equal budgets the gain may vanish,
as it often did in the studies above.

</details>

<details>
<summary>A support agent must let a refund specialist talk to the user. Handoff or subagent, and what do you check?</summary>

A handoff, because control moves to the specialist. Check what history it
receives, since by default it can be all of it, including sensitive data.

</details>

## Related

- [Agents and Workflows](./agents-and-workflows.md) — the fixed patterns to try
  before letting agents decide.
- [Context Engineering](./context-engineering.md) — the budget that makes a
  second context worth paying for.
- [Context Compaction](./context-compaction.md) — the other answer to a full
  context, without a second agent.
- [Agent Harness](./agent-harness.md) — the program that starts workers and
  enforces their limits.
- [Model Context Protocol](./model-context-protocol.md) — connects agents to
  tools, where A2A connects them to agents.
- [Long-Running Agents](./long-running-agents.md) — how work survives when a
  team runs for hours.

## Sources

[^research]:
    Anthropic. "How we built our multi-agent research system." Engineering
    post, 2025. <https://www.anthropic.com/research/multi-agent-research-system>

[^patterns]:
    Anthropic. "Multi-agent coordination patterns: Five approaches and when to
    use them." 2026.
    <https://claude.com/resources/articles/multi-agent-coordination-patterns>

[^fold]:
    Diane Sarkis. "Building agents: When to fold subagents into your main agent
    loop." Anthropic, 2026.
    <https://claude.com/resources/articles/building-agents-when-to-fold-subagents-into-your-main-agent-loop>

[^dont]:
    Walden Yan. "Don't Build Multi-Agents." Cognition, 2025.
    <https://cognition.com/blog/dont-build-multi-agents>

[^working]:
    Walden Yan. "Multi-Agents: What's Actually Working." Cognition, 2026.
    <https://cognition.com/blog/multi-agents-working>

[^ccsub]:
    Anthropic. "Create custom subagents." Claude Code documentation. Accessed
    December 2026. <https://code.claude.com/docs/en/sub-agents>

[^teams]:
    Anthropic. "Orchestrate teams of Claude Code sessions." Claude Code
    documentation. Accessed December 2026.
    <https://code.claude.com/docs/en/agent-teams>

[^handoffs]:
    OpenAI. "Handoffs." OpenAI Agents SDK documentation. Accessed December 2026.
    <https://openai.github.io/openai-agents-python/handoffs/>

[^debate]:
    Hangfan Zhang et al. "Stop Overvaluing Multi-Agent Debate -- We Must Rethink
    Evaluation and Embrace Model Heterogeneity." arXiv, 2025.
    <https://arxiv.org/abs/2502.08788>

[^scale]:
    Yubin Kim et al. "Towards a Science of Scaling Agent Systems." arXiv, 2025,
    revised 2026. <https://arxiv.org/abs/2512.08296>

[^a2arel]:
    A2A Project. "Release v1.0.1." GitHub, 2026.
    <https://github.com/a2aproject/A2A/releases/tag/v1.0.1>

[^budget]:
    Dat Tran and Douwe Kiela. "Single-Agent LLMs Outperform Multi-Agent Systems
    on Multi-Hop Reasoning Under Equal Thinking Token Budgets." arXiv, 2026.
    <https://arxiv.org/abs/2604.02460>

[^mast]:
    Mert Cemri et al. "Why Do Multi-Agent LLM Systems Fail?" NeurIPS Datasets
    and Benchmarks, 2025. <https://arxiv.org/abs/2503.13657>

[^a2aspec]:
    A2A Project. "Agent2Agent (A2A) Protocol Specification." Accessed
    December 2026. <https://a2a-protocol.org/latest/specification/>

[^aaif]:
    Agentic AI Foundation. "A2A joins AAIF's open agentic stack." 2026.
    <https://aaif.io/blog/a2a-joins-aaif>

[^gov]:
    A2A Project. "Agent2Agent (A2A) Governance." Accessed December 2026.
    <https://github.com/a2aproject/A2A/blob/main/GOVERNANCE.md>
