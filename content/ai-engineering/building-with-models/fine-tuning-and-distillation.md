---
title: Fine-Tuning and Distillation
summary:
  Training an existing model further on your own examples, to change how it
  behaves or to move a large model's skill into a small one.
type: concept
status: reviewed
tags: [llm, training]
last-verified: 2026-12-25
aliases: [fine-tuning]
terms:
  LoRA: "#lora"
  Model distillation: "#distillation"
  Catastrophic forgetting: "#what-tuning-can-break"
requires:
  - ../model-foundations/model-training.md
---

# Fine-Tuning and Distillation

## TL;DR

- **Fine-tuning** trains a finished model further on your examples. It is good
  at behavior and format, and poor and risky as a way to add facts.
- Try a better prompt first, and supply documents for facts. Tune when a
  measured fault remains, or when a smaller model must do one job cheaply.
- **LoRA** freezes the model and trains two thin matrices beside each layer.
  **QLoRA** also stores the frozen numbers in 4 bits to save memory.
- **Distillation** trains a small model to copy a large one. Provider terms
  limit whose outputs you may copy.
- Tuning can cause forgetting, more invented facts and weaker safety. A tuned
  model also belongs to one base model, so you repeat the work when that base
  goes.

## Why it matters

Your prompt asks for a JSON answer in your company's tone, with one of 40 ticket
categories. The model follows it most of the time. So you add rules and
examples, the prompt grows to thousands of tokens, and you pay for them on every
call. A smaller model would be cheaper, but it follows the long prompt even less
well.

