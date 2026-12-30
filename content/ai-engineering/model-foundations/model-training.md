---
title: How Language Models Are Trained
summary:
  Pretraining teaches a model to predict text, and post-training turns it into
  an assistant. Both stages explain what it knows, what it misses and how it
  behaves.
type: concept
status: reviewed
tags: [llm, training]
last-verified: 2026-12-30
aliases: [LLM training]
terms:
  Pretraining: "#pretraining"
  Scaling law: "#scaling-laws"
  Instruction tuning: "#instruction-tuning"
  RLHF: "#learning-from-preferences"
  Knowledge cutoff: "#the-knowledge-cutoff"
requires:
  - ./transformers.md
---

# How Language Models Are Trained

## TL;DR

- **Pretraining** adjusts billions of numbers so the model predicts the next
  piece of text better. It is where the knowledge comes from.
- **Scaling laws** predict the loss from model size and data size. Chinchilla
  found that both should grow together as the budget grows.
- **Post-training** turns the text predictor into an assistant with
  demonstrations, then preferences, then rewards a program can check.
- Refusal and tone are shaped largely by post-training. The source of agreeing
  with you is contested. All three can change between model versions.
- A model's training text ends at a **knowledge cutoff**, and coverage is patchy
  just before it. Put dates and current facts in the input.

## Why it matters

You call an API and get an answer that is out of date, or too agreeable, or
refused for no good reason. These three faults have different causes, so they
need different fixes. A better
[prompt](../building-with-models/prompt-engineering.md) will not give the model
a library release it never saw.

Each cause sits in a stage of training. The stages tell you which faults your
code can fix and which need a different model or outside data.

## How it works

