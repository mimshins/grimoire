---
title: LLM Evaluation
summary:
  How to measure whether a system built on a language model works, and whether a
  change made it better or only looked better by chance.
type: concept
status: reviewed
tags: [llm, evaluation]
last-verified: 2026-12-30
aliases: [evals, LLM evals]
terms:
  Golden dataset: "#the-dataset"
  Error analysis: "#read-the-failures"
  Grader: "#graders"
  Benchmark contamination: "#public-benchmarks"
requires:
  - ../building-with-models/prompt-engineering.md
---

# LLM Evaluation

## TL;DR

- An _eval_ is a set of inputs, a rule for judging each output, and a count of
  passes. It replaces "it looks better" with a number.
- Build the set from real cases. Read the failures, group them, and test each
  group. Keep a part you never tune on.
- Use the simplest rule that can judge. That is code where code can tell, and a
  model or a person where it cannot.
- An 80% pass rate from 50 cases is uncertain by about 11 points. Compare two
  versions on the **same cases**, case by case, to see smaller changes.
- A public benchmark score says little about your task. Models may have seen the
  questions, and small format changes can move the score.

## Why it matters

You change a sentence in a
[prompt](../building-with-models/prompt-engineering.md), try three questions,
and the answers look better. You ship it. A week later, users report that refund
questions now get wrong answers, which none of your three questions covered.

