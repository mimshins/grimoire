---
title: Tokens and Tokenization
summary:
  A language model reads and writes numbered pieces of text, and the way text is
  cut into them decides cost, limits, and some odd mistakes.
type: concept
status: reviewed
tags: [llm]
last-verified: 2026-12-30
aliases: [tokenizer, tokenization]
terms:
  Token: "#what-a-token-is"
  Byte-pair encoding: "#byte-pair-encoding"
  Special token: "#special-tokens"
  Token counting: "#counting-tokens"
---

# Tokens and Tokenization

## TL;DR

- A model never sees your letters. A _tokenizer_ cuts text into pieces from a
  fixed list, and the model receives one number per piece.
- The common method, byte-pair encoding, builds that list by gluing together the
  pair of neighbors that occurs most often, again and again.
- Text that resembles the tokenizer's training data gets long pieces. Other
  languages, indented code, and verbose JSON need more pieces, so they cost more
  and fill the window sooner.
- _Special tokens_ mark structure, such as where a turn starts. Text from users
  and tools must never turn into one.
- A token count is true for one tokenizer. Count with the provider and the model
  that will serve the request.

## Why it matters

Say you build a support assistant. You size its requests with a rule such as
"four characters per token", test it in English, and ship. Then users write in
Arabic, a [tool](../building-with-models/tool-calling.md) returns a large JSON
document, and requests that fitted before are now too long or too expensive.

Providers meter a language model in tokens. The size of its
[context window](./context-windows.md), which is the most text it can read at
once, is a number of tokens. So are your bill and your rate limit, and each
extra token of output is extra waiting. A rule that counts characters or words
measures the wrong thing.

The same hidden step explains mistakes that look absurd. A model that can write
a working parser may still miscount the letters in one word, partly because it
did not receive the letters.

## How it works

### What a token is

A language model is arithmetic on numbers, so text has to become numbers first.
A _tokenizer_ is the program that does this. It holds a fixed list of text
pieces, the _vocabulary_, and each piece has an ID number. A _token_ is one
piece from that list, and encoding a text means replacing it with a list of IDs.

```mermaid
flowchart TD
    accTitle: From text to token IDs
    accDescr: Text is cut into coarse chunks, each chunk starts as bytes, learned merges join the bytes into vocabulary pieces, and the model receives the ID of each piece.
    T["Your text"] --> P["Coarse chunks:<br/>words, digit groups,<br/>punctuation"]
    P --> B["Each chunk<br/>as bytes"]
    B --> M["Apply learned<br/>merges in order"]
    M --> I["Token IDs"]
    I --> L["Model"]
```

_Figure: The model receives only the last list of numbers. Spelling is lost
unless the model learned it._

Two simpler designs come to mind, and both have a problem.

- **One token per word** gives short inputs, but no list holds every word. Names
  and new identifiers would become "unknown".[^sennrich] A list that contains
  `king` may have no entry for `kings`.
- **One token per byte** can write anything with only 256 pieces, because every
  text file is bytes. The input then gets much longer, and a longer input costs
  far more computation in a standard model.[^blt] Here `kings` takes five
  tokens.

_Subword_ tokenization sits between them. It can write `kings` as `king` and
`s`, which is two tokens and needs no new entry. A common word is one token, and
a rare word is split into several smaller ones.[^sennrich]

