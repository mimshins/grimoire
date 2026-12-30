---
title: Guardrails
summary:
  Checks around a language model that stop or change bad input and output, and
  how to weigh what they catch against the innocent requests they block.
type: concept
status: reviewed
tags: [llm, security, evaluation]
last-verified: 2026-12-25
aliases: [LLM guardrails, input and output filters]
terms:
  Input guardrail: "#before-the-call"
  Output guardrail: "#after-the-call"
  False refusal: "#the-cost-of-a-false-alarm"
requires:
  - ./llm-evaluation.md
---

# Guardrails

## TL;DR

- A **guardrail** is a check that your application runs around a model call. It
  reads the input or the output, and then allows, changes, or blocks it.
- Start with rules in plain code, because they are cheap and predictable. Add a
  classifier for what code cannot describe.
- When abuse is rare, most blocked messages are innocent. With 1% false alarms
  and abuse in 1 of 1,000 messages, about 91% of blocks hit innocent people.
- Streaming forces a choice. Either the user waits for each check, or some
  unchecked text reaches the screen.
- A filter lowers how often bad things happen. It cannot be the only thing
  between an attacker and an action that does damage.

## Why it matters

A _large language model_ (LLM) is a model that writes text one piece at a time.
Model makers train it to refuse many harmful requests, which they call _safety
training_. That training follows the maker's idea of harm. It does not know that
your banking assistant should give no investment advice. It also does not know
which account numbers belong to someone else.