Ordinary software tests do not catch this well. A
[_unit test_](../../software-engineering/testing/testing-strategy.md#levels-and-sizes)
gives a function one input and compares the output with one expected value. A
language model breaks both halves of that idea:

- Many different texts are correct answers, so "equals the expected string"
  fails good outputs.
- The same input can give
  [different outputs on different runs](../model-foundations/sampling-and-decoding.md#why-temperature-zero-still-varies).

OpenAI's guide says that this variability makes traditional testing methods
insufficient for AI systems[^openai]. An eval keeps the habit of testing and
changes the question. Instead of "does it pass?", you ask "on what share of
realistic cases does it pass, and how sure are we?".

Unit tests keep a large job. Much of the system around the model is ordinary
code, and some properties of an output have exact rules:

- Your code builds the right prompt and handles a refusal or a timeout.
- The output parses as JSON and matches its
  [schema](../building-with-models/structured-outputs.md).
- A tool call names the right tool with the right arguments[^faq].
- A record that should exist is in the database afterwards[^anthropic].

## How it works

An eval has a few parts. A _case_ is one input, plus whatever is needed to judge
the answer. A _grader_ is the rule that turns an output into a verdict. The
_pass rate_ is the share of cases that pass. You use these parts in a loop.

```mermaid
flowchart TD
    accTitle: The evaluation loop
    accDescr: Real cases are run and graded, failures are read and fixed, and the cases run again. A good result is checked on held-out cases before release, and failures from production become new cases.
    A["Real cases"] --> B["Run the system"]
    B --> C["Grade outputs"]
    C --> D["Read failures"]
    D --> E["Change the system"]
    E -->|"run again"| B
    C -->|"good enough"| F["Held-out check"]
    F --> G["Release"]
    G -->|"new failures"| A
```

_Figure: The set grows from real failures, so the loop does not end at release._

A shop's assistant promises a refund to a customer who asked too late. Her
question enters the figure at the top, as a new case. The current prompt fails
it, so someone reads the answer, changes the prompt, and runs all the cases
again. The "run again" arrow matters, because the new wording may now refuse a
refund that is due.

### The dataset

The cases that you keep and rerun are often called a _golden dataset_. It is
golden because a person checked what a good result is for each case.

You do not need hundreds to begin. Anthropic recommends 20 to 50 simple tasks
drawn from real failures. Its reason is that early changes have large effects,
which a small set can show[^anthropic]. Good places to find cases are bug
reports, support tickets, and the checks you already do by hand. Remove personal
data before you store them[^openai].

If you have no users yet, write cases or
[have a model generate them](../building-with-models/synthetic-data.md#test-sets-from-a-model).
Such cases cannot tell you how common a failure is in real use. So compare them
with real inputs as soon as you have some[^faq].

Include cases where the behavior should _not_ happen. If every case asks the
assistant to search, then a version that always searches gets a perfect
score[^anthropic]. Also check that each case can be passed. Anthropic suggests
that two domain experts should reach the same verdict on it, and that you keep a
reference answer that passes all graders[^anthropic].

### Read the failures

Generic scores such as "helpfulness" rarely name what is wrong. _Error analysis_
does, and Hamel Husain and Shreya Shankar describe it in steps[^faq]:

1. Collect [_traces_](./llm-observability.md#what-to-record-for-an-agent-run). A
   trace is the full record of one request: input, retrieved text, tool calls
   and output.
2. Read each one and write a free note on what went wrong. Note the first
   failure, because later ones often follow from it.
3. Group similar notes into named failure types, and count each type.
4. Continue until new traces stop showing new types.

The counts set the order of work. A type seen 8 times in 50 deserves attention
before a type seen once, unless the rare one is dangerous. Many failures turn
out to be plain bugs that you fix at once, with no grader needed[^faq]. The same
authors recommend reviewing at least 100 traces, the first 30 or more by
hand[^faq].

A person who knows the domain should do the reading. A model can help to search
and group, but it can file a distinct complaint under a vague label[^faq].
Repeat it as inputs change[^faq].

### Hold some cases back

The shop allows returns for 30 days. One case has a purchase on 3 March and a
request on 5 April, and the assistant grants it. You add "a purchase on 3 March
cannot be returned in April" to the prompt, and the case passes. The next
customer bought on 4 March and asks on 6 April, and she gets her refund too.

Few people write a rule that crude, but many small edits can add up to it. After
many rounds, the system can do well on the cases you tuned on and poorly on new
ones. This is _overfitting_[^faq].

So split the set. The _development part_ is the one you read and tune against.
The _held-out part_ stays unread until you want an honest check before a
release[^claude][^faq]. If it scores much lower than the development part,
suspect that you tuned to details, although small sets also differ by
chance[^faq]. If you then fix failures you found in it, move those cases over
and collect new ones.

### Graders

| Grader     | How it decides                                         | Use it when                        | It fails when                           |
| ---------- | ------------------------------------------------------ | ---------------------------------- | --------------------------------------- |
| Exact      | Output equals the expected value, after tidying spaces | The answer is a label or a number  | Valid answers can be worded two ways    |
| Code       | A program checks a property or runs the result         | A deterministic rule exists        | The quality is a matter of judgment     |
| Similarity | A score for closeness to a reference text              | Finding outliers, ranking passages | The meaning differs but words are alike |
| Model      | Another model reads the output against a rubric        | The criterion needs reading        | The rubric is vague, or unchecked       |
| Person     | A domain expert gives the verdict                      | Setting and checking the standard  | You need it on every change             |

The expected answer to one question is "You can return it within 30 days". An
exact grader fails "Returns are accepted for 30 days", although that answer is
right. A code check for `30 days` passes it. But the check also passes "30 days,
or 60 if you ask nicely", which invents a rule. A model or a person has to catch
that one.

A _rubric_ lists what a passing answer must do. Anthropic recommends
deterministic graders where possible, model graders where necessary, and people
to check the others[^anthropic]. A code grader is fast, cheap and repeatable,
but it can reject a valid answer that it did not expect[^anthropic]. Where you
can, grade the result rather than the exact steps taken, because a system often
finds a valid route you did not predict[^anthropic].

**Similarity scores** need care. BLEU, a standard score for machine translation,
counts short word sequences that the output shares with a reference text. ROUGE,
used for summaries, also measures word overlap with a reference[^claude]. Zhang
and colleagues showed the weakness with the reference "people like foreign
cars". BLEU scores "people like visiting places abroad" above "consumers prefer
imported cars"[^bertscore]. An [embedding](../retrieval/text-embeddings.md) is a
list of numbers that stands for meaning, and BERTScore compares the embeddings
of the words instead[^bertscore]. Husain and Shankar still advise against these
as quality measures in most applications, because they miss your actual
failures. They find them useful in search and retrieval[^faq]. Vendor guides do
show ROUGE and cosine similarity graders[^claude][^openai], so test any such
score against human verdicts before you rely on it.

**A model grader** is itself a model output, so it can be wrong. Before you
trust it, compare its verdicts with a person's on the same outputs. Expect the
standard to move while you do this. In a study of nine practitioners, people
changed what their criteria meant as they graded more outputs, which the authors
call _criteria drift_[^validators]. [LLM as a Judge](./llm-as-judge.md) covers
how to build and check one. Also read the outputs behind the verdicts of any
grader, because a grader can reject a valid solution[^anthropic].

**Pass or fail** usually beats a 1 to 5 scale at the start. A middle score lets
a reviewer avoid the decision, and two reviewers can disagree about what
separates a 3 from a 4[^faq]. If an answer has several requirements, give each
its own pass or fail check.

### How big the set must be

Your cases are a sample of all the inputs the system could get. Another sample
of the same size would give a somewhat different pass rate. A _95% confidence
interval_ is a range built so that, over many samples, about 95 of 100 such
ranges contain the true rate.

For a pass rate _p_ from _n_ independent cases, the usual estimate is _p_ ± 1.96
× √(_p_(1 − _p_) / _n_)[^miller]. In words, the uncertainty shrinks with the
square root of the number of cases. With 40 passes of 50, _p_ is 0.8, and the
square root is √(0.8 × 0.2 / 50) = 0.057. So the interval is 80% ± 11 points.

| Cases at 80% pass | Uncertainty (±) | Better interval for small sets |
| ----------------- | --------------- | ------------------------------ |
| 20                | 17.5 points     | 58% to 92%                     |
| 50                | 11.1 points     | 67% to 89%                     |
| 200               | 5.5 points      | 74% to 85%                     |
| 1,000             | 2.5 points      | 77% to 82%                     |

The last column is the _Wilson interval_. The simple formula is poor for small
sets and for rates near 0% or 100%, where it can even go below zero. NIST's
statistics handbook describes the Wilson form, which avoids that[^nist]. The
numbers come from `scripts/experiments/llm-evaluation.ts`.

Halving the uncertainty takes four times the cases. Cases that come in groups,
such as ten questions about one document, usually carry less information than
ten separate ones. Treating them as separate then makes the interval too
narrow[^miller].

### Comparing two versions

The old prompt passes 160 of 200 cases and the new one passes 172. Is 80% to 86%
real?

If the two numbers came from different cases, you must combine both
uncertainties. The difference is then 6 points ± 7.3, so zero is inside the
range and this could be noise.

If both ran the **same** cases, look at each case instead. Score it +1 if the
new version fixed it, −1 if it broke it, and 0 if the verdict did not change.
Then compute the interval of that average. This is a _paired
comparison_[^miller]. Suppose 16 cases were fixed and 4 broke. The difference is
still 6 points, but the interval is now ± 4.3, from +1.7 to +10.3. The gain is
probably real.

Pairing helps because an easy case is easy for both versions, so the difficulty
of the sample cancels out[^miller]. It also gives you a reading list, which is
the 4 broken cases.

This simple interval is too generous when only a few cases changed. With 6 fixed
and 1 broken on 20 cases, it lies wholly above zero. Yet if neither version were
better, a split that uneven would still appear 1 time in 8. An exact count of
fixed against broken cases, called a _sign test_, catches this.

You can plan the size before you collect. To detect a true move from 80% to 86%
four times out of five needs about 611 cases per version with separate sets.
With the same cases, when 10% of verdicts change, it needs about 210[^miller].

A small set therefore finds large effects. With 200 cases or fewer, it cannot
tell a 2-point gain from luck. If you try twenty prompts, the winner may be
ahead by chance alone, so confirm it on the held-out part.

### Answers that vary between runs

One run of a case is one draw. Run each case several times, and each run is a
_trial_[^anthropic]. Then decide what success means:

| Measure      | Meaning                 | At 75% per trial, 3 trials | Fits                              |
| ------------ | ----------------------- | -------------------------- | --------------------------------- |
| Average      | Share of trials passing | 75%                        | Comparing versions                |
| At least one | pass@3                  | 98%                        | A person picks from several tries |
| All of them  | pass^3                  | 42%                        | Each user must get a good answer  |

Anthropic uses the last two names, pass@k and pass^k, for agents[^anthropic],
and [several trials](./agent-evaluation.md#several-trials) shows how to compute
them. The numbers assume that trials are independent.

For an interval, first average the trials of each case, then treat each case as
one observation. Counting 50 cases run 4 times as 200 cases is wrong, because
answers to the same question are related[^miller]. More trials reduce the noise
of the model. Only more cases reduce the noise from which cases you picked.
Start each trial from a clean state, because leftover files or caches can change
the next result[^anthropic].

Do not lower the
[temperature](../model-foundations/sampling-and-decoding.md#temperature) to make
scores stable. You would then measure a system you do not ship, and Miller shows
that it can even make the pass rate less certain[^miller].

### When evaluations run

| Stage          | What runs                           | Why                                          |
| -------------- | ----------------------------------- | -------------------------------------------- |
| Development    | A small set, mostly code graders    | It runs on every change, so it must be cheap |
| Before release | The full set and the held-out part  | An honest check before users see it          |
| After release  | Graders on a sample of live traffic | Real inputs differ from your cases           |

It helps to keep two kinds of set apart. _Capability_ cases start at a low pass
rate and show progress. _Regression_ cases cover what already works, so they
should pass nearly every time, and a drop means something broke[^anthropic].

After release there is often no reference answer, so graders must judge the
output on its own.
[Online evaluation](./llm-observability.md#evaluating-live-traffic) covers that,
and a
[canary release](../../system-design/operations/deployment-strategies.md#canary-releases)
limits who sees a bad change. Live experiments measure what users do, but can
take days or weeks to reach a clear result[^anthropic]. When production shows a
new failure, add it to the set[^faq].

People disagree about when to write graders. OpenAI and Anthropic recommend
_eval-driven development_. OpenAI's guide means evaluating early and writing
scoped tests at every stage[^openai]. Anthropic's post, written about agents,
means building evals before the agent can do the task[^anthropic]. Husain and
Shankar generally advise against it, because you cannot predict where a model
will fail[^faq]. They allow an exception where you already know exactly what
success looks like[^faq].

A workable middle is to write checks first for requirements you already know,
and to add the others from what you read.

### Public benchmarks

A _benchmark_ is a public set of questions with a scoring rule, used to compare
models. It is useful for a first shortlist. It misleads in several ways.

**Contamination.** Models are trained on huge amounts of public text. When
benchmark questions or answers are in that text, a model can score by memory.
This is _benchmark contamination_. In 2024, Scale AI wrote new grade-school math
problems to match a well-known set, GSM8k. Some models scored up to 8% lower on
the new ones. The leading models of that time scored about the same on
both[^gsm].

**Saturation.** When models pass almost everything, the score cannot separate
them. A large improvement then looks like a small one[^anthropic].

**Faulty tasks.** In February 2026, OpenAI announced that it had stopped
reporting SWE-bench Verified, a coding benchmark. It audited tasks that models
often failed. It reports that 59.4% of them had serious problems in the tests or
the task description. Many of those tests rejected correct solutions. It also
reports that all the leading models it tested could reproduce some reference
fixes or task details[^swebench]. See
[coding benchmarks](./agent-evaluation.md#coding-benchmarks).

**Format sensitivity.** Sclar and colleagues changed only separators, spacing
and similar details of a prompt. Accuracy moved by up to 76 points for one open
model of 2023, LLaMA-2-13B, and the best format differed between models[^sclar].
A 2025 study of newer models varied the wording and the answer format. It argues
that much of the spread comes from rigid scoring, which fails correct answers in
an unexpected shape. Judging with a model reduced the spread a lot[^flaw]. So
the setup is part of the score.

**Coverage.** One number covers one slice of behavior. Stanford's HELM project
measured accuracy along with calibration, robustness, fairness, bias, toxicity
and efficiency, so that trade-offs stay visible[^helm].

## Trade-offs

| Choice               | You gain                      | You pay                                       |
| -------------------- | ----------------------------- | --------------------------------------------- |
| More cases           | Smaller intervals             | Time, model cost and labeling                 |
| More trials per case | Less run-to-run noise         | Model cost, with no new kinds of input        |
| Code graders         | Speed and repeatable verdicts | Rejection of valid answers you did not expect |
| Model graders        | Judgment at scale             | A second system to check and maintain         |

Anthropic's documentation favors more questions with automated grading over
fewer with hand grading[^claude]. That holds once the automated verdicts agree
with a person's. Until then, more cases make a wrong grader look more precise.

## Failure modes

- **The score rises and users see no change.** The cases no longer look like
  real inputs. Keep adding cases from production, because a set goes stale as
  the product and its users change[^faq].
- **The grader is wrong.** It rejects valid answers or passes bad ones, and the
  pass rate hides both. The held-out score is then wrong too, because the same
  grader produces it. Reading outputs beside their verdicts limits this.
- **The set is tuned on.** The development score climbs while the held-out score
  stays flat. Fresh held-out cases show where you really are.
- **An average hides a group.** The total rises while one kind of case gets
  worse. Report the important groups separately and read every broken case.

## Worked example

**The situation.** A team runs an assistant that answers customers' questions
about orders. They want a new system prompt that does not break refund answers.
All numbers here are givens of the exercise.

1. **Collect and read.** They take 50 real questions, run the current prompt and
   read every answer. 40 pass. The 10 failures group into wrong refund rule (4),
   invented order detail (3), wrong format (2) and other (1).
2. **Choose graders.** Format gets a code check. An invented detail gets a code
   check that every order number and date in the answer appears in the order
   record. The refund rule gets a model grader with a written rubric, checked
   against a team member's verdicts first.
3. **Grow the set.** They add cases until they have 200 for development, plus
   100 held out. Refund questions are well represented, including questions
   where the assistant should refuse a refund.
4. **Compare on the same cases.** The old prompt passes 160 and the new one 172.
   The new one fixes 16 cases and breaks 4, so the gain is 6 points, from +1.7
   to +10.3.

```figure
name: eval-difference
alt:
  Controls for the number of test cases, the old and new pass rates, and whether
  both runs used the same cases. Three bars show the 95% interval of each pass
  rate and of the difference, and a sentence says whether the difference is real.
guide:
  - "**The first two bars** show each version's pass rate as a thick line inside
    its 95% interval."
  - "**The third bar** shows new minus old. The dashed line means no change."
  - "**Runs use** says whether both versions ran the same cases. “Flip back” is
    the share of cases that change one way and are offset by as many the other
    way."
  - "**The sentence** gives the verdict. Below 6 changed cases it refuses to
    judge, because chance alone can move 5 cases the same way."
  - "**“Too close to call”** means the interval excludes zero but a sign test on
    the changed cases disagrees."
  - "The intervals are approximations. They get rough when few cases changed and
    near 0% or 100%."
  - "Keep 80% and 86% and try each “runs use” option. Then pick “different
    cases” and add cases until the verdict changes."
```

_Figure: The same two pass rates can be noise or a real gain. It depends on the
number of cases and on how many changed verdict._

The figure opens on step 4: 200 shared cases, 16 fixed and 4 broken. Switch to
different cases, and the same 6 points could be noise. At 500 cases for each
version, the third bar clears the dashed line. Sharing cases helps less when
many verdicts flip both ways. With 15% flipping back, 200 shared cases cannot
settle it either.

5. **Read what broke.** Suppose 3 of the 4 are refunds promised after the
   deadline. One average hid a group that got worse, and that group is the
   team's main requirement. They fix the prompt's refund wording and run again.
6. **Check the noise.** They run the refund cases 3 times each and require that
   all 3 pass, because every customer must get the right rule.
7. **Confirm and release.** They run the held-out part once. Then they release
   to a small share of traffic and grade a sample of live answers.

The set did not prove that refund answers are always right. The result is that
the team can see a 6-point change, name the cases it broke, and keep them fixed.

## In an interview

Bring it up as soon as a design contains a model, when someone asks "how do you
know it works?" or "how would you change the prompt safely?". A short answer is:

> I start with a few dozen real cases, read the failures and group them. Each
> group gets the cheapest grader that can judge it. I compare versions on the
> same cases, keep a held-out set, and feed production failures back.

Follow-ups to expect:

- **How many cases?** It depends on the change you must detect. 50 cases give
  about ±11 points at 80%.
- **Who grades the grader?** A person, on a labeled sample that the grader was
  not tuned on[^faq].

## Self-check

<details>
<summary>A pass rate is 90% on 100 cases. About how uncertain is it?</summary>

√(0.9 × 0.1 / 100) = 0.03, and 1.96 times that is about ±6 points. Near 90%, the
Wilson interval is the safer one to report.

</details>

<details>
<summary>You ran 40 cases 5 times each. What is n for the confidence interval?</summary>

It is 40. Average the 5 trials of each case first, because trials of one case
are not independent cases.

</details>

<details>
<summary>Your development score rose 10 points and the held-out score did not move. What happened?</summary>

You may have tuned to details of the development cases, although a small
held-out set can also miss a real gain by chance. If you read the held-out cases
to find out, collect new ones, because the old ones are now development cases.

</details>

<details>
<summary>On 200 shared cases, a new prompt fixes 5 and breaks none. Is it better?</summary>

You cannot tell yet. If neither prompt were better, 5 changes would all go the
same way 1 time in 16. That is more often than the usual limit of 1 in 20, so
add more cases.

</details>

## Related

- [Evaluating Agents](./agent-evaluation.md) — when the system takes many steps
  and changes things.
- [LLM as a Judge](./llm-as-judge.md) — how to build a model grader and check
  it.
- [LLM Observability](./llm-observability.md) — where production cases and live
  scores come from.
- [Prompt Engineering](../building-with-models/prompt-engineering.md) — the
  changes that an eval most often judges.
- [Verification Loops](../agentic-coding/verification-loops.md) — checks that an
  agent runs on its own work.

## Sources

[^openai]:
    OpenAI. "Evaluation best practices." OpenAI API documentation. Accessed
    December 2026.
    <https://developers.openai.com/api/docs/guides/evaluation-best-practices>

[^claude]:
    Anthropic. "Define success criteria and build evaluations." Claude Platform
    documentation. Accessed December 2026.
    <https://platform.claude.com/docs/en/test-and-evaluate/develop-tests>

[^anthropic]:
    Mikaela Grace, Jeremy Hadfield, Rodrigo Olivares and Jiri De Jonghe.
    "Demystifying evals for AI agents." Anthropic, 2026.
    <https://www.anthropic.com/research/demystifying-evals-for-ai-agents>

[^faq]:
    Hamel Husain and Shreya Shankar. "AI Evals: Everything You Need to
    Know." 2026. <https://hamel.dev/blog/posts/evals-faq/>

[^validators]:
    Shreya Shankar et al. "Who Validates the Validators? Aligning LLM-Assisted
    Evaluation of LLM Outputs with Human Preferences." arXiv, 2024.
    <https://arxiv.org/abs/2404.12272>

[^miller]:
    Evan Miller. "Adding Error Bars to Evals: A Statistical Approach to Language
    Model Evaluations." arXiv, 2024. <https://arxiv.org/abs/2411.00640>

[^nist]:
    NIST/SEMATECH. "e-Handbook of Statistical Methods", section 7.2.4.1,
    "Confidence intervals." Accessed December 2026.
    <https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm>

[^bertscore]:
    Tianyi Zhang et al. "BERTScore: Evaluating Text Generation with BERT."
    ICLR, 2020. <https://arxiv.org/abs/1904.09675>

[^gsm]:
    Hugh Zhang et al. "A Careful Examination of Large Language Model Performance
    on Grade School Arithmetic." NeurIPS, 2024.
    <https://arxiv.org/abs/2405.00332>

[^swebench]:
    OpenAI. "Why SWE-bench Verified no longer measures frontier coding
    capabilities." 2026.
    <https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/>

[^sclar]:
    Melanie Sclar et al. "Quantifying Language Models' Sensitivity to Spurious
    Features in Prompt Design." ICLR, 2024. <https://arxiv.org/abs/2310.11324>

[^flaw]:
    Andong Hua et al. "Flaw or Artifact? Rethinking Prompt Sensitivity in
    Evaluating LLMs." arXiv, 2025. <https://arxiv.org/abs/2509.01790>

[^helm]:
    Percy Liang et al. "Holistic Evaluation of Language Models." Transactions on
    Machine Learning Research, 2023. <https://arxiv.org/abs/2211.09110>
