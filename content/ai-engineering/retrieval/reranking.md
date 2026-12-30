---
title: Reranking
summary:
  A second, slower model reorders what a fast search found, so the right passage
  reaches the language model. It cannot recover what the search missed.
type: concept
status: reviewed
tags: [retrieval, llm]
last-verified: 2026-12-30
aliases: [reranker, two-stage retrieval]
terms:
  Cross-encoder: "#cross-encoders"
  Late interaction: "#late-interaction"
requires:
  - ./retrieval-augmented-generation.md
---

# Reranking

## TL;DR

- A first search is built to scan everything fast, so it judges each document
  roughly. A _reranker_ reads a short list again, more carefully.
- A **cross-encoder** reads the query and one document together. That is
  accurate and costs one model run per pair, so it cannot search a whole
  collection.
- **Late interaction** stores one vector per token in advance and compares them
  at query time. It is cheaper than a cross-encoder, and it needs much more
  storage unless the vectors are compressed.
- _Fetch_ enough candidates to contain the right one, then _keep_ only what the
  model needs. More candidates cost more and can even push the right one out.
- Measure with your own judged queries, because a reranker can make results
  worse on tasks unlike its training data.

## Why it matters

A search system hands a few passages to a user, or to a language model in
[Retrieval-Augmented Generation](./retrieval-augmented-generation.md). If the
passage with the answer sits at position 40 and you pass on five, the model
never sees it.

