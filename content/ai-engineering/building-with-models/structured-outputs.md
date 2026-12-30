---
title: Structured Outputs
summary:
  Making a model reply in the exact shape your code expects, by blocking every
  token that would break a schema, and what that shape still does not promise.
type: concept
status: reviewed
tags: [llm]
last-verified: 2026-12-30
aliases: [JSON mode]
terms:
  Constrained decoding: "#constrained-decoding"
  JSON Schema: "#the-schema"
requires:
  - ../model-foundations/sampling-and-decoding.md
---

# Structured Outputs

## TL;DR

- Asking for JSON in the prompt gives you JSON most of the time. _Structured
  outputs_ enforce a **schema**, a description of the shape you accept, while
  the model writes.
- The mechanism is _constrained decoding_. At each step, tokens that would break
  the schema are blocked, so the model picks among the rest.
- The guarantee is about **shape** in a complete reply. Values can be false, a
  token limit can cut the reply, and a refusal can ignore the schema.
- Providers support different parts of JSON Schema. Some reject a rule they
  cannot enforce, and some accept it and ignore it.
- Schema design changes answer quality. Put evidence and explanation before the
  verdict, allow "unknown", and validate everything in your own code.

## Why it matters

Your program calls a model to sort support tickets, and the next line of code
needs a `priority` field that is `low` or `high`. A model produces text one
[token](../model-foundations/tokens.md#what-a-token-is) at a time, and each
token is
[picked from probabilities](../model-foundations/sampling-and-decoding.md#from-logits-to-probabilities).
A prompt that says "reply with JSON" only raises the probability of JSON.

So you sometimes get a friendly sentence before the opening brace, a missing
comma, a key called `Priority`, or the value `urgent`. Each of these breaks the
parser or, worse, passes it and breaks the code behind it. At one failure in a
hundred and 10,000 calls a day, that is 100 broken requests every day.

_JSON mode_ is a provider setting that closes part of the gap. It makes a
finished reply valid JSON, but it does not check your keys or values[^openai].
The reply `{"Priority": "urgent"}` satisfies it and still breaks your code. The
stronger setting takes your schema and enforces it.

## How it works

### Constrained decoding

At every step a model gives a score, called a _logit_, to every token in its
vocabulary. _Constrained decoding_ adds one move before the pick. It finds the
tokens that would break the required format and gives them zero probability. The
probabilities of the remaining tokens keep their proportions[^xgrammar]. The set
of allowed and blocked tokens at one step is the _token mask_.

To know which tokens are legal, the engine turns your schema into a machine that
reads text. For a simple pattern it is a _finite-state machine_. It has a fixed
set of states, and each next character moves it to another state or is not
allowed. Willard and Louf showed in 2023 that you can compute in advance, for
each state, which vocabulary tokens fit. Each step then needs a quick lookup
instead of a test of every token[^willard]. Their method is the base of the
Outlines library.

Nested structures need more, because the machine must remember how many brackets
are open. After `{"rows": [[1` it has to know that two square brackets and one
brace still wait to be closed, in that order. With no limit on the depth, no
fixed set of states can count them all. A _context-free grammar_ is a set of
rules that can refer to each other, and a machine with a stack reads it.
XGrammar, one such engine, precomputes the tokens whose fate does not depend on
the stack. For a JSON grammar and Llama 3.1, its authors cut the tokens left to
check during generation to 120 of about 128,000[^xgrammar].

```mermaid
flowchart TD
    accTitle: One step of constrained decoding
    accDescr: The schema is compiled once into a grammar. At each step the grammar state gives a mask, the mask filters the model's scores, one token is picked, and it moves the grammar to a new state.
    S["Schema"] -->|"compile once"| G["Grammar state"]
    G --> M["Token mask"]
    L["Model scores"] --> F["Filtered scores"]
    M --> F
    F --> P["Pick a token"]
    P -->|"advance"| G
    P -->|"append"| L
```

_Figure: The model proposes and the grammar vetoes, once per token._

```figure
name: token-mask
alt:
  A toy vocabulary of ten tokens. Each step shows the model's probability for
  each token, which tokens the grammar masks, and the probability after the
  mask, while a JSON reply grows.
guide:
  - "**model** is the invented probability before any constraint."
  - "**grammar** says whether the token is masked, allowed, or picked. Masked
    tokens are also struck through."
  - "**after mask** (only the % column on a phone) shares the probability among
    the allowed tokens."
  - "This toy picks the most likely allowed token. A real system can also sample
    among the allowed ones."
  - "Press next token until step 4. The model wants “urgent” and gets “high”.
    Then tick the token limit and watch the reply stop unfinished."
```

_Figure: Toy example. The mask can force a valid value that was not the model's
first choice._

At step 4 the model gives 55% to `urgent`, 30% to `high`, 10% to `low` and 5% to
`Sure`. The mask removes `urgent` and `Sure`, so the two legal labels share
everything: `high` gets 30 ÷ 40 = 75%. The reply then says `high`, and nothing
in it shows that the model wanted another word. With the token limit on, the
reply ends as `{"priority":"`. Each of its three tokens was legal, and the text
is still not valid JSON.

The pick can stay
[greedy](../model-foundations/sampling-and-decoding.md#greedy-decoding) or
random. When a single token is legal, such as a closing brace, the model has no
choice at all.

#### What it costs

- **Compiling.** A new schema must be turned into a grammar first. OpenAI
  reports extra latency on the first request with any schema[^openai]. Anthropic
  caches compiled grammars for 24 hours on Claude 5.5 and earlier
  models[^antold]. On any model, many different schemas can end in a 429 rate
  limit error[^antold][^antrules]. So generate schemas from a few fixed types,
  and avoid building a new one per request.
- **Masking.** This runs on every token. The llguidance authors report an
  average under 50 microseconds of processor time per token, over 10,000 schemas
  and a 128,000-token vocabulary[^llguidance]. A shortcut in the engine usually
  avoids the full computation, which they put at about 1.5 milliseconds for a
  typical JSON schema. The XGrammar authors measured 6.2 milliseconds per token
  without a constraint and 6.3 with one, for Llama 3.1 8B at batch size
  1[^xgrammar].
- **Engine choice.** These numbers are not universal. In an early 2025
  benchmark, median compile times for Outlines were 3.5 to 8 seconds, while two
  other engines stayed under 0.1 seconds[^bench].

If you use a hosted API, the provider pays the masking cost and you see the
first-request delay. If you serve your own model, both are yours.

### What it guarantees

The promise is narrow and useful: a reply that finishes normally parses, and it
follows the parts of the schema that the engine enforces. Check these four gaps
in code. The first is the hardest to notice, because a false value can pass
every check of shape. The others usually show up in the stop reason or in a
validator.

**True values.** The mask knows the grammar and nothing about your ticket. A
well-formed `order_id` can be [invented](../model-foundations/hallucination.md).
OpenAI warns that input unrelated to the schema can lead to made-up content,
because the model still tries to fill it[^openai].

**Truncation.** A _token limit_ stops the reply wherever it is, in the middle of
a string if need be. OpenAI marks the response `incomplete`, Anthropic sets
`stop_reason: "max_tokens"`, and Google reports the finish reason
`MAX_TOKENS`[^openai][^anttrouble][^gcloud]. Hidden reasoning tokens can use up
the same limit[^anttrouble][^gcloud].

**Refusals.** A model that declines for safety reasons does not have to follow
your schema. OpenAI puts the message in a `refusal` field[^openai]. Anthropic
returns status 200 with `stop_reason: "refusal"`, and the output might not
match[^anttrouble].

**Enforcement gaps.** Engines do not enforce every keyword, as the next section
shows. Anthropic also documents exceptions in enforcement itself. Claude 5.5 and
earlier models can change the capitalization of an `enum` value[^antold]. Later
models report a rare `schema_enforcement_failed` stop reason[^anttrouble]. All
of this is as of December 2026.

### The schema

_JSON Schema_ is a standard way to describe JSON data: which keys exist, what
type each value has, and which values are allowed. This one accepts
`{"priority": "high"}` and rejects `{"priority": "urgent"}`:

```json
{
  "type": "object",
  "properties": {
    "priority": { "type": "string", "enum": ["low", "high"] }
  },
  "required": ["priority"],
  "additionalProperties": false
}
```

No provider supports all of JSON Schema. The table compares three APIs as of
December 2026[^openai][^antrules][^gemini].

| Feature                             | OpenAI             | Anthropic              | Google Gemini API   |
| ----------------------------------- | ------------------ | ---------------------- | ------------------- |
| Basic types and `null`              | Yes                | Yes                    | Yes                 |
| `enum`                              | Yes                | Simple values          | Strings and numbers |
| Nested `anyOf`                      | Yes                | Not beside `type`      | Not beside `type`   |
| Optional keys                       | No, all `required` | Yes                    | Yes                 |
| `additionalProperties`              | Must be `false`    | Must be `false`        | Allowed or a schema |
| `minimum`, `maximum`                | Yes                | Rejected               | Yes                 |
| `minItems`, `maxItems`              | Yes                | Only `minItems` 0 or 1 | Yes                 |
| `minLength`, `maxLength`            | Yes                | Accepted, not enforced | Ignored             |
| `pattern` (a text rule, or _regex_) | Yes                | Simple patterns        | Not listed          |
| `allOf`                             | Rejected           | With limits            | Ignored             |

OpenAI's fine-tuned models support fewer of these rules, without string lengths,
number ranges, item counts or `pattern`[^openai].

For a schema that moves between these three, use this shared core:

- An object at the root, with every key in `required`.
- `additionalProperties: false` on every object.
- Basic types, string `enum`, and `["string", "null"]` for a missing value.
- No recursion, and no rule you rely on for lengths or number ranges.

Size limits differ too. As of December 2026, OpenAI allows 10 levels of nesting
and 1,000 enum values per schema. The root schema and each definition may have
5,000 object properties each[^openai]. Claude 5.5 and earlier models allow 20
strict tools, 24 optional parameters and 16 parameters with union types per
request[^antold]. For later Claude models, the one published count is 256 strict
tools per request[^antrules]. Anthropic and Google also reject schemas whose
compiled form is too large[^antrules][^gemini].

The same schema can describe [tool arguments](./tool-calling.md).

#### Design for the model that fills it

The model writes the object from first key to last, and each token depends on
the ones before it. So order is part of the design. A key written after the
verdict cannot inform it. A ticket complains about a late parcel and mentions
the shipping fee. With `category` first, the model may write `billing` and then
copy a sentence that fits. With `evidence` first, the sentence about the late
parcel can already be there when it picks the category.

- **Explanation before verdict.** Put `evidence` or a short `explanation` first.
  In one 2026 study, answer-first schemas often lowered accuracy, most sharply
  for small models on math problems, though not in every case[^structure]. Ask
  Claude for a short explanation rather than step-by-step reasoning, because the
  latter can trigger a refusal[^anttrouble]. A
  [reasoning model](../model-foundations/reasoning-models.md#chain-of-thought)
  can also think before the object starts.
- **Control the order.** With every key required, OpenAI and Anthropic's JSON
  outputs follow the schema order[^openai][^antrules]. On Google Cloud, set
  `propertyOrdering`, because the order of `properties` alone is not strictly
  followed[^gcloud]. Read values by key, never by position.
- **Enums for closed choices.** An `enum` removes spelling variants. Include
  `other` or `unknown`, because otherwise the mask forces a wrong label. A field
  that lets the model
  [abstain](../model-foundations/hallucination.md#letting-the-model-abstain)
  still needs a test on real inputs.
- **Null for absent data.** A required string forces the model to write
  something. Allow `null` and say when to use it[^openai][^anttrouble].
- **Names and descriptions.** The model reads them. Write "Order number exactly
  as written in the ticket" rather than leaving `id` to guesswork[^openai].
- **Explain the task in the [prompt](./prompt-engineering.md) too.** The mask
  limits tokens and explains nothing, so say when to answer `unknown` or
  `null`[^openai]. Leave the schema itself out unless your provider asks for it,
  because Google Cloud advises against repeating it there[^gcloud].
- **Stay flat.** Each optional key and union adds paths to the compiled
  grammar[^antold][^gemini].

### Validate, repair, retry

Treat the reply as input from outside your system. Check the stop reason before
you parse, because a cut-off or refused reply needs different handling.

- **Validate** with a
  [schema library](../../frontend-engineering/frontend-in-practice/types-at-the-edges.md#parsing-instead-of-trusting),
  even when the API enforced the schema. Then check what no schema can say: the
  order exists, the date is in the past, the quoted text appears in the input.
- **Repair** only changes that cannot alter meaning, such as trimming spaces or
  matching `High` to `high`. Closing the brackets of a cut-off reply would
  present missing data as complete.
- **Retry** a cut-off reply with a higher token limit[^anttrouble]. For a failed
  rule, send the error back and ask again. Cap the attempts, as with any
  [retry budget](../../system-design/reliability/timeouts-and-retries.md#retry-budgets),
  because an input that lacks a required value will fail every time.

### Streaming partial objects

When you stream a structured reply, each moment gives you a prefix such as
`{"priority":"hi`. That prefix is not valid JSON. A _partial parser_ reads it
and returns the fields received so far. OpenAI recommends using its SDKs for
this[^openai].

Show partial values if it helps the reader, but act only after the reply ends
normally. A string can still grow, and a stream of text can end without a
complete reply[^openai].

## Trade-offs

| Approach                | You get                     | You give up                            |
| ----------------------- | --------------------------- | -------------------------------------- |
| Ask in the prompt       | Works with any model        | No guarantee at all                    |
| JSON mode               | Valid JSON                  | Keys and values are unchecked          |
| Schema enforcement      | Your shape                  | Schema subset, compile time            |
| Answer freely, reformat | Room to reason in any style | A second call, and it can lose details |

When code reads the reply and your provider supports the schema, start with
schema enforcement. Pay for the second call only if your own test shows that the
schema costs accuracy.

### Do format constraints hurt answers?

In 2024, Tam and colleagues reported that format rules lowered reasoning
accuracy, with JSON mode often the worst. Their models were small or older, such
as GPT-3.5 Turbo and Llama 3 8B. On one task, every JSON-mode reply from GPT-3.5
Turbo wrote the answer key before the reason key, so it answered before
reasoning. On classification tasks, JSON mode often did as well as free text or
better[^tam].

The company behind Outlines, which has an interest in the answer, replied with a
rerun. It argued that the prompts differed between the two sides. With Llama 3
8B and matching prompts, structured replies scored 0.78 against 0.77 on grade
school math. On two other tasks they also came out slightly ahead[^dottxt]. An
early 2025 benchmark likewise found constrained runs level or a few points ahead
on Llama 3.1 8B[^bench].

The question did not end there. A 2026 preprint found that several open-weight
models still lost accuracy when asked for JSON. Most of the loss appeared from
the format instruction alone, before any mask was applied. Letting the model
think first, or answering freely and reformatting in a second call, recovered
most of it. Three of the newer hosted models showed little or no loss, though
the authors call that sample too small to generalize[^formattax].

So the honest answer is "it depends on the model, the schema and the prompt".
This is reasoning from those studies: compare free text against your schema on
your own
[labeled examples](../evaluation-and-safety/llm-evaluation.md#the-dataset), and
fix field order before blaming the mask.

## Worked example

**The situation.** A team sorts 20,000 support tickets a day. Each needs a
category and an order number, and the team wants to keep the option of switching
providers. All numbers here are givens of the exercise.

**Step 1 — Write a portable schema.** It uses only the shared core, with the
evidence first so that the category can rest on it.

```python
SCHEMA = {
    "type": "object",
    "properties": {
        "evidence": {
            "type": "string",
            "description": "One sentence copied exactly from the ticket",
        },
        "category": {
            "type": "string",
            "enum": ["billing", "delivery", "defect", "other", "unknown"],
        },
        "order_id": {
            "type": ["string", "null"],
            "description": "Order number from the ticket, or null if none",
        },
    },
    "required": ["evidence", "category", "order_id"],
    "additionalProperties": False,
}
```

**Step 2 — Leave room to finish.** A sentence and two short values need about
100 tokens. The team sets the limit at 1,000, so hidden reasoning has space, and
logs every reply that hits it.

**Step 3 — Check what the schema cannot.** The evidence must appear in the
ticket, and so must the order number. `to_person` and `call_model` are your own
functions. `call_model` reports each provider's stop reason as `complete`,
`length` or something else, such as `refusal`.

```python
import json
from jsonschema import Draft202012Validator

def triage(ticket):
    limit, feedback = 1000, []
    for _ in range(2):
        reply = call_model(ticket, SCHEMA, limit, feedback)
        if reply.stop == "length":
            limit, feedback = limit * 2, ["reply was cut off"]
            continue
        if reply.stop != "complete":
            return to_person(ticket, reply.stop)
        data = json.loads(reply.text)
        feedback = [e.message for e in Draft202012Validator(SCHEMA).iter_errors(data)]
        if not feedback:
            # "" is inside every string, so test for it too
            if not data["evidence"] or data["evidence"] not in ticket:
                feedback.append("evidence is not a sentence from the ticket")
            order = data["order_id"]
            if order is not None and (not order or order not in ticket):
                feedback.append("order_id is not in the ticket")
        if not feedback:
            return data
    return to_person(ticket, feedback)
```

**Step 4 — Size the fallback.** Say 1% of tickets end refused, or cut off even
after a retry, which is 200 a day. Of the other 19,800, say 3% fail a check the
first time, which is 594. If one retry with the error fixes half, 297 remain. A
person then sees 497 tickets a day, about 2.5%.

**Step 5 — Measure what validation misses.** A valid reply can still say
`billing` for a delivery problem. The team labels a sample of tickets by hand
and compares categories, once with this schema and once with free text first.

**What this did not solve.** The checks catch invented order numbers and quotes,
not a wrong judgment about the category. The result is a reply the code can
always parse or route to a person, with accuracy measured separately.

## In an interview

Bring it up when a design feeds model output into code: extraction,
classification, or routing. A short answer is:

> I pass a JSON schema, and the engine masks tokens that would break it. That
> guarantees shape for a completed reply, not truth. So I check the stop reason,
> validate, check business rules, and retry a bounded number of times.

Follow-ups to expect:

- **Can a valid reply be wrong?** Yes. Shape and truth are separate checks.
- **Would you force reasoning into JSON?** Put a short explanation before the
  verdict, or let the model think first, and measure both.

## Self-check

<details>
<summary>The model prefers a token that the schema forbids. What happens?</summary>

The token gets zero probability, and an allowed token is picked from the rest.
Nothing tells the model or you that its first choice was blocked.

</details>

<details>
<summary>Why put <code>evidence</code> before <code>category</code> in the schema?</summary>

The model writes keys in order, so only text written earlier can inform the
category. Some providers need a setting to keep that order.

</details>

<details>
<summary>Your reply does not parse although the schema was enforced. Name two causes.</summary>

The token limit cut it off, or the model refused. Some providers also document
rare enforcement failures.

</details>

## Related

- [Sampling and Decoding](../model-foundations/sampling-and-decoding.md) — the
  scores and picks that the mask changes.
- [Prompt Engineering](./prompt-engineering.md) — what tells the model how to
  fill the shape.
- [Hallucination](../model-foundations/hallucination.md) — why a well-shaped
  value can be false.

## Sources

[^willard]:
    Brandon Willard and Rémi Louf. "Efficient Guided Generation for Large
    Language Models." arXiv, 2023. <https://arxiv.org/abs/2307.09702>

[^xgrammar]:
    Yixin Dong et al. "XGrammar: Flexible and Efficient Structured Generation
    Engine for Large Language Models." MLSys, 2025.
    <https://arxiv.org/abs/2411.15100>

[^llguidance]:
    Guidance AI. "Low-level Guidance (llguidance)." README. Accessed
    December 2026. <https://github.com/guidance-ai/llguidance>

[^bench]:
    Saibo Geng et al. "JSONSchemaBench: A Rigorous Benchmark of Structured
    Outputs for Language Models." arXiv, 2025.
    <https://arxiv.org/abs/2501.10868>

[^openai]:
    OpenAI. "Structured model outputs." API documentation. Accessed
    December 2026.
    <https://developers.openai.com/api/docs/guides/structured-outputs>

[^antrules]:
    Anthropic. "Structured outputs schema rules." Claude Platform Docs. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>

[^anttrouble]:
    Anthropic. "Troubleshooting structured outputs." Claude Platform Docs.
    Accessed December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting>

[^antold]:
    Anthropic. "Structured outputs on Claude 5.5 and earlier." Claude Platform
    Docs. Accessed December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models>

[^gemini]:
    Google. "Structured outputs." Gemini API documentation. Accessed
    December 2026. <https://aistudio.google.com/docs/structured-output>

[^gcloud]:
    Google Cloud. "Structured output." Gemini platform documentation. Accessed
    December 2026.
    <https://docs.cloud.google.com/gemini/platform/models/capabilities/control-generated-output>

[^tam]:
    Zhi Rui Tam et al. "Let Me Speak Freely? A Study on the Impact of Format
    Restrictions on Performance of Large Language Models." EMNLP Industry
    Track, 2024. <https://arxiv.org/abs/2408.02442>

[^dottxt]:
    Will Kurt. "Say What You Mean: A Response to 'Let Me Speak Freely'." .txt
    blog, 2024. <https://blog.dottxt.ai/say-what-you-mean.html>

[^formattax]:
    Ivan Yee Lee, Loris D'Antoni and Taylor Berg-Kirkpatrick. "The Format Tax."
    arXiv, 2026. <https://arxiv.org/abs/2604.03616>

[^structure]:
    Vineet Kumar, Kanishka and Bhuvanesh Mandora. "Structure Tax: How Structured
    Output affects LLMs Performance." AACL-IJCNLP, 2026.
    <https://arxiv.org/abs/2610.12056>
