---
title: Hallucination
summary:
  A language model can state false or unsupported things fluently. You lower the
  rate with sources, checks and permission to decline, and you measure what is
  left.
type: concept
status: reviewed
tags: [llm, evaluation]
last-verified: 2026-12-30
aliases: [confabulation]
terms:
  Grounding: "#grounding"
  Abstention: "#letting-the-model-abstain"
  Model calibration: "#calibration"
requires:
  - ./model-training.md
---

# Hallucination

## TL;DR

- A _hallucination_ is fluent output that is false, or that the supplied source
  does not support. The two call for different checks.
- [Pretraining](./model-training.md#pretraining) learns what text looks like, so
  a rare fact gets a plausible guess. Scoring that gives nothing for "I don't
  know" then rewards the guess.
- Supplied sources, quotes, permission to decline, a second check and repeated
  sampling can each lower the rate. None removes it, and retrieval does not
  either.
- To decide when to answer, price a right answer, a wrong one and a refusal.
  Then compare that price with accuracy you **measured**, because a model's own
  confidence can overstate it.
- Measure on your own questions, with right, wrong and declined counted
  separately.

## Why it matters

Ask a program for a record that does not exist, and it returns "not found". Ask
a language model for a fact it never learned well, and it can return a specific,
well-written and wrong answer. In OpenAI's own example, a chatbot gave three
different birthdays for one of its researchers, all of them wrong[^openai-blog].

Nothing in the text warns the reader. A wrong date looks like a right date, and
an
[invented function call](../agentic-coding/reviewing-agent-code.md#invented-dependencies)
looks like a real one. So the error travels into a report, a support reply or a
commit until somebody checks it. So you decide where answers come from, what
gets checked and when the system says nothing.

## How it works

### Two kinds of error

An answer can be wrong against two different things, and it helps to name which.

- **Against the source.** You gave the model a document and asked about it, and
  the answer disagrees with the document or adds something it does not say.
- **Against the world.** The answer is false about reality, whether or not you
  supplied any text.

A widely cited survey splits the first kind in two. An _intrinsic_ hallucination
contradicts the source. An _extrinsic_ one cannot be verified from the source,
so it may even be true[^ji]. Suppose a contract summary adds a correct fact that
the contract never mentions. It passes a check against the world and fails a
check against the source.

The difference decides how you test. You can check _faithfulness_, agreement
with the source, by holding the answer next to the text. Checking _factuality_,
agreement with the world, needs a trusted reference that you may not have.

You will also meet the word _confabulation_. One research group uses it for
answers that are wrong and arbitrary, so that asking again can give a different
one[^semantic]. A mistake that repeats every time, such as a common
misconception, needs a different remedy.

### Why models produce them

A [large language model](./transformers.md#from-attention-to-a-language-model)
is first trained to predict the next [token](./tokens.md#what-a-token-is), a
word or a piece of one, in a huge amount of text. That goal rewards text that
looks like the training data. It never labels a sentence true or false.

For patterns that repeat, such as spelling, looking right and being right mostly
agree. A one-off fact has no pattern. The rules of language do not tell you a
person's birthday, so a model that saw it once, or never, can only produce
something date-shaped.

Kalai and colleagues at OpenAI and Georgia Tech turned this into a statistical
argument, first posted in 2025 and published in Nature in 2026[^kalai].

1. Treat each possible output as a yes-or-no question: is this statement valid?
2. Test that question on an even mix of true and random false statements. The
   model generates false statements at least about twice as often as it answers
   the test wrongly. This assumes far more false options than true ones, and
   probabilities that roughly match the data.
3. Where no pattern exists, the yes-or-no question cannot be learned. In a
   simplified setting, the error rate is then at least about the share of facts
   seen exactly once in training.

So if 20% of the birthday facts appear once, expect a pretrained model to
hallucinate on at least 20% of birthday questions. The argument holds even when
the training data contains no errors[^kalai]. It describes the model after
pretraining, before [instruction tuning](./model-training.md#instruction-tuning)
and other later stages change its behavior.

Their second argument concerns those later stages. Most benchmarks give one
point for a right answer and nothing for anything else, including "I don't
know". Under that rule, a guess always scores at least as well as declining. A
model with a 10% chance of guessing a birthday earns 0.1 points on average if it
guesses, and 0 if it declines. The authors argue that this keeps hallucination
alive, because model builders optimize what leaderboards measure[^kalai].

#### What declining costs

OpenAI's summary of the work says hallucinations are not inevitable, because a
model can decline when it is unsure[^openai-blog]. A 2026 paper by Yona, Geva
and Matias does not answer Kalai directly, but it puts a price on that way
out[^yona]. A model can know _how often_ it is wrong without knowing _which_
answers are wrong.

In their simulation, a model errs on 25% of questions, and its confidence
separates right from wrong about as well as published methods do. Cutting errors
to 5% by declining then discards 52% of its right answers[^yona]. Out of 100
questions it had 75 right answers, so it withholds 39 of them and gives 36. They
propose that a model should answer and state its doubt in matching words, which
models still do poorly.

### Calibration

A model is _calibrated_ when its confidence matches how often it is right. Take
all the answers it gave with 80% confidence. If about 80 of every 100 are
correct, it is calibrated at that level.

You can read the probability the model gave its own answer, where the API
exposes it. You can also ask the model for a percentage. Do not assume that
either one is calibrated.

- In 2022, Anthropic researchers reported that large _base models_, which are
  pretrained only, were well calibrated on multiple-choice questions in a
  suitable format. Models further trained with human feedback looked badly
  calibrated until the probabilities were rescaled. Models that predicted
  whether they knew an answer also struggled to stay calibrated on new
  tasks[^kadavath].
- On SimpleQA, OpenAI's 2024 test of short fact questions, stated confidence
  rose with accuracy. It stayed above it, so the tested models overstated their
  confidence[^simpleqa].

Calibration is also weaker than it sounds. Take a model that says "60%" for
every answer and is right 60% of the time. It is perfectly calibrated, and it
tells you nothing about any single answer[^yona]. What you need for a decision
is a score that separates right from wrong.

### Grounding

_Grounding_ means giving the model the text to answer from, instead of relying
on what its weights remember. The weights are the numbers that training set. A
fact that is in the prompt does not have to be recalled. The text can be a file,
a database row or search results. Finding the right text is called _retrieval_,
and
[Retrieval-Augmented Generation](../retrieval/retrieval-augmented-generation.md)
covers it.

Three prompt habits go with it, and Anthropic's documentation recommends all of
them[^anthropic]:

- Tell the model to use only the supplied documents.
- For long documents, ask for the exact quotes first, then an answer based on
  those quotes.
- Ask for a quote that supports each claim, and remove any claim without one.

A quote helps because your code can check it. Search the document for the quoted
string, and reject the answer if it is absent. That test proves the words exist.
It does not prove that they support the claim.

Lena asks a policy assistant whether contractors get parental leave. It says yes
and quotes the handbook: "Staff may take 12 weeks of parental leave." The string
is there, so the check passes. But the handbook defines staff as employees only,
and the answer is wrong. So sample some answers for a person to read.

Grounding changes where errors come from and leaves some behind. Even in
summaries, where the source is right there, models add unsupported content, and
FaithBench collected such cases from ten models[^faithbench].

### Why retrieval is not enough

Legal research is a good test, because products there retrieve real legal
documents before they answer. In 2024, Magesh and colleagues ran 202 queries
through three of them and through GPT-4 without retrieval[^magesh]. An answer
counted as hallucinated if it was false, or if it cited a source that did not
support it.

```chart
type: bar
title: Answers by outcome on 202 legal research queries, 2024
subtitle: Share of all responses. Incomplete means refused, or no citation
unit: "%"
labels:
  - Lexis+ AI
  - Westlaw AI-Assisted Research
  - Ask Practical Law AI
  - GPT-4, no retrieval
series:
  - name: Accurate
    values: [65, 42, 20, 49]
  - name: Incomplete
    values: [18, 25, 63, 8]
  - name: Hallucinated
    values: [17, 33, 17, 43]
source:
  Magesh et al., [Figure 4](https://arxiv.org/abs/2405.20362). The products as
  they behaved in 2024.
```

_Figure: The products with retrieval hallucinated less often than GPT-4 without
it, but still in about one answer in six to one in three._

Lexis+ AI and Ask Practical Law AI both show 17% hallucinated, but they are not
equally safe to read. Lexis+ AI gave 82 complete answers per 100 queries, so
about 21% of those were hallucinated. Ask Practical Law AI gave only 37, so for
it the share is about 46%.

The systems differ in more than retrieval, so this compares products and is not
a controlled experiment. The authors traced failures to poor search results and
to faulty reasoning. Another cause was authority that did not apply, such as the
wrong court. Rarely, a model accepted a false premise in the question[^magesh].
A better index helps with search, and you still have to check the answer.

### Letting the model abstain

_Abstention_ is a response that gives no answer: "I don't know", a clarifying
question, or a hand-off to a person. Say in the prompt that it is allowed, and
say when. Anthropic reports that explicit permission to admit uncertainty can
drastically reduce false information[^anthropic]. OpenAI's published behavior
guidelines prefer stating uncertainty over a confident claim that may be
wrong[^openai-blog].

Go one step further and state the price. Kalai and colleagues call this an _open
rubric_: the prompt says how a wrong answer and a refusal are scored[^kalai]. An
instruction such as "a wrong answer costs three times what a right one earns"
tells the model what to optimize. The 10% birthday guess now averages 0.1 × 1 −
0.9 × 3 = −2.6 points, so declining at 0 is better. In their SimpleQA test, four
2025 models mostly declined more often as the stated penalty rose. At penalties
of 3 and 9, all four still scored worse than if they had always
declined[^kalai]. The instruction helps, and you still need your own check.

Abstention moves errors into refusals, so count both. On SimpleQA, OpenAI
reports 22% right and 26% wrong for gpt-5-thinking-mini, which declined 52%. Its
o4-mini scored 24% right and 75% wrong, and declined 1%[^openai-blog]. Ranking
by accuracy alone picks the second one. Per 100 questions, it gives 2 more right
answers and 49 more wrong ones.

### Verification by a second pass

A second pass checks a draft before anyone sees it, and what matters is the new
information it brings. Code that runs a test or looks up a record brings facts
the model does not have. A model that checks claims against the source can catch
unsupported ones, though it makes errors of its own. A model that checks from
memory shares many blind spots with the first draft.

So simply asking "are you sure?" is weak. Huang and colleagues found in 2023
that models correcting their own reasoning, with no outside feedback, struggled
and sometimes got worse. Gains in earlier work depended on knowing which answers
were wrong[^huang].

### Sampling and comparing

Ask the same question several times with a nonzero
[temperature](./sampling-and-decoding.md#temperature), so that the answers can
vary. The idea is that a model that knows a fact tends to repeat it, and a model
that guesses tends to scatter.

One measure of the scatter is _semantic entropy_. It groups answers that mean
the same thing, such as "Paris" and "It's Paris", then measures how spread out
the groups are. On open models of 7B to 70B parameters, it ranked a wrong answer
as more suspect than a right one about 79% of the time[^semantic].

A model that is consistently wrong passes this check, because every sample
agrees[^semantic]. Cost is the other limit, since ten samples are about ten
times the generation tokens.

### Measuring it for your product

A public benchmark score tells you little about your documents and your users,
so build your own [measurement](../evaluation-and-safety/llm-evaluation.md).

1. Collect real questions, including ones your sources cannot answer, to test
   whether the system declines. Write the reference answer or passage for each.
2. Grade every response as right, wrong or declined, as SimpleQA
   does[^simpleqa]. For grounded answers, also mark whether each claim is
   supported by its citation[^magesh].
3. Report three numbers: coverage (the share answered), accuracy among answered,
   and cost.
4. If a [model grades](../evaluation-and-safety/llm-as-judge.md) the answers,
   compare its grades with human grades first. FaithBench kept cases on which
   detectors disagreed. On these hard cases, the detectors tested scored near
   50% balanced accuracy, about a coin flip[^faithbench].
5. Run it again when the model, the prompt or the sources change.

Mind the sample size. With 200 questions and a measured error rate of 17%, the
usual 95% range is about plus or minus 5 points. So a change from 17% to 14% on
that set could be noise.

## Trade-offs

| Method                | Lowers                      | Costs                        | Still misses                       |
| --------------------- | --------------------------- | ---------------------------- | ---------------------------------- |
| Grounding             | Errors from weak memory     | Search, and a longer prompt  | Wrong passage, misreading          |
| Quotes and citations  | Unsupported claims          | More output, a checker       | A real quote that does not support |
| Permission to decline | Guesses                     | Unanswered questions         | Confident errors                   |
| Verification pass     | What the checker can see    | More calls and more delay    | What the checker shares or skips   |
| Sampling and compare  | Unstable, arbitrary answers | Several times the generation | Consistent errors                  |

Start with the cheapest check that brings outside information, often plain code.
Use sampling where you have no source to check against, because it needs only
the model.

## Worked example

**The situation.** An internal assistant answers staff questions about company
policy. It attaches a confidence score from 0 to 1 to each answer, taken from
how well several samples agree. You must decide the score below which it hands
the question to a person. All numbers are givens of the exercise, not
measurements of a real system.

- A right answer costs 1 minute, to read and confirm it.
- A refusal costs 9 minutes, to ask a colleague.
- A wrong answer costs 41 minutes, to act on it, find out and repair.

**Step 1 — Find the break-even accuracy.** For one question, let _p_ be the
chance that the answer is right. Answering costs `1 × p + 41 × (1 − p)` minutes
on average. Declining costs 9. Answering is cheaper when:

$$
41 - 40p < 9 \quad\Rightarrow\quad p > 0.8
$$

In words, answer only when more than 8 in 10 such answers are right. In general
the break-even is `(wrong − refusal) / (wrong − right)`, here `32 / 40`.

**Step 2 — Measure accuracy at each score.** The score is not yet a probability.
You grade 1,000 real questions and sort them into ten bands.

| Score band | Questions | Right | Accuracy |
| ---------- | --------- | ----- | -------- |
| 0.0 to 0.4 | 210       | 49    | 23%      |
| 0.5        | 90        | 41    | 46%      |
| 0.6        | 110       | 62    | 56%      |
| 0.7        | 130       | 88    | 68%      |
| 0.8        | 180       | 140   | 78%      |
| 0.9        | 280       | 258   | 92%      |

A row such as "0.8" means scores from 0.8 up to 0.9. The first row merges five
bands. Accuracy sits below the score in most bands, so the system overstates its
confidence.

**Step 3 — Apply the break-even to the measured column.** Band 0.8 is right 78%
of the time, under the 80% needed. Only the 0.9 band passes. Reading the score
itself as a probability would have set the threshold at 0.8.

**Step 4 — Check with totals.** Cost per 1,000 questions is right × 1, plus
wrong × 41, plus declined × 9. The script `scripts/experiments/hallucination.ts`
computes each line.

| Policy             | Right | Wrong | Declined | Minutes |
| ------------------ | ----- | ----- | -------- | ------- |
| Answer everything  | 638   | 362   | 0        | 15,480  |
| Threshold 0.8      | 398   | 62    | 540      | 7,800   |
| Threshold 0.9      | 258   | 22    | 720      | 7,640   |
| Decline everything | 0     | 0     | 1,000    | 9,000   |

**Step 5 — Change the price of a mistake.** Move the threshold below, then
change the cost of a wrong answer.

```figure
name: answer-threshold
alt:
  Ten bars, one per confidence band, split into right, wrong and declined
  answers, with a movable threshold and the total cost in minutes.
threshold: 0.5
guide:
  - "**Each bar** is one score band. Its height is the number of the 1,000
    questions in that band."
  - "**The solid part** is right answers, and **the hatched part** is wrong
    answers."
  - "**A dashed empty bar** is a band the assistant declines and hands to a
    person."
  - "**The vertical line** is the threshold. Bands to its right are answered."
  - "**The sentence below** compares this threshold with the cheapest one."
  - "These are the invented counts of this exercise, not output from a model."
  - "Set the threshold to 0.9. Then change the price of a wrong answer to 11 and
    to 201 minutes, and watch the cheapest threshold move."
```

_Figure: The cheapest threshold depends on what a mistake costs, not on the
model alone._

At 11 minutes per wrong answer, the break-even is 20% and the best threshold is
0.3. At 201 minutes it is 96%, no band reaches it, and declining everything is
cheapest. That last result says the assistant is not good enough for this use
yet.

**What this did not solve.** The bands describe the 1,000 graded questions. New
topics, a new model or new documents can shift them, so grade a fresh sample on
a schedule. A score built from agreement also misses errors that every sample
repeats. And 180 questions in a band leave its accuracy uncertain by about 6
points, so 78% and 80% are not clearly different here.

**The result.** Answer at 0.9 and above and hand over the rest, which costs
7,640 minutes per 1,000 questions against 15,480 for answering everything.

## In an interview

**Bring it up when** a model's text reaches a user or drives an action. Support
bots, search answers and coding tools are examples.

**Say it in one breath:** "The model predicts plausible text, so I assume some
answers are wrong. I ground them in our sources and check what code can check. I
let it decline, at a threshold set from measured accuracy and the cost of a
mistake."

**Expect these follow-ups:**

- We use retrieval, so are we safe? No. Name the wrong passage and the misread
  passage.
- Can we just ask the model how sure it is? Only after you have measured what
  its answers mean.

## Self-check

<details>
<summary>A summary adds a true fact that the source never states. Is it a hallucination?</summary>

Against the source, yes: it is extrinsic, because the text cannot verify it.
Against the world it is correct. Whether it matters depends on the promise your
product makes. A tool that summarizes a contract should not add it.

</details>

<details>
<summary>Right = 0 cost, refusal = 5, wrong = 20. When should the system answer?</summary>

When measured accuracy is above `(20 − 5) / (20 − 0) = 75%`.

</details>

## Related

- [How Language Models Are Trained](./model-training.md) — the objective and the
  later stages that shape when a model guesses.
- [Sampling and Decoding](./sampling-and-decoding.md) — how one prompt yields
  the different answers that sampling compares.
- [Context Windows](./context-windows.md) — how much source text fits, and how
  well a model uses it.
- [Structured Outputs](../building-with-models/structured-outputs.md) — why a
  reply in the right shape can still hold false values.
- [Guardrails](../evaluation-and-safety/guardrails.md#after-the-call) — where a
  check on the reply sits in a live system.

## Sources

[^ji]:
    Ji et al. "Survey of Hallucination in Natural Language Generation." ACM
    Computing Surveys 55(12), 2023. Updated preprint:
    <https://arxiv.org/abs/2202.03629>

[^kalai]:
    Kalai, Nachum, Vempala, Zhang. "Evaluating large language models for
    accuracy incentivizes hallucinations." Nature 653, 2026.
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC13216060> First posted as "Why
    Language Models Hallucinate," 2025, <https://arxiv.org/abs/2509.04664>

[^openai-blog]:
    OpenAI. "Why language models hallucinate." 2025.
    <https://openai.com/index/why-language-models-hallucinate>

[^yona]:
    Yona, Geva, Matias. "Hallucinations Undermine Trust; Metacognition is a Way
    Forward." arXiv, 2026. <https://arxiv.org/abs/2605.01428>

[^kadavath]:
    Kadavath et al. "Language Models (Mostly) Know What They Know." arXiv, 2022.
    <https://arxiv.org/abs/2207.05221>

[^simpleqa]:
    Wei, Karina, Chung, Jiao, Papay, Glaese, Schulman, Fedus. "Measuring
    short-form factuality in large language models." arXiv, 2024.
    <https://arxiv.org/abs/2411.04368>

[^anthropic]:
    Anthropic. "Reduce hallucinations." Claude Platform Docs. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations>

[^faithbench]:
    Bao et al. "FaithBench: A Diverse Hallucination Benchmark for Summarization
    by Modern LLMs." NAACL, 2025. <https://arxiv.org/abs/2410.13210>

[^magesh]:
    Magesh, Surani, Dahl, Suzgun, Manning, Ho. "Hallucination-Free? Assessing
    the Reliability of Leading AI Legal Research Tools." Journal of Empirical
    Legal Studies, 2025. Preprint: <https://arxiv.org/abs/2405.20362>

[^huang]:
    Huang, Chen, Mishra, Zheng, Yu, Song, Zhou. "Large Language Models Cannot
    Self-Correct Reasoning Yet." ICLR, 2024.
    <https://proceedings.iclr.cc/paper_files/paper/2024/file/8b4add8b0aa8749d80a34ca5d941c355-Paper-Conference.pdf>

[^semantic]:
    Farquhar, Kossen, Kuhn, Gal. "Detecting hallucinations in large language
    models using semantic entropy." Nature 630, 2024.
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC11186750>