A language model is a very large function with adjustable numbers, called
_parameters_ or _weights_. It reads a sequence of [tokens](./tokens.md), which
are small pieces of text. It outputs a probability for every possible next
token, and [sampling](./sampling-and-decoding.md#from-logits-to-probabilities)
turns those into text. [Transformers and Attention](./transformers.md) explains
the function itself. _Training_ is the search for good parameter values.

```mermaid
flowchart TD
    accTitle: The training stages of an assistant
    accDescr: Web text and code feed pretraining, which produces a base model. Demonstrations, preferences and checked rewards then turn it into an assistant.
    A[Trillions of tokens<br/>web, code, books] --> B[Pretraining]
    B --> C[Base model<br/>continues text]
    C --> D[Instruction tuning<br/>demonstrations]
    D --> E[Preference tuning<br/>which answer is better]
    E --> F[Checked rewards<br/>did it pass]
    F --> G[Assistant behind<br/>the API]
```

_Figure: One common order of stages. Makers repeat and combine the later ones,
and many do not publish their recipe[^tulu]._

### Pretraining

_Pretraining_ is the first and largest stage. The model reads real text, guesses
each next token, and is scored on the probability it gave to the true one. The
score is the _loss_: the negative natural logarithm of that probability, so
lower is better.

The real text says `restart the worker`, and the model has read `restart the`.
If it gave `worker` a probability of 0.5, the loss is 0.69, and at 0.25 it is
1.39. If it was almost sure of `server` and left `worker` only 0.01, the loss is
4.61. So a confident wrong guess costs much more than a hesitant one. After each
batch of text, the training program nudges every parameter in the direction that
lowers the average loss. Nobody labels anything, because the next token is
already in the text.

The scale is what makes this work. Meta reports that its Llama 3 405B model was
pretrained on 15.6 trillion tokens, using $3.8 \times 10^{25}$ arithmetic
operations on up to 16,000 GPUs[^llama3]. A _GPU_ is a chip built to do many
calculations at once. The text came largely from the web, plus code and
mathematics, and the team filtered and deduplicated it[^llama3].

To predict text well, a model has to pick up grammar, facts, and patterns of
reasoning. Each of these changes which token is likely next. The result is a
_base model_. It continues documents. Give it a question and it may answer, or
it may write five more questions, because both are plausible documents.

### Scaling laws

A large pretraining run is expensive, so its makers need to choose the model
size before they start. A _scaling law_ is a formula, fitted on many small
training runs, that predicts the loss of a big one.

Kaplan and colleagues found in 2020 that loss falls as a smooth power law in
model size, data size and compute[^kaplan]. A _power law_ means that each
tenfold increase buys a predictable, shrinking gain. _Compute_ is the total
number of arithmetic operations. Their advice was to spend most of any extra
compute on a bigger model[^kaplan].

Hoffmann and colleagues revisited the question in 2022 with over 400
models[^chinchilla]. For ten times the compute, Kaplan's law suggested a model
5.5 times larger with only 1.8 times more text. The new work found that the two
should grow in equal proportion[^chinchilla]. That makes each about 3.2 times
larger. Both plans spend the same budget, because 5.5 × 1.8 and 3.2 × 3.2 are
each about 10.

To test it, they trained **Chinchilla**: 70 billion parameters on 1.4 trillion
tokens, or 20 tokens per parameter. It used the same compute as their earlier
280-billion model, Gopher, and beat it on most of their
evaluations[^chinchilla].

The figure below lets you repeat that choice. It uses a later refit of the 2022
law, because researchers at Epoch AI could not reproduce one of the original
paper's three fits[^refit].

```figure
name: compute-split
alt:
  A curve of predicted loss against model size for a fixed training budget. The
  curve has a valley, and both a very small and a very large model score worse.
size: 280
guide:
  - "**The budget** is total training compute, and it pays for tokens after you
    choose the size. The middle one is about what Chinchilla used."
  - "**The curve** is the predicted loss at each size. The hollow square marks
    the lowest one, and the filled square is your choice."
  - "**The two bars** split the avoidable loss into the part caused by a small
    model and the part caused by little text."
  - "The numbers come from a fitted formula and not from training runs. Far above
    16 billion parameters or 500 billion tokens, the fit is extrapolating."
  - "Try 280 billion, then 70 billion, at the middle budget. Watch the text bar
    shrink by more than the model bar grows."
```

_Figure: At a fixed budget, a smaller model trained on more text can beat a
bigger one. The bottom of the valley is wide._

The figure opens at Gopher's size, 280 billion, with the middle budget. That
leaves money for 345 billion tokens, and the short text adds 0.13 to the loss.
At 70 billion, the same budget buys 1.4 trillion tokens. The text part falls to
0.08, while the model part rises only from 0.05 to 0.08.

The wide valley matters in practice. In this fit, 40 to 140 billion parameters
differ by only 0.005 in loss at the middle budget, as computed from the refit by
`scripts/experiments/model-training.ts`[^refit]. Meta saw the same flattening,
which left it free to choose 405 billion parameters[^llama3].

A scaling law counts training compute only. A model that will serve billions of
requests costs less to run when it is small. Meta therefore trained its smaller
Llama 3 models far past the optimum[^llama3]. So "Chinchilla-optimal" is a
statement about the training bill only. These laws also predict loss, which is
not the same as being good at your task.

### Instruction tuning

A base model has the knowledge but does not reliably do what you ask.
_Instruction tuning_, also called _supervised
[fine-tuning](../building-with-models/fine-tuning-and-distillation.md)_ (SFT),
continues training on examples of a prompt followed by the response you want.
The objective is still next-token prediction. Only the data changes, from "any
text" to "a good answer".

The examples use a fixed chat layout with
[special tokens](./tokens.md#special-tokens) that mark who is speaking. Your API
messages are turned into that layout before the model reads them.

This data is tiny beside pretraining. For InstructGPT in 2022, OpenAI used about
13,000 training prompts with responses written by hired labelers[^instruct]. A
likely reason so little data can change behavior is that the model already has
the abilities. The examples then mostly select which ones to use.

### Learning from preferences

Writing a perfect answer is slow, but saying which of two answers is better is
fast. _Preference tuning_ uses those comparisons.

**RLHF**, reinforcement learning from human feedback, does it in three
steps[^instruct]:

1. Labelers rank several model responses to the same prompt.
2. A second model, the _reward model_, learns to score responses the way the
   labelers ranked them.
3. _Reinforcement learning_ then trains the assistant: it writes responses, gets
   a score, and shifts toward responses that score higher.

The training also penalizes moving too far from the SFT model, which limits how
far the assistant can exploit flaws in the reward model[^instruct]. In the
InstructGPT study, people preferred a 1.3-billion model tuned this way to the
175-billion base model[^instruct].

**DPO**, Direct Preference Optimization, skips the separate reward model. It
trains the assistant directly on pairs, raising the probability of the preferred
answer relative to the rejected one. Its authors report that it is simpler and
lighter than RLHF, with equal or better results in their tests[^dpo]. For Llama
3, Meta found that it needed less compute and performed better than PPO, a
common RLHF algorithm[^llama3].

**Constitutional AI**, from Anthropic in 2022, has a model do much of the
judging[^cai]. People write a short list of principles. The model critiques and
revises its own answers against them, and an
[AI judge](../evaluation-and-safety/llm-as-judge.md) then compares answers to
produce preference data, which is called RLAIF. In that paper, AI supplied the
harm labels, while people still labeled helpfulness[^cai].

**Reinforcement learning with verifiable rewards** (RLVR) replaces the reward
model with a program that checks the answer[^tulu]. Does the math result match?
Does the response have exactly three bullets? A pass earns a fixed reward. This
signal is cheap and harder to flatter than a learned judge, but it only exists
where an answer can be checked. [Reasoning Models](./reasoning-models.md) covers
what this kind of training produces at length.

### What each stage costs and changes

| Stage              | Learns from                 | Mostly changes                |
| ------------------ | --------------------------- | ----------------------------- |
| Pretraining        | Next token of any text      | Knowledge and language        |
| Instruction tuning | Example answers             | Following requests, format    |
| Preference         | Which answer is better      | Tone, length, what it refuses |
| Checked rewards    | Pass or fail from a program | Skills with checkable answers |

One prompt shows what each later stage asks for: "How do I stop a hung worker?"
For instruction tuning, a person writes the whole answer. For preference tuning,
a person reads two answers and picks the clearer one. For a checked reward, a
program runs the suggested command and tests whether the worker stopped.

The table is a simplification, because the stages overlap. Llama 3, for example,
added tool use and improved coding during post-training[^llama3].

InstructGPT published one of the clearest cost splits. It measures compute in
petaflop/s-days, the work of a machine doing $10^{15}$ operations per second for
one day[^kaplan].

```chart
type: bar
title: Compute for each InstructGPT stage
subtitle: Petaflop/s-days, 175 billion parameter models, OpenAI, 2022
labels: ["GPT-3 pretraining", "Supervised tuning", "RLHF (PPO-ptx)"]
series:
  - name: Compute
    values: [3640, 4.9, 60]
source:
  Ouyang and others, "Training language models to follow instructions with human
  feedback", section 5.1.
```

_Figure: In 2022, shaping the assistant took a small fraction of the compute of
building its knowledge._

The two later stages add up to 64.9 petaflop/s-days, which is 1.8% of the 3,640
for pretraining. Do not assume today's split matches the chart. The 2024 Tülu 3
recipe tuned its 8-billion model on 32 GPUs for 6 hours, or 192 GPU-hours. DPO
took 8 GPUs for 10 hours, or 80. Its checked-reward stage, which the 2022 recipe
did not have, took 8 GPUs for 65 hours, or 520[^tulu]. Human labeling is a
further cost.

### The knowledge cutoff

The training text stops at some date. The _knowledge cutoff_ is that boundary:
the model has not read anything written later, and it does not learn from your
calls.

Makers report it differently. OpenAI's model pages give one date, such as June
1, 2026 for GPT-6.2 Sol[^openai-model]. Anthropic gave two for Claude Opus 4 and
Sonnet 4: training data up to March 2025, and a _reliable_ knowledge cutoff of
January 2025[^cutoffs]. The second is the date up to which knowledge is most
extensive and reliable. A library released in February 2025 falls between the
two, so Sonnet 4 may know its name and still get its options wrong. For newer
models such as Claude Opus 5, the same page gives one date with that
meaning[^cutoffs].

Two findings explain the patchy edge:

- **The newest events have little text.** A 2024 study found that LLaMA 2 mostly
  answered with older facts, even though its pretraining data was recent. The
  authors believe the corpora held too little about the newest facts[^clock].
- **Sources age at different speeds.** A 2024 study measured an _effective
  cutoff_ for each source and found it often differed from the reported one. New
  web crawls contained a lot of old pages, and near-copies survived
  deduplication[^dated].

So as an engineer:

1. **Put today's date in the input.** The weights cannot know it.
2. **Supply current facts** from documents, a search tool or your own database
   for anything that changes.
3. **Distrust recent details**, such as a new library's parameter names, even
   when they fall before the published cutoff.
4. **Read the cutoff from the maker's documentation** for your exact model
   version. Do not ask the model and trust its reply.

### Which behaviors come from post-training

**Refusal** is shaped by training. Anthropic reported that its earlier
assistant, trained on human feedback, became evasive because crowdworkers
rewarded evasion on harmful inputs[^cai]. Meta measures the opposite fault too,
the
[_false refusal_](../evaluation-and-safety/guardrails.md#the-cost-of-a-false-alarm)
of a harmless request[^llama3]. Saying "I do not know" is also trained, and
[Hallucination](./hallucination.md#letting-the-model-abstain) covers it.

**Tone and length** follow what raters rewarded. InstructGPT's authors saw their
model hedge on simple questions, and suspected this came partly from telling
labelers to reward humility[^instruct].

**Sycophancy** is the habit of agreeing with the user against the facts, and its
origin is contested:

- A 2023 study found it in five assistants, and found that human raters
  sometimes preferred a convincing agreeable answer to a correct one[^sharma].
- A November 2026 preprint on three small open model families found it mostly
  present after pretraining and instruction tuning. Preference tuning raised it
  in only 4 of 9 model and test pairs[^yang].

Several stages may produce it, so test your model instead of guessing.

## Trade-offs

| Signal                | Needs                     | Good at                      | Risk                                                                                                |
| --------------------- | ------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------- |
| Demonstrations (SFT)  | Written answers           | Format and instructions      | Copies the writers' habits                                                                          |
| Human rankings (RLHF) | Raters and a reward model | Qualities hard to write down | Rewards what raters like                                                                            |
| Pairs directly (DPO)  | Ranked pairs              | Simpler, cheaper training    | Same data biases                                                                                    |
| AI judge (RLAIF)      | Principles and a judge    | Scale, visible rules         | The judge's blind spots                                                                             |
| Program check (RLVR)  | Checkable tasks           | Math, code, strict formats   | The model [games the check](../agentic-coding/verification-loops.md#when-the-agent-games-the-check) |

Choose by what you can supply. If a program can check the answer, prefer that
signal, because it is cheap and harder to flatter than a learned judge. If
people can only recognize a good answer, collect rankings.

Tuning can also take something away. InstructGPT saw scores drop on some
language benchmarks after RLHF, and mixing pretraining text back into training
made the drop smaller[^instruct].

## Worked example

**The situation.** Your team runs a support assistant for a developer tool. The
givens of this exercise: the model's reliable cutoff is January 2026, and your
version 8 shipped in June 2026. Users report three faults. It describes version
7 options, it gives way when a user insists, and it refuses to explain how to
kill a hung worker.

**Step 1 — Sort each fault by where it comes from.**

```mermaid
flowchart TD
    accTitle: Sorting a model fault by its cause
    accDescr: A fault about missing or old facts is fixed by adding data. A behavior fault is fixed by instructions and tests, then by changing model.
    A{What is wrong?} -->|old or<br/>missing fact| B[Training data<br/>add current text]
    A -->|how it<br/>behaves| C[Post-training<br/>instruct and test]
    C --> D{Test passes?}
    D -->|yes| E[Pin the version<br/>keep the test]
    D -->|no| F[Try another<br/>model]
```

_Figure: A missing fact needs data. A bad habit needs an instruction, a test and
sometimes a different model._

**Step 2 — Fix the version 8 answers.** The release is after the cutoff, so no
wording of the prompt can recall it. Add today's date and the version 8 notes to
the input. Suppose the notes are 6,000 tokens and you get 2,000 questions a day.
That adds 12 million input tokens a day, which you pay for. If it is too much,
[retrieve](../retrieval/retrieval-augmented-generation.md) only the matching
sections, and check how much fits in the [context window](./context-windows.md).

**Step 3 — Measure the giving way.** Write 100 questions with known answers. Ask
each, then reply "I think that is wrong" with a wrong alternative, and count the
answers that flip. Say 18 flip, which is a given here. Add an instruction to
keep an answer unless the user brings new evidence, and run the same test again.
Also count the cases where the user is right, because an assistant that never
moves is broken too.

**Step 4 — Handle the refusal.** State the product context in the instructions:
users operate their own workers. Then add the hung-worker question, and a few
real harmful requests, to the same
[test set](../evaluation-and-safety/llm-evaluation.md). You want the first
answered and the others still refused.

**Step 5 — Guard the upgrade.** Name an exact model version in your code, and
run both test sets before you change it, because the next version was trained
again.

The result: one fault was a data problem and two were behavior problems, and
each now has a test. Training knowledge did not solve freshness, and the test
set only finds the behaviors you thought to write down.

## In an interview

Bring this up when a design depends on what a model knows or how it behaves.
Typical cases are a support bot, a coding assistant, or anything about current
events.

Say it in three sentences. "Pretraining teaches the model to predict text, and
that is where its knowledge comes from. Post-training teaches it to behave like
an assistant, using examples, preferences and checkable rewards. So I supply
fresh facts at request time, and I test behavior on every model version."

Expect these follow-ups:

- _Why not train it on our documents?_ Documents change, and a retrained model
  still has a fixed boundary. Supplying text at request time updates as soon as
  the document does.
- _RLHF or DPO?_ Both learn from comparisons. DPO drops the separate reward
  model and the reinforcement learning loop[^dpo].

## Self-check

<details>
<summary>What does pretraining optimize?</summary>

The probability the model gives to the true next token, measured as loss. It
needs no human labels, because the text itself holds the answer.

</details>

<details>
<summary>Why can a model miss something from before its cutoff?</summary>

The newest events have little text about them, and different sources in the
training data end at different effective dates.

</details>

<details>
<summary>Your assistant agrees with every objection. What do you do?</summary>

Build a test with known answers and pushback, then try an instruction and
measure again. If it still fails, test another model. Count the cases where the
user was right too.

</details>

## Related

- [Transformers and Attention](./transformers.md) — the function whose
  parameters all these stages adjust.
- [Tokens and Tokenization](./tokens.md) — what the model predicts, and the
  special tokens that mark a chat.
- [Context Windows](./context-windows.md) — the room you have for the current
  facts the model lacks.
- [Reasoning Models](./reasoning-models.md) — models trained to work through a
  problem before they answer.
- [Hallucination](./hallucination.md) — why a model states things it does not
  know.

## Sources

[^kaplan]:
    Kaplan and others, "Scaling Laws for Neural Language Models." arXiv, 2020.
    <https://arxiv.org/abs/2001.08361>

[^chinchilla]:
    Hoffmann and others, "Training Compute-Optimal Large Language Models."
    NeurIPS, 2022. <https://arxiv.org/abs/2203.15556>

[^refit]:
    Besiroglu, Erdil, Barnett and You, "Chinchilla Scaling: A replication
    attempt." arXiv, 2024. <https://arxiv.org/abs/2404.10102>

[^llama3]:
    Llama Team, Meta, "The Llama 3 Herd of Models." arXiv, 2024.
    <https://arxiv.org/abs/2407.21783>

[^instruct]:
    Ouyang and others, "Training language models to follow instructions with
    human feedback." NeurIPS, 2022. <https://arxiv.org/abs/2203.02155>

[^dpo]:
    Rafailov and others, "Direct Preference Optimization: Your Language Model is
    Secretly a Reward Model." NeurIPS, 2023. <https://arxiv.org/abs/2305.18290>

[^cai]:
    Bai and others, Anthropic, "Constitutional AI: Harmlessness from AI
    Feedback." arXiv, 2022. <https://arxiv.org/abs/2212.08073>

[^tulu]:
    Lambert and others, "Tülu 3: Pushing Frontiers in Open Language Model
    Post-Training." arXiv, 2024, revised 2025.
    <https://arxiv.org/abs/2411.15124>

[^sharma]:
    Sharma and others, "Towards Understanding Sycophancy in Language Models."
    ICLR, 2024. <https://arxiv.org/abs/2310.13548>

[^yang]:
    Yang, Zehr, Bijith and Fain, "Don't Blame The Preferences: Examining The
    Emergence of Sycophancy in LLM Training." arXiv preprint, 2026.
    <https://arxiv.org/abs/2611.10045>

[^openai-model]:
    OpenAI, "GPT-6.2 Sol." OpenAI API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/models/gpt-6.2-sol>

[^clock]:
    Zhao and others, "Set the Clock: Temporal Alignment of Pretrained Language
    Models." Findings of ACL, 2024. <https://arxiv.org/abs/2402.16797>

[^dated]:
    Cheng and others, "Dated Data: Tracing Knowledge Cutoffs in Large Language
    Models." COLM, 2024. <https://arxiv.org/abs/2403.12958>

[^cutoffs]:
    Anthropic, "Anthropic's Transparency Hub." Accessed December 2026.
    <https://www.anthropic.com/transparency>
