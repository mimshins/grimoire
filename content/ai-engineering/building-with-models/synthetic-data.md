---
title: Synthetic Data
summary:
  Training and test data that a model or a program makes up. It fills gaps in
  real data, and it needs variety, filtering and a real yardstick.
type: concept
status: reviewed
tags: [llm, training, evaluation]
last-verified: 2026-12-30
aliases: [synthetic data generation, generated training data]
terms:
  Mode collapse (generated data): "#keeping-variety"
  Model collapse: "#model-collapse"
requires:
  - ./fine-tuning-and-distillation.md
---

# Synthetic Data

## TL;DR

- **Synthetic data** is data that a model or a program made, instead of data
  collected from real events. Teams use it for rare cases, instruction examples
  and tests, and hope to use it for privacy.
- A generator repeats itself. Feed it different **seeds**, attributes or
  personas, then **filter** and **deduplicate** what comes out.
- **Model collapse** is a loss that builds up when models learn from earlier
  models' output, and rare things vanish first. It is clearest when new output
  replaces the old data. Keeping real data limits it, though not in every
  analysis.
- A test set made by a model is a stand-in. Check it against real cases before
  you trust a ranking or a score.
- Synthetic text can still reveal the real records behind it. Calling it
  synthetic gives no privacy guarantee.

## Why it matters

You want a model to spot account takeovers in support tickets. Your history has
20,000 labeled tickets, and only 20 of them are takeovers. Writing hundreds more
by hand takes weeks, and copying real customers' messages into a training file
spreads their personal details. So you ask a
[large language model](../model-foundations/transformers.md) to write the
missing examples.

That works often enough to be normal practice. The maker of the Phi-4 model
reports that synthetic data was the bulk of its training data[^phi4]. It also
fails in quiet ways. The generated tickets can all sound alike, carry wrong
labels, copy real records, or look nothing like what customers type. None of
these raises an error, so you need a process that looks for each one.

## How it works

### Why make data up

Four reasons come up most often.

| Use              | What you generate                         | What stands in for reality             |
| ---------------- | ----------------------------------------- | -------------------------------------- |
| Rare cases       | More examples of a class you seldom see   | A few real examples, used as seeds     |
| Instruction data | Requests and good answers, for tuning     | Seed tasks written or checked by hand  |
| Tests            | Inputs, and sometimes the expected answer | A sample of real cases to compare with |
| Privacy          | A substitute for sensitive records        | A privacy audit                        |

