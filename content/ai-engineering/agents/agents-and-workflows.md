---
title: Agents and Workflows
summary:
  In a workflow your code decides the next step and in an agent the model does,
  which changes how predictable, costly and reliable the system is.
type: concept
status: reviewed
tags: [llm, agents]
last-verified: 2026-12-30
aliases: [AI agent, agentic workflow]
terms:
  Prompt chaining: "#prompt-chaining"
  Orchestrator-workers: "#orchestrator-and-workers"
  Evaluator-optimizer: "#evaluator-and-optimizer"
requires:
  - ../building-with-models/tool-calling.md
---

# Agents and Workflows

## TL;DR

- In a **workflow**, your code decides which step comes next. In an **agent**,
  the model makes that choice based on the results it gets.
- Between one model call and an agent lie five common patterns: chaining,
  routing, parallel runs, orchestrator and workers, and evaluator and optimizer.
- Multiply the success rates of independent steps. At 95% per step, all twenty
  steps succeed only 36% of the time.
- A check can make a task more reliable if it fixes more wrong results than it
  breaks right ones.
- Start with one call. Add structure when a measurement shows that you need it,
  and hand control to the model only when you cannot write the path down.

## Why it matters

A support team wants software that answers refund emails. One model call can
draft a polite reply, but it needs the order record to know whether the order
shipped. Handling a refund also means checking the policy and deciding whether
to issue a payment. Somebody has to decide the order of those steps.

If your code decides it, you can test each path, predict the bill and say what
happens on a bad day. But you must foresee the paths. If the model decides it,
the system can handle a case you did not foresee. It can also take a path you
never tested, spend more, and fail in new ways.

The choice is about _control flow_, which means the order in which steps run. It
matters more than which library you use, because it decides how you test, budget
and debug the system.

## How it works

### Workflow or agent

Two systems receive the same refund email. In the first, your code always looks
up the order, checks the policy and drafts a reply. The second gives the model
those actions as tools, plus a search of the customer's earlier emails. The
model looks up the order, finds two that could match, and decides to search the
emails before it goes on. Nobody wrote that path down.

Anthropic, a model vendor, draws the line like this. _Workflows_ are systems
where language models and tools run through predefined code paths. _Agents_ are
systems where the model directs its own process and
[tool use](../building-with-models/tool-calling.md)[^anthropic]. The post dates
from 2024 and was still online in December 2026.

The words are not settled. OpenAI calls an agent a system that independently
accomplishes tasks for you. It uses "workflow" for any sequence of steps that
meets a user's goal, whoever chooses the steps[^openai]. In an interview, say
who chooses the next step, and the vocabulary stops mattering.

Newer products blur the line further. In Anthropic's Claude Code, a "dynamic
workflow" is a script that the model writes for your task and a runtime then
executes[^claudeworkflows]. The model plans the path, and code follows it for
that run.

You can put one agent step inside a workflow and still keep the overall path in
code. The research survey CoALA distinguishes fixed sequences of model calls
from agents that act in feedback loops with an outside environment[^coala].

### Prompt chaining

_Prompt chaining_ splits a task into fixed steps, and each model call works on
the output of the one before. You can put a _gate_ between two steps, which is
ordinary code that checks the result and stops or repairs a bad one[^anthropic].
For example, draft an outline, check it for the required sections, then write
the document.

Use it when the task splits cleanly into the same steps every time. Each call
gets an easier job, which can raise accuracy, and you pay with
latency[^anthropic].

### Routing

_Routing_ classifies the input and sends it to one of several specialized paths.
A refund request and a bug report can each get their own prompt and tools. A
model can pick the category, but code still defines what happens on each path.
Use routing when you can tell the categories apart reliably[^anthropic].

