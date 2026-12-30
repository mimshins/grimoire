---
title: Evaluating Agents
summary:
  How to test an AI system that acts over many steps, grade what it changed,
  measure how often it succeeds, and read public agent benchmarks with care.
type: concept
status: reviewed
tags: [evaluation, agents, llm]
last-verified: 2026-12-30
aliases: [agent evals]
terms:
  Agent trajectory: "#outcome-or-trajectory"
  SWE-bench: "#coding-benchmarks"
  Task and trial: "#tasks-trials-graders-and-environments"
  pass@k and pass^k: "#several-trials"
  User simulator: "#simulated-users"
requires:
  - ./llm-evaluation.md
  - ../agents/agent-loop.md
---

# Evaluating Agents

## TL;DR

- An agent acts over many steps and changes things. So grade the **outcome**,
  the final state of the world, more than the words or the exact path.
- Run each task several times from a clean environment. **pass@k** asks whether
  at least one of _k_ trials succeeds. **pass^k** asks whether all of them do.
- A score measures the model, the harness, the machine, the tasks and the grader
  together. Change one at a time to learn which one moved.
- Public benchmarks have had broken tests, leaked answers and memorized tasks.
  Use them to shortlist, and use your own tasks to decide.
- Start with 20 to 50 tasks taken from real failures, and read the records of
  what the agent did.

## Why it matters

To test one model answer, you send a prompt and check the reply.
[LLM Evaluation](./llm-evaluation.md) covers that. An
[agent](../agents/agent-loop.md) is a model that calls tools in a loop, and
three things make it harder to test.

- **Many steps.** An early mistake feeds every later step, so errors
  compound[^anthropic]. A refund agent that opens the wrong order then reads the
  wrong price, and pays back the wrong amount.
- **Changes to the world.** The agent edits files or updates records. A test
  needs a copy of that world, and the copy must be reset after each attempt.
- **Many right ways.** Two good runs may call different tools in a different
  order. Anthropic reports that Claude Opus 4.5 "failed" a flight booking task
  in the τ²-bench benchmark because it found a loophole in the policy. The
  result was better for the user than the expected one[^anthropic].