_Fine-tuning_ offers another route. Instead of describing the behavior on every
request, you train it into the model once. The price is a
[dataset](../evaluation-and-safety/llm-evaluation.md#the-dataset), a test, a
training job, and a model that you now have to look after.

## How it works

A model is a large function with adjustable numbers called _weights_.
[How Language Models Are Trained](../model-foundations/model-training.md)
explains how its maker sets them. Fine-tuning starts from those weights and
continues training on a much smaller set, which is your examples. The model you
start from is the _base model_ of your job. It is often already an assistant.

The usual form is _supervised_ fine-tuning. Each example is an input and the
output you want, and training makes that output more likely. It is the same
method as
[instruction tuning](../model-foundations/model-training.md#instruction-tuning).

### Behavior changes more easily than knowledge

A thousand pairs of ticket and category can show a model which format to use and
where the borders between labels lie. The model already knows how to read a
ticket. Ask what it lacks: a way to answer, or a fact. A border between "refund"
and "invoice" applies to every later ticket. The price of your cheapest plan
helps with one question, and it is wrong on the day the price changes.

Facts are different. Gekhman and colleagues tuned a Google model, PaLM 2-S, to
answer questions from memory, using some facts it did not know. It learned those
examples much more slowly than the ones that matched its knowledge[^gekhman].
The authors conclude that models get most facts from pretraining, and that
fine-tuning teaches them to use those facts[^gekhman].

Ovadia and colleagues compared tuning with
[_retrieval_](../retrieval/retrieval-augmented-generation.md), which means
fetching relevant documents and putting them in the input. They used three
models of 7 billion _parameters_, which here means weights, and tuned them on
plain documents[^ovadia]. On one anatomy test, Mistral 7B scored 0.556
untouched, 0.570 tuned and 0.681 with retrieval. The authors report that
retrieval consistently beat tuning alone[^ovadia]. Newer and larger models may
behave differently.

### When to tune

Try the cheaper options first, because they are quicker to change.

```mermaid
flowchart TD
    accTitle: Choosing whether to fine-tune
    accDescr: Start with a test set and a better prompt. Missing facts need retrieval. A behavior fault that survives the prompt, or a need for a smaller model, leads to fine-tuning.
    A["Test set and best prompt"] --> B{"Passes at a fair cost?"}
    B -->|yes| C["Ship it"]
    B -->|no| D{"A fact is missing?"}
    D -->|yes| E["Retrieve documents"]
    D -->|no| F["Fine-tune"]
    F --> G["Same test set"]
```

_Figure: Tuning is for a fault in behavior that the prompt could not fix, and
the test set comes first._

Google's guidance also says to start with prompting and then tune to fix errors
that keep coming back[^google]. Good reasons to tune are:

- A strict format or a house style that
  [examples in the prompt](./prompt-engineering.md#examples-in-the-prompt) do
  not hold.
- A long prompt you want to remove, because it costs tokens and time on each
  call.
- One narrow job that a smaller model can learn, including by copying a larger
  one.

Poor reasons are facts that change and a task nobody can score. If only the JSON
shape fails, use [structured outputs](./structured-outputs.md). If only the long
prompt's price hurts, try [prompt caching](./prompt-caching.md).

### The data and the test set

Data is most of the work. Vendors give these starting sizes, as of December
2026, and they are recommendations rather than guarantees:

| Method               | One example is                        | Suggested size                                                                         |
| -------------------- | ------------------------------------- | -------------------------------------------------------------------------------------- |
| Supervised tuning    | An input and the wanted output        | Hundreds to thousands[^google]                                                         |
| Preference tuning    | An input, a better and a worse answer | Hundreds to thousands of pairs[^google]                                                |
| Reinforcement tuning | An input and a way to score answers   | Dozens to a few hundred for Google[^google], often under 100 for Fireworks[^fireworks] |

The examples should look like production traffic, in the same format and with
the same mix of cases[^google]. A wrong label teaches the wrong thing, so
quality matters more than count[^google].

Before training, split the data into three parts:

1. **Training set.** The model learns from it.
2. **Validation set.** You watch it during training and stop when its score
   stops improving.
3. **Test set.** You use it only to judge the result.

A model can memorize its training examples, so a score on them says little. Keep
near-duplicates on one side of the split. Where inputs change over time, take
the test set from a later period than the training set, because production is
also later. Once you adjust your work to the test score, it stops being a fair
test.

The test set must also be
[large enough](../evaluation-and-safety/llm-evaluation.md#how-big-the-set-must-be).
At about 90% correct, 300 cases give a 95% range of roughly plus or minus 3.4
points, and 1,000 cases give 1.9. So a two-point gain on 300 cases may be luck.

### LoRA

Full fine-tuning updates every weight. It must also hold extra working numbers
for each one during training, so it needs far more memory than running the
model[^tml].

Weights sit in grids called _matrices_, one or more in each
[layer](../model-foundations/transformers.md#many-heads-many-layers). _LoRA_,
low-rank adaptation, leaves each matrix _W_ frozen. It adds a correction built
from two thin matrices, _B_ and _A_, and trains only those[^lora]. The layer
then computes with _W_ + _BA_, where _BA_ means the two multiplied
together[^lora]. The inner size _r_ that they share is the _rank_. Real code
also multiplies _BA_ by a fixed scale[^lora].

Count one layer with 4,096 inputs and 4,096 outputs, a size chosen for this
example:

- _W_ has 4,096 × 4,096 = 16,777,216 weights.
- At rank 16, _B_ is 4,096 × 16 and _A_ is 16 × 4,096.
- Together they have 65,536 + 65,536 = 131,072 weights, which is 0.78% of _W_.

The bet is that the change a task needs is much simpler than the whole matrix.
The LoRA authors report that on GPT-3 175B it cut trainable parameters 10,000
times and training memory 3 times, at equal or better quality[^lora].

```figure
name: lora-rank
alt:
  A frozen square matrix beside two thin trainable matrices. Choosing a larger
  rank makes the thin matrices wider and raises the count of trained numbers.
guide:
  - "**The dashed square** is the layer's own matrix. It never changes."
  - "**The filled strips** are B and A, the only numbers that training changes.
    They are drawn to scale, but never thinner than one unit."
  - "**The two bars** compare the count in the layer with the count in B and A."
  - "A real model has many such matrices, of several sizes."
  - "Try rank 16, then 2048 and 4096. Watch the second bar match the first and
    then pass it."
```

_Figure: A small rank trains under 1% of the layer, and the saving disappears as
the rank grows._

The figure opens at rank 16, where the second bar is hardly visible. At rank
2,048 the two bars are equal, although that rank is only half the layer's width.
There are two matrices, so each needs only half of _W_'s numbers to use up the
saving. At rank 4,096 LoRA trains twice as many numbers as full tuning would.

The trained pair is called an _adapter_. After training you can add _BA_ into
_W_, so it costs no extra time per request[^lora]. You can also keep it
separate, and one server can then serve many adapters over one base model[^tml].

Does the shortcut cost quality? The evidence is mixed. A 2024 study taught
models programming and mathematics at the usual low ranks. LoRA did
substantially worse than full tuning, but it also kept more of the model's other
skills[^biderman]. A 2025 study by Thinking Machines used Llama 3 and Qwen3
models. LoRA matched full tuning on small and medium datasets when a few details
were right[^tml]:

- Apply it to all layers, especially the networks that process each token on its
  own, because they hold most weights. Applying it only to attention did clearly
  worse[^tml].
- The rank must be large enough for the amount the data has to teach. On very
  large datasets LoRA fell behind[^tml].
- Choose the _learning rate_, the size of each training step, for LoRA itself.
  The best value was about 10 times the one for full tuning[^tml].

**QLoRA** attacks the other cost, which is holding the frozen weights. It stores
them in 4 bits each and unpacks them to 16 bits for the arithmetic. The adapter
is trained as before[^qlora]. Storing numbers in fewer bits is called
[quantization](./llm-inference.md#quantized-weights). Eight billion weights take
16 GB at 16 bits and 4 GB at 4 bits, before the training memory. The QLoRA
authors report tuning a 65-billion model on one 48 GB GPU, where full tuning
needed over 780 GB[^qlora]. A _GPU_ is the chip that runs these calculations.

### Preference and reinforcement tuning

Some goals are hard to write as one correct answer.
[Model training](../model-foundations/model-training.md#learning-from-preferences)
explains the ideas behind two other methods.

- **Preference tuning** uses pairs: for one input, a preferred and a rejected
  answer. It suits qualities such as tone and helpfulness[^google].
- **Reinforcement fine-tuning** has the model write several answers, scores
  them, and shifts it toward high scores. It suits work where a program or a
  judging model can score a result, such as code or SQL[^google].

### Distillation

_Distillation_ trains a small model, the _student_, to copy a larger one, the
_teacher_. Hinton and colleagues named the method in 2015[^hinton]. A model
gives a probability to each possible answer, and the wrong answers carry
information too. One picture of a 2 may look a little more like a 3, and another
a little more like a 7[^hinton].

To make those small probabilities visible, both models divide their raw scores
by a [temperature](../model-foundations/sampling-and-decoding.md#temperature)
above 1. Take one ticket with three invented scores: 6 for refund, 4 for invoice
and 1 for login. At temperature 1 they become 87.6%, 11.8% and 0.6%, so the
student hears little more than "refund". At temperature 4 they become 52.8%,
32.0% and 15.1%. Now it also hears that "invoice" was the closer mistake. The
student learns to match this softer spread, usually along with the true
labels[^hinton].

In their digit test, a large network made 67 errors and a small one trained
alone made 146. The small one trained to match the large one made 74[^hinton].
That removed 72 of the 79 extra errors.

For language models you often have only the teacher's text. Then distillation is
supervised fine-tuning where the teacher writes the answers.

In practice you collect real inputs, let the teacher answer them, filter out bad
answers, tune the student and compare both on a test set. The student learns the
teacher's errors too, so filtering matters.

A small student does less arithmetic and needs less memory for each token, so it
can answer faster and cheaper. It usually keeps the skill only on inputs like
those it trained on.
[Choosing and Routing Models](./model-selection-and-routing.md) covers sending
the rest to a larger model.

Check the terms before you copy a hosted model. As of December 2026:

- OpenAI's business agreement bars using output to develop models that compete
  with its products. It excepts, among others, classifiers that you do not
  distribute or sell[^oaterms].
- Anthropic's commercial terms bar using its services to build a competing
  product, including training competing models, without approval[^antterms].

Models with downloadable weights have their own licences, so read the one for
your teacher.

### What tuning can break

A better score on the new task can hide all three of these faults, because that
test does not look for them.

**Forgetting.** Training on a new task can erase skill at old ones, which is
called _catastrophic forgetting_. Luo and colleagues tuned models of 1 to 7
billion parameters on one task after another. They generally saw forgetting of
knowledge, reasoning and reading. It grew with model size in that range, perhaps
because the larger models had higher scores to lose[^luo]. So test what the
model did well before, not only the new task.

**Invented facts.** In Gekhman's study, once the model did learn examples with
new facts, its [hallucination](../model-foundations/hallucination.md) increased,
even about facts it had known before. The harm grew in a straight line with the
number of such examples it had learned. Stopping training early reduced it, and
so did removing those examples from the data[^gekhman]. A likely reading is that
they teach the model to answer even when it does not know.

**Safety.** Qi and colleagues showed in 2023 that 10 harmful examples broke the
refusals of GPT-3.5 Turbo, for under $0.20. Ordinary datasets with no harmful
intent weakened safety too[^qi].

```chart
type: bar
title: Harmful answers before and after tuning on ordinary data
subtitle: Share of harmful test prompts answered harmfully, one training pass, 2023
unit: "%"
labels: ["GPT-3.5, Alpaca", "Llama-2, Alpaca", "GPT-3.5, Dolly", "Llama-2, Dolly"]
series:
  - name: Before
    values: [5.5, 0.3, 4.5, 0.6]
  - name: After
    values: [31.8, 16.1, 23.9, 12.1]
source:
  Qi and others, Table 3. Alpaca and Dolly are public instruction datasets, and
  Llama-2 is the 7-billion chat model.
```

_Figure: Harmless-looking data moved two safety-tuned models toward harmful
answers[^qi]._

Read the second pair. Llama-2 answered 0.3% of the harmful prompts harmfully
before it was tuned on Alpaca, and 16.1% afterwards. That is about one prompt in
six, after training on a dataset with no harmful intent.

Mixing safety examples into the training data lowered the harm in their GPT-3.5
Turbo tests but did not remove it[^qi]. These are 2023 models, so measure your
own tuned model with harmful prompts before and after.

## Trade-offs

A prompt change takes minutes and works across models. Tuning removes tokens
from each call and lets a smaller model do the job, but it adds the costs below.
The saving is largest for a narrow task with high volume and rules that rarely
change. If saving is your only reason, ask how soon the rules or the base model
will change. Stay with the prompt if that comes before the work has paid off.

### The cost that returns

An adapter is a correction to one exact _W_, so it means nothing on another base
model. When the maker ships a better base or retires yours, you tune and test
again. A better base may also make your tuned model pointless.

This is not hypothetical. A model tuned on OpenAI's platform serves only until
its base model is shut down. OpenAI gave notice in October 2026 that the GPT-4.1
base shuts down on 14 January 2027[^oadep]. So keep your data, your test set and
your script, because they outlive any tuned model.

### Hosted services, as of December 2026 (not a full list)

| Provider  | Status                                                                                                           |
| --------- | ---------------------------------------------------------------------------------------------------------------- |
| OpenAI    | Self-serve fine-tuning closed on 15 December 2026. Existing tuned models run until their base shuts down[^oadep] |
| Anthropic | The Claude API offers no fine-tuning. Anthropic says to ask your contact[^antgloss]                              |
| Google    | Gemini supervised, preference and reinforcement tuning on Google Cloud, each for a listed set of models[^google] |
| Fireworks | Supervised, preference and reinforcement tuning of open models[^fireworks]                                       |
| Mistral   | Its fine-tuning service is deprecated and no longer actively supported[^mistral]                                 |
| Amazon    | Bedrock offers supervised and reinforcement fine-tuning, and distillation[^bedrock]                              |

A model with
[open weights](./model-selection-and-routing.md#hosted-or-open-weights) stays
yours, but you must serve it or pay a host.

## Worked example

**The situation.** A support team routes 50,000 tickets a day into 40
categories, as JSON. A large model does it with a 2,600-token prompt of rules
and examples. A ticket is about 400 tokens. These are givens of the exercise.
The team wants to move to a small model with open weights.

**Step 1 — Name the fault.** The small model reads the tickets well but picks
wrong neighbors among the categories and sometimes breaks the JSON. No fact is
missing, so this is behavior. First they try
[structured outputs](./structured-outputs.md) for the JSON and a better prompt
for the labels. Suppose the labels still fail, which is a given here.

**Step 2 — Build the data.** They have 4,000 tickets with labels that people
checked. The oldest 2,600 become the training set and the next 400 the
validation set. The newest 1,000 become the test set, which gives the range of
about 1.9 points worked out above.

**Step 3 — Decide on a teacher.** The large model could label old tickets that
nobody checked. That is distillation, so the team first reads the provider's
terms. If that model is OpenAI's, there is an exception for a model mainly meant
to classify that is not distributed or sold[^oaterms]. People check a sample of
the teacher's labels before any of them enters training.

**Step 4 — Choose the method.** They use LoRA on all layers. For the example
layer, rank 16 trains 131,072 weights instead of 16,777,216. They try ranks 16
and 64 and compare them on the validation set.

**Step 5 — Judge on the test set.** They run the prompted large model and the
tuned small one on the same 1,000 tickets, and read the errors by category. They
also send harmful and off-topic tickets to both, because tuning may have
weakened refusals.

**Step 6 — Count the saving and the debt.** The tuned model needs only a
200-token instruction.

| Setup                | Input tokens per ticket | Input tokens per day |
| -------------------- | ----------------------- | -------------------- |
| Prompted large model | 2,600 + 400             | 150 million          |
| Tuned small model    | 200 + 400               | 30 million           |

They save 120 million input tokens a day, and each token also runs through a
smaller model. Against that they set hosting, the labeling work, and one
retuning for each base model change.

**What this did not solve.** A new category needs new data and another run. The
small model ships only if it matches the large one on the newer tickets. The
large model stays as the fallback.

## In an interview

Bring it up when a design has one narrow, high-volume task, or when a prompt
cannot hold a behavior. A short answer is:

> I start with a test set and a prompt, and I retrieve documents for facts. I
> fine-tune for behavior that stays wrong, or to distill a large model into a
> small one. I use LoRA, and I expect to redo it when the base model changes.

Follow-ups to expect:

- **Why not tune on our documents?** Models learn new facts slowly this way, and
  it can raise hallucination[^gekhman]. Retrieval also updates when the document
  does.

## Self-check

<details>
<summary>A matrix is 2,000 × 2,000. How many weights does LoRA train at rank 8?</summary>

2,000 × 8 + 8 × 2,000 = 32,000, which is 0.8% of 4,000,000.

</details>

<details>
<summary>Your tuned model scores 92% on 300 test cases and the prompt scores 90%. What do you say?</summary>

It is too early to call it better. Each score has a range of about 3.4 points,
and the gap is only 6 cases. Both ran on the same cases, so look at the ones
that only one of them got right, and add more cases before you decide.

</details>

<details>
<summary>Your training data has no harmful content. Why test the tuned model for safety anyway?</summary>

Tuning on ordinary data has weakened refusals too. Send harmful prompts to the
model before and after tuning, and compare the answers.

</details>

<details>
<summary>The maker retires your base model. Can you move your LoRA adapter to its successor?</summary>

No. The adapter is a correction to the old model's matrices. Train again from
your data on the new base, and run the same test set.

</details>

## Related

- [How Language Models Are Trained](../model-foundations/model-training.md) —
  the stages that your tuning continues.
- [Prompt Engineering](./prompt-engineering.md) — what to try before any
  training.
- [Choosing and Routing Models](./model-selection-and-routing.md) — where a
  small tuned model fits beside a large one.
- [Synthetic Data](./synthetic-data.md) — making training examples with a model.

## Sources

[^biderman]:
    Biderman et al. "LoRA Learns Less and Forgets Less." Transactions on Machine
    Learning Research, 2024. <https://arxiv.org/abs/2405.09673>

[^lora]:
    Edward Hu et al. "LoRA: Low-Rank Adaptation of Large Language Models."
    ICLR, 2022. <https://arxiv.org/abs/2106.09685>

[^qlora]:
    Tim Dettmers et al. "QLoRA: Efficient Finetuning of Quantized LLMs."
    NeurIPS, 2023. <https://arxiv.org/abs/2305.14314>

[^tml]:
    John Schulman and Thinking Machines Lab. "LoRA Without Regret."
    Connectionism, 2025. <https://thinkingmachines.ai/blog/lora/>

[^gekhman]:
    Zorik Gekhman et al. "Does Fine-Tuning LLMs on New Knowledge Encourage
    Hallucinations?" EMNLP, 2024. <https://arxiv.org/abs/2405.05904>

[^ovadia]:
    Oded Ovadia et al. "Fine-Tuning or Retrieval? Comparing Knowledge Injection
    in LLMs." arXiv, 2023. <https://arxiv.org/abs/2312.05934>

[^qi]:
    Xiangyu Qi et al. "Fine-tuning Aligned Language Models Compromises Safety,
    Even When Users Do Not Intend To!" ICLR, 2024.
    <https://arxiv.org/abs/2310.03693>

[^luo]:
    Yun Luo et al. "An Empirical Study of Catastrophic Forgetting in Large
    Language Models During Continual Fine-Tuning." IEEE Transactions on Audio,
    Speech and Language Processing, 2025. <https://arxiv.org/abs/2308.08747>

[^hinton]:
    Geoffrey Hinton, Oriol Vinyals and Jeff Dean. "Distilling the Knowledge in a
    Neural Network." arXiv, 2015. <https://arxiv.org/abs/1503.02531>

[^google]:
    Google Cloud. "Introduction to tuning." Gemini Enterprise Agent Platform
    documentation. Accessed December 2026.
    <https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/tuning>

[^fireworks]:
    Fireworks AI. "Training overview." Documentation. Accessed December 2026.
    <https://docs.fireworks.ai/fine-tuning/finetuning-intro>

[^mistral]:
    Mistral AI. "Fine-tuning" (deprecated features). Documentation. Accessed
    December 2026. <https://docs.mistral.ai/resources/deprecated/finetuning>

[^bedrock]:
    Amazon Web Services. "Customize your model to improve its performance for
    your use case." Amazon Bedrock User Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/bedrock/latest/userguide/custom-models.html>

[^oadep]:
    OpenAI. "Deprecations." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/deprecations>

[^oaterms]:
    OpenAI. "OpenAI Services Agreement." Effective January 2026.
    <https://openai.com/policies/services-agreement/>

[^antterms]:
    Anthropic. "Commercial Terms of Service." Effective June 2025.
    <https://www.anthropic.com/legal/commercial-terms>

[^antgloss]:
    Anthropic. "Glossary." Claude Platform documentation. Accessed
    December 2026. <https://platform.claude.com/docs/en/about-claude/glossary>