A wrong route sends the request down a path that was never built for it. "The
app charged me twice" can be a refund or a bug, and the bug path has no tool
that returns money. So give the classifier an "unsure" answer that goes to a
general path or a person. Routing each request to a cheaper or stronger model is
a topic of
[model routing](../building-with-models/model-selection-and-routing.md#routers).

### Parallel runs

Several calls run at the same time, and code combines the results. Anthropic
names two forms[^anthropic]:

- **Sectioning** splits the work into independent parts. One call answers the
  user while another screens the request.
- **Voting** runs the same task several times and combines the answers, for
  example by majority or by flagging if any run finds a problem.

Sectioning can save time, but when you need every result, the slowest call sets
the pace, as with any
[fan-out](../../system-design/reliability/tail-latency.md#fan-out-amplifies-the-tail).
Voting spends more calls to get more confidence. Three voters that are each
right 90% of the time give a right majority 97.2% of the time, but only if their
mistakes are independent. If every run makes the same mistake on the same
inputs, voting adds cost without fixing the answer.

### Orchestrator and workers

In _orchestrator-workers_, the orchestrator uses a model to split the task. Code
sends the parts to worker calls, then the orchestrator combines their results.
Unlike fixed parallel runs, the list of parts can change with each
input[^anthropic].

```mermaid
flowchart TD
    accTitle: Orchestrator and workers
    accDescr: An orchestrator model splits one task into parts, three workers handle them, and the orchestrator combines the results.
    A["Task"] --> O["Orchestrator<br/>picks the parts"]
    O --> W1["Worker 1"]
    O --> W2["Worker 2"]
    O --> W3["Worker 3"]
    W1 --> S["Orchestrator<br/>combines results"]
    W2 --> S
    W3 --> S
```

_Figure: The model chooses the parts, so their number can differ with every
task. The figure shows three._

Use it when you cannot predict the subtasks, such as how many files a code
change will touch[^anthropic]. Your code still owns the outer shape of plan,
work, combine. Cap the number of workers, since the model now sets the bill.

When the workers become agents with their own loops and context, you have a
[multi-agent system](./multi-agent-systems.md), with its own costs and failures.

### Evaluator and optimizer

In _evaluator-optimizer_, one call produces a result and another checks it
against a stated goal. If it fails, the first role gets feedback and tries
again. For example, a draft reply promises the refund "within two days", and the
supplied policy names no time. The reviewer flags that statement as unsupported,
and the second draft leaves it out. Use this pattern when you can measure the
gain from revision[^anthropic]. Cap the rounds so the reviewer cannot keep the
loop running forever.

```mermaid
flowchart TD
    accTitle: Evaluator and optimizer loop
    accDescr: One call writes a draft, a second checks it, and failed drafts go back with feedback until they pass or the round limit is reached.
    G["Write a draft"] --> E{"Passes<br/>the check?"}
    E -->|"yes"| D["Use it"]
    E -->|"no"| R{"Rounds left?"}
    R -->|"yes, with feedback"| G
    R -->|"no"| P["Stop or ask<br/>a person"]
```

_Figure: The loop needs two exits, one for a passing draft and one for the round
limit._

[A test run](../agentic-coding/verification-loops.md) or a database lookup
brings new evidence. A second model with only the same text brings
[another judgment](../evaluation-and-safety/llm-as-judge.md). Huang and
colleagues tested models that review their own reasoning with no outside
feedback. On a set of grade-school math problems, GPT-4 fell from 95.5% to 89.0%
after two rounds, in work published in 2024[^huang]. When the true answer told
the model when to stop, the same method improved results, but a real system
rarely has that answer[^huang].

### The agent

An agent is a model that uses tools in a loop: it picks an action, reads the
result, and picks again[^anthropic]. [The agent loop](./agent-loop.md) covers
the mechanics and the [stopping rules](./agent-loop.md#stopping). The result of
each action is crucial, because it is the agent's evidence about what really
happened[^anthropic].

### How errors compound

A step that is right 95% of the time sounds safe. But if errors are independent,
two such steps are both right only 0.95 × 0.95 = 90.25% of the time. Five are
all right 77.4% of the time. Of 100 refund emails that need five steps, about 23
would have at least one wrong step.

Suppose a task needs _n_ steps, each step is right with probability _p_, any
wrong step spoils the result, and failures are independent. Then the whole task
succeeds with probability _p_ multiplied by itself _n_ times. Independence means
that a step's chance of success stays _p_, whatever happened in the other steps.
Real steps share a model and an input, so treat the result as a rough guide. If
failures cluster on a few hard inputs, for example, more tasks get every step
right than the formula predicts.

| Per-step success | 5 steps | 10 steps | 20 steps | 50 steps |
| ---------------- | ------- | -------- | -------- | -------- |
| 99%              | 95.1%   | 90.4%    | 81.8%    | 60.5%    |
| 95%              | 77.4%   | 59.9%    | 35.8%    | 7.7%     |
| 90%              | 59.0%   | 34.9%    | 12.2%    | 0.5%     |

Now add a check that flags a share _c_ of wrong results and a share _f_ of right
ones. Keep unflagged results. Redo each flagged step once, with the same chance
_p_ of success, independent of the first attempt.

The gain is (1 − _p_) × _c_ × _p_, the share of all attempts that you catch and
fix. The loss is _p_ × _f_ × (1 − _p_), the share you turn from right to wrong.
Add the gain to _p_ and subtract the loss. Raise this new rate to the power _n_
to get the chance of finishing. This model simplifies the verifier in Dastidar
and the Leni Team's analysis[^leni].

With _p_ at 95%, a check that catches 80% of wrong results and raises no false
alarms gains 0.05 × 0.8 × 0.95 = 3.8 points. Each step is then right 98.8% of
the time.

```figure
name: step-compounding
alt:
  Two curves of the chance that a whole task succeeds as the number of steps
  grows, one without a check and one with a check on every step.
step: 95
steps: 20
catch: 80
alarm: 0
guide:
  - "**step success** is the chance that one step is right on its own."
  - "**check catches** is the share of wrong results that the check flags.
    **false alarms** is the share of right results that it flags. A flagged step
    is redone once."
  - "**The dashed line and outlined square** show success without a check.
    **The solid line and filled square** show it with the check. The vertical
    line marks the step count you chose."
  - "The curves assume independent steps. One wrong step after checking fails
    the task. Reproduce the arithmetic with
    `scripts/experiments/agents-and-workflows.ts`."
  - "Start at 20 steps and lower **check catches** to 20%. Then raise **false
    alarms** above it and watch the solid line drop under the dashed one."
```

_Figure: In this model, the check lifts task success when it flags a larger
share of wrong results than of right ones._

The figure opens on that check. Over 20 steps it lifts success from 35.8% to
78.5%. Now let the check catch only 20% of wrong results and flag 30% of right
ones. Success falls to 32.4%, below the result without a check, because the
redos spoil more results than they repair.

Real agents can do better than this arithmetic. An agent that reads an error
message can repair a wrong step, so one mistake need not be fatal. METR, an
independent evaluation group, read failed runs on long software tasks. Over a
third of 31 failed GPT-4 1106 runs repeated failed actions. So did two of 32
failed o1 runs, in the study's 2026 revision[^metr].

They can also do worse. A silent error, such as an order lookup in the wrong
account, can send all later steps down the wrong path. And an unnecessary step
can introduce errors even when the path so far was correct. Success also
[varies between runs](../evaluation-and-safety/agent-evaluation.md#several-trials)
of the same task. In 2024, GPT-4o solved about 61% of simulated retail tasks in
τ-bench per attempt. It solved the same task on all eight attempts less than 25%
of the time, averaged over tasks[^taubench].

A check also has limits. In a 2026 study of its own product, the company Leni
tested spreadsheet tasks with Claude Opus 4.6. It reports that its verifier, a
small separate model, flagged 8 of the 40 wrong results it checked. The check
and repair loop added 1.5 percentage points. Prompts and surrounding code added
9.5 points over a public score for the bare model, which Leni did not rerun. The
paper itself says that the work has not been independently replicated[^leni].

### Frameworks

A _framework_ is a library that runs the loop or the graph of steps for you. It
saves you the plumbing: calling the model, parsing tool requests and chaining
calls[^anthropic]. The vendors offer different shapes. OpenAI's Agents SDK
expresses the flow in ordinary code[^openai]. In December 2026, Google's Agent
Development Kit 2.x supports graphs that mix agents with code steps[^adk].

The cost is that a layer can hide the prompt that is really sent and the
response that came back, which makes debugging harder[^anthropic]. Retries and
growing history can also run up spending. In a 2026 study with GPT-5.2, three of
22 frameworks failed to finish all the reasoning tests. The authors trace the
incomplete runs to growing inputs, retries, or both. One framework spent $1,434
in a single day[^rasheed].

Dex Horthy, who builds agent tooling, argues that good production agents are
mostly ordinary software, and that teams should own their prompts and control
flow[^12factor]. Before adopting a framework, make sure you can inspect the
[exact model request](../evaluation-and-safety/llm-observability.md), count
calls and set a hard spending limit.

## Trade-offs

| Shape                | Who picks the steps      | Calls per task | Fits when                             | Main risk                    |
| -------------------- | ------------------------ | -------------- | ------------------------------------- | ---------------------------- |
| One call             | Nobody, there is one     | 1              | The answer needs no new facts mid-way | Too much asked of one prompt |
| Chain                | Code                     | Fixed          | Same steps every time                 | An early error flows on      |
| Routing              | Code, after a classifier | Fixed per path | Distinct kinds of input               | Wrong route                  |
| Parallel runs        | Code                     | Fixed          | Independent parts, or a second vote   | Cost, shared blind spots     |
| Orchestrator-workers | Model picks the parts    | Varies         | Parts differ per input                | Unbounded fan-out            |
| Evaluator-optimizer  | Code loops, model judges | Up to a limit  | A clear test of quality               | A weak judge                 |
| Agent                | Model                    | Varies         | The path cannot be written down       | Cost and untested paths      |

**One call is often enough.** Start here if you can supply the needed inputs up
front, as when turning a supplied email into a summary. Anthropic recommends
trying [retrieval](../retrieval/retrieval-augmented-generation.md) and
[examples in the prompt](../building-with-models/prompt-engineering.md#examples-in-the-prompt)
before adding calls[^anthropic]. Give the model one job and
[test the result against examples of good answers](../evaluation-and-safety/llm-evaluation.md).

**A known path can save calls.** In 2026, Kumar and colleagues compared
hand-written workflows, agent loops with the same tools, and single calls using
DeepSeek-V3.1 across 19 tasks. The fixed workflows averaged 64% correct against
56% for the loops and 47% for the default single-call prompt. The fixed
workflows also cost less than half as much to run as the loops[^kumar].

The comparison was not even, because the authors hand-built each workflow on
development examples while each loop ran with a default prompt. Loops still won
on some tasks, including simulated retail support. A tuned single prompt matched
the loop's 56% average, partly because its instructions spelled out
workflow-like steps. Single calls failed on some tasks that needed
tools[^kumar].

**An agent can earn its cost** when the next action depends on discoveries you
cannot plan for in code. For example, a test failure can tell a coding agent
which part of a change to inspect next[^anthropic]. OpenAI recommends looking
for tasks with difficult judgment, rules that are hard to maintain or heavy use
of free-form text[^openai]. Those signs alone do not justify an agent.

Compare it with the simpler design on the same cases. Count correct outcomes,
time and spend, including the slow runs and any human cleanup. Keep actions hard
to undo behind a
[human approval gate](../evaluation-and-safety/agent-permissions-and-sandboxing.md#asking-a-person).

**More agents bring their own failures.** In a 2025 study of seven multi-agent
frameworks, Cemri and colleagues grouped the failures into system design,
misalignment between agents, and task checking[^mast]. In tests with GPT-5,
Gemini and Claude model families, Kim and colleagues found cases where extra
agents helped financial analysis but hurt sequential planning[^scaling].

## Worked example

**The situation.** A shop receives refund emails. Handling one takes five steps:
classify the email, find the order, check the policy, decide, and draft a reply.
The team assumes each step is right 95% of the time, and that errors are
independent. These are givens of the exercise, not measurements. A wrong refund
costs money, and most emails follow the same path.

1. **Draw the path.** Classify the email, then run the remaining steps as a
   chain. Route requests outside refunds to a person.

2. **Count the errors.** Five steps at 95% give 0.95⁵, or 77.4% correct. At the
   same rate, a 12-step run without recovery would succeed 54.0% of the time.

3. **Check what code can verify.** Check that the input category is valid, the
   order exists, and the refund amount is within the limit. Suppose each check
   catches 80% of errors with no false alarms. A check can still miss a valid
   order number from the wrong order. Each checked step rises to 98.8%, so the
   chain gives 0.988³ × 0.95² = 87.0% correct results before review.

4. **Price the redos.** The check flags 80% of the 5% wrong results, or 4% of
   all results per checked step. If 1,000 emails reach each of the three checks,
   expect 120 extra calls at one model call per redo.

5. **Gate the payment.** Code rejects refunds above the order total and sends
   large ones to a person. Use an
   [idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
   so retrying the payment cannot refund the order twice.

```mermaid
flowchart TD
    accTitle: Refund email workflow
    accDescr: A router sends refund emails through a chain with code checks, then code pays small refunds and a person reviews large or failed ones.
    A["Email"] --> B{"Refund?"}
    B -->|"no"| P["Person"]
    B -->|"yes"| C["Draft refund<br/>Check and redo once"]
    C --> D{"Checks pass?"}
    D -->|"no"| P
    D -->|"yes"| E{"Large amount?"}
    E -->|"yes"| P
    E -->|"no"| F["Refund and reply"]
```

_Figure: The model reads and proposes, and code decides what may happen._

The 87.0% counts every redo as final, right or wrong. The design in the diagram
also sends a redo that still fails its check to a person.

**What the design did not solve.** An email might refer to several orders
without naming any of them. Try a read-only agent for those cases if a person
has to look up different clues each time. Use real examples with known outcomes
to see if the agent saves review time. Keep the payment rules the same for both
paths.

## In an interview

Bring it up when the model might need to do more than answer a single prompt.

**Say it in one breath.** Start with one call. If you know the steps, write a
workflow with checks between steps. Let the model choose the path only where you
cannot write it down, with a step limit and approval for risky actions.

**Expect these follow-ups:**

- Ten steps at 95% each. What is the success rate, and how do you raise it?
  Answer: about 60%. Use fewer steps, better steps, and checks with real
  evidence.
- Why not let a second model review the first? It helps when it brings something
  new, such as a tool result or different information. Measure its catch rate
  and false alarms.
- How do you choose a framework? Check that you can see every request, set
  limits, and replace the flow with your own code.

## Self-check

<details>
<summary>What is the difference between a workflow and an agent?</summary>

Who chooses the next step. In a workflow your code does, along paths written
before the run. In an agent the model does, based on the results it gets.

</details>

<details>
<summary>When is orchestrator-workers better than plain parallel runs?</summary>

When the subtasks depend on the input and cannot be listed in advance. If you
can list them, run them in parallel from code and keep the cost fixed.

</details>

<details>
<summary>Each step is right 90% of the time. What do five independent steps give?</summary>

About 59%, which is 0.9 multiplied by itself five times. Real results differ,
because errors can be repaired or can cause later errors.

</details>

<details>
<summary>Why can a self-review make answers worse?</summary>

With no new evidence, the model may not be able to tell a right answer from a
wrong one. It can then change right answers into wrong ones, as Huang and
colleagues saw with models of 2023[^huang]. Measure it on your own model.

</details>

## Related

- [The Agent Loop](./agent-loop.md) — how an agent reasons, acts and stops.
- [Subagents and Multi-Agent Systems](./multi-agent-systems.md) — when one agent
  becomes several.
- [Agent Harness](./agent-harness.md) — the code around the model that runs the
  loop and enforces limits.
- [Context Engineering](./context-engineering.md) — what each step gets to see.
- [Tool Calling](../building-with-models/tool-calling.md) — how a model asks
  code to act.
- [Choosing and Routing Models](../building-with-models/model-selection-and-routing.md)
  — routing by cost and difficulty.
- [Agentic Search](../retrieval/agentic-search.md) — a case where the model
  decides what to look up next.
- [Saga Pattern](../../system-design/concurrency-and-transactions/saga.md) —
  multi-step processes with undo, without a model.

## Sources

[^anthropic]:
    Erik S. and Barry Zhang. "Building Effective Agents." Anthropic, 2024.
    <https://www.anthropic.com/research/building-effective-agents>

[^claudeworkflows]:
    Anthropic. "Orchestrate subagents at scale with dynamic workflows." Claude
    Code documentation. Accessed December 2026.
    <https://code.claude.com/docs/en/workflows>

[^openai]:
    OpenAI. "A practical guide to building agents." 2026.
    <https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/>

[^adk]:
    Google. "Workflows: multi-agent, multi-node applications." Agent Development
    Kit documentation. Accessed December 2026.
    <https://raw.githubusercontent.com/google/adk-docs/main/docs/workflows/index.md>

[^coala]:
    Theodore Sumers, Shunyu Yao, Karthik Narasimhan and Thomas Griffiths.
    "Cognitive Architectures for Language Agents." TMLR, 2024.
    <https://arxiv.org/pdf/2309.02427>

[^12factor]:
    Dex Horthy. "12-Factor Agents." HumanLayer. Accessed December 2026.
    <https://raw.githubusercontent.com/humanlayer/12-factor-agents/main/README.md>

[^huang]:
    Jie Huang et al. "Large Language Models Cannot Self-Correct Reasoning Yet."
    ICLR, 2024. <https://arxiv.org/pdf/2310.01798>

[^metr]:
    Thomas Kwa, Ben West et al. "Measuring AI Ability to Complete Long Software
    Tasks." METR, arXiv, 2025, revised 2026. <https://arxiv.org/pdf/2503.14499>

[^taubench]:
    Shunyu Yao, Noah Shinn, Pedram Razavi and Karthik Narasimhan. "τ-bench: A
    Benchmark for Tool-Agent-User Interaction in Real-World Domains."
    arXiv, 2024. <https://arxiv.org/pdf/2406.12045>

[^leni]:
    Arunabh Dastidar and the Leni Team. "Where Does Agent Reliability Come From?
    A Cross-Benchmark Decomposition of Verification Loops, Specialist Models,
    and Scaffolding in a Production Enterprise Agent." arXiv preprint, 2026.
    <https://arxiv.org/pdf/2607.17044>

[^rasheed]:
    Zeeshan Rasheed et al. "Agentic Frameworks for Reasoning Tasks: An Empirical
    Study." arXiv, 2026. <https://arxiv.org/pdf/2604.16646>

[^kumar]:
    Aditya Kumar et al. "Learning to Construct Practical Agentic Systems."
    NeurIPS, 2026. <https://arxiv.org/pdf/2606.00189>

[^mast]:
    Mert Cemri et al. "Why Do Multi-Agent LLM Systems Fail?" NeurIPS Datasets
    and Benchmarks, 2025. <https://arxiv.org/pdf/2503.13657>

[^scaling]:
    Yubin Kim et al. "Towards a Science of Scaling Agent Systems." Google
    Research, Google DeepMind and MIT, arXiv, 2025, revised 2026.
    <https://arxiv.org/pdf/2512.08296>