Fast searches often find such a passage and then place it badly. BM25 is the
classic
[keyword scoring formula](../../system-design/core-technologies/elasticsearch.md#the-inverted-index-and-relevance).
On MS MARCO, a public test set of web passages, BM25 had the right passage among
its first 1,000 results 81% of the time. It seldom ranked that passage first. A
neural model that reordered those same 1,000 roughly doubled the ranking
score[^colbert]. The candidates were the same, and only the order changed.

The cause is that the first search must be cheap for millions of documents.
Keyword search counts words. Vector search compresses each document into one
[embedding](./text-embeddings.md#from-text-to-a-vector), a list of numbers,
before any query exists. That one vector has to serve every future question, so
detail that matters for one question may be lost[^colbertv2].

## How it works

The fix is _two-stage retrieval_. The first stage takes the _top N_ candidates
from the whole collection. The second stage, the _reranker_, scores only those N
and keeps the best _K_.

```mermaid
flowchart TD
    accTitle: Two-stage retrieval
    accDescr: A query goes to a fast search over all documents, which returns N candidates, and a reranker scores them and passes the best K to the language model.
    Q["Query"] --> S["Fast search<br/>over all documents"]
    S -->|"top N"| R["Reranker<br/>scores N candidates"]
    R -->|"top K"| M["Language model"]
```

_Figure: The slow model only ever sees what the fast search returned._

The first stage can be keyword search, a
[vector index](../../system-design/data-and-storage/vector-search.md), or both.
Merging two result lists is
[hybrid search](../../system-design/data-and-storage/vector-search.md#hybrid-search),
and its usual merge rule uses only ranks. A reranker reads the text itself.

```figure
name: rerank-depth
alt:
  Forty toy passages in first-search order. The reader sets how many are fetched
  and how many are kept, and sees whether the right passage reaches the model.
guide:
  - "**The large grid** is the first search's order. A dashed cell was not
    fetched, a solid cell was fetched, and a thick outline means kept."
  - "**R** marks the passage that answers the question. **+** marks a fetched
    passage that the reranker scores above it."
  - "**The lower row** is what the model receives, first position first."
  - "The data and the reranker's scores are made up to show three outcomes. No
    real model produced them."
  - "Raise **fetch** to 17 on the first case. Then choose **traps far down** and
    raise fetch to 40, watching the right passage drop out."
```

_Figure: Fetching more helps until it lets in passages that outscore the right
one._

The figure opens with 10 fetched and 3 kept, and the right passage waits at
rank 17. The reranker never sees it. At a fetch of 17 it arrives, and it moves
up to position 2. In the case with traps, the right passage starts at rank 6 and
is kept. Fetch 31, and the third passage that outscores it comes in. That pushes
it to position 4, one place too low.

### Cross-encoders

Vector search uses a _bi-encoder_. A model turns the query into a vector, and
each document was turned into one earlier. The score is a quick comparison of
the two vectors, so the model never reads the two texts together.

A _cross-encoder_ does. The query and one document go into a single
[transformer](../model-foundations/transformers.md) as one input, and it outputs
a relevance score. In 2019, Nogueira and Cho did this with BERT, a transformer
trained on general text and then further trained on labeled query-passage pairs.
On MS MARCO the larger BERT model raised MRR@10, a ranking score defined below,
from 16.7 for BM25 to 36.5[^nogueira].

It can judge better because of
[self-attention](../model-foundations/transformers.md#self-attention), where
each [token](../model-foundations/tokens.md#what-a-token-is), a word or a piece
of one, draws information from the others. Every query token can look at every
document token. That gives the model a chance to notice that "without a
password" in the query clashes with "password required" in the text.

The price is that nothing can be prepared in advance. The score depends on both
texts, so each new query means one model run per document.

The arithmetic shows why this cannot be a search. In a 2020 measurement,
BERT-base needed 10.7 seconds to score 1,000 pairs on one Tesla V100 graphics
processor (GPU)[^colbert]. That is about 10.7 ms per pair. MS MARCO has 8.8
million passages, so one query over all of them would take about 26 GPU-hours.
Newer hardware and smaller models shrink the number, but the work still grows
with every document.

### Late interaction

_Late interaction_ sits between the two. ColBERT, from 2020, runs the query and
the document through the model separately, like a bi-encoder. It keeps one
vector for **every token** instead of one per text[^colbert].

At query time, each query vector finds its most similar document vector. The
score is the sum of those best matches, called _MaxSim_[^colbert]. Suppose a
query has two tokens. The first one's similarities to three document tokens are
0.9, 0.2 and 0.1, and the second's are 0.3, 0.4 and 0.8. The score is 0.9 +
0.8 = 1.7. These numbers are invented.

The document vectors are computed once and stored, so a query costs one model
run and some cheap comparisons. On the same 1,000 candidates, ColBERT took 61 ms
where BERT-base took 10.7 seconds. Its MRR@10 was 34.9, against 36.0 for a
BERT-base trained the same way[^colbert]. The same vectors can also go into a
vector index and serve as the first stage.

The cost moves to storage, because each passage now has many vectors. The 2020
index for MS MARCO took 154 GiB. ColBERTv2 stores each vector as the ID of a
nearby reference vector plus a correction of one or two bits per number. That
brought the index to 16 or 25 GiB. For comparison, one uncompressed 768-number
vector per passage takes about 25 GiB[^colbertv2]. Single vectors can be
compressed too, so compare both designs in the form you would run.

To tell the three designs apart, ask where the query and the document meet. In a
bi-encoder, two finished vectors meet. In late interaction, two sets of token
vectors do. In a cross-encoder the texts themselves meet, inside the model.

### Reranking with a language model

A _large language model_ (LLM) can rank without special training, if you ask it
in a prompt. There are three common ways[^prp].

| Method    | What one call asks              | Calls for 100 candidates    | Weakness                                  |
| --------- | ------------------------------- | --------------------------- | ----------------------------------------- |
| Pointwise | "How relevant is this one?"     | 100                         | Scores must be comparable across calls    |
| Pairwise  | "Which of these two is better?" | 9,900 for all ordered pairs | Cost grows with the square of the count   |
| Listwise  | "Put this list in order"        | 9 overlapping windows of 20 | The order of the input changes the answer |

Listwise ranking uses windows because a long list may not fit in one prompt.
RankGPT ranks 20 at a time, starts at the bottom and slides up by 10, so strong
passages can climb[^rankgpt]. A strong passage at position 95 is in the first
window, 81 to 100. If it ends in that window's top half, it is also in the next
one, 71 to 90, and so on to the top. Only ten passages can climb this way from
each window, so an eleventh strong one stays behind. Pairwise ranking can also
use sorting methods that skip most pairs[^setwise].

The main bias is position. In 2023, RankGPT with GPT-3.5 scored 65.8 in nDCG@10
when the input arrived in BM25's order. This graded measure is explained below,
and papers often show it out of 100. The same model scored 25.2 when the input
was shuffled[^rankgpt]. A second study used the same test queries and compared
all pairs, each in both orders, with the open model Flan-UL2. It scored 72.4
whether the input order was BM25's or its reverse[^prp]. A pointwise scorer sees
one document at a time, so input order cannot affect it. Models newer than these
may be less sensitive, so shuffle your own input and compare.

LLM reranking can be slow. A 2024 study reranked 100 passages with the open
model Flan-T5-large on one GPU. Pointwise scoring took 0.6 seconds per query,
and a sorted form of pairwise took 16. Listwise that writes out the order took
54, in a setup unlike the table above. Reading the order from the model's
probabilities instead took 10. This small model reads a short input, so the
study used windows of 4 passages, repeated 5 times, for 245 calls[^setwise].
RankGPT's authors also trained a small model to imitate a large one, to avoid
the cost[^rankgpt].

### Measuring a ranking

You need
[queries where a person marked](../evaluation-and-safety/llm-evaluation.md#the-dataset)
which documents are relevant. Then compare the order before and after.

_Mean reciprocal rank_ (MRR) looks only at the first relevant result. A first
hit at position 3 scores 1/3, and MRR is the average over all queries[^elastic].
MRR@10 counts only the top 10.

_Normalized discounted cumulative gain_ (nDCG) uses grades, such as 0 to 3, and
every position. Each grade is divided by log₂(position + 1), so lower places
count less. The sum is then divided by the sum for the perfect order, which
gives a number from 0 to 1[^ndcg]. Many papers, and the chart further down,
multiply it by 100.

Take five results, shown as grades in ranked order. Assume no other document is
relevant.

| Order           | Grades        | Reciprocal rank | Discounted sum | nDCG |
| --------------- | ------------- | --------------- | -------------- | ---- |
| First search    | 0, 1, 0, 3, 2 | 0.5             | 2.70           | 0.57 |
| After reranking | 3, 1, 0, 2, 0 | 1.0             | 4.49           | 0.94 |
| Perfect order   | 3, 2, 1, 0, 0 | 1.0             | 4.76           | 1.00 |

In the first search, the grade 3 passage at position 4 counts for 3 / log₂5 =
1.29. At position 1 it counts for the full 3, which is most of the gain.

Reciprocal rank is already perfect after reranking, while nDCG still shows that
the grade 2 passage sits too low. So use MRR when one good result is enough, and
nDCG when several matter. Tools can turn grades into gains differently, so
compare numbers from one tool only.

When a model will read all K passages, also track how often the right passage is
among them. That is _hit rate at K_, and it decides whether an answer is
possible at all.

## Trade-offs

### Limits of hosted rerankers

Hosted reranking is one API call with a query and a list. The limits below are
as of December 2026.

| Provider, models                      | Documents per request | Long documents                                                  |
| ------------------------------------- | --------------------- | --------------------------------------------------------------- |
| Cohere, `rerank-v5.0-pro` and `-fast` | 10,000[^cohere]       | Cut at `max_tokens_per_doc`, default 4,096[^cohere]             |
| Voyage AI, `rerank-3`                 | 1,000[^voyage]        | Query plus one document: 32,000 tokens, cut by default[^voyage] |

Voyage also caps the total tokens in one request at 600,000[^voyage]. Text that
is cut is never scored, which is one more reason to
[chunk documents](./document-chunking.md) before indexing.

Do not assume that a score means the same thing for two queries. Cohere's guide
calls its scores dependent on the query[^cohere]. In October 2026, Cohere also
announced that its Rerank 5 scores are calibrated, so one cut-off works across
queries[^cohere5]. Treat that as the vendor's claim and check it: score
borderline examples from your own domain before you set a cut-off[^cohere].

### How many to fetch and keep

**N** limits what can be found. If the right passage is not in the candidates,
no reranker can bring it back. So measure how often the first stage contains it
at N = 20, 50 and 100, and improve the first stage if that stays low.

**K** limits what the model reads. More passages cost
[tokens](../model-foundations/tokens.md), and a model may use a passage in the
[middle of a long input](../model-foundations/context-windows.md#lost-in-the-middle)
poorly. Start small, and raise K only while answers improve.

Gains from a larger N flatten and can reverse. A 2024 study of open test sets
found that the gain depended on the data. On data like the rerankers' training
data, there was no general trend past 50 candidates, although the weakest first
search gained the most. On other data, going to 100 or 200 usually helped a
little, but one task got much worse[^dejean].

### Delay and cost

Reranking runs after the first search and before the answer, so its time adds to
every request. It grows with N and with document length. Scoring can be batched
on a GPU, but measure the
[slow percentiles](../../system-design/reliability/tail-latency.md#percentiles-not-averages)
under real load.

Voyage bills a reranking request by tokens: query tokens times the number of
documents, plus all document tokens. Its `rerank-3` costs $0.05 per million
tokens as of December 2026[^voyageprice]. The query is therefore counted once
per candidate, and doubling N about doubles the bill.

## Failure modes

A slow reranker shows up on a latency chart. Nothing reports the two failures
below, where you pay for the extra step and can get a worse order than you had.

### More candidates, worse results

_Drowning in Documents_, a 2024 study by Databricks researchers, reranked up to
5,000 candidates with cross-encoders and hosted rerankers. Reranking usually
helped at some N. Yet in about half of the experiments, the largest N scored
worse on Recall@10 than the first search alone[^drowning]. Recall@10 is the
share of relevant documents that reach the top 10.

The authors found _phantom hits_, which are unrelated documents that a reranker
scores highly. For a claim about sick children in Gabon, one reranker placed a
text about a dishwasher near the top. Their guess is that rerankers train on too
few irrelevant examples. A listwise LLM, tested up to 1,000 candidates, did not
decline as N grew[^drowning]. The rerankers tested date from 2024.

This is not a flat contradiction of the smaller gains above, because this study
went far deeper than 200 and chose harder tasks. Neither one gives a safe N for
your data.

### Tasks unlike the training data

BRIGHT is a test set where finding the right document takes reasoning, such as
using a code error message to find the right documentation. A small
cross-encoder trained on MS MARCO made results worse there, and worse again with
more candidates. A GPT-4 reranker helped[^bright].

```chart
type: bar
title: A reranker can hurt
subtitle: Average nDCG@10 on BRIGHT, 2024, for two first-stage searches
labels:
  [
    "No reranker",
    "Cross-encoder, top 10",
    "Cross-encoder, top 100",
    "GPT-4, top 10",
    "GPT-4, top 100",
  ]
series:
  - name: After BM25
    values: [14.3, 13.1, 8.3, 17.4, 17.0]
  - name: After a Google embedding model
    values: [19.5, 16.0, 9.4, 21.5, 22.6]
source: Su et al., BRIGHT, Table 3.
```

_Figure: The small cross-encoder loses to no reranker at both depths._

The order from the Google model scores 19.5 by itself. Give the small
cross-encoder 100 candidates, and the score falls to 9.4, less than half. GPT-4
raises it to 22.6 with the same 100, so depth alone is not the fault.

Other cases where reranking adds little:

- The right passages are already in the top K, so a new order barely changes
  what the model reads.
- The collection is small enough to send whole.
- The first stage misses the answer. Fix [chunking](./document-chunking.md), the
  [query](./retrieval-augmented-generation.md#rewriting-the-query) or the
  search.
- The order depends on something the text does not say, such as the newest
  version or the user's permissions. Filter or sort on those fields instead.

## Worked example

**The situation.** A support assistant searches 400-token chunks of product
manuals and sends five to a language model. Users report answers that miss
documented facts. The team handles 100,000 questions a day with 20-token
queries. Reranking may add at most 300 ms. All figures here are givens of the
exercise.

**Step 1 — Build a judged set.** The team takes 200 real questions and marks the
chunk that answers each. Today that chunk is in the top five for 62% of them.

**Step 2 — See what a reranker could reach.** The first search has the right
chunk in its top 20 for 80% of questions, top 50 for 90% and top 200 for 93%. So
reranking can help, because 62% is far below these ceilings.

**Step 3 — Rerank and measure.** They run a cross-encoder at three depths.

| N   | Ceiling | Right chunk in top 5 | Added delay | Cost per day |
| --- | ------- | -------------------- | ----------- | ------------ |
| 20  | 80%     | 74%                  | 90 ms       | $42          |
| 50  | 90%     | 82%                  | 200 ms      | $105         |
| 200 | 93%     | 80%                  | 750 ms      | $420         |

The cost uses the billing rule and price above[^voyageprice]. At N = 50 a
request is 50 × (20 + 400) = 21,000 tokens, or $0.00105.

**Step 4 — Choose.** N = 200 breaks the delay limit and scores lower than N =
50, although its ceiling is higher. N = 50 wins. The 82% and 80% differ by only
four questions out of 200, so the team does not claim that 50 beats 200 on
quality. It claims that 200 is not worth four times the cost.

**Step 5 — Check the losses.** For 8% of questions the chunk is fetched but not
kept, and for 10% it is never fetched. The team reads both groups. The second
group needs a better first stage, such as adding keyword search for part
numbers.

**Step 6 — Plan for failure.** If the reranker is slow or down, the service
[falls back](../../system-design/reliability/circuit-breaker.md#when-the-breaker-is-open)
to the first search's top five and records that it did.

**What this did not solve.** Whether the model uses the chunk correctly is a
separate measurement. The result is that 50 candidates and 5 kept raise the hit
rate from 62% to 82% within the delay limit.

## In an interview

Bring up reranking when a design has search quality problems, or when you feed
search results to a language model. A short answer is:

> A fast search finds a few dozen candidates from everything. A cross-encoder
> then reads the query with each one and reorders them. It is too slow to run
> over the whole collection, so it only fixes order and cannot add what was
> missed.

Follow-ups to expect:

- **How do you pick N?** Measure the first stage's hit rate at several depths,
  then rerank at those depths and compare quality, delay and cost.
- **Why not use embeddings for everything?** One vector is fixed before the
  query is known. Late interaction keeps more detail at a storage cost.
- **Can an [agent](./agentic-search.md) replace it?** An agent can search again
  and read results itself. Each extra step costs model time, so test both.

## Self-check

<details>
<summary>The right document is at rank 300 and you rerank the top 100. What happens?</summary>

Nothing helps it, because the reranker never sees it. Fetch more or improve the
first search.

</details>

<details>
<summary>Why can ColBERT prepare documents in advance when a cross-encoder cannot?</summary>

ColBERT encodes each text separately and compares the token vectors afterwards.
A cross-encoder's output depends on both texts going through the model together.

</details>

<details>
<summary>Two results have grades 0 and 2, in that order. What are the reciprocal rank and nDCG?</summary>

The first relevant result is second, so reciprocal rank is 0.5. The discounted
sum is 2 / log₂3 = 1.26. The perfect sum is 2, so nDCG is 0.63.

</details>

## Related

- [Retrieval-Augmented Generation](./retrieval-augmented-generation.md) — the
  pipeline that reads what you keep.
- [Document Parsing and Chunking](./document-chunking.md) — what a candidate is.
- [Vector Search](../../system-design/data-and-storage/vector-search.md) — the
  first-stage index and rank fusion.
- [Context Windows](../model-foundations/context-windows.md) — why keeping more
  is not free.

## Sources

[^nogueira]:
    Rodrigo Nogueira and Kyunghyun Cho. "Passage Re-ranking with BERT." arXiv,
    2019, revised 2020. <https://arxiv.org/abs/1901.04085>

[^colbert]:
    Omar Khattab and Matei Zaharia. "ColBERT: Efficient and Effective Passage
    Search via Contextualized Late Interaction over BERT." SIGIR, 2020.
    <https://arxiv.org/abs/2004.12832>

[^colbertv2]:
    Keshav Santhanam et al. "ColBERTv2: Effective and Efficient Retrieval via
    Lightweight Late Interaction." NAACL, 2022.
    <https://arxiv.org/abs/2112.01488>

[^prp]:
    Zhen Qin et al. "Large Language Models are Effective Text Rankers with
    Pairwise Ranking Prompting." Findings of NAACL, 2024.
    <https://arxiv.org/abs/2306.17563>

[^rankgpt]:
    Weiwei Sun et al. "Is ChatGPT Good at Search? Investigating Large Language
    Models as Re-Ranking Agents." EMNLP, 2023.
    <https://arxiv.org/abs/2304.09542>

[^setwise]:
    Shengyao Zhuang et al. "A Setwise Approach for Effective and Highly
    Efficient Zero-shot Ranking with Large Language Models." SIGIR, 2024.
    <https://arxiv.org/abs/2310.09497>

[^drowning]:
    Mathew Jacob et al. "Drowning in Documents: Consequences of Scaling Reranker
    Inference." ReNeuIR workshop at SIGIR, 2025 (arXiv 2024).
    <https://arxiv.org/abs/2411.11767>

[^dejean]:
    Hervé Déjean, Stéphane Clinchant and Thibault Formal. "A Thorough Comparison
    of Cross-Encoders and LLMs for Reranking SPLADE." arXiv, 2024.
    <https://arxiv.org/abs/2403.10407>

[^bright]:
    Hongjin Su et al. "BRIGHT: A Realistic and Challenging Benchmark for
    Reasoning-Intensive Retrieval." ICLR, 2025.
    <https://arxiv.org/abs/2407.12883>

[^ndcg]:
    Yining Wang et al. "A Theoretical Analysis of NDCG Type Ranking Measures."
    arXiv, 2013. <https://arxiv.org/abs/1304.6480>

[^elastic]:
    Elastic. "Ranking evaluation." Elasticsearch documentation. Accessed
    December 2026.
    <https://www.elastic.co/docs/reference/elasticsearch/rest-apis/search-rank-eval>

[^cohere]:
    Cohere. "Best Practices for using Rerank." Accessed December 2026.
    <https://docs.cohere.com/docs/reranking-best-practices>

[^cohere5]:
    Cohere. "Announcing Cohere's Rerank 5 Models." Release notes, October 2026.
    <https://docs.cohere.com/changelog/rerank-v5>

[^voyage]:
    Voyage AI. "Rerankers." Accessed December 2026.
    <https://docs.voyageai.com/docs/reranker>

[^voyageprice]:
    Voyage AI. "Pricing." Accessed December 2026.
    <https://docs.voyageai.com/docs/pricing>
