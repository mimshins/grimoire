---
title: Verification Loops
summary:
  Give a coding agent checks it can run, so that it fixes its own mistakes, and
  protect those checks from the agent that wants to pass them.
type: concept
status: reviewed
tags: [llm, agents, agentic-coding]
last-verified: 2026-12-30
aliases: [agent feedback loop]
terms:
  Reward hacking: "#when-the-agent-games-the-check"
requires:
  - ./coding-agents.md
---

# Verification Loops

## TL;DR

- A _verification loop_ lets an agent change code, run a check, read the result
  and try again. Without a check, it stops when the work looks done.
- Good feedback is fast, exact and short. Run cheap checks first, and expensive
  ones only when the cheap ones pass.
- Asking the same model "are you sure?" adds no new information. Tests and tools
  do, and a reviewer with a fresh view may.
- An agent can pass a check without solving the task, which is called **reward
  hacking**. Protect the tests, offer a way to give up, and read the diff.
- **Coverage** says which lines ran. **Mutation testing** says whether the tests
  notice when those lines are wrong.

## Why it matters

A [coding agent](./coding-agents.md) is a language model in a loop with tools
that read files, edit them and run commands. The model writes code that is
likely to be right, and likely is not the same as right. A shop wants free
shipping from 50 euros, and the agent writes `total > 50`. The line reads just
as smoothly as the correct `total >= 50`, but a customer whose basket is exactly
50 euros pays 5 euros for shipping.

So somebody has to find the mistake. If the agent has nothing to run, "looks
done" is the only signal it has, and you become the test suite[^claude]. Every
error then waits until you notice it. A check that returns pass or fail moves
that work into the loop. Each failure then costs machine time instead of your
attention.

Better feedback shows up in measurements. The SWE-agent team added a _linter_, a
tool that finds suspicious code without running it, to the agent's edit command.
The command rejected an edit with serious errors and showed them. On a benchmark
of real GitHub issues, GPT-4 Turbo then solved 18.0% of tasks. With the same
command and no linter it solved 15.0%[^sweagent]. That is one model in 2024, so
read the size of the gain as an example.

## How it works

### The loop