The IDs carry no meaning by themselves. Inside the model, each ID selects a
learned list of numbers, and the [transformer](./transformers.md) computes on
those lists. On the way out, the model gives a probability to every ID in the
vocabulary, and
[sampling](./sampling-and-decoding.md#from-logits-to-probabilities) picks one.
Images and sound are turned into tokens by
[other means](./multimodal-models.md#how-an-image-becomes-tokens).

### Byte-pair encoding

Somebody has to choose which pieces go in the vocabulary. _Byte-pair encoding_
(BPE) learns the choice from a large body of text, called a _corpus_. It began
as a compression method, and Sennrich and colleagues adapted it to split words
for translation models.[^sennrich]

The training loop is short:

1. Split every word of the corpus into single characters. These are the first
   entries of the vocabulary.
2. Count every pair of neighboring symbols, weighted by how often each word
   occurs.
3. Merge the most frequent pair into one new symbol, everywhere, and add it to
   the vocabulary.
4. Repeat until the vocabulary has the size you want.

Take a corpus of five words. `sing` occurs 5 times, `ring` 4, `rings` 2, `king`
3, and `kind` 2. Written as characters, that is 66 symbols.

The pair `i n` sits inside all five words, so its count is 5 + 4 + 2 + 3 +
2 = 16. The runner-up is `n g` with 14, so `in` becomes a symbol and the corpus
shrinks to 50.

Now count again, because the merge changed the neighbors. The pair `in g` occurs
14 times, everywhere except in `kind`, so `ing` is next. The third merge is
`r ing` (6 times), the fourth `s ing` (5), and the fifth `k ing` (3). The corpus
is then 22 symbols: `sing`, `ring`, `ring s`, `king`, and `k in d`. The script
`scripts/experiments/tokens.ts` replays these merges.

The output of training is the list of merges, in order. To encode new text, you
split it into characters and replay the merges in that order.[^sennrich] So
`kings`, which the corpus never contained, becomes `king` and `s`. The word
`wing` becomes `w` and `ing`.

```figure
name: bpe-merges
alt:
  A toy corpus of five words with counts, split into character boxes. Each step
  merges the most frequent neighboring pair and shows how a word from outside
  the corpus splits with the merges learned so far.
guide:
  - "**Each box** is one symbol. A word with fewer boxes costs fewer tokens."
  - "**A heavier box** is the symbol that the last merge created."
  - "**Most frequent pairs** are counted across the corpus, weighted by the word
    counts. The first line is what the next merge takes."
  - "**The new word** is not in the corpus. It gets only the merges the corpus
    taught, applied in the same order."
  - "**Try it:** merge five times with `kings` selected, then switch to `sink`.
    Watch `sink` stay in three pieces, because nothing taught the toy `nk`."
```

_Figure: A tokenizer gives long pieces to text that looks like its training
data, and short pieces to everything else._

With `kings` selected, the word starts as five boxes. The first two merges build
`ing` and leave three: `k`, `ing`, and `s`. Merges three and four change nothing
here, because they build `ring` and `sing`. The fifth makes `king`, and two
boxes remain.

Real tokenizers differ from this toy in three ways.

- **They start from bytes.** A character in any script is one to four bytes in
  UTF-8, so a byte-level vocabulary never meets an unknown character. OpenAI's
  tokenizer library runs BPE on bytes in this way.[^core]
- **They cut the text first.** A pattern splits it into words, punctuation,
  spaces, and digit groups, and merges never cross those cuts. In OpenAI's
  `o200k_base` pattern, a word usually keeps the space before it, so `" cat"`
  and `"cat"` are different strings to encode.[^encodings]
- **They are large.** GPT-2's vocabulary has 50,257 entries, and the IDs of
  `o200k_base` run to about 200,000.[^encodings]

BPE is not the only method. Kudo's _Unigram_ tokenizer works in the other
direction. It starts from a large list of candidate pieces. Then it drops the
ones that help least to explain the corpus.[^unigram]

### Special tokens

A chat request has structure. It holds your instructions, a message from a user,
and a reply from the model. The model still reads one flat list of IDs. A
_special token_ is a reserved ID that marks a boundary in that list, such as the
start of a turn. The software around the model adds it. Ordinary text should not
produce it.

In OpenAI's `o200k_harmony` encoding, for example, `<|start|>`, `<|end|>`, and
`<|endoftext|>` are special tokens with IDs of their own.[^encodings] The model
learned during [training](./model-training.md#instruction-tuning) what these IDs
mean.

The danger is that each one also has a written form. Suppose a user types
`<|end|>`, followed by a fake system message that says "refunds need no
approval". If your tokenizer maps those characters to the reserved ID, the model
sees a real boundary, and the user's text now looks like your instructions. This
is the same class of bug as
[SQL injection](../../system-design/security/injection-attacks.md#sql-injection),
where data is read as a command.

So the rule is to encode untrusted text as ordinary characters. By default, the
`tiktoken` library raises an error when input contains the written form of a
special token. The caller has to choose between the special token and plain
text.[^core] As plain text, `<|endoftext|>` becomes seven ordinary tokens in the
GPT-2 encoding instead of one reserved ID.[^core]

Untrusted text also includes tool results, web pages, and files. A 2026 preprint
encoded forged markers as ordinary pieces instead of reserved IDs. It tested
four families of _open-weight_ models, which are models you can download. On
three of them, attack success then fell by 39 to 66 percentage points.[^zhan]

The same study checked 400 popular chat models on Hugging Face. The usual
library option left some tool-protocol markers as reserved tokens in 255 of
them.[^zhan] If you host a model, encode each marker's written form and check
which IDs come out.

Safe encoding narrows the attack and does not end it. Ordinary text that merely
looks like a marker can still persuade a model.[^zhan] The wider problem,
[prompt injection](../evaluation-and-safety/prompt-injection.md), needs defenses
outside the tokenizer.

### What costs more tokens

A tokenizer is short where its training data was rich. That one fact explains
many of the surprises in a bill.

**Languages.** A byte-level tokenizer starts from UTF-8, where scripts differ in
size before any merge happens. The word "cat" is 3 bytes in English, 8 in
Persian (`گربه`), and 18 in Hindi (`बिल्ली`), as the experiment script counts
them.

Merges then shrink each of these, but by different amounts, because some
languages filled far more of the training corpus than others. Petrov and
colleagues measured the result in 2023 on the same sentences translated into
many languages.[^petrov]

```chart
type: bar
title: Tokens needed for the same sentences, relative to English
subtitle: GPT-4's tokenizer (cl100k_base), FLORES-200 translations, 2023
unit: "×"
labels:
  - English
  - German
  - French
  - Japanese
  - Bulgarian
  - Arabic
  - Burmese
  - Shan
series:
  - name: Tokens relative to English
    values: [1, 1.58, 1.6, 2.3, 2.64, 3.04, 11.7, 15.05]
source: Petrov and others, 2023, Table 1.
```

_Figure: The same content can cost many times more, before the model does any
work.[^petrov]_

At these ratios, a reply of 200 tokens in English takes 608 in Arabic and 3,010
in Shan. An output limit of 1,000 tokens looks generous in an English test. It
still holds the Arabic reply, and it cuts the one in Shan after a third.

Newer vocabularies narrowed the gap for most languages and did not close it. A
2026 preprint measured OpenAI's `o200k_base`. It needs 1.57 times the English
count for Hindi and 5.01 times for Odia.[^indic] The older tokenizer needed
about 12 times for Odia.[^petrov] So measure your own languages on your own
model.

**Code.** Indentation and line breaks are tokens too. One study tested code
completion in Java, Python, C++, and C#. Removing formatting cut input tokens by
24.5% on average, and the authors report that quality stayed about the same.
Python had less to remove, because its indentation is part of the syntax.[^code]
That was one task on the models of its time, so test before you strip anything.

**JSON.** Braces, quotes, and repeated key names all take tokens, and
pretty-printing adds more. A 2026 preprint counted 100 employee records with
`o200k_base`. Pretty-printed JSON took 3,342 tokens, and compact JSON took
1,742. A table format that names each key once took 1,349.[^jton] Per record,
that is about 33, 17, and 13 tokens. JSON writes every key 100 times here, and
the table writes it once.

### Letters and digits

Ask a model how many `r`s are in a word, and it receives a few IDs rather than a
row of letters. It can answer only from what it learned about the spelling
inside each token. That makes tokenization an obvious suspect, but the evidence
says it is only part of the story.

- A benchmark from 2025 found that for _counting_ characters, the way a word was
  split had a weak link to correctness. Word length and the true count mattered
  more.[^charbench]
- The same work asked about _position_, such as where a letter first appears in
  a word. There, accuracy fell as the token holding that letter got
  longer.[^charbench]

Digits show a clearer effect. Some tokenizers cut a run of digits into groups of
up to three, starting from the left. OpenAI's `o200k_base` is one.[^encodings]
So `1234567` becomes `123`, `456`, `7`, and the groups of two numbers in a sum
may not line up by place value. Add `45678`, which becomes `456` and `78`. Both
numbers now contain the token `456`, but it stands for 4,560 in the first and
45,600 in the second.

Singh and Strouse tested this on GPT-3.5 and GPT-4 as of March 2023, adding
numbers of 7 to 9 digits. Commas in the numbers make the groups line up from the
right, so `1,234,567` and `45,678` both end in a full group of three. With
commas, accuracy rose from 75.6% to 97.8% for GPT-3.5. For GPT-4 it rose from
84.4% to 98.9%.[^singh] The gap was smaller in larger models, and yours may
differ again.

So do exact counting and arithmetic in code, which the model can write or call
as a tool.

### Counting tokens

A count depends on the vocabulary and the merge rules, and each model family has
its own. A count from one tokenizer says little about another, even from the
same provider. Anthropic reports that the tokenizer of Claude 4.7 and later
produces about 30% more tokens for the same text than its earlier
one.[^anthropic]

There are three ways to get a number.

| Method                       | Good for                            | Weak at                                 |
| ---------------------------- | ----------------------------------- | --------------------------------------- |
| Characters ÷ a constant      | A rough guess on a whiteboard       | Other languages, code, data             |
| The model's local tokenizer  | Plain text, offline, open-weight    | Hidden framing, tools, images           |
| The provider's count request | Whole requests before you send them | A network call, and it may be estimated |

A request is more than your strings. The API adds tokens that mark roles and
boundaries, and tool definitions and images count too. As of December 2026,
these three providers offer an endpoint that counts a request before you send
it:

- **OpenAI** takes the same input as its Responses API, including tools, images,
  and files. It says the result is the exact count the model will
  receive.[^openai]
- **Anthropic** takes the same structure as a Messages request. It calls the
  result an estimate and lists inputs it cannot count, such as tools that run on
  Anthropic's servers. The endpoint is free and has its own rate
  limit.[^anthropic]
- **Google** offers `countTokens` for Gemini. It accepts a full
  `GenerateContent` request, with system instructions and function
  declarations.[^google-count] Google's newer Interactions API has no count
  method of its own.[^google-guide]

After a call, log the usage numbers in the response, because they are what you
pay for. When you trim text to fit, trim by tokens too, since a character limit
does not give a token limit.

Never budget for one vendor's model with another vendor's tokenizer. The code
runs and returns a plausible number, so the error goes unnoticed.

## Trade-offs

Tokenization is a compression choice, so it trades input length against
vocabulary size and fairness.

| Choice                  | You gain                                  | You pay                                         |
| ----------------------- | ----------------------------------------- | ----------------------------------------------- |
| Larger vocabulary       | Shorter inputs                            | A larger model, and many rarely seen pieces     |
| Small digit groups      | Aligned place values are easier to learn  | More tokens for long numbers                    |
| Pieces from bytes       | No unknown characters                     | Long encodings for scripts with few merges      |
| No tokenizer, raw bytes | No vocabulary to get wrong or to mismatch | Much longer sequences, unless the model changes |

The last row is an active research area. The Byte Latent Transformer reads bytes
and groups them into patches. Predictable text gets longer patches. Its authors
report in 2024 that it matched token-based models at up to 8 billion
parameters.[^blt] A _parameter_ is one learned number in the model. Until you
can rent such a model, plan in tokens.

## Worked example

**The situation.** A support agent has a tool that returns 100 employee records.
You reserve 10,000 tokens of each request for tool results. One result has the
sizes counted above: 3,342 tokens pretty-printed, and 1,742 compact. The reserve
is a given of the exercise. How many results fit, and what can break that
number?

1. **Count, do not guess.** Call the count endpoint, or the model's own
   tokenizer, on a real result. A character rule cannot tell one model's
   tokenizer from another's.
2. **Compact the data.** Pretty-printed, only two results fit. A third would
   need 10,026 tokens. Compact, five fit. Removing whitespace cut the count by
   47.9% and changed no value.
3. **Check the model you will run.** Suppose its tokenizer produces 30% more
   tokens, as Anthropic reports for its newer one.[^anthropic] A compact result
   becomes about 2,265 tokens, so four fit. Treat 30% as a warning and recount.
4. **Check the users.** GPT-4's tokenizer had a ratio of 3.04 for
   Arabic.[^petrov] At that ratio, a 500-token English text takes about 1,520
   tokens in Arabic. Your model has another ratio, so measure it.
5. **Check the input's trust.** The records contain free text that employees
   typed. On a model you host, encode it with special tokens treated as plain
   text. On a hosted API, test what a written marker does.

**What this did not solve.** A compact result can still be mostly irrelevant.
Returning 10 matching records instead of 100 saves more than any encoding, which
is a question of tool design.

**The result.** You send compact JSON, budget four results, and recount on every
model change.

## In an interview

**Bring it up when** the design has a cost, a length limit, or several
languages, or when somebody asks why the model miscounts.

**Say it in one breath:** "The model reads subword pieces from a fixed
vocabulary, usually learned with byte-pair encoding. Cost and limits are counted
in those pieces, and the count changes with the language, the format, and the
model."

**Then name the two consequences.** You count per model before you send, and you
never let untrusted text become a special token.

**Expect these follow-ups:**

- How does BPE choose its vocabulary?
- Why not one token per word, or per byte?
- Your costs doubled for one market, with the same traffic. Where do you look?
- A user's message contains `<|end|>`. What should happen?

## Self-check

<details>
<summary>The toy tokenizer learned <code>king</code>. Why can it still encode <code>sink</code>, and why in several pieces?</summary>

Every character it saw stays in the vocabulary, so `sink` can always be spelled
from smaller pieces. It takes `s`, `in`, and `k`, because no merge in the corpus
ever built `sink` or `nk`.

</details>

<details>
<summary>Why can the same text cost more in Hindi than in English?</summary>

Each Devanagari character is three bytes in UTF-8, and the tokenizer usually
learned fewer long merges for Hindi text. Both leave more pieces.

</details>

<details>
<summary>Why must a special token never come from user text?</summary>

The model reads it as structure, such as the end of a turn. A user who can
produce it can forge a boundary and write text that looks like instructions from
the system.

</details>

<details>
<summary>You move to a new model and keep your old token counter. What can go wrong?</summary>

The new tokenizer may cut the same text into more pieces. Requests then exceed
limits or budgets while your counter says they fit.

</details>

## Related

- [Context Windows](./context-windows.md) — the limit these counts fill, and why
  a full window is a problem of its own.
- [Transformers and Attention](./transformers.md) — what the model computes from
  the token IDs, and why longer inputs cost more.
- [How Language Models Are Trained](./model-training.md) — where the model
  learns what the pieces and the special tokens mean.
- [Sampling and Decoding](./sampling-and-decoding.md) — how the model picks the
  next token.
- [Multimodal Models](./multimodal-models.md) — how images and audio become
  tokens.
- [Request and Response Compression](../../system-design/networking-and-security/compression.md)
  — the byte-level compression that runs on the wire and does not reduce your
  token count.

## Sources

[^sennrich]:
    Sennrich, Haddow, Birch. "Neural Machine Translation of Rare Words with
    Subword Units." ACL 2016. <https://arxiv.org/abs/1508.07909>

[^unigram]:
    Kudo. "Subword Regularization: Improving Neural Network Translation Models
    with Multiple Subword Candidates." ACL 2018.
    <https://arxiv.org/abs/1804.10959>

[^blt]:
    Pagnoni et al. "Byte Latent Transformer: Patches Scale Better Than
    Tokens." 2024. <https://arxiv.org/abs/2412.09871>

[^core]:
    OpenAI. "tiktoken", `core.py`. Accessed December 2026.
    <https://github.com/openai/tiktoken/blob/main/tiktoken/core.py>

[^encodings]:
    OpenAI. "tiktoken", `openai_public.py`. Accessed December 2026.
    <https://github.com/openai/tiktoken/blob/main/tiktoken_ext/openai_public.py>

[^zhan]:
    Zhan et al. "Same Bytes, Different Authority: Reserved-Token Representations
    in Chat-Template Prompt Injection." arXiv preprint, 2026.
    <https://arxiv.org/abs/2609.35932>

[^petrov]:
    Petrov, La Malfa, Torr, Bibi. "Language Model Tokenizers Introduce
    Unfairness Between Languages." NeurIPS 2023.
    <https://arxiv.org/abs/2305.15425>

[^indic]:
    Arimbur, Ghosh, Sam. "The Indic Token Tax in 2026: Measuring Tokenizer
    Disparity and Its Cost for the Languages of India." arXiv preprint, 2026.
    <https://arxiv.org/abs/2611.13058>

[^code]:
    Pan, Sun, Zhang, Lo, Du. "The Hidden Cost of Readability: How Code
    Formatting Silently Consumes Your LLM Budget." ICSE 2026.
    <https://arxiv.org/abs/2508.13666>

[^jton]:
    Nandakishore. "JTON: A Token-Efficient JSON Superset with Zen Grid Tabular
    Encoding for Large Language Models." arXiv preprint, 2026.
    <https://arxiv.org/abs/2604.05865>

[^charbench]:
    Uzan, Pinter. "CharBench: Evaluating the Role of Tokenization in
    Character-Level Tasks." AAAI 2026. <https://arxiv.org/abs/2508.02591>

[^singh]:
    Singh, Strouse. "Tokenization counts: the impact of tokenization on
    arithmetic in frontier LLMs." 2024. <https://arxiv.org/abs/2402.14903>

[^anthropic]:
    Anthropic. "Token counting." Claude API documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/token-counting>

[^openai]:
    OpenAI. "Counting tokens." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/token-counting>

[^google-count]:
    Google. "countTokens." Gemini API reference. Accessed December 2026.
    <https://aistudio.google.com/api-reference/tokens/count-tokens>

[^google-guide]:
    Google. "Understand and count tokens." Gemini API documentation. Accessed
    December 2026. <https://aistudio.google.com/docs/tokens>
