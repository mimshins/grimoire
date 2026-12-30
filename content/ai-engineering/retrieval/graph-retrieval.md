---
title: Knowledge Graphs for Retrieval
summary:
  Index documents as linked entities, so a model can join facts across passages
  and summarize a whole collection, at a much higher indexing cost.
type: concept
status: reviewed
tags: [llm, retrieval]
last-verified: 2026-12-30
aliases: [GraphRAG]
terms:
  Knowledge graph: "#entities-and-relations"
  Community summary: "#community-summaries"
requires:
  - ./retrieval-augmented-generation.md
---

# Knowledge Graphs for Retrieval

## TL;DR

- Passage search finds text that resembles the question. It can miss a fact that
  is one link away, and it cannot read a whole collection.
- A **knowledge graph** stores _entities_ (things) and _relations_ (links
  between them). A language model can extract one from text, with mistakes.
- **GraphRAG** groups the graph into communities, writes a summary of each in
  advance, and answers collection-wide questions from those summaries.
- Indexing costs far more than for passage search. Independent comparisons find
  gains on some question types and losses on others.
- If your facts already sit in a database, query the database. Build a graph
  only for questions that simpler retrieval demonstrably fails.

## Why it matters

[Retrieval-augmented generation](./retrieval-augmented-generation.md) (RAG)
looks up passages for a question and gives them to a language model. The usual
lookup compares [embeddings](./text-embeddings.md#from-text-to-a-vector), so it
returns passages that resemble the question. Two kinds of question break that
assumption.

The first is a _multi-hop_ question, which needs facts joined across passages.
"Which team owns the service that writes to the ledger database?" needs one
passage about the writer and another about its owner. The second passage may
never mention the ledger, so it resembles the question only a little.

The MultiHop-RAG benchmark tested such questions on news articles in 2024. Its
best retrieval setup found only about 66% of the needed evidence in its top four
passages[^multihop].

The second kind is a _global_ question, about the collection as a whole: "What
are the main causes of our incidents this year?" No single passage holds the
answer. A search that returns ten passages gives the model a sample, and the
model may present that sample as the whole picture[^edge].

## How it works

### Entities and relations

A _knowledge graph_ is a set of nodes and labeled links. A node is an _entity_,
such as a service, a person, or a company. A link is a _relation_ between two
entities, such as "owns" or "writes to". The pair of nodes and the label form a
_triple_: (Falcon, owns, Invoicer).

You can follow links one after another, and each step is a _hop_. For the ledger
question, start at the ledger database. The link "writes to" leads back to
Invoicer, and the link "owns" leads from there to Falcon. That is what passage
search lacks, because it scores each passage alone.

To build a graph from text, a system cuts the documents into
[chunks](./document-chunking.md) and prompts a model on each one. The model
lists the entities it sees, their types, and the relations between them, each
with a short description[^edge].
[Structured outputs](../building-with-models/structured-outputs.md) keep that
list machine-readable.

Extraction misses things, and chunk size matters. In one Microsoft experiment,
GPT-4 found almost twice as many entity mentions with 600-token chunks as with
2,400-token chunks. A second prompt asking the model what it missed recovered
much of the gap[^edge].

In a later study, a common library used GPT-4o-mini to extract graphs from two
question answering datasets. They held only about 66% of the answer
entities[^han]. A walk cannot reach an entity that was never extracted.

Then the system merges mentions from all chunks into nodes. This step is _entity
resolution_, and it fails in two directions:

| Error       | What happens                              | What a question sees                        |
| ----------- | ----------------------------------------- | ------------------------------------------- |
| Duplicate   | "Invoicer" and "invoicing app" stay apart | A walk stops, because the link is elsewhere |
| Wrong merge | Two different things become one node      | A walk succeeds and returns another's facts |

The original GraphRAG paper matched names by exact text. It argued that the
method tolerates duplicates, because they usually end up in the same group and
are summarized together[^edge]. A 2025 preprint cleaned graphs by merging
duplicates and dropping bad links. With the cut set at 40% of the entities,
answers usually improved[^deg].
[A model judged](../evaluation-and-safety/llm-as-judge.md) those answers, so
read this only as a sign that graph quality matters. A wrong merge is the harder
error to notice, because nothing looks broken.

### Community summaries

Walking links answers questions about named things. A global question names
nothing to start from. Microsoft's GraphRAG, described in 2024, handles it by
doing the reading in advance[^edge].

1. Extract entities and relations from every chunk, and merge them.
2. Run a _community detection_ algorithm (Leiden), which groups nodes that have
   many links among themselves. It does this at several levels, from a few broad
   groups to many narrow ones.
3. Ask a model to write a _community summary_, a short report on each group.
4. At question time, have the model answer from each summary of one level
   separately, and score how useful each partial answer is.
5. Combine the best partial answers into the final answer.

Steps 4 and 5 are called _map-reduce_: the same work runs on many pieces in
parallel, and then one pass merges the results.

```mermaid
flowchart TD
  accTitle: The GraphRAG pipeline
  accDescr: At indexing time, documents are cut into chunks, a model extracts entities and relations, related entities are grouped into communities, and each community is summarized. At question time, a model writes partial answers from the summaries and combines them into one answer.
  D[Documents] -->|cut into chunks| E[Entities and relations]
  E -->|merge and group| C[Communities]
  C -->|summarize each| S[Community summaries]
  Q[Global question] --> P[Partial answers]
  S -->|map| P
  P -->|reduce| A[Final answer]
```

_Figure: Everything down to the summaries is paid once, before any question
arrives._

For the question about incident causes, one community might hold everything
linked to expired certificates, and another the office move. The partial answer
from the first scores high, and the one from the second scores low and drops
out. No search had to guess which passages matter. But the final answer can only
be as detailed as the summaries, because the model does not go back to the
documents.

The paper tested two collections of about 1 and 1.7 million
[tokens](../model-foundations/tokens.md), the units of text that models count,
with GPT-4. A model judged pairs of answers. It preferred those from community
summaries over vector RAG, the usual embedding lookup, in 62% to 81% of
comparisons on comprehensiveness and diversity[^edge]. Plain RAG gave the more
direct answers.

A map-reduce over the source chunks, with no graph, also did well. The judge
preferred the best summaries to it only by a small margin, and a second measure,
which counts factual claims, found no significant difference[^edge].

The summaries make questions cheaper. The broadest level needed 97% fewer tokens
per question than the map-reduce over all source text, with a modest drop in
quality[^edge].

### What indexing costs

A model reads every chunk at least once, then writes a description or report for
entities and communities. Microsoft estimates that graph extraction is about 75%
of the indexing cost[^methods]. One benchmark indexed a book of about 56,000
tokens, with each method's default settings. Microsoft GraphRAG used about
655,000 model tokens for it, nearly twelve times the text[^bench]. LightRAG used
474,000 and HippoRAG 2, both described below, used 330,000.

Cheaper variants remove some or all of the model calls from indexing:

- **FastGraphRAG**, in Microsoft's library, finds noun phrases with ordinary
  language-processing tools and links phrases that appear together. A model
  still writes the community summaries. Its documentation warns that the graph
  is noisier[^methods].
- **LazyGraphRAG**, announced in 2024, builds a similar graph and writes no
  summaries until a question arrives. Microsoft reports indexing at 0.1% of the
  cost of full GraphRAG, in its own tests[^story]. An independent benchmark's
  version still used about 590,000 model tokens on the book above, so check
  which code you run[^bench].
- **GraphRAG Zero**, announced in November 2026, derives its graph from
  embeddings with no language model calls at indexing. In Microsoft's own test
  on synthetic questions, it covered 57.4% of the expected facts on global
  questions, against 53.4% for vector RAG. Vector RAG returned a higher share of
  relevant passages[^story].

### LightRAG and HippoRAG

Other designs keep the extracted graph and change how it is searched.

**LightRAG** skips communities. It stores a searchable description for each
entity and relation. At question time, a model produces specific and broad
keywords, which match entities and relations, and the system adds their direct
neighbors. A new document's graph is simply added to the old one[^light]. Its
authors report large savings in query tokens against GraphRAG, and judged
quality with GPT-4o-mini[^light].

**HippoRAG 2** uses the graph to choose passages, and the model answers from the
original text. It matches the question to triples, lets a model discard the
irrelevant ones, and runs _Personalized PageRank_. That algorithm spreads a
score outward from the starting nodes along links, so passages a few hops away
can rank high[^hippo]. For the ledger question, score flows from the ledger to
Invoicer and on to Falcon, which lifts the passage about the owner.

Its authors report that on MuSiQue, a multi-hop benchmark, 74.7% of the needed
passages reached the top five. Their best embedding-only baseline reached 69.7%.
In the same study, the other structure-based methods usually scored below that
baseline on simple factual questions[^hippo].

## Trade-offs

### What independent comparisons find

Han and colleagues compared the methods under one setup, published at KDD
in 2026. On the MultiHop-RAG benchmark, plain RAG answered 67% correctly,
GraphRAG local search 69%, and HippoRAG 2 70%, with a small open model writing
the answers[^han]. _Local search_ starts from the entities in the question and
reads what surrounds them. _Global search_ answers from community summaries. The
average hides larger differences by question type. An _inference_ question
chains facts to name something, a _comparison_ sets two facts side by side, and
a _temporal_ one asks about order in time.

```chart
type: bar
title: Accuracy on MultiHop-RAG by question type
subtitle: Llama 3.1 8B answering, graphs built with GPT-4o-mini
unit: "%"
labels: ["Inference", "Comparison", "Temporal", "No answer"]
series:
  - name: Vector RAG
    values: [92.16, 57.59, 30.7, 96.01]
  - name: GraphRAG local
    values: [86.89, 60.63, 50.6, 80.07]
  - name: GraphRAG global
    values: [89.34, 64.02, 53.34, 19.27]
source: "[Han et al.](https://arxiv.org/abs/2502.11371), Table 2."
```

_Figure: The graph helps with time order and comparisons, and hurts when the
right answer is "the documents do not say"._

Global search answered only 19% of the unanswerable questions correctly, and the
authors read this as a higher risk of made-up answers[^han]. Out of 100 such
questions, global search gets about 81 wrong, and vector RAG about 4. That can
outweigh the gain on temporal questions, from 31% to 53%, if your users often
ask about things that your documents do not cover. The same study found plain
RAG stronger on single-fact questions. Each method also answered some questions
that the other missed. On the question answering tests, sending both sets of
evidence to the model usually scored best, at the price of running both[^han].

The models matter too. With a larger open model writing the answers and GPT-4o
building the graph, local search reached 75% against 66% for plain RAG[^han].

A second benchmark, from ICLR 2026, agrees on the pattern. Plain RAG matched or
beat graph methods on simple fact lookup, and the best graph methods led on
complex reasoning and summarization[^bench]. It also measured prompt size per
question. Plain RAG averaged under 1,000 tokens, GraphRAG local about 39,000,
and GraphRAG global about 330,000 on its corpora[^bench]. Those are the figures
in its results table. Its text gives at most 40,000 for global, so treat the
330,000 with care.

### How the original evaluation was criticized

The first GraphRAG results, and many that followed, asked a model to pick the
better of two answers to generated questions. Critics found three weaknesses:

- **Order.** Han and colleagues swapped which answer the judge saw first, and
  got substantially different and sometimes opposite verdicts. A newer judge,
  GPT-5.4, reduced this bias but did not remove it[^han].
- **Length and chance.** Zeng and colleagues showed that judges favor longer
  answers, and that repeated runs can reverse the winner[^zeng].
- **Questions.** Generated from short summaries of a dataset, many questions
  were vague and weakly tied to its content[^zeng].

With these corrected and GPT-4o-mini as the judge, the gains of the three graph
methods Zeng tested became much smaller, or disappeared[^zeng]. In one case,
LightRAG fell from a 72% win rate over plain retrieval to slightly behind it.
Their own framework may have flaws too, as they say. So treat a win rate as weak
evidence, and measure accuracy on questions whose answers you know.

### Querying a graph you already have

Much relational knowledge never needs extracting. A service catalog, an
organization chart, or an orders database already stores entities and relations,
entered by the systems that own them. See
[data modeling](../../system-design/core-concepts/data-modeling.md#entities-relationships-and-keys).

For these, the model writes a query instead of searching text. It writes SQL for
a relational database, or a language such as Cypher for a graph database. The
database runs it, and the result goes to the model, usually through
[tool calling](../building-with-models/tool-calling.md). Joins then follow the
real links, and counts cover every row.

The risk moves into the query. Neo4j's library documentation warns that a
generated Cypher query may not even be valid[^neo4j]. A valid query can still
answer a different question, which is worse because no error appears. Ask how
many services Falcon owns, and a query that also counts retired ones returns a
number that is too high and looks fine. Spider 2.0 tested text-to-SQL on large,
realistic company databases. In the ICLR 2025 paper, the authors' agent solved
21.3% of tasks[^spider]. Scores have risen fast. As of December 2026, the public
leaderboard of one variant, with 547 tasks, listed a top agent at 96.7%[^board].
A benchmark score does not transfer to your tables, so measure on your own
schema.

So protect the database. Run generated queries as a read-only user with limited
tables, set a timeout, and apply the caller's
[permissions](../../system-design/networking-and-security/authentication-and-authorization.md)
in the database, not in the prompt. Show the query with the answer where a user
can check it.

### Keeping a graph current

A text index changes chunk by chunk. A graph has layers built from other layers,
so one edited document can touch nodes, merged descriptions, and community
reports. Say that Invoicer moves from Falcon to Otter, and a new page announces
it. If the system only adds, Invoicer has two owners, and a walk returns both.

- **Add.** New documents are extracted and merged in. Microsoft's library has an
  `update` command for this[^cli]. LightRAG unions the new nodes and links into
  the graph[^light].
- **Refresh summaries.** Communities shift as the graph grows. LightRAG's
  authors argued in 2024 that GraphRAG must then regenerate its community
  reports, at a large token cost[^light].
- **Retire.** A new fact can contradict an old one. Zep's Graphiti engine keeps
  time ranges on each link, and a model marks a contradicted link as ended
  instead of deleting it[^zep].
- **Delete.** Keep, for every node and link, the source chunks it came from.
  Without that record you cannot remove a deleted or private document.

For a database you already have, the data is as current as the database. A graph
copied from it needs a feed of changes, such as
[change data capture](../../system-design/data-and-storage/change-data-capture.md).

### When not to build one

- Your questions have their answer in one passage. Plain RAG did as well or
  better on those[^han][^bench].
- The facts are already structured. Query them.
- The documents change often and questions are few, so the indexing bill is
  never repaid.
- You have not measured what plain retrieval gets wrong. Try
  [hybrid search](../../system-design/data-and-storage/vector-search.md#hybrid-search),
  [reranking](./reranking.md),
  [contextual chunks](./document-chunking.md#contextual-retrieval), or
  [agentic search](./agentic-search.md) first. Agentic search lets the model
  search again with what it just learned, which can answer two-hop questions
  without any graph.
- Nobody owns the graph's quality. Wrong merges need a person to find and undo.

## Worked example

The givens of this exercise: a platform team has 2 million tokens of runbooks
and incident reports. It also has a service catalog that lists which team owns
each service. Engineers ask three kinds of question.

**1. Sort the questions by what they need.**

| Question                                                 | Needs                | Route                         |
| -------------------------------------------------------- | -------------------- | ----------------------------- |
| "What does the runbook say about error E42?"             | One passage          | Plain RAG                     |
| "Which team owns the service that writes to the ledger?" | Two linked facts     | Query the catalog, or a graph |
| "What were the recurring incident causes this year?"     | The whole collection | Summaries over everything     |

**2. Test the two-hop question.** Suppose no catalog existed, and the facts sat
in five passages. Walk the graph below, then switch on each extraction error.

```figure
name: graph-walk
alt:
  A toy two-hop question. Passage search returns three of five passages and
  leaves out the one that names the owner. A small graph lets the reader follow
  links from the ledger database to the owning team.
guide:
  - "**SENT and LEFT OUT** show passage search, ranked by the number of shared
    words. This is a toy stand-in for embedding search, which may rank these
    passages differently."
  - "**Boxes and lines** are the graph a model might extract from the same five
    passages. The thick outline is where you are, and thick lines are the path."
  - "**Arrow buttons** follow one link. **Extraction** adds an error to the graph."
  - "Try: walk to the owner with the correct graph. Then choose duplicate node
    and watch the walk stop at Invoicer. Choose wrong merge and watch a
    confident wrong answer appear."
```

_Figure: The graph joins two facts that word overlap ranks apart, and it is only
as right as its merges._

Passage search leaves out the one passage that names Falcon, because it shares
only the word "owns" with the question. It sends one that says Otter owns the
Invoicer sandbox, so a model could answer Otter. The correct graph reaches
Falcon in two hops. With the duplicate node, the walk stops at Invoicer, so you
know that something is missing. The wrong merge is worse, because the walk to
Otter then looks as valid as the walk to Falcon.

**3. Decide the ownership route.** The catalog has owners, but suppose it does
not record who writes to which database. Add that relation to the catalog from
configuration or
[traces](../../system-design/operations/distributed-tracing.md), then query it.
Those sources record what runs, so they beat a model's reading of prose.

**4. Price the global route.** Scale the benchmark's book in a straight line, as
a rough estimate[^bench]. 655,000 tokens for 56,000 is about 11.7 per token of
text, so 2 million tokens need about 23.4 million to index.

Without an index, a map-reduce over the source reads all 2 million tokens per
question. Broad community summaries needed about 2% to 3% of that in the
paper[^edge], or about 50,000 tokens. Each question then saves about 1.95
million tokens, so the index pays off after about 12 global questions, since
23.4 ÷ 1.95 is 12. Deeper levels cost more per question. At the 330,000 tokens
in the benchmark's table[^bench], it would take about 14. Both figures ignore
updates, output prices, and the difference between your documents and theirs.

**5. Choose.** The team asks a global question about once a month, at its
review. A monthly map-reduce reads 24 million tokens a year. That is about what
the index alone costs, and the index must also follow every document change. So
run the map-reduce as a batch job. It reads the source text, so nothing is lost
to summarization. If people start asking global questions daily, build the
summaries, and try a variant with cheap indexing first.

**What this did not solve.** Reports that disagree about a cause still disagree,
and a summary can smooth that away. The result: plain RAG for lookups, a catalog
query for ownership, a monthly map-reduce for themes, and no knowledge graph
yet.

## In an interview

Bring up a graph when the interviewer's questions join facts across documents,
or ask about a whole collection. Say first what plain retrieval does there, and
why.

A short way to say it: "Passage search scores each chunk alone. For linked
facts, I query a source that has the links, or extract a graph and prove the
gain first."

Expect these follow-ups:

- **How does GraphRAG answer a global question?** Community summaries written in
  advance, a partial answer from each, then a combined answer.
- **What goes wrong?** Missed entities, duplicates, wrong merges, stale
  summaries, and global search inventing answers to unanswerable questions.
- **How do you know it helped?** Accuracy on questions with known answers, split
  by question type, plus indexing and per-question tokens.

## Self-check

<details>
<summary>Why can passage search miss the second fact of a two-hop question?</summary>

It scores each passage against the question alone. The second passage may share
few words or little meaning with the question, because its link to it runs
through the first passage.

</details>

<details>
<summary>What does GraphRAG compute before any question arrives?</summary>

The entity graph, its communities at several levels, and a written summary of
each community.

</details>

<details>
<summary>A vendor shows a 75% win rate over vector RAG. What do you ask?</summary>

Whether the judge saw both answer orders, whether lengths were matched, how many
runs were made, and how the questions were generated. Then ask for accuracy on
questions with known answers.

</details>

## Related

- [Retrieval-Augmented Generation](./retrieval-augmented-generation.md) — the
  baseline that a graph has to beat.
- [Agentic Search](./agentic-search.md) — multi-hop answers by searching in
  steps, with no graph.
- [Reranking](./reranking.md) — the first fix to try when the right passage
  ranks too low.

## Sources

[^edge]:
    Edge et al. "From Local to Global: A GraphRAG Approach to Query-Focused
    Summarization." arXiv:2404.16130v2, 2025 (first version 2024).
    <https://arxiv.org/abs/2404.16130>

[^multihop]:
    Tang and Yang. "MultiHop-RAG: Benchmarking Retrieval-Augmented Generation
    for Multi-Hop Queries." arXiv:2401.15391, 2024.
    <https://arxiv.org/abs/2401.15391>

[^han]:
    Han et al. "RAG vs. GraphRAG: A Systematic Evaluation and Key Insights." KDD
    2026, arXiv:2502.11371v4. <https://arxiv.org/abs/2502.11371>

[^deg]:
    Zheng et al. "Less is More: Denoising Knowledge Graphs for Retrieval
    Augmented Generation." arXiv:2510.14271, 2025.
    <https://arxiv.org/abs/2510.14271>

[^methods]:
    Microsoft. "Indexing Methods", GraphRAG documentation. Accessed
    December 2026. <https://microsoft.github.io/graphrag/index/methods/>

[^bench]:
    Xiang et al. "When to Use Graphs in RAG: A Comprehensive Analysis for Graph
    Retrieval-Augmented Generation." ICLR 2026, arXiv:2506.05690.
    <https://arxiv.org/abs/2506.05690>

[^story]:
    Edge, D. "The evolution of GraphRAG: Advancing systems and evaluation
    together." Microsoft Research, November 2026.
    <https://www.microsoft.com/en-us/research/story/the-evolution-of-graphrag-advancing-systems-and-evaluation-together/>

[^light]:
    Guo et al. "LightRAG: Simple and Fast Retrieval-Augmented Generation."
    arXiv:2410.05779v3, 2025. <https://arxiv.org/abs/2410.05779>

[^hippo]:
    Gutiérrez et al. "From RAG to Memory: Non-Parametric Continual Learning for
    Large Language Models." ICML 2025, arXiv:2502.14802.
    <https://arxiv.org/abs/2502.14802>

[^zeng]:
    Zeng et al. "How Significant Are the Real Performance Gains? An Unbiased
    Evaluation Framework for GraphRAG." arXiv:2506.06331v2, 2026.
    <https://arxiv.org/abs/2506.06331>

[^neo4j]:
    Neo4j. "User Guide: RAG", neo4j-graphrag-python documentation. Accessed
    December 2026.
    <https://neo4j.com/docs/neo4j-graphrag-python/current/user_guide_rag.html>

[^spider]:
    Lei et al. "Spider 2.0: Evaluating Language Models on Real-World Enterprise
    Text-to-SQL Workflows." ICLR 2025, arXiv:2411.07763.
    <https://arxiv.org/abs/2411.07763>

[^board]:
    XLang Lab. "Spider 2.0" leaderboard, Spider 2.0-Snow. Accessed
    December 2026. <https://spider2-sql.github.io/>

[^cli]:
    Microsoft. "CLI", GraphRAG documentation. Accessed December 2026.
    <https://microsoft.github.io/graphrag/cli/>

[^zep]:
    Rasmussen et al. "Zep: A Temporal Knowledge Graph Architecture for Agent
    Memory." arXiv:2501.13956, 2025. <https://arxiv.org/abs/2501.13956>