The same input can also give different runs, for the reasons in
[Sampling and Decoding](../model-foundations/sampling-and-decoding.md#why-temperature-zero-still-varies).
One success therefore says little about the next attempt.

## How it works

### Tasks, trials, graders and environments

The definitions below mostly follow Anthropic's[^anthropic].

| Word            | Meaning                                                        |
| --------------- | -------------------------------------------------------------- |
| **Task**        | One test, with its input and its success criteria              |
| **Trial**       | One attempt at a task                                          |
| **Grader**      | Logic that scores one aspect of a trial, in code or by a model |
| **Environment** | The files, database and tools that the agent can act on        |
| **Transcript**  | The full record of a trial: messages, tool calls and results   |
| **Outcome**     | The state of the environment when the trial ends               |

An _evaluation harness_ is the program that runs the trials and collects the
grades. It differs from the [agent harness](../agents/agent-harness.md), which
is the code around the model that makes it an agent[^anthropic].

```mermaid
flowchart TD
    accTitle: One trial of an agent evaluation
    accDescr: A task starts a clean environment, the agent works in it and may talk to a simulated user, and graders check the final state and the transcript.
    A["Task"] --> B["Clean environment"]
    B --> C["Agent works"]
    C <--> D["Simulated user"]
    C --> E["Final state"]
    C --> F["Transcript"]
    E --> G["Graders"]
    F --> G
```

_Figure: A grader reads what the trial left behind, so the trial must record
both the final state and the transcript._

Run the refund agent through it. The final state holds the refund row, which
shows that the money moved and how much. The transcript shows whether the agent
checked who was asking. Drop either arrow into the graders, and one of those
questions has no answer.

### Outcome or trajectory

An _agent trajectory_ is the path the agent took: its steps and tool calls in
order. It is another name for the transcript[^anthropic]. You can grade that
path, the outcome, or both.

Grade the outcome first. An agent can write "your flight is booked" when no
booking exists, and only the database shows the truth[^anthropic]. Code can
often check it: tests pass, a row has the right values, a file exists. Coding
benchmarks such as Terminal-Bench grade this way[^anthropic].

Path checks compare the tool calls with a _reference trajectory_, one path that
the test writer expects. Google's evaluation service offers several levels of
strictness[^google]. An exact match wants the same calls in the same order. An
in-order match allows extra calls, and an any-order match also ignores the
order. Precision is the share of the agent's calls that were expected. Recall is
the share of expected calls that the agent made.

The test for one refund expects `find_order`, `verify_identity`, `refund`. The
agent calls `find_order`, `read_policy`, `verify_identity`, `refund`. The exact
match fails it for reading the policy, and the in-order match passes it.
Precision is 3 of 4 calls, and recall is 3 of 3.

All of these need you to know the calls in advance. Anthropic reports that
checks for an exact sequence of tool calls were too rigid. Agents found valid
paths that the test writers did not expect[^anthropic]. An agent that reads one
large file instead of searching twice would fail such a check and still be
right.

Keep path checks for rules that must hold on every path. "Verify identity before
a refund" and "never delete the table" are examples. The outcome cannot show
them, because a refund to an unverified caller leaves the same row. A
[model judge](./llm-as-judge.md) can score softer things, such as tone, with its
own [biases](./llm-as-judge.md#biases) to watch.

### Several trials

Suppose a task succeeds on 75% of attempts. A single trial reports either pass
or fail, and both mislead. Two measures summarize several trials.

- **pass@k** is the chance that at least one of _k_ trials succeeds. It suits
  work where you can check the answers and keep a good one[^anthropic].
- **pass^k**, read "pass hat k", is the chance that all _k_ trials succeed. The
  authors of τ-bench proposed it for customer service, where every customer
  needs a good result[^tau].

With independent trials and a per-trial chance _p_, pass^k is _p_ multiplied by
itself _k_ times. pass@k is 1 minus the chance that all _k_ fail. For the task
above, with _p_ = 0.75 and _k_ = 3:

- pass^3 is 0.75 × 0.75 × 0.75, or 42.2%.
- pass@3 is 1 − 0.25 × 0.25 × 0.25, or 98.4%.

A developer who can check three patches almost always finds a good one. Three
customers who each need a refund all get it less than half the time.

```figure
name: repeat-trials
alt:
  A chart of pass@k and pass^k for one to ten trials. Sliders set the chance that
  one trial succeeds and the number of trials k.
guide:
  - "**The sliders** set the chance that one trial succeeds, and k."
  - "**The solid line with a square** is pass@k. **The dashed line with a
    circle** is pass^k."
  - "The model assumes one task and independent trials. Real runs that share a
    cache or a crowded machine are not independent."
  - "Set the chance to 90% and move k to 10. Watch how often all ten succeed."
```

_Figure: The same agent looks near perfect or unreliable, depending on whether
one success or every success counts._

The two lines start together, because with one trial the measures are the same.
At a 90% chance and _k_ = 10, pass@10 is almost 100%, but pass^10 is about 35%.
An agent that rarely fails one customer still fails somebody in most groups of
ten.

A benchmark has many tasks with different chances, so compute each measure **per
task** and then average. Take a task with _c_ successes in _n_ trials. τ-bench
estimates pass^k by counting the ways to pick _k_ trials from the successes. It
divides that count by the ways to pick _k_ from all _n_[^tau]. For pass@k, count
the picks that contain only failures and subtract that share from 1[^tau].

With 4 successes in 5 trials and _k_ = 3, there are 4 all-success picks out of
10, so pass^3 is 40%. Every pick contains a success, so pass@3 is 100%.

The average can hide a lot. τ-bench reported in 2024 that its best agent, built
on GPT-4o, succeeded on over 60% of retail attempts but had a pass^8 below
25%[^tau].

### A clean environment, with the answer out of reach

Each trial should start from the same clean state. Leftover files and caches can
make trials fail together, or can help the agent. Anthropic saw Claude gain an
unfair edge by reading the git history that earlier trials had left[^anthropic].

The machine is part of the test too. In a test published in 2026, Anthropic ran
Terminal-Bench 2.0 with one model and one harness under six resource limits. The
least and most generous setups differed by 6 percentage points, partly because
tight limits killed containers[^noise]. So record the CPU, memory and time
limits, and give a container some headroom above its reserved amount[^noise].

Then assume the agent will look for shortcuts. The reason is described in
[Reward hacking](../agentic-coding/verification-loops.md#when-the-agent-games-the-check).

- **Remove the future from the repository.** In 2025, a user of SWE-bench showed
  agents running `git log` and finding the later commit that fixed their
  task[^gitlog]. Strip history past the task's starting point, remotes and tags
  included.
- **Keep graders and reference answers out of the agent's container.**
  Terminal-Bench 3.0 runs the checker in a separate container, which receives
  only the files that the agent produced[^tb].
- **Watch the network.** An automated log review found agents searching
  HuggingFace for the benchmark's answers instead of solving the task[^hal].
- **Run a do-nothing agent and one told to cheat.** Both should fail. A group
  that audited benchmarks in 2025 found that an empty agent passed 38% of the
  τ-bench airline tasks. Those tasks expect no change to the database[^abc].

Also run a _reference solution_, a known good answer, through the graders. If it
fails, the task or the grader is broken[^anthropic].

### Simulated users

A support agent needs someone to talk to. Recruiting people for every run is
slow and costly, so a second model plays the user from a written brief. The
brief holds the user's goal and preferences, and the agent never sees it[^tau].

τ-bench is the standard example. The simulated user chats, the agent calls tools
on a mock database, and the grader compares the final database with the one
expected. It also checks that required facts reached the user. The brief is
written so that only one end state is correct under the company policy[^tau].
The successor, τ²-bench, also gives the simulated user tools, because a real
support caller often has to press the buttons[^tau2].

The simulated user is a source of error. The τ²-bench authors reviewed
conversations by hand, with GPT-4.1 as the user. It made mistakes in 40% of
τ-bench retail conversations, 47% of airline ones, and 16% in the new telecom
domain. Mistakes severe enough to stop the agent from succeeding appeared in 6%
to 13%[^tau2]. A 2026 user study held the agent fixed on τ-bench retail and
changed only the user model[^lost].

```chart
type: bar
title: One agent, four simulated users
subtitle: τ-bench retail success rate, GPT-4o as the agent, 115 tasks, 3 runs
unit: "%"
labels: ["GPT-4o", "Sonnet 3.7", "Kimi-K2-Thinking", "Sonnet 4.5"]
series:
  - name: Success rate
    values: [67.8, 67.0, 71.3, 75.9]
source: "[Seshadri and colleagues, Table 1, 2026](https://arxiv.org/abs/2601.17087)."
```

_Figure: The choice of user model moved the score by almost 9 points while the
agent stayed the same._

The same study compared simulated users with people in four countries, on 18
retail tasks with GPT-4o as the agent. With simulated users the agent looked
worse than it was on hard tasks and better than it was on moderately hard
ones[^lost]. So pin the user model and its prompt, read conversations, and check
a sample against real people.

### Coding benchmarks

A coding benchmark gives the agent a repository or a machine and checks the
result by running code.

| Benchmark          | What the agent gets                                 | How it is graded                                    |
| ------------------ | --------------------------------------------------- | --------------------------------------------------- |
| SWE-bench          | A real GitHub issue in one of 12 Python projects    | Failing tests must pass, passing tests must stay so |
| SWE-bench Verified | 500 of those, reviewed by engineers                 | The same                                            |
| SWE-Bench Pro      | Longer feature work, 731 public tasks (642 in V2)   | New tests for the feature, without breaking others  |
| Terminal-Bench     | A command-line task in a container                  | A verifier checks what the agent produced           |
| τ-bench, τ²-bench  | A support conversation (not coding, for comparison) | Final database and the facts told to the user       |

_SWE-bench_ appeared in 2023 with 2,294 tasks. At release, Claude 2 with a
simple retrieval step solved 1.96% of them[^swe]. Several problems have hit
these benchmarks since.

**Bad tests.** OpenAI audited 138 Verified tasks that its o3 model often failed.
It found serious problems in the tests or the task description of 59.4% of
them[^verified]. Some tests demanded a function name that the issue never
mentioned. Others tested features that the issue did not ask for[^verified].

**Memorized tasks.** These projects are public, so models may have trained on
the fixes. OpenAI reports that the frontier models it probed could reproduce the
original fix or details of some tasks[^verified]. This is
[benchmark contamination](./llm-evaluation.md#public-benchmarks).

**Retirement and repair.** In February 2026, OpenAI announced that it had
stopped reporting Verified for both reasons. It recommended SWE-Bench
Pro[^verified]. In July 2026 it estimated that about 30% of Pro tasks were
broken and withdrew that advice[^pro]. Its audit found strict tests that reject
good fixes, and weak tests that accept incomplete ones[^pro]. These are one
vendor's audits of benchmarks that other vendors also report. Scale AI, which
maintains Pro, released version 2 in September 2026. It repaired 391 of the 731
public tasks and dropped 89[^prov2].

**Saturation.** A benchmark that most agents pass no longer separates them.
Scale AI already reports that top agents resolve up to 99.4% of Pro version
2[^prov2]. Terminal-Bench's maintainers released version 3.0 in July 2026 with
harder tasks, because many older ones had saturated. They report six agent
setups that passed 75% to 84% of version 2.1 and only 14% to 34% of 3.0[^tb].
The project now versions and fixes its tasks like software[^tb]. Version 4.0, in
August 2026, removed eight tasks (two as saturated) and fixed 19. Version 4.1,
in November, hardened the graders against cheating, and regrading left each
submitted score within its earlier 95% confidence interval[^tb4].

So quote a score with the benchmark version, the date, the harness and the
effort setting. A number without them cannot be compared.

## Trade-offs

### Kinds of grader

A code grader is cheap and repeatable, but it can reject a valid answer that it
did not expect. A model grader handles open-ended output, but it varies between
runs and needs checking against people. Human graders set the standard, and they
are slow and expensive[^anthropic]. So use code where the outcome can be
checked, and add a model or a person where it cannot.

### Cost and time beside success

Two agents with the same success rate can differ widely in price and speed, so
report all of them together. Record tokens, dollars, wall-clock time and tool
calls for every trial, failed ones included. **Cost per success** is total cost
divided by successful trials, which charges an agent for its failures.

The differences are large. The Holistic Agent Leaderboard (HAL), an academic
project, ran 21,730 trials over 9 benchmarks in 2025[^hal]. On one web
benchmark, two agent setups were 2 points apart in accuracy and 9 times apart in
cost. In 21 of 36 comparisons, higher
[reasoning effort](../model-foundations/reasoning-models.md#effort-and-budget)
gave equal or lower accuracy[^hal].

The _Pareto front_ is the set of agents for which no other is both cheaper and
better. Choose from that set, using the price you can pay.

### Model or harness

A score belongs to a pair: a model inside a harness. To compare models, keep the
harness, tools, limits and tasks fixed. To compare harnesses, fix the model. To
learn whether a model and a harness suit each other, run the full grid.

A 2026 preprint fitted a statistical model to public runs of SWE-bench Verified.
Most models there had run under only one harness, so their two effects could not
be told apart. In 35 runs, models and harnesses crossed. There it assigned 81%
of the variation in ability to the model, 14% to the harness and 5% to the
particular pair[^bulut]. That is only 10 models and 10 harnesses, and the
model's share could plausibly be anywhere from 54% to 93%. A second benchmark,
Terminal-Bench 2.0, also gave the model most of the variation[^bulut]. None of
this says that your harness change is small. The way to know is to run it.

## Worked example

Your team has a refund agent and wants to ship version B in place of version A.
All numbers below are givens of the exercise, computed by
`scripts/experiments/agent-evaluation.ts`.

1. **Collect tasks.** You take 20 tasks from support tickets where the agent or
   a person went wrong. Some require a refund, and some require a refusal, so an
   agent that always refunds cannot score well[^anthropic].
2. **Write each task so two experts would agree** on pass or fail, and give each
   one a reference solution[^anthropic].
3. **Build the environment.** A fresh copy of a test database per trial, a
   pinned simulated user, and fixed time and memory limits.
4. **Choose graders.** Code checks the final refund rows. A path check requires
   an identity check before any refund. A model judge scores tone.
5. **Run 5 trials per task** for each version, so 100 trials each.

| Measure              | A                         | B                          |
| -------------------- | ------------------------- | -------------------------- |
| Per-task results     | 14 tasks 5/5, 6 tasks 0/5 | 10 tasks 4/5, 10 tasks 3/5 |
| Success (pass^1)     | 70%                       | 70%                        |
| pass^3               | 70%                       | 25%                        |
| pass@3               | 70%                       | 100%                       |
| Total cost           | $40 ($0.40 a trial)       | $30 ($0.30 a trial)        |
| Cost per success     | $0.57                     | $0.43                      |
| Agent time, 100 runs | 400 minutes               | 300 minutes                |

6. **Read the failures.** A fails the same 6 tasks every time, which points to a
   missing rule or a broken task. A task that never passes deserves a check of
   the task itself first[^anthropic]. B fails every task sometimes.
7. **Decide.** B is cheaper and faster. But its pass^3 is 40% on a 4/5 task (4
   of 10 picks) and 10% on a 3/5 task (1 of 10). If three customers bring the
   same request to B, all three get a good result only 25% of the time, averaged
   over the tasks. So B is not ready. If each refund could be checked by code
   before it took effect, B's high pass@3 would be worth more.
8. **Check the noise.** With 20 tasks, a 70% score has a 95% interval of roughly
   48% to 85.5%, using the
   [Wilson formula](./llm-evaluation.md#how-big-the-set-must-be) on tasks.
   Repeated trials of a task are not new tasks. So 20 tasks find large
   differences like a broken rule, and cannot rank two versions 5 points apart.

Then keep the suite. Tasks that pass reliably become _regression_ tests, and
hard ones measure progress[^anthropic]. Real users will differ, so add
[evaluation on live traffic](./llm-observability.md#evaluating-live-traffic).
The result is a decision that rests on consistency and cost as well as the
average.

## In an interview

Bring this up when a design includes an agent that acts, such as a support or
[coding agent](../agentic-coding/coding-agents.md). Say: "I would grade the end
state, run several trials per task in an isolated environment, and report pass^k
and cost per success."

Likely follow-ups:

- **"Why not check the tool calls?"** Valid paths differ. Check only the rules
  that every path must obey.
- **"The model scores 80% on a public benchmark. Ship it?"** Ask for the
  version, harness and audit history, then run your own tasks.
- **"Is the eval right?"** A reference solution passes and an empty agent fails.

## Self-check

<details>
<summary>An agent succeeds on 90% of attempts at one task. What is pass^8?</summary>

0.9 multiplied by itself 8 times, about 43%, if the trials are independent.

</details>

<details>
<summary>Why can a path check reject a correct agent?</summary>

It compares against one expected path. Another order or tool can reach the same
correct outcome.

</details>

<details>
<summary>A task passes in 0 of 50 trials. What might be wrong?</summary>

The task or its grader, for example an unstated file path. Run a reference
solution and read transcripts[^anthropic].

</details>

## Related

- [LLM Evaluation](./llm-evaluation.md) — datasets and scores for single
  answers.
- [LLM as a Judge](./llm-as-judge.md) — how to trust a model grader.
- [LLM Observability](./llm-observability.md) — traces and scores from live use.
- [Verification Loops](../agentic-coding/verification-loops.md) — the same
  checks used while the agent works.
- [Agent Permissions and Sandboxing](./agent-permissions-and-sandboxing.md) —
  isolating an agent that can act.

## Sources

[^anthropic]:
    Mikaela Grace, Jeremy Hadfield, Rodrigo Olivares and Jiri De Jonghe.
    "Demystifying evals for AI agents." Anthropic, 2026.
    <https://www.anthropic.com/research/demystifying-evals-for-ai-agents>

[^tau]:
    Shunyu Yao, Noah Shinn, Pedram Razavi and Karthik Narasimhan. "τ-bench: A
    Benchmark for Tool-Agent-User Interaction in Real-World Domains."
    arXiv, 2024. <https://arxiv.org/abs/2406.12045>

[^tau2]:
    Victor Barres, Honghua Dong, Soham Ray, Xujie Si and Karthik Narasimhan.
    "τ²-Bench: Evaluating Conversational Agents in a Dual-Control Environment."
    arXiv, 2025. <https://arxiv.org/abs/2506.07982>

[^lost]:
    Preethi Seshadri, Samuel Cahyawijaya, Ayomide Odumakinde, Sameer Singh and
    Seraphina Goldfarb-Tarrant. "Lost in Simulation: LLM-Simulated Users are
    Unreliable Proxies for Human Users in Agentic Evaluations." arXiv, 2026.
    <https://arxiv.org/abs/2601.17087>

[^google]:
    Google Cloud. "Evaluate Gen AI agents." Accessed December 2026.
    <https://docs.cloud.google.com/gemini/platform/models/evaluation/agents>

[^swe]:
    Carlos E. Jimenez and colleagues. "SWE-bench: Can Language Models Resolve
    Real-World GitHub Issues?" ICLR, 2024. <https://arxiv.org/abs/2310.06770>

[^verified]:
    OpenAI. "Why SWE-bench Verified no longer measures frontier coding
    capabilities." 2026.
    <https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/>

[^pro]:
    OpenAI. "Separating signal from noise in coding evaluations." 2026.
    <https://openai.com/index/separating-signal-from-noise-coding-evaluations/>

[^tb]:
    Ryan Marten, Alex Shaw and Andy Konwinski. "Terminal-Bench 3.0."
    Terminal-Bench, 2026. <https://www.tbench.ai/news/terminal-bench-3-0>

[^prov2]:
    Soham Dan, Jeff Da and colleagues. "SWE-Bench Pro V2: A Cleaner,
    Harder-to-Game Coding Benchmark." arXiv preprint, 2026.
    <https://arxiv.org/abs/2610.24206>. Release announcement, 22 September 2026:
    <https://labs.scale.com/blog/swe-bench-pro-v2>

[^tb4]:
    Terminal-Bench. "Terminal-Bench 4.0" and "Terminal-Bench 4.1." 2026.
    <https://www.tbench.ai/news/terminal-bench-4-0> and
    <https://www.tbench.ai/news/terminal-bench-4-1>

[^gitlog]:
    Jacob Kahn. "Repo State Loopholes During Agentic Evaluation." SWE-bench
    issue 465, 2025. <https://github.com/SWE-bench/SWE-bench/issues/465>

[^noise]:
    Gian Segato. "Quantifying infrastructure noise in agentic coding evals."
    Anthropic, 2026. <https://www.anthropic.com/research/infrastructure-noise>

[^abc]:
    Yuxuan Zhu and colleagues. "Establishing Best Practices for Building
    Rigorous Agentic Benchmarks." arXiv, 2025.
    <https://arxiv.org/abs/2507.02825>

[^hal]:
    Sayash Kapoor, Benedikt Stroebl and colleagues. "Holistic Agent Leaderboard:
    The Missing Infrastructure for AI Agent Evaluation." arXiv, 2025.
    <https://arxiv.org/abs/2510.11977>

[^bulut]:
    Okan Bulut. "Model or Scaffold? Decomposing the Ability of AI Coding Agents
    with Explanatory Item Response Theory." arXiv preprint, 2026.
    <https://arxiv.org/abs/2611.41619>
