---
title: Text Embeddings
summary:
  How a model turns a passage into one vector so that similar texts land close,
  what that vector misses, what it can leak, and how to choose a model.
type: concept
status: reviewed
tags: [llm, retrieval]
last-verified: 2026-12-30
aliases: [embedding model]
terms:
  Embedding: "#from-text-to-a-vector"
  Bi-encoder: "#from-text-to-a-vector"
  Contrastive learning: "#how-the-model-learns-distance"
  Matryoshka embedding: "#shorter-vectors"
requires:
  - ../model-foundations/transformers.md
---

# Text Embeddings

## TL;DR

- An **embedding** is a list of numbers that stands for a whole text. A
  _bi-encoder_ makes one for the query and one for each document, separately, so
  document vectors can be computed once and stored.
- **Contrastive learning** places texts. It pulls each query toward its answer
  and pushes it away from the other answers in the batch.
- Many models expect a different prompt for queries and documents. Using the
  wrong one raises no error and lowers quality.
- One vector is a lossy summary. Negation, numbers, rare names and long pages
  are known weak spots, so keep keyword search beside it.
- Choose a model on your own labelled queries, and treat stored vectors as being
  as sensitive as the text.

## Why it matters

A user asks "how do I stop the second login code?" and the right page is titled
"Turn off two-factor authentication". The two share almost no words, so keyword
search struggles.

A model that reads the query and the page together can judge the match, but it
must run once for every pair. The authors of Sentence-BERT estimated that
finding the most similar pair among 10,000 sentences that way takes about 65
hours. Computing one vector per sentence and comparing vectors takes about 5
seconds, on their 2019 hardware and model[^sbert]. The first way runs the model
for each of about 50 million pairs, and the second for each of 10,000 sentences.

That speed has a price. Everything the system knows about a page, for every
future question, has to fit in one list of numbers chosen before the question
arrives.

## How it works

### From text to a vector

An _embedding_ is a vector, meaning a list of numbers, that stands for a piece
of text. An _embedding model_ produces it. The numbers have no meaning one by
one. What matters is which vectors lie near which.

