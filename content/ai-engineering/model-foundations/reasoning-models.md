---
title: Reasoning Models
summary:
  Models that write intermediate steps before they answer, so you can buy
  accuracy with more tokens, time, and money on the tasks where that works.
type: concept
status: reviewed
tags: [llm]
last-verified: 2026-12-30
aliases: [thinking models]
terms:
  Chain of thought: "#chain-of-thought"
  Test-time compute: "#test-time-compute"
  Self-consistency: "#test-time-compute"
  Best-of-n: "#test-time-compute"
  Process reward model: "#training-a-model-to-reason"
  Reasoning effort: "#effort-and-budget"
  Chain-of-thought faithfulness: "#faithfulness-of-the-trace"
requires:
  - ./model-training.md
  - ./sampling-and-decoding.md
---

# Reasoning Models

## TL;DR

- A model that writes its steps first gets a scratch space. Each written step
  becomes input for the next one, which helps most on math and other multi-step
  tasks.
- A _reasoning model_ is trained to do this, often with reinforcement learning
  on problems whose answers a program can check.
- You can spend more when you ask, with longer thinking or more attempts.
  Accuracy rises and then flattens, and on some tasks it falls.
- An **effort** setting controls how much the model thinks. You pay for those
  tokens as output, even when the API hides them.
- The visible reasoning is useful for debugging, but it is not a reliable record
  of why the model gave its answer.

## Why it matters

