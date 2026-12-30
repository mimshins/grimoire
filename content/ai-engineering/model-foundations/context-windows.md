---
title: Context Windows
summary:
  The most text a model can handle in one request. It sets when a conversation
  fails, what each turn costs, and it does not promise the model uses it all
  well.
type: concept
status: reviewed
tags: [llm, evaluation]
last-verified: 2026-12-30
aliases: [context window, context length]
terms:
  Lost in the middle: "#lost-in-the-middle"
  Context rot: "#context-rot"
requires:
  - ./tokens.md
  - ./transformers.md
---

# Context Windows

## TL;DR

- The _context window_ is the most [tokens](./tokens.md#what-a-token-is) one
  request can hold, and it counts your input and the model's reply together.
- A chat API keeps no memory between requests, so your code sends the whole
  history every time. The input you pay for over a conversation grows with the
  square of the number of turns.
- At the limit you get an error, a cut reply, or silently dropped turns. Which
  one depends on the provider and on your settings.
- Quality can fall well before the limit. A test that finds one planted sentence
  can pass while harder questions about the same text fail.
- A 1M-token window changes what fits. It does not change what resending costs,
  and it does not promise that the model uses every token well.

## Why it matters

Picture a support assistant that works well in every demo. In production, some
conversations run for forty turns, and each turn adds a few
[retrieved documents](../retrieval/retrieval-augmented-generation.md). The bill
grows much faster than the traffic. Then one long conversation gets an error on
every new message, and the user has to start again.

All three come from one fact. The model works only from the request in front of
it, and that request has a maximum size.

## How it works

### What counts against the window

A model reads a request as one sequence of tokens and writes its reply onto the
end of the same sequence. Everything in that sequence takes room[^anthropic].

| Part                 | What it is                                                                       |
| -------------------- | -------------------------------------------------------------------------------- |
| System prompt        | Your standing instructions, sent with every request                              |
| Tool definitions     | Descriptions of the functions the model may ask you to run                       |
| History              | Earlier messages, replies, tool calls, and tool results                          |
| Retrieved text       | Passages your code looked up and pasted in                                       |
| Images and documents | Turned into tokens too, see [Multimodal Models](./multimodal-models.md)          |
| Reasoning            | Text a [reasoning model](./reasoning-models.md) writes to itself before replying |
| Output               | The answer the model is writing now                                              |

The last two rows surprise people. A request with a huge input leaves little
room to answer, and reasoning can use that room before any visible text appears.

Providers agree on the idea and differ on the accounting:

- **Anthropic** counts the system prompt, all messages, tool definitions, and
  the output including thinking[^anthropic].
- **OpenAI** counts input, output, and reasoning tokens[^openai-state].
- **Google** shares one 1M-token window between input, thinking, and output on
  Gemini 4, as of December 2026. Gemini 3 and 2.5 models have separate budgets
  of 1M for input and 64K for output[^gemini].

Old reasoning is the part that varies most. Whether the reasoning from earlier
turns stays in the history depends on the model, at both Anthropic[^anthropic]
and OpenAI[^openai-reasoning]. Check the `usage` numbers that come back with
each reply instead of assuming.

Two other things do not shrink the count. Tokens served from a provider's cache
still occupy the window, although they cost less[^anthropic]. And the same text
is a different number of tokens on each model. In one test in October 2026,
Claude Haiku 5.5 counted about 1.5 times as many tokens as GPT-6 Luna for the
same session[^openrouter]. So measure with the
[target model's counter](./tokens.md#counting-tokens).

### Why there is a limit

Three things limit how many tokens a model can take.

- **Positions.** The model needs to know the order of tokens, through a
  [positional encoding](./transformers.md#position). It learns to work with the
  positions it saw in training. The first LLaMA models accepted fewer than 2,048
  tokens, and the common encoding they used behaves badly past its trained
  range. Extending it took extra training, though a short round was
  enough[^extend].
- **Memory.** To avoid recomputing, the server keeps data for every token it has
  processed, called the
  [_KV cache_](../building-with-models/llm-inference.md#the-kv-cache). For one
  older 13-billion-parameter model that was about 800 KB per token, or up to 1.6
  GB for a 2,048-token request[^vllm]. A _parameter_ is one of the numbers
  learned in training. At that rate a million tokens would need about 800 GB.
  Newer models can store much less per token, for example with
  [grouped-query attention](./transformers.md#cheaper-attention)[^gqa]. A longer
  request still holds more memory, so one machine serves fewer users.
- **Computation.** In [self-attention](./transformers.md#self-attention), each
  new token looks back at the earlier ones. A longer request is therefore slower
  and costs more to process.

### Why every turn resends everything

Text generation requests are independent and stateless[^openai-state], which
means the model keeps nothing between them. To continue a conversation, your
code stores the history and sends all of it again with the new message.

Some APIs store the history for you. OpenAI's `previous_response_id` is one, and
all earlier input in the chain is still billed as input[^openai-state]. Storing
saves your code work, and the model still reads the whole sequence.

The cost follows from this. Give the support assistant 2,000 fixed tokens of
instructions, 200-token messages, and 800-token answers. Request 1 sends 2,200
tokens. Request 2 sends 3,200, because the first exchange goes along, and
request 3 sends 4,200. By then the user's first message has been billed three
times.

In general, say every request carries $F$ fixed tokens of instructions, each new
message is $m$ tokens, and each answer is $a$ tokens. Request $k$ then holds the
fixed part, the new message, and $k - 1$ earlier exchanges:

$$
\text{input}_k = F + m + (k - 1)(m + a)
$$

Adding this up over $n$ turns gives:

$$
\text{billed}_n = n(F + m) + (m + a)\,\frac{n(n - 1)}{2}
$$

The first part grows in step with the number of turns. The second grows with its
square, because every exchange is paid for again on every later turn. With $F =
2{,}000$, $m = 200$, and $a = 800$, ten turns bill 67,000 input tokens. Fifty
turns bill 1,335,000. That is five times the turns and almost twenty times the
tokens.

### At the limit

The figure below is a toy window of 16,000 tokens with invented sizes. Send
turns until it fills, then change what happens.

```figure
name: context-fill
alt:
  A toy context window that fills with each chat turn. A bar splits the latest
  request into instructions, history, new message, reply, and free space, and a
  total shows all input tokens billed so far.
guide:
  - "**The bar** is the latest request. From left to right it holds the
    instructions, the resent history, the new message, and the reply. The dashed
    box is the reply."
  - "**Each column** is the input of one request. The dashed line above the
    columns is the window."
  - "**Input billed so far** adds up every column, so it passes the window size
    many times over."
  - "**Keep old reasoning** makes each past turn leave 600 more tokens in the
    history."
  - "**When full** chooses between stopping, with cut replies and then a
    rejection, and dropping the oldest turns."
  - "Try this: send turns with **stop** until the request is rejected, then
    switch to **drop oldest turns**. Watch the columns level off while the number
    of dropped turns climbs."
```

_Figure: The window limits one request, while the bill adds up all of them._

On its opening settings, the figure gets into trouble at turn 14. That request
holds 15,200 tokens, so only 800 of the 1,400 reply tokens fit and the answer is
cut. Turn 18 is rejected. With **drop oldest turns**, turn 14 looks healthy. It
sends 14,200 tokens and gets a full reply, but turn 1 is no longer in it.

Real APIs do one of these things, as of December 2026:

| API                | Input too large for the window              | Reply reaches the limit                                                       |
| ------------------ | ------------------------------------------- | ----------------------------------------------------------------------------- |
| Anthropic Messages | Error 400, "prompt is too long"[^anthropic] | Claude 4.5 and later: stop reason `model_context_window_exceeded`[^anthropic] |
| OpenAI Responses   | Error 400 by default[^openai-create]        | Status `incomplete`, possibly with no visible text[^openai-reasoning]         |
| Google Gemini 4    | Not described on the long-context page      | The output limit is lowered to the space that remains[^gemini]                |

On Claude models before 4.5, a request whose input plus requested output exceeds
the window is refused by default with a validation error[^anthropic]. OpenAI
also has a `truncation: "auto"` setting, now marked deprecated. It drops items
from the start of the conversation instead of failing[^openai-create]. Chat
applications can do something similar, removing the oldest messages
first[^anthropic].

Dropping is the risky choice, because nothing fails. The model answers without
the instruction you gave on turn one, and it may not say so. If Omar wrote on
turn 1 that he runs the old version of the product, he may now get help for the
new one. A rejected request is a nuisance, but somebody notices it. Summarizing
old turns or clearing old tool results keeps more of what matters. Those
techniques belong to [Context Compaction](../agents/context-compaction.md) and
[Context Engineering](../agents/context-engineering.md).

### Lost in the middle

A model can fit a text and still read parts of it badly. In 2023, Liu and
colleagues moved the one relevant document to different places among many
others. Models answered best when it was near the start or the end, and much
worse when it was in the middle[^liu]. They called this being _lost in the
middle_.

The effect was large for the models of that time. For GPT-3.5-Turbo with 20 or
30 documents, the worst position scored below answering with no documents at
all, which was 56.1%[^liu]. Extended-window versions of a model did not do
better on inputs that fit both versions[^liu].

Do not assume the same curve today. Chroma's 2025 test of 18 models found no
notable effect of position on its single-fact task[^chroma]. Google still
advises putting the question at the end of a long prompt[^gemini], so position
is worth testing on your own model.

### Context rot

_Context rot_ is the loss of quality as the request grows, even though it still
fits. Anthropic's documentation warns that accuracy and recall degrade as the
token count grows[^anthropic]. To separate it from the last problem, ask what
changed. If the text is the same length and the fact moved, position did the
damage. If the fact kept its relative place and the text grew, length did.

The classic test hides it. A _needle-in-a-haystack_ test plants one sentence,
the needle, in a long unrelated text and asks for it. Models can score almost
perfectly[^ruler], because one distinctive fact that shares words with the
question is easy to find. "The reset code of the gateway is 4471" almost answers
a question about the gateway's reset code. "Rosa flies home on Friday" is harder
to find when the question is who will miss Saturday's meeting. Harder tests use
such a gap, or add another difficulty:

| Test                  | What makes it harder                                    | What it found                                                                                                     |
| --------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| RULER, 2024[^ruler]   | Many needles, chains of facts, counting across the text | Of 17 models claiming at least 32K, only half stayed satisfactory at 32K                                          |
| NoLiMa, 2025[^nolima] | The question shares almost no words with the needle     | Of 13 models claiming at least 128K, 11 fell below half their short-input score at 32K                            |
| Chroma, 2025[^chroma] | Vaguer questions, look-alike wrong answers              | All 18 models grew less reliable as input grew. The 16 also asked to repeat words back did worse on longer inputs |

```chart
type: line
title: NoLiMa accuracy as the input grows
subtitle: Four models tested in the paper, published 2025
unit: "%"
labels: ["1K", "2K", "4K", "8K", "16K", "32K"]
xLabel: Input length in tokens (each step doubles)
zero: false
series:
  - name: GPT-4o
    values: [98.1, 98, 95.7, 89.2, 81.6, 69.7]
  - name: Llama 3.3 70B
    values: [94.2, 87.4, 81.5, 72.1, 59.5, 42.7]
  - name: Gemini 1.5 Pro
    values: [86.4, 82.7, 75.4, 63.9, 55.5, 48.2]
  - name: Claude 3.5 Sonnet
    values: [85.4, 84, 77.6, 61.7, 45.7, 29.8]
source:
  Modarressi and colleagues, [NoLiMa](https://arxiv.org/abs/2502.05167), 2025,
  Table 3.
```

_Figure: Every model here lost accuracy long before its advertised window was
full[^nolima]._

Those models are old now, so the numbers do not describe current ones. Newer
tests show that the loss depends on the model and the task:

- ATLAS, a 2026 preprint, scored 26 models at lengths from 8,000 to 1M tokens.
  Its combined score fell when the longer lengths were included, even for the
  model that lost least, by 8.5%. Retrieval and question answering fell the
  most, and code understanding much less. The test also cut the middle out of
  inputs that did not fit a model's window, which lowers the score of smaller
  windows[^atlas].
- An OpenRouter test from October 2026 ran five 1M-window models on a simulated
  coding session. Single facts stayed at 100% up to about 900,000 tokens.
  Counting failed test runs across the session fell from 10 of 15 correct at
  about 20,000 tokens to 4 of 15 at about 600,000[^openrouter].

The second test is small, and the models already missed a third of the counts
when the session was short. Taken together, these results suggest a working
rule. Looking up one clear fact often survives a long input. Questions that
combine or count scattered facts need testing at your real length, on your own
examples.

## Trade-offs

A 1M-token window lets you send a large codebase, a long contract, or hours of
transcript in one request. Google puts it at about 50,000 lines of
code[^gemini]. That can remove the need for a search step in a small project,
and it allows long agent sessions.

| What a large window changes                | What it leaves as it was                            |
| ------------------------------------------ | --------------------------------------------------- |
| Whole documents fit without being split    | Every request pays for every token it sends         |
| A conversation hits the limit much later   | The history still grows with every turn             |
| Less code is needed to choose what to send | Longer input takes longer to answer[^gemini]        |
| Many examples fit in one prompt            | Accuracy on hard questions still has to be measured |

Google reports about 99% accuracy for a single lookup, with lower accuracy for
several facts at once. You also pay for the whole input on every query[^gemini].
So choosing what goes in still decides cost and often quality. Send everything
when the text fits and you have a few questions, each about a single fact.
Select first when the conversation is long. When answers combine facts, test
both ways. [Caching](../../system-design/core-concepts/caching.md) a repeated
prefix lowers its price, which
[Prompt Caching](../building-with-models/prompt-caching.md) covers.

## Worked example

**The situation.** A support assistant answers questions from your product
documentation. These are the givens of the exercise, not a real system:

- Instructions and tool definitions take 8,000 tokens.
- Each question is 200 tokens, with 2,000 tokens of retrieved passages.
- Each answer is 800 tokens.
- The model's window is 128,000 tokens.
- Input costs $2 per million tokens.

You must support 30-turn conversations and keep the input bill low.

**Step 1: Find where it breaks.** The first design keeps everything, so each
turn leaves 3,000 tokens in the history. Request $k$ holds $10{,}200 +
3{,}000(k - 1)$ tokens. With 800 more for the answer, turn 40 is the last that
fits. Thirty turns are safe, with less room than 128,000 suggests.

**Step 2: Price it.** Request 30 alone carries 97,200 input tokens. All 30
requests together carry 1,611,000, which is $3.22 of input per conversation.

**Step 3: Remove what you can fetch again.** Passages from turn 3 rarely help on
turn 20, and they can be retrieved again. The second design sends passages only
with the current question and keeps the questions and answers. Each turn now
leaves 1,000 tokens.

```chart
type: line
title: Input tokens billed over one conversation
subtitle: Running total, in thousands of tokens
unit: k
labels: [5, 10, 15, 20, 25, 30]
xLabel: Turns
series:
  - name: Keep old passages
    values: [81, 237, 468, 774, 1155, 1611]
  - name: Drop old passages
    values: [61, 147, 258, 394, 555, 741]
source: Calculation, `scripts/experiments/context-windows.ts`.
```

_Figure: Both totals curve upward, and keeping less per turn flattens the
curve._

The bill for 30 turns falls to 741,000 tokens, or $1.48. Request 30 shrinks to
39,200 tokens, and the last turn that fits moves from 40 to 118.

**Step 4: Check quality.** Old passages also look like the current ones while
answering a different question. Chroma found that such look-alikes lower
accuracy[^chroma], so removing them should help. Confirm it by replaying real
long conversations through both designs and comparing the answers at turn 25 or
later.

**Step 5: Handle the limit anyway.** A pasted log can fill the window at turn 2.
Count tokens before sending, and treat the error and the cut reply as expected
results with their own handling. Keep OpenAI's `truncation: "auto"` off unless
losing early turns is acceptable.

**What this did not solve.** The history still grows, so the total is still
quadratic, and a follow-up about an old passage needs a new retrieval. Changing
earlier messages can also reduce what a provider's cache can reuse.

**Result.** Keeping retrieved text out of the history cuts the input of a
30-turn conversation from 1,611,000 to 741,000 tokens.

## In an interview

Bring it up whenever a design has a chat, an agent, or long documents. Say what
goes into one request, estimate its size at the last turn, and then estimate the
total over the conversation. State what your system does when the request does
not fit.

A short way to say it: "The window caps one request, input plus output. The API
is stateless, so we resend history, and total input grows with the square of the
turns. I would cap what each turn leaves behind, and I would test quality at the
real length."

Expect these follow-ups:

- _Why not use a 1M-token model and send everything?_ You pay for it on every
  request, and hard questions may get worse.
- _How do you know quality holds?_ Test questions that combine facts, at
  production lengths, on the model you ship.
- _What happens at the limit?_ Name the error, the cut reply, and the silent
  dropping of old turns.

## Self-check

<details>
<summary>A request has 120,000 input tokens and the window is 128,000. Can the model write a 10,000-token answer?</summary>

Not if input and output share the window, as they do on many APIs. At most 8,000
tokens remain, and reasoning tokens come out of that too. Some models have a
separate output budget, so check the model's documentation.

</details>

<details>
<summary>The number of turns doubles. Why does the input bill more than double?</summary>

Each exchange is resent on every later turn. The repeated part grows with
$n(n - 1) / 2$, so it roughly quadruples when $n$ doubles.

</details>

<details>
<summary>Your bot ignores a rule from the first message, only in very long chats. Name two causes.</summary>

Old turns may be dropped to make room, for example by automatic truncation. Or
the rule is still there and the model no longer follows it well at that length.
Inspect what was sent first.

</details>

## Related

- [Tokens and Tokenization](./tokens.md) — the unit the window is measured in.
- [Transformers and Attention](./transformers.md) — why length costs memory and
  computation.
- [Reasoning Models](./reasoning-models.md) — output you do not see that still
  takes room.
- [Multimodal Models](./multimodal-models.md) — how images and sound become
  tokens.
- [Hallucination](./hallucination.md) — what a model does when it misses the
  fact it needed.

## Sources

[^anthropic]:
    Anthropic, "Context windows." Claude Platform documentation.
    <https://platform.claude.com/docs/en/build-with-claude/context-windows>
    Accessed December 2026.

[^openai-state]:
    OpenAI, "Conversation state." API documentation.
    <https://developers.openai.com/api/docs/guides/conversation-state> Accessed
    December 2026.

[^openai-create]:
    OpenAI, "Create a model response." API reference.
    <https://developers.openai.com/api/reference/resources/responses/methods/create>
    Accessed December 2026.

[^openai-reasoning]:
    OpenAI, "Reasoning models." API documentation.
    <https://developers.openai.com/api/docs/guides/reasoning> Accessed
    December 2026.

[^gemini]:
    Google, "Long context." Gemini API documentation.
    <https://aistudio.google.com/docs/long-context> Accessed December 2026.

[^extend]:
    Chen, S., Wong, S., Chen, L., and Tian, Y. "Extending Context Window of
    Large Language Models via Positional Interpolation." arXiv, 2023.
    <https://arxiv.org/abs/2306.15595>

[^vllm]:
    Kwon, W. and colleagues. "Efficient Memory Management for Large Language
    Model Serving with PagedAttention." SOSP, 2023.
    <https://arxiv.org/abs/2309.06180>

[^gqa]:
    Ainslie, J. and colleagues. "GQA: Training Generalized Multi-Query
    Transformer Models from Multi-Head Checkpoints." EMNLP, 2023.
    <https://arxiv.org/abs/2305.13245>

[^liu]:
    Liu, N. F. and colleagues. "Lost in the Middle: How Language Models Use Long
    Contexts." TACL, 2024. <https://arxiv.org/abs/2307.03172>

[^ruler]:
    Hsieh, C.-P. and colleagues. "RULER: What's the Real Context Size of Your
    Long-Context Language Models?" COLM, 2024.
    <https://arxiv.org/abs/2404.06654>

[^nolima]:
    Modarressi, A. and colleagues. "NoLiMa: Long-Context Evaluation Beyond
    Literal Matching." ICML, 2025. <https://arxiv.org/abs/2502.05167>

[^chroma]:
    Hong, K., Troynikov, A., and Huber, J. "Context Rot: How Increasing Input
    Tokens Impacts LLM Performance." Chroma, 2025.
    <https://www.trychroma.com/research/context-rot>

[^openrouter]:
    OpenRouter, "Context Rot: Why Your AI Agent Gets Worse in Long
    Sessions." 2026. <https://openrouter.ai/blog/tutorials/context-rot/>

[^atlas]:
    Huang, D. and colleagues. "ATLAS: All-round Testing of Long-context
    Abilities across Scales." arXiv, 2026. <https://arxiv.org/abs/2605.28079>