_Instruction data_ means pairs of a request and the answer you want, used in
[instruction tuning](../model-foundations/model-training.md#instruction-tuning).
Copying a large model's answers to train a small one is
[distillation](./fine-tuning-and-distillation.md#distillation). That section
also covers the provider terms that limit whose outputs you may use.

Data can also come from a program with no model at all. A script that fills a
form with invented names is synthetic data, and so is a puzzle whose answer a
program can compute. Such data is correct by construction, but only as varied as
the script.

The published training reports of open-weight models, whose weights you can
download, show how far practice goes:

- **Phi-4** (Microsoft, December 2024) built 50 broad types of synthetic
  datasets from _seeds_ taken from web pages, books and code[^phi4].
- **Nemotron 3 Ultra** (NVIDIA, 2026) generated question and answer data from
  the training splits of public datasets, and left the test splits
  untouched[^nemotron].

### Generating with a model

The basic loop is _prompt, sample, filter, keep_. **Self-Instruct**, published
in 2023, is an early example[^selfinstruct]. It starts from 175 tasks written by
people. The model sees a few of them and invents new instructions, then writes
inputs and outputs for each. A filter drops an instruction that is too similar
to one already in the pool, and the pool feeds the next round[^selfinstruct].

```mermaid
flowchart TD
    accTitle: A generation loop for instruction data
    accDescr: Seed tasks prompt a model that writes new tasks and answers. Filters reject some. Accepted items join the pool and become seeds for later rounds, then training data.
    A["Seed tasks"] --> B["Model writes new items"]
    B --> C{"Filters pass?"}
    C -->|no| D["Discard"]
    C -->|yes| E["Task pool"]
    E -->|seeds| B
    E --> F["Training file"]
```

_Figure: Accepted items feed back as seeds, so a fault that passes the filters
can breed._

Follow one bad item through the loop. The model writes a ticket about a
forgotten password and labels it a takeover. The filters pass it, so it joins
the pool. A later prompt shows it as an example, and the model may now write
more forgotten passwords with the same wrong label.

The Self-Instruct authors used their generated data to tune GPT-3. On a standard
instruction benchmark, they report a gain of 33 points over the untuned model.
The result came close to a model that OpenAI tuned with human
data[^selfinstruct]. The data itself was far from clean. An author checked 200
random examples. The instruction was valid in 92%, the output was correct in
58%, and every field was right in only 54%[^selfinstruct]. So 92 of the 200 had
at least one fault, and the tuned model still beat the untuned one.

Later methods change where the items come from:

- **Start from real text.** A model turns a passage into an exercise, or reads a
  piece of code and writes the request that would produce it. Phi-4 calls the
  second trick instruction reversal[^phi4].
- **Revise.** A model criticizes its own draft against a list of rules and
  improves it[^phi4].
- **Ask as someone.** Persona Hub used a model to derive a billion short
  descriptions of people from web text, such as a moving company driver. Adding
  one to a prompt changes what gets written[^personas].

The Phi-4 team warns that the seeds decide a lot. Small errors in a seed can
cause severe quality drops in the documents derived from it[^phi4].

### Keeping variety

Ask a model for a hundred support tickets with the same prompt, and you will
often get the same few, reworded. Most of your takeovers may say "I cannot log
in and my email was changed". The customer who noticed only an order that she
never placed may be missing. This narrowing is **mode collapse** in generated
data: the output crowds around a few typical answers and misses the rest. It is
about one generator and one batch, while model collapse, below, is about many
rounds of training.

[Sampling settings](../model-foundations/sampling-and-decoding.md#temperature)
such as temperature add some spread. The Persona Hub authors argue that sampling
alone adds little, and that variety has to come from different
prompts[^personas]. The usual ways to make prompts differ are:

- **Seeds**: a real passage, ticket or function that each request starts from.
- **Attributes**: named choices such as length, tone, channel and customer type,
  combined at random.
- **Personas**: a described writer[^personas].

One request then asks for a short, angry chat message from a moving company
driver. The next starts from a real ticket and asks for a long, polite email.

Attributes also help you find bias. Yu and colleagues asked ChatGPT for New York
Times news with a plain prompt that added only the topic. A classifier placed
68% of the items in North America and 0.69% in Africa. The newspaper's real
articles leaned towards North America too[^attrprompt]. Prompts with random
attributes gave better downstream models than prompts with fixed
ones[^attrprompt].

So measure variety and do not assume it. Count the values of the attributes you
care about, and compare the counts with real traffic.

### Filtering

Generate more than you need, because a good share will be rejected. Run cheap
checks first and expensive ones later.

1. **Format and rules.** The JSON parses, required fields exist, lengths are
   sane. [Structured outputs](./structured-outputs.md) prevent many of these
   faults.
2. **Executable checks.** Where a program can decide, let it. Phi-4 ran the
   synthetic code in loops with tests[^phi4].
3. **A model judge.** A second model scores each item against written criteria.
   AlpaGasus used a strong model to keep about 9,000 of 52,000 instruction
   examples. The smaller, cleaner set gave a better model than the whole set in
   the authors' tests, which mostly used another model as the
   grader[^alpagasus].
4. **Deduplication.** Remove copies and near copies.
5. **A human sample.** Read some accepted items, because every filter above can
   be wrong in the same way for thousands of items.

A judge is a model with its own errors, so measure it against your own labels
first. [LLM as a Judge](../evaluation-and-safety/llm-as-judge.md) explains how.

_Deduplication_ matters because a model that sees one sentence many times learns
to repeat it. Lee and colleagues removed duplicates from natural web text.
Models trained on the result repeated training text word for word ten times less
often[^dedup]. Their method finds repeated strings exactly, and near copies with
_MinHash_, a short fingerprint that estimates how much two texts
overlap[^dedup].

Compare the new items with your test set too, so no test case slips into
training. That is the same problem as
[benchmark contamination](../evaluation-and-safety/llm-evaluation.md#public-benchmarks),
and matching words is not enough. Yang and colleagues tuned a Llama-2 13B model
on reworded test questions from a public benchmark, MMLU. It scored 85.9%, and
word-overlap checks did not detect the copies[^rephrased]. They also found 21
reworded items of a coding benchmark, HumanEval, in a dataset that GPT-3.5
generated[^rephrased]. So never give test cases to the generator, and search for
near matches in meaning.

### Model collapse

A model's output is only a sample of what it learned, and a sample misses
things. Train the next model on that sample alone, and it has nothing to learn
the missed things from. Repeat, and the losses add up. This is **model
collapse**.

Shumailov and colleagues described it in Nature in 2024[^shumailov]. Their main
setup trains each model on data from the one before. The first thing to
disappear is the _tail_ of the distribution, meaning the rare cases. Later the
output narrows until it has little resemblance to the original. For a bell curve
refitted again and again from a fixed number of its latest samples, they prove
that the spread goes to zero[^shumailov]. They also saw collapse in a small
language model, OPT-125m, tuned generation after generation on its own text.
Mixing a random 10% of the original data into each round left only a minor
loss[^shumailov].

The figure makes the mechanism small enough to operate. Its "model" is just a
table of shares over 12 kinds of question. Fitting a model is counting a batch
of 200 generated questions.

```figure
name: refit-loop
alt:
  Twelve kinds of question with their shares. Each generation refits the shares
  from the model's own samples. When only the newest batch is kept, rare kinds
  disappear for good. When real data stays in, all kinds remain.
seed: 1
guide:
  - "**Each row** is one kind of question, K1 to K12. The bar is its share in the
    current model."
  - "**The thin upright mark** is its share in the real data. The distance
    between bar end and mark is the model's error."
  - "**A dashed row marked gone** is a kind the model can no longer generate. With
    the newest batch only, a share of zero stays zero."
  - "**The menu** chooses what the next model is fitted on. Changing it starts
    again from generation 0."
  - "This is a toy of counting, not a neural network."
  - "Try ten generations with the newest batch only, and watch K11 and K12. Then
    switch to real data and the newest batch, and run fifty."
```

_Figure: Once a rare kind misses one batch, a model trained only on that batch
can never produce it again._

In run 1, with the newest batch only, watch K11. It starts at 0.5% and rises to
1.5% after one generation, because the batch happened to contain three of it.
One generation later it is gone. By generation 4, chance has also removed K8,
which began at 3%. With real data in every fit, a missed batch lowers a kind's
share, but the next model still knows it.

The arithmetic explains the speed. A kind with a 0.5% share is absent from 200
draws with probability $0.995^{200}$, which is about 37%. A script averaged
2,000 runs of the same toy:

```chart
type: line
title: Distance from the real mix, by generation
subtitle:
  Toy model, 12 kinds, 200 samples per generation, mean of 2,000 runs. Lower is
  better
unit: "%"
labels: [0, 1, 2, 5, 10, 20, 50]
xLabel: Generation (steps are not evenly spaced)
series:
  - name: Newest batch only
    values: [0, 7.7, 10.9, 17.1, 23.8, 32.1, 46.6]
  - name: Real data and newest batch
    values: [0, 3.8, 4.3, 4.5, 4.5, 4.5, 4.4]
  - name: Real data and every batch
    values: [0, 3.8, 4.6, 5.4, 5.8, 6, 6.1]
source: Simulation, `scripts/experiments/synthetic-data.ts`.
```

_Figure: Replacing the data keeps drifting through generation 50, and keeping
the real data holds the error near a few percent._

With only the newest batch, the model knew 8.3 kinds after 10 generations and
4.7 after 50. With the real data kept, it always knew all 12. The toy guarantees
that, because the real counts sit in every table it fits. A neural network does
not fit by counting, so read the direction here and not the numbers. The toy
also says nothing about how much real data a real model needs.

**The replies.** Gerstgrasser and colleagues question the setup where each
dataset _replaces_ the last. They argue that it is more realistic for data to
_accumulate_, so that old data stays while new data arrives[^accumulate]. They
trained each new model on the starting data plus every earlier synthetic batch:

- In language models of 9 to 125 million parameters, the test loss stayed level
  or fell. The starting data was TinyStories, itself written by GPT-3.5 and
  GPT-4[^accumulate].
- In an image model of faces the loss still rose, but much more slowly than with
  replacement. Fine details, such as glasses, stopped appearing[^accumulate].
- For a simple linear model they prove that the error stays below a fixed limit,
  while replacement makes it grow with each round[^accumulate].

The assumptions matter. Accumulating means that training gets bigger every
round. When the same group let the pile grow but trained on a sample of fixed
size, the loss still worsened, slowly[^fixedsize]. Dohmatob and colleagues ask a
stricter question, which is whether more data keeps helping. In a mathematical
regression model it stops helping even at 1% synthetic data, if that data
differs from the real kind and keeps its share[^strong].

A 2025 position paper by Schaeffer and colleagues, some of them authors of the
accumulation study, argues from the existing research. They found eight
definitions of "model collapse", some in conflict. They conclude that several
prominent collapse scenarios are readily avoidable, and that other harms, such
as lost diversity, deserve more attention[^schaeffer].

What you can safely take away is narrow. If each round replaces the data with
the model's own output, information is lost. Keeping the real data in every
round is a cheap protection, but it is no guarantee. How much real data a large
model needs, and what happens as the web fills with generated text, are still
open.

### Test sets from a model

A model can also write test inputs before you have any traffic. That is useful
for a first [evaluation](../evaluation-and-safety/llm-evaluation.md), and for
[rare cases](../evaluation-and-safety/llm-evaluation.md#the-dataset) that you
need on demand. The risk is that generated cases are easier or tidier than real
ones, or share the habits of the model being tested.

Maheshwari and colleagues compared synthetic and real test sets on six datasets
and three tasks in 2024[^maheshwari]. They asked whether both sets rank the same
models in the same order. For intent classification, where a request gets one of
a few labels, the rankings agreed closely. For finding named things in text,
agreement was much weaker and varied with the scoring rule. Smaller models also
tended to score slightly better on data they generated themselves, although one
model family showed the reverse. The scores themselves also often differed
between the two sets[^maheshwari]. This is one small study, with 200 test cases
per dataset, so treat it as a warning and test your own case.

So do this before you trust a generated test set:

- Keep a slice of real cases, even a small one, and report it separately.
- Compare the two sets on the same versions. If they rank them differently,
  believe the real one and repair the generator.
- Do not use one model to write the cases, answer them and grade them.
- Check the expected answers by hand, because a generated label can be wrong.

### Rights and leaks

**Rights.** Read your provider's terms or your model's licence before you train
on its output, because they may restrict it. The
[distillation section](./fine-tuning-and-distillation.md#distillation) gives
examples as of December 2026. Seeds have owners too, so check that you may use
them.

**Leaks.** A model can repeat text from its training data. Carlini and
colleagues extracted hundreds of exact sequences from GPT-2, including names,
phone numbers and email addresses. Some appeared in only one training document,
and larger models leaked more[^carlini]. They had to generate many samples and
search them, and 604 of their 1,800 candidates were real training
text[^carlini].

A second case is data made by a model that you tuned on private records. Meeus
and colleagues gave an attacker only the synthetic text. The attacker then had
to guess whether a given record was in the tuning data. On three public datasets
the attacker's best scores were 0.68 to 0.77, on a scale where 0.5 is guessing
and 1 is always right[^canary]. This is close to a worst case. The researchers
planted test records, repeated each one 12 times, and gave the attacker
comparison models built from the same data[^canary]. So it shows what can leak,
and not the average risk.

The same study tried _differential privacy_, which adds noise during training so
that any single record has a limited effect. They tested one privacy setting,
with planted records on which the attack had scored 0.53 to 0.65. There the
attack fell to guessing[^canary].
[Handling Personal Data](../../system-design/security/personal-data.md#anonymous-is-harder-than-it-looks)
explains the guarantee and its price.

> [!WARNING]
> Never release or share synthetic text as anonymous just because a model wrote
> it. Scan it for real names and identifiers, and audit it, or train with a
> formal privacy method.

## Trade-offs

| Source               | Good at                                       | Weak at                                   |
| -------------------- | --------------------------------------------- | ----------------------------------------- |
| Real data, hand-made | Matching what users really do                 | Rare cases, cost, personal data           |
| Program-generated    | Exact answers, huge volume                    | Natural language, surprise                |
| Model-generated      | Varied wording, rare cases on demand          | Wrong labels, sameness, borrowed bias     |
| Model-rewritten real | Staying near real inputs, changing the format | Copying errors and private details across |

Synthetic data is rarely the whole answer. In the Phi-4 tests, a model trained
only on synthetic data did worse on knowledge-heavy benchmarks and made up more
facts[^phi4]. The same report found real questions clearly more useful than
generated ones[^phi4]. Those are one team's results on small models. The
sensible reading is to use synthetic data to fill a named gap, and to measure
the gap on real cases.

The costs are calls to the generator and the judge, and the time to read
samples. A pipeline also has to be rerun and rechecked when the generator model
changes.

## Worked example

**The situation.** A help desk wants a classifier that flags account takeovers.
It has 20,000 labeled tickets, of which 20 are takeovers. A larger hosted model
may generate and judge, and its terms allow this use. These are givens of the
exercise, and so are all the pass rates below.

**Step 1 — Split the real data first.** Hold out 10 of the 20 takeovers, with a
large sample of other tickets, as the test set. The other 10 are seeds. If you
generate from all 20, the test set
[leaks into training](../machine-learning-systems/ml-in-production.md#the-training-pipeline).

**Step 2 — Fix the gaps by attribute.** Combine 4 channels, 5 tones, 3 message
lengths and 10 seeds, which gives 600 distinct prompts. Ask for one ticket per
prompt. Remove real names, addresses and account numbers from the seeds before
they reach the generator.

**Step 3 — Filter in order.** Count what survives each stage. The duplicate
filter also drops any ticket that is close to a test ticket.

```mermaid
flowchart TD
    accTitle: The filter funnel
    accDescr: Six hundred generated tickets shrink to 342 after format checks, a model judge and near-duplicate removal, with rates given by the exercise.
    A["600 generated"] -->|"95% pass"| B["570 well formed"]
    B -->|"judge keeps 80%"| C["456 judge accepts"]
    C -->|"75% are distinct"| D["342 kept"]
    D --> E["Hand check 100"]
```

_Figure: Generate well above the target, because each filter takes its share._

**Step 4 — Check the judge.** A person reads 100 of the 342 and finds 8 that are
not takeovers. That suggests about 27 wrong labels in the set. Tighten the
judge's criteria, rerun it, and read a fresh sample.

**Step 5 — Train and compare.** Train once without and once with the synthetic
tickets, and score both on the untouched test set.

**Step 6 — Read the result honestly.** Suppose the new classifier catches 8 of
the 10 real takeovers. The 95% range for that score runs from 49% to 94%, so it
proves very little. With 100 real takeovers and 80 caught, the range would be
71% to 87%. Synthetic data added training examples, but it could not add test
evidence.
[LLM Evaluation](../evaluation-and-safety/llm-evaluation.md#how-big-the-set-must-be)
explains these ranges.

**Step 7 — Watch live traffic.** Release it as a flag for a human, not an
automatic lock. Add each confirmed takeover to the real test set, and watch how
many real ones the flag misses.

**What this did not solve.** Attackers change their wording, and a generator
that learned from 10 old seeds will not predict that. The result is a training
set you can defend, and a test that will become meaningful only as real cases
arrive.

## In an interview

**Bring it up when** a design lacks data: a cold start, a rare class, tuning a
small model, or a test set before launch.

**Say it in one breath:** "I'd generate from real seeds with varied attributes.
Then I'd filter with rules, a calibrated judge and deduplication. I'd keep a
real test set that the generator never sees."

**Then name the risks** before you are asked: sameness, wrong labels, leaked
personal data and a test set that flatters the model.

**Expect these follow-ups:**

- Will training on model output cause collapse? Say it depends on whether new
  output replaces the data or adds to it, and name what each study assumed.
- How do you know the data is good? Read a sample, and compare downstream scores
  on real cases with and without it.
- Is it anonymous? Say no by default, and name an audit or differential privacy.

## Self-check

<details>
<summary>What is the difference between mode collapse in generated data and model collapse?</summary>

Mode collapse here is one generator producing a narrow batch, such as the same
few tickets reworded. Model collapse is a loss that builds up over generations,
when models train on earlier models' output. Seeds and attributes treat the
first. Keeping real data treats the second.

</details>

<details>
<summary>A kind of request makes up 1% of real data. You draw 100 samples from a model. Can the kind disappear?</summary>

Yes. The chance that all 100 draws miss it is $0.99^{100}$, about 37%. A model
fitted only on that batch then gives it zero probability for good.

</details>

<details>
<summary>Your generated test set ranks version B above A, and 50 real cases rank A above B. What now?</summary>

Do not ship on the generated set. First ask whether 50 cases can separate the
two at all. Then read where the two sets differ, and change the generator so its
cases look like the real ones.

</details>

## Related

- [Fine-Tuning and Distillation](./fine-tuning-and-distillation.md) — what the
  data is for, and the terms that limit copying a teacher.
- [LLM Evaluation](../evaluation-and-safety/llm-evaluation.md) — building the
  real test set that synthetic data is judged against.
- [LLM as a Judge](../evaluation-and-safety/llm-as-judge.md) — checking the
  model that filters your data.
- [Handling Personal Data](../../system-design/security/personal-data.md) — the
  duties that stay when records feed a generator.

## Sources

[^phi4]:
    Abdin et al. "Phi-4 Technical Report." Microsoft Research, 2024.
    <https://arxiv.org/abs/2412.08905>

[^nemotron]:
    NVIDIA. "Nemotron 3 Ultra: Open, Efficient Mixture-of-Experts Hybrid
    Mamba-Transformer Model for Agentic Reasoning." 2026.
    <https://arxiv.org/abs/2606.15007>

[^selfinstruct]:
    Wang, Kordi, Mishra, Liu, Smith, Khashabi, Hajishirzi. "Self-Instruct:
    Aligning Language Models with Self-Generated Instructions." ACL 2023.
    <https://arxiv.org/abs/2212.10560>

[^personas]:
    Ge, Chan, Wang, Yu, Mi, Yu. "Scaling Synthetic Data Creation with
    1,000,000,000 Personas." Tencent AI Lab, 2024.
    <https://arxiv.org/abs/2406.20094>

[^attrprompt]:
    Yu et al. "Large Language Model as Attributed Training Data Generator: A
    Tale of Diversity and Bias." NeurIPS 2023.
    <https://arxiv.org/abs/2306.15895>

[^alpagasus]:
    Chen et al. "AlpaGasus: Training a Better Alpaca with Fewer Data."
    ICLR 2024. <https://arxiv.org/abs/2307.08701>

[^dedup]:
    Lee, Ippolito, Nystrom, Zhang, Eck, Callison-Burch, Carlini. "Deduplicating
    Training Data Makes Language Models Better." ACL 2022.
    <https://arxiv.org/abs/2107.06499>

[^shumailov]:
    Shumailov, Shumaylov, Zhao, Papernot, Anderson, Gal. "AI models collapse
    when trained on recursively generated data." Nature, 2024.
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC11269175/>

[^accumulate]:
    Gerstgrasser et al. "Is Model Collapse Inevitable? Breaking the Curse of
    Recursion by Accumulating Real and Synthetic Data." COLM 2024.
    <https://arxiv.org/abs/2404.01413>

[^fixedsize]:
    Kazdan et al. "Collapse or Thrive? Perils and Promises of Synthetic Data in
    a Self-Generating World." arXiv, 2024. <https://arxiv.org/abs/2410.16713>

[^strong]:
    Dohmatob, Feng, Subramonian, Kempe. "Strong Model Collapse." ICLR 2025.
    <https://arxiv.org/abs/2410.04840>

[^rephrased]:
    Yang, Chiang, Zheng, Gonzalez, Stoica. "Rethinking Benchmark and
    Contamination for Language Models with Rephrased Samples." arXiv, 2023.
    <https://arxiv.org/abs/2311.04850>

[^schaeffer]:
    Schaeffer, Kazdan, Arulandu, Koyejo. "Position: Model Collapse Does Not Mean
    What You Think." 2025. <https://arxiv.org/abs/2503.03150>

[^maheshwari]:
    Maheshwari, Ivanov, El Haddad. "Efficacy of Synthetic Data as a
    Benchmark." 2024. <https://arxiv.org/abs/2409.11968>

[^carlini]:
    Carlini et al. "Extracting Training Data from Large Language Models." USENIX
    Security 2021. <https://arxiv.org/abs/2012.07805>

[^canary]:
    Meeus, Wutschitz, Zanella-Béguelin, Tople, Shokri. "The Canary's Echo:
    Auditing Privacy Risks of LLM-Generated Synthetic Text." ICML 2025.
    <https://arxiv.org/abs/2502.14921>