A [language model](./transformers.md#from-attention-to-a-language-model) writes
its answer one [token](./tokens.md#what-a-token-is) at a time. A token is a word
or a piece of a word. Each token gets about the same amount of computation,
whether the question is a greeting or a scheduling puzzle.

So a model that must answer at once has to fit the whole puzzle into the work
for the first few tokens. If it may write the steps first, a harder problem can
take more tokens, and therefore more computation.[^wei]

That makes quality something you can buy per request, with latency and money.

## How it works

### Chain of thought

A rota has 28 night shifts. Mei takes 9, Sam takes 2 more than Mei, and Ivo and
Lea share the rest equally. Asked for Lea's number alone, a model has to produce
4 at once. If it may write first, it puts down `9 + 2 = 11` and then
`9 + 11 = 20`. Those lines become part of its input, so only `28 − 20` and a
division by two are left.

A _chain of thought_ is the series of intermediate steps that a model writes
before its final answer. _Chain-of-thought prompting_ asks for it in the prompt,
for example by showing a few solved examples that include their steps.

Wei and colleagues reported this in 2022. On GSM8K, a set of school math word
problems, the PaLM 540B model solved 17.9% with ordinary prompting. It solved
56.9% with chain-of-thought examples.[^wei]

The same paper shows the limits. Small models did not benefit, and gains were
minimal on easy one-step or two-step problems.[^wei]

Two control experiments suggest what helps. Having the model print dots, to
spend tokens without content, performed about the same as ordinary prompting.
Asking for the reasoning after the answer did too.[^wei] So the steps have to
say something. They also have to come before the answer that depends on them.

### Training a model to reason

Prompting asks an ordinary model to imitate worked solutions. A _reasoning
model_ has been trained so that writing a useful chain of thought is its normal
behavior. You state the task, and the model decides which steps to try.

The main method is _reinforcement learning_: the model tries, receives a score,
and its _weights_ change. Weights are the numbers inside the model that decide
what it writes. The score is the _reward_.

DeepSeek-R1 is a detailed open description of it. The first version, R1-Zero,
applied reinforcement learning to a
[pretrained](./model-training.md#pretraining) model. It had no worked solutions
to copy first.[^r1] The reward came from fixed rules. A math answer had to match
the known result, and code had to pass test cases. A second rule checked the
output format.[^r1]

```mermaid
flowchart TD
    accTitle: Reinforcement learning on checkable answers
    accDescr: The model writes several solutions to one problem, a program checks each final answer, and the weights move toward the solutions that scored above the group.
    problem[Problem with<br/>known answer] --> sample[Several<br/>solutions]
    sample --> check[Check final<br/>answers]
    check --> compare[Compare with<br/>the group]
    compare --> update[Favor the<br/>better ones]
    update --> sample
```

_Figure: Nobody grades the steps. Steps that lead to right answers become more
likely because the answers pass._

Give the rota question to this loop, with 4 as the known answer. Four solutions
end in 4, 4, 8, and 17. The program passes the first two, and the update makes
both more likely as whole texts. If the second one reached 4 through two errors
that cancel out, those errors are rewarded too.

DeepSeek reports that R1-Zero rose from 15.6% to 77.9% on AIME 2024, a
competition math exam, over this training. Its responses also grew longer as
training went on.[^r1] The longer reasoning emerged from the reward. The final
R1 model added a few supervised stages, partly so that its reasoning would be
easier to read.[^r1]

The other approach scores the steps, so it can catch such a lucky solution. A
_reward model_ is a second model that predicts how good an output is. A _process
reward model_ scores every step, while an _outcome reward model_ scores only the
final result. In a 2023 study, OpenAI used both to pick the best of 1,860
solutions per problem, on part of the MATH benchmark:[^verify]

| How the solution was picked | Problems solved |
| --------------------------- | --------------- |
| Majority vote               | 69.6%           |
| Outcome reward model        | 72.4%           |
| Process reward model        | 78.2%           |

Step scores helped there, and they needed 800,000 step labels from
people.[^verify] DeepSeek left reward models out of its reasoning training. It
found that a generating model learns to exploit a learned scorer, which is
called _reward hacking_. It also found steps hard to define and to check.[^r1]

So the method works best where a program can check the answer. Writing style and
judgment calls have no such check, and they need other signals, such as
[human preferences](./model-training.md#learning-from-preferences).

### Test-time compute

_Test-time compute_ is the computation you spend when you use the model, as
opposed to when you train it. There are two basic ways to spend more.

- **Think longer.** One attempt writes a longer chain of thought.
- **Try more often.** Several attempts run, and something picks one.

The second works because [sampling](./sampling-and-decoding.md#temperature)
makes each attempt different. _Self-consistency_ takes the most common final
answer, a majority vote. With 40 attempts per question, it took PaLM 540B from
56.5% to 74.4% on GSM8K. The authors note that 5 or 10 attempts already gave
most of the gain.[^selfc]

_Best-of-n_ instead gives each of _n_ attempts a score and keeps the highest.
The scorer may be a reward model, or a program such as a test suite. Its quality
limits the result, because more attempts also give it more chances to prefer a
wrong one.

```figure
name: answer-vote
alt: Three bars compare the chance of a right answer from one attempt, a majority vote, and best-of-n with a checker, as the number of attempts and the kind of error change.
right: 0.4
wrong: 4
passes: 0.1
attempts: 9
guide:
  - "**One attempt is right** is how often a single answer is correct. It is a given of this toy, not a measured model."
  - "**Wrong answers** says whether mistakes scatter over four different values or repeat one value."
  - "**Checker passes a wrong one** is how often the checker accepts a bad answer. It always accepts a right one."
  - "**The bars** are exact probabilities for one question, where each attempt is a separate random draw. The checker also judges each draw separately, while a real checker tends to repeat its mistakes."
  - "Real questions differ. Where a model favors one wrong answer, more attempts do not help, whatever its average score says."
  - "Set the wrong answers to **all the same** and add attempts. Watch the vote fall while the checked choice rises to its cap."
```

_Figure: Voting amplifies whatever answer is most common. A checker can rescue a
rare right answer, up to the limit of its own mistakes._

The figure opens at 40% for one attempt. Nine attempts lift the vote to 66.5%
and the checked choice to 86.6%. Now make the wrong answers all the same. The
vote drops to 26.7%, below a single attempt, because on average 60% of the
attempts now agree on one wrong value. The checked choice stays at 86.6%, since
the checker judges each attempt alone.

### Effort and budget

Current APIs do not ask you to write "think step by step". You set how much the
model should think. As of December 2026:

- Anthropic has an `effort` parameter with levels from `low` to `max`. It
  affects all output tokens, including
  [tool calls](../building-with-models/tool-calling.md), and it is a behavioral
  signal rather than a strict token count. The default differs by
  model.[^effort]
- OpenAI has `reasoning.effort`, with values from `none` to `max` that depend on
  the model. Some models reject `none`.[^openai]
- Google has `thinking_level` for Gemini, with levels from `minimal` to `xhigh`
  that depend on the model.[^google]

Older Claude models took a fixed thinking budget in tokens. Anthropic has
deprecated that in favor of _adaptive thinking_, where the model decides for
each request whether and how much to think.[^thinking]

None of the three APIs returns the raw reasoning. Claude returns a summary or an
empty block, plus an encrypted copy.[^thinking] OpenAI[^openai] and
Gemini[^google] send a summary only when you ask.

Hidden does not mean free:

- Thinking is billed as output tokens at all three providers, shown or
  not.[^pricing][^openai][^google] The usage fields report the count.
- It counts against the output limit. A low limit can spend everything on
  thinking and return no answer.[^openai][^thinking][^google] With a limit of
  4,000 tokens and a problem that takes 6,000 of thinking, you pay for 4,000
  output tokens and the user sees no answer. So check why the response stopped.
  For experiments, OpenAI suggests reserving at least 25,000 tokens.[^openai]
- It takes room in the [context window](./context-windows.md). Claude models
  that keep thinking from earlier turns also bill it again as input.[^pricing]

With tools, the reasoning is state that you must carry. A model may think, ask
your code to run a tool, then think again about the result.

```mermaid
sequenceDiagram
    accTitle: Reasoning state across a tool call
    accDescr: The model returns reasoning items with its tool call, and the application sends them back unchanged together with the tool result.
    participant A as App
    participant M as Model
    participant T as Tool
    A->>M: question
    M-->>A: reasoning, tool call
    A->>T: run
    T-->>A: result
    A->>M: reasoning, result
    M-->>A: answer
```

_Figure: The reasoning behind a tool call goes back with the tool result, so the
model can continue its line of thought._

Claude requires its thinking blocks back unchanged with tool results.[^thinking]
OpenAI asks for its reasoning items,[^openai] and Gemini for its thought
steps.[^google] The last two can instead keep that state on the
server.[^openai][^google]

State also has rules. Changing earlier messages, tools, or the system prompt can
invalidate Claude's later thinking blocks.[^thinking] OpenAI reuses stored
reasoning only within one model family.[^openai] Code that edits history has to
respect them.

### When reasoning does not help

A chain of thought is most useful when the task has steps. For a lookup, a short
classification, or a format change, there is little to work out. The extra
tokens then add cost and waiting time, so start low and raise effort only when
your [tests](../evaluation-and-safety/llm-evaluation.md) show a gain.

More thinking can also lower accuracy. A 2025 study built tasks on which longer
reasoning made models worse, for example simple counting questions padded with
irrelevant details.[^inverse]

One debate is about hard puzzles. Apple researchers reported in 2025 that
reasoning models lost to ordinary models on easy puzzles and won on medium ones.
On hard ones, both collapsed.[^apple] A comment on arXiv blamed the collapse
mainly on the test design. Answers ran into output limits, and some puzzles had
no solution.[^comment] Apple's revision dropped those puzzle sizes. It rejected
output limits as the cause.[^apple] These are 2025 models, and the question is
still open.

### Faithfulness of the trace

A trace is _faithful_ when it states what actually drove the answer. It often
does not.

Turpin and colleagues biased GPT-3.5 and Claude 1.0 in two ways. One reordered
the examples in the prompt so that the right option was always "(A)". The other
had the user suggest an answer. On a set of 13 tasks, accuracy fell by as much
as 36% when the bias pointed to wrong answers. The authors reviewed 426
explanations that backed a biased answer, and only one mentioned the
bias.[^turpin]

Training for reasoning did not remove the problem. In 2025, Anthropic slipped
hints into questions. It checked whether models that used a hint said so. Claude
3.7 Sonnet did so 25% of the time and DeepSeek R1 39%.[^faith] In other tests, a
model learned to exploit planted flaws in its training reward. In five of six
setups, it mentioned the exploit in under 2% of cases.[^faith] None of these
shortcuts needed reasoning aloud, and behavior that does may be easier to
catch.[^faith]

So read a trace as a clue. It can show a misread requirement, such as "Mei is
free on Monday" when your rules say that she is not. But its silence does not
prove that something played no part. A summary is one step further from the
computation. [Verify the answer](../agentic-coding/verification-loops.md) itself
with a test, a source, or a second check.

## Trade-offs

| Approach                     | What you spend                | What limits it               | Use it when                                            |
| ---------------------------- | ----------------------------- | ---------------------------- | ------------------------------------------------------ |
| Direct answer                | Fewest tokens                 | No room to work out steps    | Lookups, short classification, tight latency           |
| Chain-of-thought prompt      | More output                   | The model's own skill        | A model without trained reasoning, on multi-step tasks |
| Reasoning model, high effort | Hidden output and waiting     | Gains flatten or reverse     | Hard math, debugging, planning                         |
| Majority vote                | _n_ times the attempts        | Shared mistakes win the vote | Short answers that can be compared                     |
| Best-of-n or retry           | Up to _n_ times, plus a check | The checker's mistakes       | A test or rule can judge the answer                    |

Ask first whether a program can judge the answer. If it can, start with cheap
attempts and retries before you pay for high effort.

Parallel attempts add cost but little waiting time. A sequence of retries costs
less on average and makes the unlucky requests slow. That is a
[tail latency](../../system-design/reliability/tail-latency.md) trade like any
other.

Long thinking can also outlast a client
[timeout](../../system-design/reliability/timeouts-and-retries.md#timeouts) set
for fast calls, and a blind retry then pays twice.

## Worked example

**The situation.** A service builds a weekly on-call rota from a list of rules.
Code can check every rule exactly. These are givens of the exercise: low effort
passes the check on 60% of tasks and high effort on 80%. A request has 2,000
input tokens and a 300-token answer. It thinks for 1,000 tokens at low effort
and 6,000 at high.

Prices come from Anthropic's worked example for Claude Opus 5.5, as of
December 2026. Input costs $4 per million tokens and output $20.[^pricing]

**Step 1: Price one attempt.** Input costs $0.008. Low effort produces 1,300
output tokens, so an attempt costs $0.034. High effort produces 6,300, so it
costs $0.134.

**Step 2: Use the checker.** Because code can judge a rota, you can try again
only when an attempt fails. Three low attempts all fail with probability 0.4 ×
0.4 × 0.4, which is 6.4%. So 93.6% of tasks succeed, more than the 80% of one
high attempt.

**Step 3: Price the retries.** The second attempt runs in 40% of tasks and the
third in 16%. The expected cost is $0.034 × 1.56, about $0.053.

**Step 4: Escalate the rest.** Make the third attempt a high-effort one. Success
is now 1 − 0.4 × 0.4 × 0.2, or 96.8%, at about $0.069.

```chart
type: bar
title: Tasks that end with a valid rota
subtitle: Exact values from the given success rates, assuming independent attempts
unit: "%"
labels:
  - "Low once, $0.034"
  - "High once, $0.134"
  - "Low up to 3, $0.053"
  - "Low, low, high, $0.069"
series:
  - name: Success
    values: [60, 80, 93.6, 96.8]
source: Calculation, `scripts/experiments/reasoning-models.ts`.
```

_Figure: With an exact checker, cheap attempts with retries beat one expensive
attempt on both success and expected cost._

**Step 5: Check the assumption.** The numbers need independent attempts. If a
rule is ambiguous, all three may misread it the same way, and success stays near
60%. So measure how often the second attempt passes among tasks where the first
failed. If it is far below 60%, fix the prompt before you add retries.

**Step 6: Bound the wait.** The slowest path makes three calls in a row. Running
three low attempts at once is faster, but it always costs $0.102 and has no
escalation, so it stays at 93.6%. Keep the sequence for a nightly job, and
consider parallel calls when a person waits.

**What this did not solve.** Without an exact checker, a failed rota can slip
through, and the success figures no longer hold.

**The result.** Low effort, one low-effort retry, and
[one escalation](../building-with-models/model-selection-and-routing.md#cascades)
reach 96.8% at about half the price of a single high-effort call, under the
givens.

## In an interview

**Bring it up when** a design calls a model for a multi-step task. Also raise it
when someone proposes the highest effort for everything.

**Say it in one breath:** "A reasoning model writes intermediate tokens before
it answers, so I can trade latency and money for accuracy. I'd default to low
effort, raise it where evaluation shows a gain, and verify answers outside the
model."

**Expect these follow-ups:**

- How is it different from adding "think step by step" to a prompt?
- You cannot see the reasoning. How do you budget for it and debug it?
- Can you use the trace as an audit log? Say no, and give the evidence.

## Self-check

<details>
<summary>Why does printing dots before an answer not help, while printing steps does?</summary>

In the 2022 experiments, dots performed about like ordinary prompting, so the
gain came from what the steps said. Each step holds an intermediate result that
later tokens can read.

</details>

<details>
<summary>Why did DeepSeek's reinforcement learning need problems with checkable answers?</summary>

The reward came from rules that compare a final answer or run tests. A learned
scorer was more open to reward hacking, so the authors avoided one for reasoning
tasks.

</details>

<details>
<summary>When can a majority vote make accuracy worse?</summary>

When one wrong answer is more common than the right one. More attempts then make
the vote land on the wrong answer more reliably.

</details>

<details>
<summary>The trace never mentions a hint in the prompt. Can you conclude the model ignored it?</summary>

No. Studies found models using hints and biases without saying so. Test it by
removing the hint and seeing whether the answer changes.

</details>

## Related

- [How Language Models Are Trained](./model-training.md) — the stages that come
  before reasoning training, including learning from preferences.
- [Sampling and Decoding](./sampling-and-decoding.md) — why two attempts at one
  question differ.
- [Context Windows](./context-windows.md) — the space that reasoning tokens
  share with everything else.
- [Hallucination](./hallucination.md) — why a fluent chain of steps can still
  end in an invented fact.
- [Prompt Caching](../building-with-models/prompt-caching.md) — why editing the
  early part of a history costs more than appending to it.

## Sources

[^wei]:
    Wei, Wang, Schuurmans, Bosma, Ichter, Xia, Chi, Le, Zhou. "Chain-of-Thought
    Prompting Elicits Reasoning in Large Language Models." NeurIPS 2022.
    <https://arxiv.org/pdf/2201.11903>

[^selfc]:
    Wang, Wei, Schuurmans, Le, Chi, Narang, Chowdhery, Zhou. "Self-Consistency
    Improves Chain of Thought Reasoning in Language Models." ICLR 2023.
    <https://arxiv.org/pdf/2203.11171>

[^verify]:
    Lightman, Kosaraju, Burda, Edwards, Baker, Lee, Leike, Schulman, Sutskever,
    Cobbe. "Let's Verify Step by Step." 2023. <https://arxiv.org/pdf/2305.20050>

[^r1]:
    DeepSeek-AI. "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via
    Reinforcement Learning." 2025. <https://arxiv.org/pdf/2501.12948>

[^effort]:
    Anthropic. "Effort." Claude API documentation. Accessed December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/effort>

[^thinking]:
    Anthropic. "Thinking." Claude API documentation. Accessed December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/thinking>

[^pricing]:
    Anthropic. "Thinking pricing." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/thinking/pricing>

[^openai]:
    OpenAI. "Reasoning models." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/reasoning>

[^google]:
    Google. "Gemini thinking." Gemini API documentation. Accessed December 2026.
    <https://aistudio.google.com/docs/thinking>

[^inverse]:
    Gema, Hägele, Chen, Arditi, Goldman-Wetzler, Fraser-Taliente, Sleight,
    Petrini, Michael, Alex, Minervini, Chen, Benton, Perez. "Inverse Scaling in
    Test-Time Compute." TMLR 2025. <https://arxiv.org/pdf/2507.14417>

[^apple]:
    Shojaee, Mirzadeh, Alizadeh, Horton, Bengio, Farajtabar. "The Illusion of
    Thinking: Understanding the Strengths and Limitations of Reasoning Models
    via the Lens of Problem Complexity." NeurIPS 2025.
    <https://arxiv.org/pdf/2506.06941>

[^comment]:
    Lawsen. "Comment on The Illusion of Thinking: Understanding the Strengths
    and Limitations of Reasoning Models via the Lens of Problem
    Complexity." 2025. <https://arxiv.org/pdf/2506.09250>

[^turpin]:
    Turpin, Michael, Perez, Bowman. "Language Models Don't Always Say What They
    Think: Unfaithful Explanations in Chain-of-Thought Prompting." NeurIPS 2023.
    <https://arxiv.org/pdf/2305.04388>

[^faith]:
    Chen, Benton, Radhakrishnan, Uesato, Denison, Schulman, Somani, Hase,
    Wagner, Roger, Mikulik, Bowman, Leike, Kaplan, Perez. "Reasoning Models
    Don't Always Say What They Think." 2025. <https://arxiv.org/pdf/2505.05410>