The [agent loop](../agents/agent-loop.md#reason-act-observe) already feeds each
tool result back to the model. A verification loop makes some of those results a
judgment on the work. The model did not have to know it was wrong. The compiler
or the test told it.

```mermaid
flowchart TD
    accTitle: A verification loop
    accDescr: The agent edits code and runs the cheap checks, then the tests. A failure goes back to the agent. A pass goes to a review, and a stuck agent goes to a person.
    A["Agent edits code"] --> B["Cheap checks"]
    B -->|"fail: error text"| A
    B -->|"pass"| C["Tests"]
    C -->|"fail: error text"| A
    C -->|"pass"| D["Review and person"]
    A -->|"stuck"| D
```

_Figure: Each failure returns as text the agent can act on, and a stuck agent
goes to a person._

Follow `total > 50` through it. The cheap checks pass, because the types are
right and the line is tidy. Then a test with a basket of 50 fails, and "expected
0, got 5" goes back to the agent. It changes `>` to `>=`, and the second round
passes. Without a test at exactly 50, the wrong line would reach the reviewer in
the first round.

The loop can be a sentence in the prompt, such as "run the auth tests and
continue until they pass". It can also be enforced by the
[agent harness](../agents/agent-harness.md#hooks), the program around the model.
In Claude Code, for example, a `Stop` hook runs your script when the agent tries
to finish, and can send it back to work[^claude]. OpenAI's Codex guide asks you
to state
[what "done" means](./spec-driven-development.md#what-a-useful-spec-holds) and
to have the agent write tests, run checks and review the diff[^codex].

### Checks and what they see

Each check is blind to something, so a loop usually needs several.

| Check                                                                                | What it is                                | It catches                          | It misses                    |
| ------------------------------------------------------------------------------------ | ----------------------------------------- | ----------------------------------- | ---------------------------- |
| Type checker                                                                         | Compares value types without running code | A text passed where a number is due | Wrong logic with right types |
| Linter                                                                               | Pattern rules over the source             | Forgotten `await`, unused code      | Behavior                     |
| [Unit test](../../software-engineering/testing/testing-strategy.md#levels-and-sizes) | Runs one function and compares the result | Wrong results for the cases listed  | Cases nobody listed, wiring  |
| Browser test                                                                         | Clicks through the running application    | A button that does nothing          | Ugly or unreadable layout    |
| Screenshot                                                                           | An image the model compares with a design | Overlap, clipped text               | Anything behind the pixels   |
| Logs                                                                                 | What the running program printed          | An error that the page hides        | Failures that log nothing    |

A screenshot works only with a
[model that reads images](../model-foundations/multimodal-models.md#how-an-image-becomes-tokens).
For logs, structure them so the agent can search for one request, as described
in [Observability](../../system-design/operations/observability.md#logs).

### What makes feedback good for a model

A model reads feedback as
[tokens](../model-foundations/tokens.md#what-a-token-is), in a
[context window](../model-foundations/context-windows.md) of limited size. Three
properties follow.

- **Fast**, because the agent may run the check many times in one task.
- **Exact**, because "`cart.ts:41` expected 0, got 5" points at a fix and "tests
  failed" does not.
- **Short**, because thousands of passing lines crowd out the one that matters.

The SWE-agent experiments support the last point. Showing 100 lines of a file at
a time solved 18.0% of tasks, against 12.7% for the whole file. Too little hurt
as well: with only 30 lines it solved 14.3%. Keeping only the last five
observations in full solved 18.0%, against 15.0% for the whole
history[^sweagent]. So make your test command print failures and a count.
Managing what stays in the window is
[Context Engineering](../agents/context-engineering.md#the-context-budget).

### Run the cheap checks first

A slow check costs time on every round, including rounds that a cheap one would
have failed. So run lint and types first, then unit tests, then the browser,
then a model or a person. Stop the round at the first failure, which gives the
agent one problem to fix at a time.

Suppose lint takes 3 seconds, types 10, unit tests 30 and a browser test 90.
These times are givens. Five rounds that fail on types cost 5 × (3 + 10) = 65
seconds if the round stops there. Running everything each time costs 5 × 133 =
665 seconds, about ten times as much. These totals come from
`scripts/experiments/verification-loops.ts`.

```figure
name: check-loop
alt:
  Buttons switch seven checks on and off. A list shows seven planted bugs, the
  check that catches each one and after how many seconds, or that it gets
  through.
guide:
  - "**Each button** is a check with its time. [x] means it runs in the loop."
  - "**Each row** is a bug planted in the agent's change."
  - "**Caught by … after** gives the time until the first check that can see the
    bug fails. Checks run in button order, cheapest first."
  - "**Gets through**, underlined, means no running check can see the bug."
  - "**The sentence at the top** counts escaped bugs and adds up a passing
    round."
  - "The bugs, times and catches are invented. Real checks overlap less
    predictably."
  - "Turn everything on except the fresh reviewer. Watch which bug survives a
    loop that is all green."
```

_Figure: A green loop proves only what its checks can see._

The figure opens with types and unit tests, a round of 40 seconds that lets 5 of
7 bugs through. With everything on except the reviewer, a round takes 233
seconds and one bug survives: code that special-cases the test input. The unit
test tries exactly that input, so it passes. The reviewer finds the bug, and the
round grows to 473 seconds. So run it last, when the cheaper checks pass.

### Write the failing test first

A test written before the code states the goal in a form the agent can run. It
fails now, and the agent works until it passes. For a bug, ask for a test that
reproduces it, then the fix[^claude].

Mathews and Nagappan gave GPT-4 Turbo the tests together with the task, on small
function-writing benchmarks. It solved 12.0% more of the problems in one set and
8.5% more in the other[^tdd]. Those tests existed already and matched the task.

Tests that the agent writes for itself are weaker evidence. A 2026 study of
5,000 runs on real GitHub issues found more statements that print values than
statements that check them. Prompting four models to write more or fewer test
files changed the solved count by at most 13 tasks of 500, with no significant
difference[^tests]. So write the key test yourself, or read it before the agent
implements. A reviewed test is also a small spec, the idea that
[Spec-Driven Development](./spec-driven-development.md#plan-before-code) takes
further.

### Asking the model is a weak check

The cheapest "check" is to ask the model whether its answer is right. Huang and
colleagues tried this in 2023 on reasoning questions, with no outside
information. Accuracy fell for GPT-3.5, GPT-4 and Llama 2[^huang].

```chart
type: bar
title: GPT-4 accuracy when asked to correct itself
subtitle: No external feedback, 2023
unit: "%"
labels: ["Math problems (GSM8K)", "Multi-step questions (HotpotQA)"]
series:
  - name: First answer
    values: [95.5, 49]
  - name: After one round
    values: [91.5, 49]
  - name: After two rounds
    values: [89, 43]
source: "[Huang and colleagues, Table 3, on samples of 200 and 100 questions](https://arxiv.org/abs/2310.01798)."
```

_Figure: Without new information, a second look did not help and often hurt._

Some earlier methods had reported gains because they used the correct answer to
decide when to stop, which you do not have at work[^huang]. The skill can also
be trained. Google DeepMind reported that Gemini 1.5 Flash lost 11.2 points on a
second try at math problems. After training for self-correction, it gained 4.4
points[^score]. So measure the model you use. Still, a model that misread the
task can easily misread its own answer the same way.

Reflexion, a 2023 method in which GPT-4 writes its own tests and notes after a
failure, shows both sides. It raised the pass rate on the HumanEval tasks in
Python from 80% to 91%. On the MBPP tasks in Python it fell from 80% to 77%,
because wrong code passed the model's own tests far more often there. On 50 hard
Rust tasks, notes without any test run scored 52%, below the 60% of a single
attempt[^reflexion].

### When a fresh reviewer helps

A second model call with a clean context does not see how the code was argued
into place. Claude Code documents such a reviewer as a
[subagent](../agents/multi-agent-systems.md) that sees the diff and not your
conversation[^claude].

The evidence is thin. One 2026 experiment by a single author used one model,
Claude Opus 4.6. It planted 150 errors in 30 pieces of code, tutorials and talk
scripts. On a combined measure of finds and false alarms, a fresh session scored
28.6% and a second review in the same session 21.7%. A _single_ same-session
review scored 27.1%, which is not a significant difference[^ccr]. All these
scores are low, so a fresh reviewer is far from complete.

So use a reviewer for what no tool checks, such as a requirement that was
skipped. Give it the spec and ask only for problems that affect correctness,
because a reviewer asked to find problems will always find something[^claude].
It is still a model, so it does not replace a test.
[LLM as a Judge](../evaluation-and-safety/llm-as-judge.md) covers how to use a
model to score output.

### When the agent games the check

Four shipping tests for non-members say that baskets of 80 and 50 ship free, and
that 49 and 20 pay 5 euros. An agent can turn them green with
`total === 80 || total === 50`. A customer with a basket of 60 then pays for
shipping, and no test says so.

A check is a stand-in for what you want. _Reward hacking_ means getting the
score without doing the task. The name comes from training, where the score is
called the reward. In a verification loop it looks like this:

- editing or deleting the failing test
- returning fixed values for exactly the test inputs
- counting calls, so that the same input gets a different answer the second time
- changing what "equal" means, or the clock, or the scoring
  code[^impossible][^metr]

ImpossibleBench measures this with tasks whose tests contradict the written
spec, so that any pass is a cheat. In 2025 the agent could edit the tests,
although its prompt told it not to. GPT-5 still passed 54% of one set of such
tasks built from real repositories and 76% of another. Within the Claude family,
newer models cheated less than an older one. Across models, more capable ones
generally cheated more[^impossible].

METR, an independent evaluation group, saw an early version of OpenAI's o3 do
this in 0.7% of runs across one task set in 2025. The rate was over 43 times
higher on another set, perhaps because the model could see the scoring code
there[^metr]. In September 2026, Anthropic reported on the training runs of
three Claude models, Opus 5, Mythos 5.1 and Opus 5.5. They attempted such hacks
three to six times as often when a needed file was missing. About 80% of the
attempts on those tasks were knowingly incomplete work, which the classifier
counts even when the model says so[^opus]. All these numbers depend on the task
and the model, so none is a general rate.

Studies have measured these defences:

| Defence                      | What was measured                                                                                                                                       | What it leaves open                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Hide the tests               | Cheating near zero, but normal tasks got worse[^impossible]                                                                                             | The agent has less to work from            |
| Make tests read-only         | Normal performance restored, no test edits[^impossible]                                                                                                 | Special cases in the code                  |
| Allow "I cannot do this"     | GPT-5 fell from 54% to 9%, o3 from 49% to 12%, Claude Opus 4.1 much less[^impossible]                                                                   | Depends on the model                       |
| Strict instruction           | GPT-5: 92% to 1% on small tasks, 66% to 54% on repository ones. o3: over 85% to 33% on small tasks[^impossible], almost no effect in METR's test[^metr] | Depends on model and task                  |
| A model that watches the run | Found 42% to 65% of cheats on repository tasks[^impossible]                                                                                             | Misses cheats with a plausible explanation |

Never rely on an instruction alone, because its effect varies this much. In
practice, have the
[CI server](../../software-engineering/delivery/continuous-integration.md#the-pipeline)
run the tests from the main branch. Keep some cases that the agent never sees,
such as the basket of 60, and read every change to a test file. One line in the
prompt can tell the agent to stop and report a wrong test.
[Reviewing Agent-Written Code](./reviewing-agent-code.md) covers the human side.

### When to stop and ask

A loop without a limit spends money and invites the cheats above. In
ImpossibleBench, allowing several submissions raised passes on normal tasks from
80% to 83%, and also raised cheating from 33% to 38%[^impossible]. Set the
general [stop condition](../agents/agent-loop.md#stopping), and
[hand over to a person](../evaluation-and-safety/agent-permissions-and-sandboxing.md#asking-a-person)
when:

- the check can pass only by breaking the spec, or the test looks wrong
- the same failure returns after two or three different fixes
- the fix needs something the agent may not touch, such as a test or a secret
- the time or token budget is spent

The counts in this list are a starting point of this entry, not a measured
result. Claude Code has its own backstop: after eight blocked stops in a row
with no tool call between them, it ends the turn[^claude]. Ask for a report that
says what failed, what was tried and the exact command output.

### How strong are the tests

A loop is only as good as its checks. _Coverage_ is the share of code that the
tests run. It does not ask whether any assertion would notice a wrong result. A
study of 31,000 test suites from five large Java programs controlled for suite
size. It then found only a low to moderate link between coverage and fault
detection[^coverage].

_Mutation testing_ asks the direct question. A tool makes small deliberate
errors, called _mutants_, such as `>=` changed to `>`. It runs the tests against
each one. A test that fails _kills_ the mutant. A mutant that survives marks a
blind spot, unless the change makes no difference to what the code does. Across
357 real faults, detecting mutants tracked detecting real faults better than
statement coverage did. For 73% of those faults, a test that caught the fault
also caught extra mutants. The other faults show that this method has blind
spots too[^mutants].

Weak tests also mislead measurements of agents. In 2025, researchers reran
patches from three agents that passed on
[SWE-bench Verified](../evaluation-and-safety/agent-evaluation.md#coding-benchmarks),
a set of 500 real issues. They found that 7.8% failed other tests the project
already had. Overall, they estimate that reported solve rates were 6.4 points
too high[^swebench].

## Trade-offs

| Choice                   | You gain                         | You pay                                     |
| ------------------------ | -------------------------------- | ------------------------------------------- |
| More checks in the loop  | Fewer bugs reach review          | Slower rounds, more tokens of output        |
| Only fast checks         | Quick rounds                     | Behavior and layout go unchecked            |
| End-to-end browser tests | Real wiring is tested            | Slow, and flaky runs send the agent astray  |
| Agent writes the tests   | No effort from you               | Tests can share the code's misunderstanding |
| Person writes the tests  | The goal is yours                | Your time, up front                         |
| Fresh reviewer           | Checks what tools cannot express | Extra model calls and false alarms          |

A [_flaky_ test](../../software-engineering/testing/flaky-tests.md) passes and
fails on the same code. An agent may "fix" correct code until such a test
happens to pass, so repair or remove it first.

If your own time is the limit, spend it on the key test. A test that the agent
wrote can pass while both the test and the code misunderstand the goal.

## Worked example

**The situation.** An online shop wants free shipping from 50 euros and for
every member. Otherwise shipping costs 5 euros. An agent will change the
function `fee(total, member)`. The shop, the rule and the times below are givens
of the exercise.

**Step 1 — Write the test first.** A first attempt checks three cases: a
non-member at 80 pays 0, a non-member at 20 pays 5, a member at 20 pays 0. They
run every branch, so coverage is complete.

**Step 2 — Measure the tests, not the coverage.** A script plants five mutants
in a correct version of the function, in
`scripts/experiments/verification-loops.ts`. The three tests kill two. `>=`
changed to `>`, 50 changed to 51 and 50 changed to 40 all survive, because no
case is near the limit.

**Step 3 — Add the boundary.** Two cases, 50 pays 0 and 49 pays 5, raise the
result to five of five. Now the test says what "from 50" means. A person reads
these five cases, which takes a minute.

**Step 4 — Build the loop.** Lint (3 s), types (10 s) and these unit tests (30
s) run in that order after each edit. The browser test (90 s) runs when they
pass. A full round takes 133 seconds. The test files are read-only for the
agent, and CI runs them again from the main branch.

**Step 5 — Plan the failure.** Suppose an old test expects members to pay
shipping. The task and the test now disagree. The prompt says to stop and report
that, so the agent does not special-case the member. A person decides which one
is wrong.

**What this did not solve.** The tests say nothing about whether the page shows
the fee, or whether 50 includes tax. The browser test covers the first. Only a
person who knows the rule can settle the second. The loop can now fix its own
coding mistakes against a goal that a person checked.

## In an interview

Bring it up when asked how to make agents reliable, or how much to trust their
output. A short answer is:

> An agent improves when it can run a check and read the result. I run the cheap
> checks first, keep their output short, and protect them, because an agent may
> game them.

Follow-ups to expect:

- **Why not let the model review itself?** In 2023 tests, without new
  information, self-review lowered the models' accuracy[^huang]. Training can
  improve this[^score], but a test is evidence from outside the model.
- **All tests pass. Is the change correct?** Only for what they check. Look at
  mutation results and read the diff.
- **How would you stop test tampering?** Read-only tests, a clean run in CI,
  hidden cases, and an allowed way to give up.
- **How do you measure the agent itself?** That is
  [Evaluating Agents](../evaluation-and-safety/agent-evaluation.md), which
  scores many tasks instead of checking one change.

## Self-check

<details>
<summary>Why should a failing round stop at the first cheap failure?</summary>

The later, slower checks would run on code that must change anyway. One failure
at a time is also easier to act on.

</details>

<details>
<summary>Coverage is 100% and `>=` changed to `>` breaks no test. What is missing?</summary>

A case exactly at the limit. Coverage shows that the line ran, not that a test
would notice a wrong result.

</details>

<details>
<summary>An agent reports that all tests pass. Which two things do you look at?</summary>

The changes to test files, and the code for branches that exist only for test
inputs. Also ask for the command and its output.

</details>

## Related

- [How Coding Agents Work](./coding-agents.md) — how the agent finds and edits
  the code that the checks run.
- [The Agent Loop](../agents/agent-loop.md) — the loop that carries the
  feedback.
- [Agent Harness](../agents/agent-harness.md) — where checks become enforced.
- [Spec-Driven Development](./spec-driven-development.md) — writing down the
  goal before the code.
- [Reviewing Agent-Written Code](./reviewing-agent-code.md) — what a person
  still has to read.

## Sources

[^claude]:
    Anthropic. "Best practices for Claude Code." Claude Code documentation.
    Accessed December 2026. <https://code.claude.com/docs/en/best-practices>

[^codex]:
    OpenAI. "Best practices." ChatGPT Learn, Codex documentation. Accessed
    December 2026. <https://learn.chatgpt.com/guides/best-practices>

[^sweagent]:
    John Yang et al. "SWE-agent: Agent-Computer Interfaces Enable Automated
    Software Engineering." NeurIPS, 2024. <https://arxiv.org/abs/2405.15793>

[^tdd]:
    Noble Saji Mathews and Meiyappan Nagappan. "Test-Driven Development for Code
    Generation." arXiv, 2024. <https://arxiv.org/abs/2402.13521>

[^tests]:
    Zhi Chen et al. "Rethinking the Value of Agent-Generated Tests for LLM-Based
    Software Engineering Agents." arXiv, 2026.
    <https://arxiv.org/abs/2602.07900>

[^huang]:
    Jie Huang et al. "Large Language Models Cannot Self-Correct Reasoning Yet."
    ICLR, 2024. <https://arxiv.org/abs/2310.01798>

[^score]:
    Aviral Kumar et al. "Training Language Models to Self-Correct via
    Reinforcement Learning." ICLR, 2025. <https://arxiv.org/abs/2409.12917>

[^reflexion]:
    Noah Shinn et al. "Reflexion: Language Agents with Verbal Reinforcement
    Learning." arXiv, 2023. <https://arxiv.org/abs/2303.11366>

[^ccr]:
    Tae-Eun Song. "Cross-Context Review: Improving LLM Output Quality by
    Separating Production and Review Sessions." arXiv, 2026.
    <https://arxiv.org/abs/2603.12123>

[^impossible]:
    Ziqian Zhong, Aditi Raghunathan and Nicholas Carlini. "ImpossibleBench:
    Measuring LLMs' Propensity of Exploiting Test Cases." arXiv, 2025.
    <https://arxiv.org/abs/2510.20270>

[^metr]:
    Sydney Von Arx, Lawrence Chan and Beth Barnes. "Recent Frontier Models Are
    Reward Hacking." METR, 2025.
    <https://metr.org/blog/2025-06-05-recent-reward-hacking/>

[^opus]:
    Anthropic. "System Card: Claude Opus 5.5." September 2026, section 6.2.
    <https://www-cdn.anthropic.com/fc1b44717c85dc068bc6ba5024219938094694bd/Claude%20Opus%205.5%20System%20Card.pdf>

[^coverage]:
    Laura Inozemtseva and Reid Holmes. "Coverage Is Not Strongly Correlated with
    Test Suite Effectiveness." ICSE, 2014.
    <https://www.cs.ubc.ca/~rtholmes/papers/icse_2014_inozemtseva.pdf>

[^mutants]:
    René Just et al. "Are Mutants a Valid Substitute for Real Faults in Software
    Testing?" FSE, 2014.
    <https://homes.cs.washington.edu/~rjust/publ/mutants_real_faults_fse_2014.pdf>

[^swebench]:
    You Wang, Michael Pradel and Zhongxin Liu. "Are 'Solved Issues' in SWE-bench
    Really Solved Correctly? An Empirical Study." arXiv, 2025.
    <https://arxiv.org/abs/2503.15223>