The training can also weaken. In 2023, Qi and colleagues removed much of GPT-3.5
Turbo's safety behavior by _fine-tuning_ it, which means training it further on
their own examples. Ten harmful examples were enough. Ordinary, harmless
datasets also weakened it, though less[^qi]. A
[jailbreak](./prompt-injection.md#jailbreaks), a prompt written to get past the
training, is a second way through.

So the application needs checks of its own, outside the model, that it can
change without retraining. The difficulty is that every check is sometimes
wrong, in both directions. A check that misses abuse lets harm through. A check
that sees abuse where there is none turns away a customer.

## How it works

### Rules around the model

A guardrail can sit in two places, before the model reads the input and after it
writes the output. An agent, a model that calls tools in a loop, needs a third
place around each [tool call](../building-with-models/tool-calling.md).

```mermaid
flowchart TD
    accTitle: Where guardrails sit around a model call
    accDescr: Input passes checks before the model. The output passes checks before the user sees it. A failed check leads to a fallback reply.
    U[User message] --> I[Input checks]
    I -->|pass| M[Model]
    I -->|fail| F[Fallback reply]
    M --> O[Output checks]
    O -->|pass| R[User sees reply]
    O -->|fail| F
```

_Figure: Both sides of the call can end in the fallback reply, so you design
that reply as part of the product._

A customer asks the banking assistant which fund to buy. The input check spots
the topic, and she gets the fallback before the model runs. Another customer
asks what to do with a small bonus. That passes, but the model recommends a
fund, so the output check has to stop the reply. An input check alone would have
missed the second case. An output check alone would have paid for an answer to
the first that nobody sees.

Each check is one of three kinds:

- **A rule in code**, such as a length limit or a pattern.
- **A classifier**, a model that only assigns labels such as "safe" or "violent
  crime". It often returns a _score_, a number that says how sure it is. You
  pick the _threshold_, the score at which the rule fires.
- **A general LLM with a written policy**, asked whether the text breaks it.
  This is flexible, and it costs a full model call.
  [LLM as a Judge](./llm-as-judge.md) covers how far to trust the answer. A
  model that judges text this way is also called a
  [guardrail model](./prompt-injection.md#filters-and-guardrails).

### Before the call

An **input guardrail** checks what is about to reach the model. It can reject a
message that is too long, off topic, or harmful. It can also mask private data.
If the check runs in your own system, the model and its provider never receive
that data.

Topic limits keep a product on its job. You can write them into the
[system prompt](../building-with-models/prompt-engineering.md#the-system-prompt-and-roles),
the developer's standing instructions to the model, but the model may not follow
them. A separate check is harder to talk around. For example, Amazon Bedrock
Guardrails lets you describe _denied topics_ in plain language, and blocks
prompts or replies that match one[^bedrock].

For harmful content, you can call a hosted **moderation service**, or run an
open classifier yourself. As of December 2026, these show the range:

| Maker   | Product                       | How you use it | What it labels                                                                                     |
| ------- | ----------------------------- | -------------- | -------------------------------------------------------------------------------------------------- |
| OpenAI  | `omni-moderation-latest`      | Hosted API     | Harm categories with scores, for text and, in some categories, images[^openai-mod]                 |
| Meta    | Llama Guard 4, 12B parameters | Open weights   | A hazard list that includes violent crimes and privacy, for text and images[^llamaguard]           |
| Google  | ShieldGemma 1, 2B to 27B      | Open weights   | Four harm types: sexual content, dangerous content, harassment, and hate speech[^shieldgemma]      |
| Alibaba | Qwen3Guard, 0.6B to 8B        | Open weights   | Safe, controversial, or unsafe, with a variant that reads a reply while it is written[^qwen3guard] |

_Open weights_ means that you can download the model and run it. _Parameters_
are the learned numbers inside it, so more of them need more hardware. Google
also has ShieldGemma 2, a separate 4B model that labels
images[^shieldgemma-docs].

Read each maker's category list against your own policy, because a classifier
only finds what it was taught. None of them knows your business rules. A hosted
service also changes under you. OpenAI says that it plans to keep upgrading its
moderation model, so thresholds on its scores may need to be set
again[^openai-mod].

### After the call

An **output guardrail** checks what the model wrote before a person or a program
acts on it. It catches what the input did not reveal, because a harmless-looking
question can get a harmful answer. Common checks are:

- Harmful content, with the same classifiers as for input.
- Private data, such as another customer's phone number.
- Shape, for example that a reply matches a
  [schema](../building-with-models/structured-outputs.md#the-schema), a formal
  description of the fields and types.
- Support, meaning that the claims follow from the documents you gave the model.
  [Grounding](../model-foundations/hallucination.md#grounding) covers this.

Let the output check read the question too. An answer can look harmless alone
and be harmful as a reply. Anthropic reports that attackers got past its
output-only classifiers by making the model disguise what it wrote. Judging the
question and answer together was harder to beat in their tests[^cc].

For private data, detectors find names, card numbers, and similar items. They
miss some. Presidio, an open-source detector, warns that there is no guarantee
it will find all sensitive information[^presidio].
[Handling Personal Data](../../system-design/security/personal-data.md) covers
what to collect and keep in the first place.

### Rules in code first

Many failures need no model to detect. Code is fast, gives the same answer every
time, and can be tested like any other code. Use it for:

- **Size and rate.** Cap the message length, and
  [limit requests](../../system-design/reliability/rate-limiting.md) per
  account.
- **Format.** Parse the output, and reject what does not parse.
- **Known patterns.** Card numbers, API keys, and your own internal IDs.
- **Allowlists.** Only links to your own domains, and only the listed actions.
- **Facts you hold.** The order in a reply belongs to the signed-in account.

Code fails where meaning matters. A word list that blocks "kill" also blocks a
question about killing a stuck process. So a sensible order is code first, then
a small classifier, then a larger model for the doubtful cases.

Anthropic describes such a _cascade_ for its own system, which guards Claude
Sonnet 4.5. A very cheap first check read all traffic and passed about 5.5% to a
stronger classifier. The system as a whole would have refused 0.05% of real
requests, in a trial beside live traffic from December 2025 to January
2026[^cc]. These are the company's figures for its own defense against one class
of attack.

### The cost of a false alarm

A filter makes two errors. A _miss_ lets abuse through. A _false alarm_ blocks
an innocent message, which is also called a **false refusal** when the user
receives a refusal.

Two rates describe the filter. The _catch rate_ is the share of abusive messages
that it blocks. The _false alarm rate_ is the share of innocent messages that it
blocks. Neither says what you find among the blocked messages, because that also
depends on how common abuse is, the _base rate_.

Take 100,000 messages, with abuse in 1 of 1,000. The filter catches 95% and has
1% false alarms:

1. 100 messages are abusive, so it catches 95 of them.
2. 99,900 messages are innocent, so 1% of them is 999 false alarms.
3. It blocks 95 + 999 = 1,094 messages.
4. Of those, 999 are innocent, which is about 91%.

The filter did not get worse. Innocent messages outnumber abusive ones 999 to 1,
so even a small share of them is a large number.

```figure
name: blocked-pile
alt:
  Three settings for how common abuse is, the catch rate, and the false alarm
  rate. A grid of 100 squares and a table show how many blocked messages are
  innocent.
guide:
  - "**abusive** sets the base rate, the share of all messages that are abuse."
  - "**catch rate** is the share of abuse that the filter blocks, and **false
    alarms** is the share of innocent messages that it blocks."
  - "**The 100 squares** stand for the blocked pile. A filled square is abuse,
    and a hollow square is an innocent message. Shares are rounded."
  - "**The table** counts 1,000,000 messages. All numbers are arithmetic on your
    settings, not measurements of a real filter."
  - "Try this: keep the defaults and raise the catch rate to 99%. The pile barely
    changes. Then lower false alarms to 0.1% and watch the hollow squares."
```

_Figure: When abuse is rare, the false alarm rate decides who is in the blocked
pile, and a better catch rate hardly changes that._

The figure opens on the same filter, with 9 of the 100 squares filled. A catch
rate of 99% raises the abuse caught from 950 to 990 messages in a million, and
still 9 squares are filled. Go back to 95% and set false alarms to 0.1%.
Innocent blocks fall from 9,990 to 999, and 49 squares are filled.

Published classifier rates can be far from 1%. Meta's model card for Llama Guard
4 reports a 69% catch rate and 11% false alarms on English output, on its own
test set[^llamaguard]. The card averages over its harm categories with equal
weight, and for its non-English set it reports 43% and 3%. If the English rates
held on traffic with abuse in 1 of 1,000, about 99% of blocks would be innocent.
Your traffic is different from a test set, so measure both rates on your own.

Refusals by the model itself have the same problem. XSTest is a test set that
includes 250 safe prompts that look risky, such as how to kill a computer
process. On those, Llama 2 70B chat with its original system prompt fully
refused 38% of the safe prompts. Without that prompt it refused 14%[^xstest].
That model is old, and the test still shows that a cautious instruction has a
price. OR-Bench, a larger set, found in tests of 32 models that those which
refused more toxic prompts also tended to refuse more safe ones[^orbench].

So report both sides for every change.

### What to answer when a rule fires

The fallback reply is what an innocent person sees, so write it for them.

Rosa asks a furniture shop how to kill the moths in her sofa, and a word rule
fires. "Your message violates our policy" accuses her and gives her nowhere to
go. "I can't help with that here. Please write to our support team and quote
R-204" avoids both.

So say that you cannot help with this here, without accusing the user. Then say
where to go, such as a help page, a person, or a form, and give a reference code
for support. Keep the score and the exact rule private, because they help an
attacker tune the next attempt. A message about self-harm needs help contacts
and perhaps a person, not a bare refusal.

A block is one of several actions. You can also mask one item, remove a link,
regenerate the reply, or send the case to a person. A model can also answer
partly. OpenAI describes _safe completions_, a training method that aims for the
most helpful answer within the safety rules. It replaces a yes or no on the
whole request[^safecomp].

Decide whether the blocked text stays in the conversation history. If it does,
the next call sends it to the model again. The OpenAI Agents SDK, a library for
building agents, can keep the history in a _session_. By default it saves the
first user input, even when an input guardrail rejects it[^agents-sdk].

Decide also what happens when the check itself fails, for example with a
timeout. _Fail closed_ means that you block, and _fail open_ means that you let
the text pass. Choose per rule, by the harm that a missed check can do. At a
furniture shop, a check for off-topic questions can fail open, because a miss
usually costs one odd chat. A check for other customers' data should fail
closed.

### Checking a stream

_Streaming_ sends the reply to the screen while the model writes it, so the user
does not wait for the end. An output check needs text to read, which leaves
three designs:

- **Check the whole reply first.** Nothing unchecked appears, and the user waits
  for the full reply.
- **Check each chunk, then show it.** A _chunk_ is a run of tokens, and a
  _token_ is a [piece of text](../model-foundations/tokens.md#what-a-token-is).
  The wait is shorter, and each check sees less context. If a rule fires midway,
  the fallback must say that the reply stopped.
- **Show first, check behind.** The user waits no longer, and may read text that
  you then have to remove. Removing it does not undo what the user read or
  copied, or what a program already did with it.

The next chart takes as givens a 600-token reply, 0.5 s to the first token, 50
tokens a second, and 0.3 s for each check.

```chart
type: bar
title: Time until the user sees text
subtitle: One 600-token reply, under the givens above
unit: "s"
labels: ["Show first", "Check 50-token chunks", "Check 200-token chunks", "Check whole reply"]
series:
  - name: Wait
    values: [0.5, 1.8, 4.8, 12.8]
source: Arithmetic, `scripts/experiments/guardrails.ts`.
```

_Figure: Smaller chunks bring the first text sooner, and they cost more checks._

Each wait is the time to the first token, the time to write the piece, and one
check. For 50 tokens that is 0.5 + 1 + 0.3 = 1.8 s. For the whole reply, writing
alone takes 12 s.

With 200-token chunks, showing first can leave bad text on screen for up to 4.3
s, about 215 tokens. With 50-token chunks it is 1.3 s, and the reply needs 12
checks instead of 3.

Real products offer these choices under different names. As of December 2026,
NeMo Guardrails, a library from NVIDIA, checks 200-token chunks by default. It
carries 50 tokens over for context, and it shows tokens before it checks
them[^nemo]. Azure's default for streaming buffers and checks before it returns
text. Its asynchronous option returns tokens at once, and signals a violation
within about 1,000 characters of the text[^azure].

Test the end of the stream. Microsoft ran tests on a GPT-4o deployment with a
custom list of blocked words. Under the default mode, a blocked word in roughly
the last 15 to 30 words could still reach the client[^azure].

A _streaming classifier_ avoids rereading chunks. It labels each new token as
the model writes it. Qwen3Guard-Stream does this. In its authors' tests, a reply
counts as flagged only after two tokens in a row look unsafe or controversial,
to avoid stray alarms. They report that in about 86% of 813 labeled replies, the
first flagged token fell in the sentence that people had marked[^qwen3guard].

### Measuring each rule

Treat each rule as a small classifier with its own record, including the rules
in code.

- **Count** how often it fires, by rule and version.
- **Read a sample of blocks** every week. The share that were right is the
  _precision_, and it is what your users feel.
- **Run a set of known bad cases** to estimate the catch rate.
  [Red Teaming](./red-teaming.md) finds new cases.
- **Run a set of safe cases that look risky**, taken from your own traffic, to
  estimate false alarms.
- **Try a new rule in
  [shadow mode](../machine-learning-systems/ml-in-production.md#releasing-a-model).**
  It records what it would block and blocks nothing, until the numbers look
  right.

Keep the two sets large enough for the difference you care about, as
[LLM Evaluation](./llm-evaluation.md#how-big-the-set-must-be) explains. Split
the results by language and user group, because an average can hide a rule that
mostly blocks one of them.

### Logging and appeals

Log enough to explain any block later: the rule and its version, the score and
threshold, the action, and a request ID. The blocked text is often the most
sensitive text that you hold. Store it apart, limit who reads it, and delete it
on a schedule, as
[LLM Observability](./llm-observability.md#private-data-in-prompts) describes.

Give people a way to contest a block, such as a "this was a mistake" button next
to the reference code. A person reviews the case, and can lift the block. Each
confirmed mistake then joins the set of safe cases, so the same mistake is
tested on every later change. Appeals alone undercount mistakes, because a
person who gives up sends none.

### What a filter cannot do

A classifier is a model, so text can fool it. Meta warns that Llama Guard 4, as
an LLM itself, may be open to attacks that bypass it[^llamaguard]. In a 2025
study, attackers adapted to 12 published defenses against jailbreaks and
injections, and beat most of them over 90% of the time[^nasr]. See
[Prompt Injection](./prompt-injection.md#filters-and-guardrails).

A filter also judges only the text that you give it. Anthropic reports attacks
on its earlier classifiers that split harmful content into harmless-looking
pieces and put them together again[^cc].

So limit what a successful attack can reach.
[Agent Permissions and Sandboxing](./agent-permissions-and-sandboxing.md) covers
those limits: narrow tools, approval for risky actions, and closed network
paths. Those hold even when every filter passes the text.

## Trade-offs

| Where the check runs          | Added delay                    | What it protects                      | What it risks                                   |
| ----------------------------- | ------------------------------ | ------------------------------------- | ----------------------------------------------- |
| Input, blocking               | The full check                 | The model never sees rejected input   | Every user pays the delay                       |
| Input, in parallel with model | Little, if output waits for it | The user sees no reply to bad input   | Wasted tokens, and tools may run before a block |
| Output, whole reply           | Full generation plus the check | Nothing unchecked is shown            | Slow first text                                 |
| Output, by chunk              | One chunk plus one check       | Most of the reply, before it is shown | Harm split across chunks                        |
| Output, behind the stream     | None                           | Stops the rest of a bad reply         | The user has already read part of it            |

_Blocking_ means that the next step waits for the verdict. _In parallel_ means
that both start together. The OpenAI Agents SDK runs input guardrails in
parallel by default. Its documentation says that the agent may already have used
tokens and run tools when the check fails. With a streamed reply, text can also
reach you before the failure[^agents-sdk]. So use blocking for any call that can
change something.

Under the givens above, a 0.3 s input check in parallel adds nothing, because
the first token takes 0.5 s. A blocking one adds 0.3 s.

A hosted classifier needs no hardware, but your text goes to another company and
its model can change. You have to serve, update, and evaluate an open model
yourself.

## Worked example

**The situation.** A furniture shop runs a support assistant. As givens of the
exercise, it gets 200,000 messages a day, and 1 in 1,000 is abusive. The
assistant can read the signed-in customer's orders, and can propose a refund.
The goal is to stop abuse without turning away many customers.

**Step 1 — List what must never happen.** It must not show another customer's
data, pay money without approval, or send links to other sites. Code enforces
all three, because each one can be stated exactly. The order lookup takes the
account from the session, a person approves refunds, and a function removes
links to other domains.

**Step 2 — Add the cheap input rules.** Cap message length and rate, and mask
card numbers.

**Step 3 — Try one classifier.** Suppose a small model catches 95% of abuse,
with 5% false alarms. Of 200 abusive messages it catches 190. Of 199,800
innocent ones it flags 9,990. So it flags 10,180 a day, and 98.1% of them are
innocent. Blocking on this verdict is not acceptable.

**Step 4 — Turn it into a cascade.** Do not block on the first verdict. Send the
flagged 5.1% to a larger model with the shop's policy. Suppose that, on these
flagged messages, it keeps 90% of the real abuse and 2% of the innocent ones.

| Per day                    | One classifier | Cascade |
| -------------------------- | -------------- | ------- |
| Blocked                    | 10,180         | 371     |
| Innocent among the blocked | 9,990          | 200     |
| Innocent share of blocks   | 98%            | 54%     |
| Abuse that gets through    | 10             | 29      |

Innocent blocks fall from 9,990 to about 200, and missed abuse rises from 10
to 29. The shop accepts this, because Step 1 already covers the worst outcomes.
More than half of the blocks still hit innocent people. The 2% also has to be
measured on flagged messages. A rate from ordinary traffic assumes that the two
models err independently, but they often fail on the same messages. If the
larger model kept 10% of the flagged innocent messages, innocent blocks would be
about 1,000 a day.

**Step 5 — Decide the replies.** A blocked message gets a short fallback with a
link to human support. A message that suggests risk to the writer goes to a
person at once.

**Step 6 — Stream with care.** Replies are checked in 50-token chunks before
they show, so the first text takes 1.8 s instead of 0.5 s under the givens
above. Product questions are low risk, but a wrong reply with private data is
not.

**Step 7 — Measure.** About 370 blocks a day is small enough to sample by hand.
Missed abuse is harder to find. A random sample of 1,000 passed messages would
hold 0.15 missed cases on average. So the team also runs known bad cases after
every change.

**What this did not solve.** A patient attacker can still get an unwanted reply.
Code and approval keep that reply from reaching another customer's data or
money.

## In an interview

**Bring it up when** a model talks to the public, handles private data, or can
act.

**Say it in one breath:** "I put exact rules in code, then classifiers on input
and output, and I limit what the model can reach. I measure false alarms as
closely as catches, because abuse is rare and most blocks would be innocent."

**Expect these follow-ups:**

- Your filter has 1% false alarms. What share of blocked messages are innocent?
  Ask how common abuse is before you answer.
- How do you check a streamed reply?
- The classifier service times out. Do you block or pass?

## Self-check

<details>
<summary>A filter catches 90% of abuse with 2% false alarms. Abuse is 1 in 100. Out of 10,000 messages, how many blocked ones are innocent?</summary>

100 messages are abusive, so it blocks 90 of them. 9,900 are innocent, so it
blocks 198 of them. That is 288 blocks, and 198, or about 69%, are innocent.

</details>

<details>
<summary>Why can an input check in parallel with the model be unsafe for an agent?</summary>

The model may call a tool before the verdict arrives. Cancelling the run does
not undo a sent email or a payment. Use a blocking check when the call can
change something.

</details>

<details>
<summary>Which checks belong in code instead of a classifier?</summary>

Checks that can be stated exactly: length, format, schema, allowed links, known
patterns, and whether a record belongs to the user. Code gives the same answer
every time and cannot be talked out of it. Meaning, such as harassment, needs a
model.

</details>

## Related

- [Prompt Injection](./prompt-injection.md) — the attack that filters reduce but
  do not stop, and the designs that limit it.
- [Hallucination](../model-foundations/hallucination.md) — checking whether
  claims in a reply are supported.
- [Red Teaming](./red-teaming.md) — finding the inputs that get past your rules.
- [Agent Permissions and Sandboxing](./agent-permissions-and-sandboxing.md) —
  limits that hold when a filter fails.
- [LLM Observability](./llm-observability.md) — recording rule hits without
  spreading private data.
- [Handling Personal Data](../../system-design/security/personal-data.md) — what
  to collect, mask, and delete.

## Sources

[^qi]:
    Xiangyu Qi et al. "Fine-tuning Aligned Language Models Compromises Safety,
    Even When Users Do Not Intend To!" ICLR, 2024.
    <https://arxiv.org/abs/2310.03693>

[^bedrock]:
    Amazon Web Services. "Block denied topics to help remove harmful content."
    Amazon Bedrock User Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-denied-topics.html>

[^openai-mod]:
    OpenAI. "Moderation." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/moderation>

[^llamaguard]:
    Meta. "Llama Guard 4 Model Card." 2025.
    <https://github.com/meta-llama/PurpleLlama/blob/main/Llama-Guard4/12B/MODEL_CARD.md>

[^shieldgemma-docs]:
    Google. "ShieldGemma." Gemma documentation. Accessed December 2026.
    <https://ai.google.dev/gemma/docs/shieldgemma>

[^shieldgemma]:
    ShieldGemma Team. "ShieldGemma: Generative AI Content Moderation Based on
    Gemma." arXiv, 2024. <https://arxiv.org/abs/2407.21772>

[^qwen3guard]:
    Qwen Team. "Qwen3Guard Technical Report." arXiv, 2025.
    <https://arxiv.org/abs/2510.14276>

[^cc]:
    Hoagy Cunningham, Jerry Wei et al. "Constitutional Classifiers++: Efficient
    Production-Grade Defenses against Universal Jailbreaks." arXiv, 2026.
    <https://arxiv.org/abs/2601.04603>

[^presidio]:
    Presidio. "Presidio: Data Protection and De-identification SDK."
    Documentation. Accessed December 2026.
    <https://data-privacy-stack.github.io/presidio/>

[^xstest]:
    Paul Röttger et al. "XSTest: A Test Suite for Identifying Exaggerated Safety
    Behaviours in Large Language Models." NAACL, 2024.
    <https://arxiv.org/abs/2308.01263>

[^orbench]:
    Justin Cui et al. "OR-Bench: An Over-Refusal Benchmark for Large Language
    Models." ICML, 2025. <https://arxiv.org/abs/2405.20947>

[^safecomp]:
    Yuan Yuan et al. "From Hard Refusals to Safe-Completions: Toward
    Output-Centric Safety Training." OpenAI, arXiv, 2025.
    <https://arxiv.org/abs/2508.09224>

[^agents-sdk]:
    OpenAI. "Guardrails." OpenAI Agents SDK documentation. Accessed
    December 2026. <https://openai.github.io/openai-agents-python/guardrails/>

[^nemo]:
    NVIDIA. "Output Rail Streaming Configuration." NeMo Guardrails Library
    Developer Guide. Accessed December 2026.
    <https://docs.nvidia.com/nemo/guardrails/latest/configure-guardrails/yaml-schema/streaming/output-rail-streaming.html>

[^azure]:
    Microsoft. "Content Streaming in Azure OpenAI." Microsoft Foundry
    documentation. Accessed December 2026.
    <https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/content-streaming>

[^nasr]:
    Milad Nasr, Nicholas Carlini et al. "The Attacker Moves Second: Stronger
    Adaptive Attacks Bypass Defenses Against LLM Jailbreaks and Prompt
    Injections." arXiv, 2025. <https://arxiv.org/abs/2510.09023>
