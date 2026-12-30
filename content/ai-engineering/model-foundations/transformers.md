---
title: Transformers and Attention
summary:
  The network design behind language models, where each token looks up what it
  needs from earlier tokens, and what that costs as the input grows.
type: concept
status: reviewed
tags: [llm]
last-verified: 2026-12-30
aliases: [transformer]
terms:
  Self-attention: "#self-attention"
  Causal mask: "#the-causal-mask"
  Multi-head attention: "#many-heads-many-layers"
  Positional encoding: "#position"
  Large language model: "#from-attention-to-a-language-model"
  Mixture of experts: "#mixture-of-experts"
  Grouped-query attention: "#cheaper-attention"
requires:
  - ./tokens.md
---

# Transformers and Attention

## TL;DR

- A _transformer_ is a network that reads a sequence of
  [tokens](./tokens.md#what-a-token-is). Each token collects information from
  other tokens by **attention**, a weighted average whose weights depend on the
  content.
- A language model hides later tokens with a **causal mask**, because its job is
  to predict the next token.
- Many heads and many layers repeat the step. The last vector becomes a score
  for every possible next token.
- With full attention, a prompt of _n_ tokens needs about _n_²/2 attention
  scores in each head of each layer. So an eight times longer prompt means about
  64 times more of them.
- **Mixture of experts** saves computation, not memory for the model's numbers.
  Cheaper forms of attention save cost by keeping or reading less of the past.

## Why it matters

The meaning of a word often depends on words far away. In "The cat sat because
it was tired", a model needs "cat" when it reads "it".

Earlier language systems mostly used _recurrent networks_. A recurrent network
reads one token at a time and carries a fixed-size list of numbers, its _state_,
from each step to the next. That causes two problems. Everything the model knows
about the past must fit in that state. And step 100 cannot start before step 99
ends, so the work on one sequence cannot run in parallel[^vaswani].

Translation systems showed the first problem clearly. Their reading network
squeezed a whole source sentence into one fixed-length list of numbers, and a
second network wrote the translation from it. Bahdanau and colleagues suspected
that this hurts long sentences. They let the writing network look back at every
source position and take a weighted mix of them for each output word[^bahdanau].
That look-back is _attention_.

In 2017, Vaswani and colleagues removed the recurrence and built a translation
model from attention and small per-token networks. They called it the
Transformer[^vaswani]. Each token can reach any other in one step, and all
positions of a training text can be processed at once. The price is that every
token is compared with every other, which you meet again as cost.

## How it works

The model never works with text. Each token ID is first looked up in a table
that gives it a _vector_, which is a list of numbers[^vaswani]. The table's
numbers are _parameters_: values that training adjusts, described in
[How Language Models Are Trained](./model-training.md#pretraining).

### Self-attention

_Self-attention_ is attention from a sequence to itself. From each token's
vector, the model makes three new vectors by multiplying with three tables of
learned numbers[^vaswani]:

| Vector    | Plain meaning                              |
| --------- | ------------------------------------------ |
| **Query** | What this token is looking for             |
| **Key**   | What this token offers to be found by      |
| **Value** | What this token hands over when it matches |

The names come from lookups in a key-value store. A store returns the value
whose key matches exactly. Attention instead returns a blend of all the values,
weighted by how well each key matches the query.

The match score is the _dot product_: multiply the two vectors number by number
and add the results. Suppose the query of "it" is `[2, 0]`, and only three
tokens are visible. These vectors are invented and far shorter than real ones.

| Token | Key      | Value     | Dot product with the query | Weight |
| ----- | -------- | --------- | -------------------------- | ------ |
| cat   | `[2, 0]` | `[10, 0]` | 2×2 + 0×0 = 4              | 0.77   |
| sat   | `[0, 2]` | `[0, 10]` | 2×0 + 0×2 = 0              | 0.05   |
| it    | `[1, 1]` | `[2, 2]`  | 2×1 + 0×1 = 2              | 0.19   |

To get the weights, do two things. First divide each score by the square root of
the count of numbers in a key, here √2. Without this step, keys with many
numbers would tend to produce extreme weights. The scores become 2.83, 0 and
1.41. Then apply _softmax_, which raises _e_ to each score and divides by the
total, so the weights are positive and add up to 1[^vaswani].

The output for "it" is the weighted sum of the values. That is 0.77 × `[10, 0]`
plus 0.05 × `[0, 10]` plus 0.19 × `[2, 2]`. With the unrounded weights, the
result is about `[8.05, 0.83]`. The new vector for "it" is now mostly made of
what "cat" handed over.

In one line, the paper writes this as `softmax(QKᵀ / √d) V`[^vaswani]. _Q_, _K_
and _V_ hold the queries, keys and values, one row per token. _d_ is the count
of numbers in a key.

```figure
name: attention-weights
alt:
  A table of seven toy tokens. Picking a token shows the score and the attention
  weight it gives to each token, and a causal mask hides the tokens after it.
guide:
  - "**The buttons** choose which token asks. The underlined row is that token."
  - "**key** is the toy vector each token is found by. A narrow screen hides
    this column."
  - "**score** is the key's dot product with the asking query, divided by √2."
  - "**The bar and percent** are the weight after softmax. All weights add up to
    100%, apart from rounding."
  - "**masked** marks a token that comes later, so the asking token cannot see
    it."
  - "These vectors are invented to make the pattern visible. Real models learn
    vectors with far more numbers."
  - "Try “it” and switch the causal mask off. Watch “tired”, a later token, take
    weight away from “cat”."
```

_Figure: Toy example. A token's output is a blend, and the mask decides which
tokens may join it._

The figure opens with “it” and the mask on, so the later words are hidden. “cat”
gets 68% here, where the table gave it 0.77. Its score is the same, but “The”
and “because” are now visible and take a share. Switch the mask off, and “tired”
takes 24% while “cat” falls to 49%.

### The causal mask

A language model learns to predict the next token at every position of a text.
In the cat sentence, “it” is token 5 and “was” is token 6, so at position 5 the
right answer is “was”. If position 5 could look at token 6, the answer would be
in its input, and training would only teach it to copy. So the model sets the
score of every later token to minus infinity before softmax, which makes those
weights exactly zero[^vaswani]. This is the _causal mask_.

The mask also matches writing, because token 7 does not exist yet when the model
writes token 6. The mask has a useful side effect. Adding a token never changes
what was computed for the tokens before it. Serving systems use that to store
past keys and values in the _KV cache_, covered in
[LLM Inference and Serving](../building-with-models/llm-inference.md#the-kv-cache).

### Many heads, many layers

One set of weights can express one kind of "what am I looking for". A token may
need its subject, the previous word, and an open bracket at the same time, and
one average would blur them. _Multi-head attention_ runs several attentions side
by side, each with its own query, key and value tables. It then joins their
outputs[^vaswani]. Each _head_ works on shorter vectors, so the total
computation stays close to that of one large head[^vaswani].

After attention, each token's vector goes through a _feed-forward network_. It
is a small network applied to one position at a time[^vaswani]. Attention moves
information between tokens, and the feed-forward network processes what arrived
at each one.

One attention step plus one feed-forward step is a _layer_. Each step adds its
result to the incoming vector instead of replacing it, and a normalization step
keeps the numbers in a stable range[^vaswani]. Layers are stacked, so a later
layer reads vectors that already contain context. The original model used 8
heads and stacks of 6 layers[^vaswani]. Mixtral 8x7B, an open-weight model
described in a January 2024 paper, has 32 heads and 32 layers[^mixtral].

Be careful when you read a model's reasoning from its attention weights. Jain
and Wallace found that weights often did not explain predictions[^jain].
Wiegreffe and Pinter answered that it depends on what you mean by "explanation"
and how you test it[^wiegreffe]. Both studied small recurrent networks with an
attention step, so neither result speaks directly about a Transformer.

### Position

Attention scores depend on the content of two vectors, and nothing in the dot
product says where a token stands. Without extra help, the score between "bites"
and "dog" is the same in "dog bites man" and in "man bites dog". The original
Transformer added a position-dependent vector to each token vector before the
first layer[^vaswani].

_Rotary position embedding_, or RoPE, instead turns each query and key inside
attention by an angle that grows with the token's position. Think of a clock
hand that moves a fixed step per token. The dot product of two turned vectors
depends on the angle between them. So position enters the score only through how
far apart the two tokens are[^rope]. With a toy step of 30 degrees, a query and
key two steps apart score the same at positions 3 and 5 as at 103 and 105. Real
models turn many pairs of numbers, each at its own speed[^rope].

### From attention to a language model

After the last layer, take the vector at the last position. One more table of
learned numbers turns it into a score for every token in the vocabulary, and
softmax turns the scores into probabilities[^vaswani].
[Sampling and Decoding](./sampling-and-decoding.md#from-logits-to-probabilities)
covers how one token is picked from them. The model appends that token and runs
again for the next one.

```mermaid
flowchart TD
    accTitle: From tokens to the next token
    accDescr: Token IDs become vectors, pass through a stack of layers, and the last vector becomes probabilities from which one token is picked and appended to the input.
    A["Token IDs"] --> B["One vector per token"]
    B --> C["Attention"]
    C --> D["Feed-forward"]
    D -->|"next layer"| C
    D --> E["Last position's vector"]
    E --> F["Probability per token"]
    F --> G["Pick one token"]
    G -->|"append and repeat"| A
```

_Figure: A language model writes one token per pass, and each pass runs the
whole stack of layers._

With the input “The cat sat because it was”, and one token per word, six vectors
go around the loop between attention and feed-forward once per layer. Then only
the vector at “was” becomes probabilities. If the pick is “tired”, the model
appends it, and the next pass starts from seven tokens.

A _large language model_ (LLM) is this design with a very large number of
parameters. Training on a great amount of text teaches it to predict the next
token. Predicting the next token is the whole interface. Answering, translating
and writing code all happen by continuing a sequence, and
[training](./model-training.md) decides which continuations are likely.

### Mixture of experts

The feed-forward networks hold a large share of a model's parameters. At the
original paper's sizes, one has about twice the parameters of the attention step
beside it[^vaswani]. Making them bigger makes every token more expensive. A
_mixture of experts_ (MoE) layer has several feed-forward networks, called
_experts_, instead of one. A small _router_ in each layer picks a few of them
for each token.

In Mixtral 8x7B, each layer has 8 experts and the router picks 2. The model
holds 47 billion parameters and uses 13 billion for each token[^mixtral]. The
same shape appears at larger sizes. DeepSeek reports 1.6 trillion parameters and
49 billion activated for DeepSeek-V4-Pro, as of April 2026[^deepseek].

The name suggests one expert for biology and one for law. The Mixtral authors
looked for that and found no obvious pattern by topic. They did see some
structure that follows the syntax of the text[^mixtral].

What MoE saves is arithmetic per token. One layer's router may pick experts 2
and 5 for “it”, and experts 1 and 5 for “was”. For “it”, the other six experts
do no work. All eight must still be in memory, on one machine or spread over
several, because the next token may need any of them. So the memory to serve a
model grows with its total parameter count[^mixtral].

## Trade-offs

### Why attention gets expensive

With the causal mask, token 1 looks at one key, token 2 at two, and token _n_ at
_n_. The total is _n_(_n_+1)/2 scores for each head in each layer. That is
500,500 scores for 1,000 tokens and 2,001,000 for 2,000 tokens. Double the
prompt and this part of the work grows about four times. A recurrent network
does a fixed amount per token, so its work grows in a straight line and would
only double. It cannot run those steps in parallel[^vaswani].

Memory grows too. Every past token keeps its keys and values while the model
writes, so this store grows in a straight line with length. Loading it from
memory at every new token, along with the model's parameters, is a main cost of
generating text[^gqa].

### Cheaper attention

| Approach                      | What changes                                    | What it saves          | What you give up                             |
| ----------------------------- | ----------------------------------------------- | ---------------------- | -------------------------------------------- |
| Full attention                | Every token sees every earlier token            | Nothing                | Cost grows fastest                           |
| Grouped-query attention       | A group of query heads shares one key and value | Stored keys and values | Heads can no longer each have their own keys |
| Sparse attention              | Each token scores only a chosen subset          | Computation            | A token outside the subset is missed         |
| Linear attention              | The past is folded into a fixed-size summary    | Computation and memory | Exact access to old tokens                   |
| State space model, like Mamba | A fixed-size state is updated token by token    | Computation and memory | The past must be compressed into that state  |

Take an invented prompt of 32,000 tokens: a contract with its notice period near
the start, and a question about that period at the end. With full or
grouped-query attention, the question's tokens can score the notice period
directly. In a layer that sees only the last 4,000 tokens, they cannot. A
summary or a state holds only what it kept of the period, so the model may
answer with the wrong number of days.

**Grouped-query attention** (GQA) sits between one key per query head and one
key for all of them. In 2023, its authors converted T5 models to GQA with some
extra training. They report quality close to full multi-head attention at much
higher speed when generating text[^gqa]. Mixtral has 32 query heads and only 8
key-value heads[^mixtral]. Each query head still scores every earlier token, so
GQA shrinks memory rather than the number of scores.

**Sparse attention** chooses which positions to score. The simplest choice is a
fixed window of recent tokens[^vaswani]. In some layers, DeepSeek-V4 compresses
groups of past keys and values and scores the groups cheaply. It then runs
attention on the best ones and on a window of recent tokens[^deepseek].

**Linear attention** replaces softmax with a simpler function. That lets the
model reorder the math and keep a running summary instead of comparing all
pairs. The work then grows in a straight line with length[^linear].

**State space models** are a relative of recurrent networks. Mamba updates its
state in a way that depends on the current token, so it can choose what to keep.
Its cost per generated token stays constant and it needs no cache of past
tokens[^mamba]. The limit is the one recurrent networks had: the past has to be
compressed into a state of fixed size[^mamba].

So the choice depends on which cost hurts. If it is the memory for keys and
values, look first at a model with GQA, because every earlier token stays within
reach. If it is the number of scores, consider one of the other three, and test
it on questions whose answer sits far back.

### Hybrids, and what is still open

A common answer is a _hybrid_, which uses the cheap kind in most layers and full
attention in a few. NVIDIA's Nemotron 3 Super mostly uses Mamba-2 layers, with a
few attention layers as global "anchors" for long-range access[^nemotron].

Whether this costs quality is contested. Moonshot AI reports that its hybrid
Kimi Linear beat a full-attention baseline with the same training recipe, at 48
billion total parameters, in 2025[^kimi].

MiniMax shows how fast the answer can move. It kept full attention for its M2
model partly because an earlier hybrid fell behind on multi-step reasoning at
larger scale[^minimax]. In June 2026 it described a sparse design, used in
MiniMax M3, and reported results on par with GQA in a 109-billion-parameter
test[^msa]. All of these are vendor results, so test a cheaper design on your
own long inputs.

## Worked example

**The situation.** A team runs Mixtral 8x7B on its own hardware to answer
questions about contracts. Today a prompt is 4,000 tokens. They want to send
32,000 tokens, which is within the model's limit[^mixtral]. Assume the model's
numbers and the stored keys and values each take 2 bytes. Those sizes and prompt
lengths are givens of the exercise. The team asks what gets more expensive.

**Step 1 — Count the attention scores.** One head in one layer needs
_n_(_n_+1)/2 scores. That is 8 million at 4,000 tokens and 512 million at 32,000
tokens. Eight times the prompt gives 64 times the scores. Across 32 layers and
32 heads, the long prompt needs about 524 billion.

```chart
type: bar
title: Attention scores for one head in one layer
subtitle: Millions of scores for a whole prompt, with a causal mask
unit: M
labels: ["4,000 tokens", "8,000 tokens", "16,000 tokens", "32,000 tokens"]
series:
  - name: Scores
    values: [8, 32, 128, 512]
source: Arithmetic, `scripts/experiments/transformers.ts`.
```

_Figure: Each doubling of the prompt multiplies the attention scores by four._

This count is not the whole run time, because the feed-forward work grows in a
straight line. So expect the long prompt to cost more than eight times as much,
and measure how much more.

**Step 2 — Size the stored keys and values.** Mixtral's heads hold 128 numbers,
and it has 8 key-value heads in each of 32 layers[^mixtral]. One token stores a
key and a value: 32 × 8 × 128 × 2 = 65,536 numbers, or 128 KiB. A 32,000-token
prompt stores about 4.2 GB.

**Step 3 — See what grouped-query attention bought.** With one key-value head
per query head, which is 32, each token would store 512 KiB. The same prompt
would take about 16.8 GB. GQA saves three quarters of that memory, and the 524
billion scores stay.

**Step 4 — Do not count MoE twice.** Each token uses 13 billion parameters, but
all 47 billion must be loaded[^mixtral]. At 2 bytes each, that is 94 GB of
memory for the model, against 26 GB that one token uses. The router saves
computation.

**Step 5 — Decide what to test.** Memory for one long request is 94 GB plus 4.2
GB, and each more concurrent long request adds up to another 4.2 GB. If that is
too much, the team can compare a hybrid model. The test set must include
questions whose answer sits far back in the contract, because that is what a
compressed past may lose.

**What this did not solve.** Sharing those stored values between requests,
batching them, and measuring speed belong to
[serving](../building-with-models/llm-inference.md). The result is that the
longer prompt costs more attention work and more stored keys and values. The
model's own memory stays the same.

## In an interview

Bring it up when a design depends on input length, latency or the memory needed
to serve a model. A short answer is:

> A transformer gives each token a query, a key and a value. Each token takes a
> weighted average of earlier values, where the weights come from query-key
> matches. Comparing every pair makes attention quadratic in the length.

Follow-ups to expect:

- **Why divide by √d?** Vectors with many numbers tend to give large dot
  products. The paper's authors suspected that these push softmax into a range
  where training barely moves the weights[^vaswani].
- **Does a long input guarantee that the model uses all of it?**
  [No](./context-windows.md#lost-in-the-middle).
- **Does GQA make attention linear?** No. It stores fewer keys and values, and
  each query head still scores every earlier token.

## Self-check

<details>
<summary>What two problems of recurrent networks did the Transformer remove?</summary>

The past no longer has to fit in one fixed-size state, and positions no longer
have to be processed one after another.

</details>

<details>
<summary>A query is [1, 1]. Two keys are [3, 0] and [1, 1]. Which gets more weight?</summary>

The first. Its dot product is 3 and the second's is 2. Softmax gives the higher
score the larger weight, and the second still gets some.

</details>

<details>
<summary>A prompt grows from 10,000 to 30,000 tokens. What happens to the attention scores and to the stored keys?</summary>

The scores grow about nine times. The stored keys and values grow three times.

</details>

## Related

- [Tokens and Tokenization](./tokens.md) — what the sequence is made of.
- [How Language Models Are Trained](./model-training.md) — where the parameters
  get their values.
- [Context Windows](./context-windows.md) — the limit on sequence length and how
  quality changes inside it.
- [Sampling and Decoding](./sampling-and-decoding.md) — how probabilities become
  a token.

## Sources

[^vaswani]:
    Ashish Vaswani et al. "Attention Is All You Need." NeurIPS, 2017.
    <https://arxiv.org/abs/1706.03762>

[^bahdanau]:
    Dzmitry Bahdanau, Kyunghyun Cho and Yoshua Bengio. "Neural Machine
    Translation by Jointly Learning to Align and Translate." ICLR, 2015.
    <https://arxiv.org/abs/1409.0473>

[^rope]:
    Jianlin Su et al. "RoFormer: Enhanced Transformer with Rotary Position
    Embedding." arXiv, 2021, revised 2023. <https://arxiv.org/abs/2104.09864>

[^mixtral]:
    Albert Jiang et al. "Mixtral of Experts." arXiv, 2024.
    <https://arxiv.org/abs/2401.04088>

[^deepseek]:
    DeepSeek-AI. "DeepSeek-V4: Towards Highly Efficient Million-Token Context
    Intelligence." arXiv, 2026. <https://arxiv.org/abs/2606.19348>

[^gqa]:
    Joshua Ainslie et al. "GQA: Training Generalized Multi-Query Transformer
    Models from Multi-Head Checkpoints." EMNLP, 2023.
    <https://arxiv.org/abs/2305.13245>

[^linear]:
    Angelos Katharopoulos et al. "Transformers are RNNs: Fast Autoregressive
    Transformers with Linear Attention." ICML, 2020.
    <https://arxiv.org/abs/2006.16236>

[^mamba]:
    Albert Gu and Tri Dao. "Mamba: Linear-Time Sequence Modeling with Selective
    State Spaces." arXiv, 2023. <https://arxiv.org/abs/2312.00752>

[^nemotron]:
    NVIDIA. "Nemotron 3 Super: Open, Efficient Mixture-of-Experts Hybrid
    Mamba-Transformer Model for Agentic Reasoning." Technical report, 2026.
    <https://research.nvidia.com/labs/nemotron/files/NVIDIA-Nemotron-3-Super-Technical-Report.pdf>

[^kimi]:
    Kimi Team. "Kimi Linear: An Expressive, Efficient Attention Architecture."
    arXiv, 2025. <https://arxiv.org/abs/2510.26692>

[^minimax]:
    MiniMax. "Why Did MiniMax M2 End Up as a Full Attention Model?" MiniMax API
    Docs. Accessed December 2026.
    <https://platform.minimax.io/docs/guides/text-m2-full-attention>

[^msa]:
    Xunhao Lai et al. "MiniMax Sparse Attention." arXiv, 2026.
    <https://arxiv.org/abs/2606.13392>

[^jain]:
    Sarthak Jain and Byron Wallace. "Attention is not Explanation." NAACL, 2019.
    <https://arxiv.org/abs/1902.10186>

[^wiegreffe]:
    Sarah Wiegreffe and Yuval Pinter. "Attention is not not Explanation."
    EMNLP, 2019. <https://arxiv.org/abs/1908.04626>