Most embedding models are [transformers](../model-foundations/transformers.md).
The transformer reads the
[tokens](../model-foundations/tokens.md#what-a-token-is) and returns one vector
per token. Turning those into a single vector is called _pooling_. Two common
choices are[^sbert]:

- **Mean pooling** averages all the token vectors, number by number.
- **CLS pooling** takes the vector of one extra token, added at the front, that
  training teaches to summarize the text.

For example, token vectors `[1, 0]`, `[0, 1]` and `[2, 2]` average to `[1, 1]`.
Sentence-BERT made mean pooling its default, though CLS pooling came close when
the model was trained for the task[^sbert]. Use what the model was trained with,
which its library or API normally does for you.

A **bi-encoder** encodes each query and each document alone. It then compares
the two vectors with a cheap operation such as the _dot product_, which
multiplies number by number and adds. Since a document vector does not depend on
the query, you compute it once, at write time[^dpr].

```mermaid
flowchart TD
    accTitle: How a bi-encoder turns text into vectors
    accDescr: A passage is split into tokens, a transformer returns one vector per token, and pooling turns them into one vector that is stored. A query goes through the same steps at request time, and a dot product compares the two vectors.
    P["Passage"] --> T["Tokens"]
    T --> M["Transformer<br/>one vector<br/>per token"]
    M --> O["Pooling"]
    O --> V["Passage vector<br/>stored once"]
    Q["Query"] -->|"same steps"| U["Query vector"]
    V --> D["Dot product<br/>score"]
    U --> D
```

_Figure: The passage is turned into a vector once, before any query exists._

Finding the nearest ones among millions is the job of
[vector search](../../system-design/data-and-storage/vector-search.md#embeddings-and-distance),
which also covers distance measures and indexes. A _cross-encoder_ reads the
pair together instead, which is slower and is used to
[re-order a short list](./reranking.md#cross-encoders).

### How the model learns distance

Nothing in a new network puts related texts close. _Contrastive learning_ does
it with examples of pairs that belong together, such as a question and a passage
that answers it. The Dense Passage Retriever (DPR) is a well documented
case[^dpr].

Training takes a _batch_, a handful of pairs processed together. For each
question, its own passage is the _positive_. The other passages in the batch
serve as _negatives_, which costs nothing extra to encode. Training then:

1. Scores every question against every passage with a dot product.
2. Applies _softmax_ to each row, which turns scores into probabilities that add
   up to 1.
3. Computes the _loss_, a number that says how wrong it was: the negative
   logarithm of the probability given to the correct passage. It is 0 when that
   probability is 1 and grows as it falls.
4. Adjusts its _parameters_, the numbers inside the network, a little in the
   direction that lowers the loss.

Here is a batch of three, with two-number toy vectors. The third passage, about
deleting an account, starts exactly where the password passage is.

| Question       | Vector   | Scores against passages 1, 2, 3 | Probability of the right one | Loss |
| -------------- | -------- | ------------------------------- | ---------------------------- | ---- |
| Reset password | `[2, 0]` | **2**, 0, 2                     | 0.47                         | 0.76 |
| Export invoice | `[0, 2]` | 0, **2**, 0                     | 0.79                         | 0.24 |
| Delete account | `[1, 1]` | 1, 1, **1**                     | 0.33                         | 1.10 |

Follow the first row. Softmax raises _e_ to the power of each score, so 2, 0, 2
become 7.39, 1 and 7.39. The right passage gets 7.39 of the total 15.78, or
0.47. The passage about deleting an account gets exactly as much, so for this
question the model is guessing between two pages.

The mean loss is 0.70. One adjustment step, simulated by moving the vectors
themselves[^script], changes the first row's scores from 2, 0, 2 to 2.52, −0.33,
1.84. The right passage now gets 0.64 instead of 0.47, and the mean loss falls
to 0.55. Real training repeats this over many batches, and the network learns a
rule that also places texts it never saw.

The negatives decide what the model can tell apart. A random passage is easy to
reject. A _hard negative_ looks right and is wrong, like passage 3. In DPR, more
in-batch negatives improved accuracy, and adding one hard negative per question,
found by keyword search, improved it again[^dpr].

So "close" means "close in the sense the training pairs showed". A model trained
on questions and answers may treat two questions on one topic differently from a
model trained on paraphrases.

### Queries and documents

A question and its answer are different kinds of text. "What does E-4012 mean?"
is short and asks. The answer is long and states. Many models are therefore told
which one they are reading. DPR used two separate encoders for this[^dpr]. A
common design now is one encoder with a different piece of text, or a setting,
for each side.

| Model, as of December 2026           | Query side                        | Document side                |
| ------------------------------------ | --------------------------------- | ---------------------------- |
| E5, open weights[^e5]                | Text starts with `query: `        | Text starts with `passage: ` |
| Google `gemini-embedding-2`[^google] | `task: search result \| query: …` | `title: … \| text: …`        |

E5's authors say the prefixes are how the model was trained, and leaving them
out degrades results[^e5]. So copy the exact strings from the model's
documentation. A wrong prefix still returns a vector, which means only an
[evaluation](../evaluation-and-safety/llm-evaluation.md) will notice. Changing
the document prefix later changes every stored vector, so it is a
[re-embedding migration](../../system-design/data-and-storage/vector-search.md#when-the-model-changes).

### Dimensions and input limits

The count of numbers in a vector is its _dimension_. More dimensions give the
model more room to keep details apart. They also cost more
[memory and more work per comparison](../../system-design/data-and-storage/vector-search.md#exact-search-and-its-cost).

Every model also has an input limit, counted in tokens.

| Model, as of December 2026               | Default dimensions | Input limit, tokens |
| ---------------------------------------- | ------------------ | ------------------- |
| OpenAI `text-embedding-3-small`[^openai] | 1,536              | 8,192               |
| OpenAI `text-embedding-3-large`[^openai] | 3,072              | 8,192               |
| Google `gemini-embedding-2`[^google]     | 3,072              | 8,192               |
| E5 `e5-base-v2`[^e5]                     | 768                | 512                 |

Text past the limit may be dropped without an error. Google documents that
`gemini-embedding-2` silently truncates[^google], and E5's card says longer text
is cut to 512 tokens[^e5]. Count tokens before you send.

A long page within the limit still becomes one vector. How to split documents is
the subject of [chunking](./document-chunking.md).

### Shorter vectors

You may want a smaller vector than the model returns. Cutting an ordinary
embedding in half gives no promise about what survives. A **Matryoshka
embedding** is trained so that its first numbers already work as an embedding,
like the smaller dolls inside a Russian doll. Training computes the loss on the
full vector and also on several shorter prefixes, then adds them up[^mrl].

The paper reports that, for ImageNet image classification, the same accuracy was
reached with vectors up to 14 times smaller on average. That result used longer
prefixes only for the images that a short one was unsure about[^mrl]. It is also
an image task, so measure your own text. OpenAI and Google both say their
current embedding models use this technique and accept a smaller output
size[^openai][^google]. OpenAI reports that its large model cut to 256 numbers
still beats its older full-length `ada-002` on the MTEB benchmark[^openai].

If you cut a vector yourself, scale it back to length 1 before comparing with a
dot product. The vector `[0.6, 0, 0.8, 0]` has length 1, but its first two
numbers alone have length 0.6. Its scores shrink with it, so the text can rank
lower only because more of it was cut off. OpenAI says this step is needed, and
Google says it for `gemini-embedding-001`. With `gemini-embedding-2`, asking the
API for a smaller size returns a vector that is already
scaled[^openai][^google]. A short prefix can also pick a shortlist that the full
vector then
[rescores](../../system-design/data-and-storage/vector-search.md#quantization).

### What a vector misses

```figure
name: embedding-neighbors
alt:
  A flat toy map of ten numbered texts. Picking one of three queries draws lines
  to the three nearest texts and lists all ten by distance, marking the one that
  answers and a nearer one that misleads.
guide:
  - "**The buttons** pick a query. The **diamond** is where the query lands."
  - "**Lines** join the query to its three nearest texts."
  - "**The square outline** marks the text that answers. **The cross** marks a
    near neighbor that does not."
  - "**The list** orders all texts by distance. Each row shows the text's
    number, its distance and the text."
  - "The points are placed by hand on a flat plane to show the pattern. A real
    model uses hundreds or thousands of dimensions."
  - "Try **Mixed page**. Watch the page that holds the answer sit between its
    topics, farther than a page that answers nothing."
```

_Figure: Toy example. Nearest means most alike to the model, which is different
from answering the question._

Somebody asks how to turn two-factor login off. The page "Turn on two-factor
login" lies at distance 4 and "Turn off two-factor login" at 10, so the user
gets the opposite instructions first. In the mixed page, the answer sits in a
newsletter about three subjects. Its vector lands between them, at distance 26,
while the page with the support hours is at 9.

Studies show each of these with real models. Each result holds for the models
and year tested.

| Weak spot                 | Evidence                                                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Negation                  | NevIR gives two passages that differ by a negation, and a query for each. A model must get both right, so guessing scores 25%. No bi-encoder tested in 2023 passed 12%[^nevir]                                           |
| Numbers                   | On 1,000 synthetic finance items, 13 models averaged 54% at picking the passage with the right number. A coin gives 50% (2025)[^numeracy]                                                                                |
| Rare names                | DPR, trained on Natural Questions, beat BM25 keyword search there (80% to 64%, answer in the top 20). On simple questions about named people and places it lost (50% to 72%), mainly for uncommon names (2021)[^entity]  |
| Length, position, wording | Retrievers favored shorter documents, facts near the start, repeated names and literal word matches. A passage built to exploit these, without the answer, beat the answering one over 90% of the time (2025)[^collapse] |

A score below guessing looks impossible, but the pairs explain it. A model that
ignores the negation prefers the same passage for both queries. It gets one
right and one wrong, so it fails the pair every time.

Exact codes, such as part and error numbers, are likely weak for the same
reason. That is inference from these results, so check it on your own codes. The
usual fix is
[hybrid search](../../system-design/data-and-storage/vector-search.md#hybrid-search),
which runs keyword search beside vector search.

### The limit of one vector

Some of these may improve with better training. One limit does not go away that
way. Weller and colleagues showed a theoretical result in 2025. For a fixed
dimension and a large enough collection, some groups of documents can never be
the top results together, for any query vector[^limit]. So some correct answers
cannot be expressed as a place in the space.

A tiny case shows how. Give three documents the one-number vectors 1, 2 and 3. A
positive query ranks them 3, 2, 1, and a negative query ranks them 1, 2, 3. No
query scores documents 1 and 3 both above document 2, so they are never the top
two together. A second number would solve this case, but the problem comes back
in a large enough collection.

The proof takes vectors of length 1, and assumes that the right documents must
beat the rest by at least some score gap. Real systems need a gap, because their
numbers are rounded and noisy. Without any gap, about two dimensions for each
right document of a query would be enough, however large the collection. That
needs unlimited precision[^limit].

The same authors built a test called LIMIT from very plain text, such as "Jon
likes apples", with queries such as "who likes apples?". Each query has two
right documents. On 50,000 documents, the single-vector models they tested
stayed under 20% recall at 100. So most right documents were missing from the
first 100 results. A 46-document version still was not solved within the top
20[^limit]. Keyword search scored near perfect, because the words match exactly.
When the authors swapped in synonyms, keyword search lost more than the vector
models did[^limit].

Read the claim carefully, because the models did worse than the proof alone
predicts. When the authors adjusted the vectors directly, with no model, 12
numbers were enough for the 46-document version. They read the models' failure
as a sign of other weaknesses too[^limit].

The proof covers one vector per document and exact results. It does not cover
models with many vectors per document, or systems allowed some mistakes[^limit].
The test is also built to demand many combinations, which your queries may not.
A model that keeps [a vector per token](./reranking.md#late-interaction) did far
better on LIMIT, though it was still far from solving it. Keyword search is
another way around the problem, within the limits shown by the synonym
test[^limit].

### Other uses

Once texts are vectors, other jobs become geometry[^openai].

- **Classification.** Give a text the label of its nearest labelled examples, or
  train a small classifier on the vectors.
- **Clustering.** Group nearby vectors to find themes in support tickets.
- **Deduplication.** Flag pairs closer than a threshold as likely duplicates.
  Pick the threshold on labelled pairs, because scores from different models are
  on different scales. A pair that differs by one "not" may pass, so review
  before deleting.
- **[Recommendation](../machine-learning-systems/recommender-systems.md).**
  Suggest items near what a user just read.

### What a stored vector gives away

A vector looks like noise, so teams are tempted to treat it as anonymous. Morris
and colleagues trained a model to run an embedding backwards. It generates text,
embeds it, compares with the target vector and corrects, several times over. It
recovered 92% of 32-token inputs exactly. From embedded clinical notes with
inserted fake names, it recovered 89% of full names[^morris].

That attack needs the vectors and the ability to send text to the same embedding
model. Longer texts were harder to recover exactly, though many words still came
back[^morris]. Adding a little random noise to each vector cut reconstruction
sharply while barely hurting retrieval. The authors warn that this may stop only
a simple attacker[^morris].

A 2025 attack asked for less. With about 1,000 leaked pairs of text and vector,
it mapped the victim's vectors into the attacker's own model and recovered parts
of other texts. It did not need that model during training, and the defenses
tested did not protect without also hurting usefulness[^algen].

So handle a vector store like the documents it came from. Give it the same
access rules, encryption and retention. Delete the vectors when you delete the
text.

## Trade-offs

| Choice                | You get                                | You give up                                                 |
| --------------------- | -------------------------------------- | ----------------------------------------------------------- |
| One vector per text   | Precomputed, fast, small               | Detail, and some combinations are unreachable               |
| More dimensions       | More room for distinctions             | Memory and compare time                                     |
| Matryoshka shortening | Smaller vectors from one model         | Some quality, by an amount you must measure                 |
| Long inputs           | Fewer vectors to store                 | One vector for many topics                                  |
| Hosted model          | No serving to run                      | Text leaves your system, and a retired model means re-embed |
| Open-weight model     | Runs where your data is, fixed version | You serve it and scale it                                   |

### Choosing a model

Start with a
[public benchmark](../evaluation-and-safety/llm-evaluation.md#public-benchmarks)
to make a shortlist. _MTEB_ and its multilingual successor _MMTEB_ score models
on tasks such as retrieval, classification and clustering. MMTEB covers over 500
tasks in more than 250 languages[^mmteb]. Read the column for your task and
language, since an average hides both.

A benchmark has a weakness. Public test sets can end up in a model's training
data, which is called _contamination_, and the score then measures memory.
MMTEB's English benchmark leaves out datasets often used for fine-tuning for
this reason[^mmteb]. RTEB, a retrieval benchmark from 2025, keeps some datasets
private so that models cannot train on them. Its authors report that some models
score notably lower on those[^rteb].

So the decision needs your own test:

1. Collect real queries, or write them as users would, including codes, names,
   negations and each language you serve.
2. Mark which documents answer each query.
3. For each candidate model, with its correct prefixes, measure how often an
   answering document is in the top _k_.
4. Run keyword search on the same queries as a baseline.
5. Report results per query type, and compare cost, input limit and dimension.

This measures whether the _right_ document is near.
[Recall of an index](../../system-design/data-and-storage/vector-search.md#recall-against-latency)
measures something else, whether the approximate search returns the true
neighbors. You need both.

## Worked example

**The situation.** A help center has 2,000,000 passages. The longest are about
1,500 tokens. Model A returns 3,072 numbers, accepts 8,192 tokens and can be
shortened. Model B returns 768 numbers and accepts 512 tokens. The team has 100
labelled queries, 20 of them about error codes. Every figure here is a given of
the exercise.

**Step 1 — Check the limit.** Model B would cut a 1,500-token passage to 512, so
two thirds of it could never be found. Model B needs smaller chunks first, which
means more vectors.

**Step 2 — Price the vectors.** At 4 bytes per number, Model A at full size is
2,000,000 × 3,072 × 4 bytes = 24.6 GB. Shortened to 768 numbers, it is 6.1 GB.

**Step 3 — Test.** The team counts the queries with a right passage in the
top 10.

| Setup          | All 100 queries | The 20 code queries |
| -------------- | --------------- | ------------------- |
| Model A, 3,072 | 88              | 11                  |
| Model A, 768   | 86              | 11                  |
| Keyword search | 71              | 19                  |

**Step 4 — Read the numbers.** The gap between full and short is 2 queries out
of 100. That is too few to separate from chance, so list the queries that differ
and read them. The code queries are clear: vector search misses 9 of 20 and
keywords miss 1.

**Step 5 — Decide.** Use Model A at 768, which saves 18.4 GB, and add keyword
search. Run the same 100 queries on the combination before shipping it. Store
the model name, dimension and prefix with every vector.

**What this did not solve.** 100 queries cannot show small differences, and they
age as users change. Where to cut passages is a separate test.

## In an interview

Bring it up when a design needs to find things by meaning. A short answer is:

> A bi-encoder turns each text into one vector, trained contrastively so that
> matching pairs are close. Documents are embedded once and queries at request
> time. I would check the model on our own queries, and keep keyword search for
> exact terms.

Follow-ups to expect:

- **Why not a cross-encoder for everything?** It runs once per pair, so it
  cannot be precomputed. Use it on a short list.
- **Can you change the model later?** Only by re-embedding everything, so keep
  the source text.

## Self-check

<details>
<summary>Why can a bi-encoder index millions of documents while a cross-encoder cannot?</summary>

A bi-encoder's document vector does not depend on the query, so it is computed
once. A cross-encoder reads query and document together, so nothing can be
computed ahead.

</details>

<details>
<summary>Search quality dropped after a refactor. Vectors are still returned and no error appears. What do you check first?</summary>

The query prefix or task setting, then the model version and dimension on both
sides, then silent truncation. None of these has to raise an error.

</details>

<details>
<summary>What does the LIMIT result claim, and what does it not claim?</summary>

For a fixed dimension and a large enough collection, some groups of documents
can never be the top results together for any single query vector. The proof
assumes they must win by some score gap. It does not say that every workload
hits this, and it does not cover multi-vector models.

</details>

## Related

- [Vector Search](../../system-design/data-and-storage/vector-search.md) — how
  stored vectors are indexed and searched.
- [Retrieval-Augmented Generation](./retrieval-augmented-generation.md) — the
  main user of these vectors.
- [Document Parsing and Chunking](./document-chunking.md) — decides what each
  vector stands for.
- [Reranking](./reranking.md) — reads query and document together to fix the
  order.

## Sources

[^sbert]:
    Nils Reimers and Iryna Gurevych. "Sentence-BERT: Sentence Embeddings using
    Siamese BERT-Networks." EMNLP, 2019. <https://arxiv.org/abs/1908.10084>

[^dpr]:
    Vladimir Karpukhin et al. "Dense Passage Retrieval for Open-Domain Question
    Answering." EMNLP, 2020. <https://arxiv.org/abs/2004.04906>

[^script]: Grimoire. The tiny batch, `scripts/experiments/text-embeddings.ts`.

[^mrl]:
    Aditya Kusupati et al. "Matryoshka Representation Learning." NeurIPS, 2022.
    <https://arxiv.org/abs/2205.13147>

[^e5]:
    Liang Wang et al. "intfloat/e5-base-v2" model card. Hugging Face. Accessed
    December 2026. <https://huggingface.co/intfloat/e5-base-v2>

[^google]:
    Google. "Embeddings." Gemini API documentation. Accessed December 2026.
    <https://aistudio.google.com/docs/embeddings>

[^openai]:
    OpenAI. "Vector embeddings." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/embeddings>

[^nevir]:
    Orion Weller, Dawn Lawrie and Benjamin Van Durme. "NevIR: Negation in Neural
    Information Retrieval." EACL, 2024. <https://arxiv.org/abs/2305.07614>

[^numeracy]:
    Ningyuan Deng et al. "Revealing the Numeracy Gap: An Empirical Investigation
    of Text Embedding Models." arXiv, 2025. <https://arxiv.org/abs/2509.05691>

[^entity]:
    Christopher Sciavolino et al. "Simple Entity-Centric Questions Challenge
    Dense Retrievers." EMNLP, 2021. <https://arxiv.org/abs/2109.08535>

[^collapse]:
    Mohsen Fayyaz et al. "Collapse of Dense Retrievers: Short, Early, and
    Literal Biases Outranking Factual Evidence." ACL, 2025.
    <https://arxiv.org/abs/2503.05037>

[^limit]:
    Orion Weller et al. "On the Theoretical Limitations of Embedding-Based
    Retrieval." ICLR, 2026. <https://arxiv.org/abs/2508.21038>

[^mmteb]:
    Kenneth Enevoldsen et al. "MMTEB: Massive Multilingual Text Embedding
    Benchmark." ICLR, 2025. <https://arxiv.org/abs/2502.13595>

[^rteb]:
    Frank Liu et al. "Introducing RTEB: A New Standard for Retrieval
    Evaluation." Hugging Face blog, 2025. <https://huggingface.co/blog/rteb>

[^morris]:
    John X. Morris et al. "Text Embeddings Reveal (Almost) As Much As Text."
    EMNLP, 2023. <https://arxiv.org/abs/2310.06816>

[^algen]:
    Yiyi Chen, Qiongkai Xu and Johannes Bjerva. "ALGEN: Few-shot Inversion
    Attacks on Textual Embeddings using Alignment and Generation." ACL, 2025.
    <https://arxiv.org/abs/2502.11308>
