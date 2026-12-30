---
title: Document Parsing and Chunking
summary:
  Turning files into the small pieces a search can return. A parsing error or a
  bad cut hides an answer before any model sees it.
type: concept
status: reviewed
tags: [retrieval, llm]
last-verified: 2026-12-30
aliases: [text chunking]
terms:
  Document parsing: "#parsing-a-file-into-text"
  Chunk overlap: "#fixed-size-chunks"
  Semantic chunking: "#semantic-chunking"
  Parent-child retrieval: "#parent-and-child-chunks"
  Contextual retrieval: "#contextual-retrieval"
  Late chunking: "#late-chunking"
requires:
  - ./retrieval-augmented-generation.md
---

# Document Parsing and Chunking

## TL;DR

- **Parsing** turns a file into text. **Chunking** cuts that text into the
  pieces that a search can return. Whatever either step loses, no later step can
  find.
- A PDF describes where marks sit on a page. So reading order, tables, and scans
  have to be reconstructed, and every kind of parser makes errors.
- Start with fixed-size or structure-based chunks. Small chunks match precisely
  and lack context. Large ones carry context and dilute the match.
- Parent-child retrieval, contextual retrieval, and late chunking let the piece
  that is matched be small while keeping some of its surroundings.
- Each chunk carries its source, version, and access rights, so that you can
  filter it, cite it, and replace it when the document changes.

## Why it matters

[Retrieval-augmented generation](./retrieval-augmented-generation.md), or RAG,
searches your documents and gives the best passages to a language model. The
search never sees the documents themselves. It sees the text that a parser
produced, cut into pieces called _chunks_.

Suppose the refund rule says "Annual plans can be refunded within 30 days". If
the parser mixes that line with the column beside it, the sentence no longer
exists. If a cut falls after "within", one chunk has the rule and the next has
the number. The model then answers from half a rule, or says that it does not
know.

## How it works

### Parsing a file into text

_Parsing_ means extracting the text and structure of a file. A web page or a
Markdown file already marks its headings and lists. A PDF mostly does not,
because it was designed for printing and drops most of that structure[^docling].

Four things go wrong:

- **Reading order.** The _text layer_, the text stored inside a PDF, can come
  out of order and mixed with boilerplate text[^olmocr].
- **Tables.** Some libraries merge the text of neighboring columns into one
  cell[^docling].
- **Scans.** A photographed page has no text layer. It needs _OCR_, optical
  character recognition, which reads letters from pixels.
- **Headers and footers.** A running title can land inside a sentence, so the
  Docling parser drops recognized ones from its Markdown output[^docling].

Put the refund rule in the left column of a page, broken after "refunded". The
right column says "Monthly plans renew on the first day", broken after "renew".
A parser that reads straight across writes "Annual plans can be refunded Monthly
plans renew within 30 days on the first day". Every word survived, and both
rules are gone.

There are three families of parser, and tools often combine them:

| Approach     | How it works                                                                                        | Typical weakness                                       |
| ------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Text layer   | Copies the stored characters                                                                        | No structure, and nothing for a scan                   |
| Layout model | A model draws boxes around titles, paragraphs, and tables, then other steps read each box[^docling] | A missed or wrong box loses or misplaces its content   |
| Vision model | A [model that reads images](../model-foundations/multimodal-models.md) writes out the page          | Can leave out, rewrite, or invent text, and costs more |

A broken text layer often looks broken. A vision model can fail fluently. The
olmOCR team tested GPT-4o as a page reader in 2024, and on dense or complex
pages it tended to omit or rewrite content[^olmocr]. Such
[invented text](../model-foundations/hallucination.md) looks correct in your
index. Anyone who reads the mixed columns sees the fault, but "within 60 days"
in place of 30 reads like any other rule.

Which parser errs least depends on the page. OmniDocBench, a benchmark of 2024
tools, scored the distance from the correct reading order, where 0 is perfect.
GPT-4o scored 0.11 on single-column pages and 0.43 on complex layouts. A
pipeline with a layout model, MinerU, scored 0.31 and 0.39 on the same
two[^omni].

Ai2, the maker of olmOCR, reports the same unevenness on its own benchmark. On
old scans, even the best tool in its October 2025 table passed only about half
of the checks[^olmocr2].

These errors reach the answer. The OHRBench study ran the same search over
hand-checked text and over parser output, using 2024 and 2025 tools. A score for
how much of the needed evidence came back was 70 out of 100 on checked text and
41 to 59 across parsers[^ohr]. So read the parsed text of your own worst pages
before you tune anything else.

### Why split at all

A whole manual is a poor unit to return. An
[embedding](./text-embeddings.md#from-text-to-a-vector), the list of numbers
that stands for a text's meaning, has a fixed length, so a long document blurs
its topics together[^late]. You also pay for every
[token](../model-foundations/tokens.md#what-a-token-is) you put into the
[context window](../model-foundations/context-windows.md), and irrelevant text
can distract the model[^chroma].

If the whole collection fits in the context window, you may not need RAG. In
2024, Anthropic advised simply including a knowledge base under 200,000 tokens,
about 500 pages, in the prompt[^anthropic].

Where to cut is the next choice, and these are the four common answers:

| Method             | Where it cuts                        | Extra work before indexing  | Typical weakness                        |
| ------------------ | ------------------------------------ | --------------------------- | --------------------------------------- |
| Fixed-size         | Every _n_ tokens                     | None                        | Can cut a sentence or a rule in two     |
| Structure-aware    | Headings, paragraphs, then sentences | None                        | Needs a parser that kept the structure  |
| Semantic           | Where the meaning changes            | Embeddings to find the cuts | Gains over simple cuts are inconsistent |
| One chunk per fact | Around each rewritten fact           | A model rewrites the text   | Many more vectors, and facts can change |

### Fixed-size chunks

The simplest rule cuts every _n_ tokens. _Chunk overlap_ repeats the last _o_
tokens of one chunk at the start of the next. So a sentence near a cut also
appears further from an edge. Each new chunk then advances by _n_ − _o_ tokens,
which is the _step_.

```figure
name: answer-split
alt:
  A short invented refund policy cut into fixed-size chunks. Two sliders set the
  chunk size and overlap. A bar for each chunk shows whether it holds the whole
  answer, only part of it, or none.
size: 16
overlap: 0
guide:
  - "**chunk size** and **overlap** are counted in words, which stand in for
    tokens. A short vertical mark in the text shows where a chunk starts."
  - "**Bold underlined words** answer one question. Dashed lines mark their two
    ends on each chunk's row."
  - "**A filled bar** holds the whole answer, and **a dashed bar** only part."
  - "At size 16, raise the overlap from 0 to 2: the answer becomes whole. At 6 it
    splits again, because overlap moves every later cut. At 8, one word less
    than the 9-word answer, it is safe at any position."
```

_Figure: A small overlap can rescue an answer by luck. Only a large one
guarantees it._

The figure opens at size 16 with no overlap. Chunk 2 ends with "You can refund",
and chunk 3 starts with "an annual plan within 30 days". A question about
refunds may match chunk 2, which never says how long. At overlap 2, chunk 3
starts four words earlier and holds the whole sentence. At overlap 6 the cuts
split it again.

The guarantee is simple arithmetic, for chunks at least as long as the answer.
An answer of _a_ tokens is sure to be whole in some chunk when the overlap is at
least _a_ − 1. With less overlap, the chance for an answer at a random position
is (_n_ − _a_ + 1) / (_n_ − _o_), the share of start positions that fit. For 400
tokens, no overlap, and an 80-token answer, that is 321 / 400, or about 80%.

Defaults differ, so set the values on purpose. As of December 2026, OpenAI's
file search cuts 800 tokens with 400 of overlap[^openai]. Amazon Bedrock's
default chunk is about 300 tokens and keeps sentences whole[^bedrock].

### Splitting along the structure

A document already has places where the subject changes. _Structure-aware_
splitting cuts at headings first, then at paragraphs, then at sentences, and
only as far down as needed to get under the size limit. Small neighbors can be
merged again. A common tool for plain text, the recursive splitter, does this
with a list of separators, from blank lines down to spaces[^chroma].

### Semantic chunking

_Semantic chunking_ looks for topic changes by meaning. One version embeds each
sentence and cuts where neighboring sentences differ sharply. Another groups
similar sentences. Both pay for embeddings before the index exists.

The evidence for that cost is weak. A 2024 study compared both with fixed-size
chunks. Semantic methods won mostly on test documents made by gluing unrelated
texts together, and their gains did not justify the cost[^qu].

Chroma measured _recall_, the share of the needed tokens that the search
returned. With an OpenAI embedding model and a 400-token limit, its own
clustering splitter scored 91.3% and the recursive splitter 89.5%. A popular
neighbor-comparing splitter scored 83.6% at its default settings. The clustering
splitter lost its lead at 200 tokens, and also with a small open model[^chroma].
A 2026 study of eight methods found that costly ones rarely give consistent
gains[^caspari].

### One chunk per fact

A passage holds several facts, and its embedding averages them. A _proposition_
is one fact rewritten to stand alone. "It renews in March" becomes a sentence
that names the contract. A language model does the rewriting.

The Dense X Retrieval study, published in 2024, split English Wikipedia this
way. Propositions averaged 11.2 words against 58.5 for passages. Among the
retrieval models it tested, search by proposition helped mainly the ones not
trained on similar data. Supervised models on familiar data gained little or
nothing[^densex].

The price is size. The same text became 257 million propositions instead of 41
million passages, about six times as many vectors[^densex]. A rewrite can also
change a fact, so keep a link to the original text.

### Parent and child chunks

Matching and reading want different sizes. _Parent-child retrieval_ embeds small
_child_ chunks, and each one records the larger _parent_ it came from. Search
matches the child, then hands the parent to the model. Bedrock calls this
hierarchical chunking[^bedrock].

```mermaid
flowchart TD
    accTitle: Parent-child retrieval
    accDescr: A parent section is cut into three small child chunks. A question matches one child, and the whole parent section goes to the model.
    P["Parent section"] -->|cut into| A["Child 1"]
    P --> B["Child 2"]
    P --> C["Child 3"]
    Q["Question"] -->|matches| B
    B -->|points back to| R["Its parent<br/>for the model"]
```

_Figure: Search matches the small piece, and the model reads the large one._

For example, child 2 says that annual plans can be refunded, and child 3 says
"except for suspended accounts". The question matches child 2 alone. Without the
arrow back to the parent, the model could promise a refund to a suspended
account. The parent brings child 3 along, because both sit in the same section.

The parent costs context tokens. Several children may share one parent, so you
can get fewer results than you asked for[^bedrock].

### Contextual retrieval

A chunk that says "The company's revenue grew by 3%" names neither the company
nor the quarter. _Contextual retrieval_ asks a language model to write a short
note that places each chunk in its document. The note is added to the front of
the chunk before indexing[^anthropic].

The note goes into the embedding and also into the keyword index, which matches
exact words with a formula called
[BM25](../../system-design/core-technologies/elasticsearch.md#the-inverted-index-and-relevance).
Using both is
[hybrid search](../../system-design/data-and-storage/vector-search.md#hybrid-search).

Anthropic reports that in the top 20 results, relevant text was missed 5.7% of
the time with plain embeddings. The rate was 2.9% with notes and hybrid search,
and 1.9% with a [reranker](./reranking.md) added[^anthropic]. This is the
vendor's own test with 2024 models, using the embedding model that did best. The
price is one model call per chunk, and each call reads the document.
[Prompt caching](../building-with-models/prompt-caching.md) lets those calls
reuse the document at a lower price.

### Late chunking

Many embedding models first make one vector per token, and each of those vectors
takes the surrounding text into account. Then they average them into one vector.
Usually you cut first, so a chunk's tokens never see the rest of the document.

_Late chunking_ reverses the order. The model reads the whole document, and only
then are the token vectors averaged, one chunk at a time. So the word "its" in
one chunk can still carry the city named in an earlier one[^late].

The authors, at Jina AI and Weaviate, reported in 2024 an average gain of under
2 points on a ranking score out of 100. It did not help when the surrounding
text was unrelated to the sentence sought, and with large chunks it lost on some
tasks[^late]. It needs a long-input embedding model that lets you average this
way. A document longer than the model's limit has to be processed in overlapping
parts[^late].

To choose among the last three methods, ask whether the search fails or the
reading fails. If the right chunk is found but says too little, return its
parent. If the chunk is not found because it lacks context, no parent comes back
either. Then put the context into its vector, with a note or late chunking.

### Tables and code

Cutting a table by token count separates rows from the header row, and a row of
bare numbers means nothing. So cut between rows and repeat the header in every
piece. Another option is to keep the table whole and search a short description
of it. For parsed content, Bedrock can return the full table in place of a
matching chunk, if the table has at most 10,000 characters[^bedrock].

Code has a structure that line counts ignore. A cut can separate a function's
signature from its body. The _cAST_ method cuts along the _syntax tree_, the
nesting of classes, functions, and statements that a compiler sees. It splits
large nodes and merges small neighbors[^cast].

Its authors, in 2025, reported up to 4.3 points better recall in one code
retrieval test. On another benchmark, up to 2.7 points more tasks were solved.
The gains varied with the embedding model, and a few scores fell[^cast].
[Coding agents](../agentic-coding/coding-agents.md#finding-the-code) often
[search files instead](./agentic-search.md).

### What each chunk carries

A chunk that is only text cannot be cited, filtered, or replaced. Store this
beside it:

| Field                 | Why                                                                                |
| --------------------- | ---------------------------------------------------------------------------------- |
| Document ID           | To find all chunks of one document                                                 |
| Heading path and page | To [cite the source](./retrieval-augmented-generation.md#answering-with-citations) |
| Version or edit time  | To prefer current text and remove stale text                                       |
| Content hash          | To see whether the text changed                                                    |
| Access rights         | To show a chunk only to people who may read the document                           |

A _content hash_ is a short fingerprint computed from the text. Adding the
heading path to the chunk's own text also gives the search some context, without
a model call.

Access rights need the most care. The index is a copy of your documents, so it
must enforce
[the same authorization](../../system-design/networking-and-security/authentication-and-authorization.md#where-to-enforce).
Copy each document's permissions to its chunks and filter inside the search, by
the identity of the user who asks. Azure AI Search documents this as _security
filters_[^azure]. Telling the model to keep a secret is not a filter, because
the text is already in its prompt.

### When a document changes

Treat the index as derived data that you can rebuild. Feed it from the source
with
[change data capture](../../system-design/data-and-storage/change-data-capture.md)
or a periodic scan. For each changed document:

1. Parse and chunk the new version.
2. Embed only chunks whose hash is new, and reuse the rest.
3. Write the new chunks, then remove the old ones. A
   [retried](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
   run must not add duplicates, so derive each chunk ID from its content and
   position in the document structure.
4. When a document is deleted or its permissions change, apply that first. Stale
   access is worse than stale text.

Reuse depends on the splitter. Insert 10 tokens at the start of a 5,000-token
document cut every 400 tokens, and all 13 chunks change, because every cut
shifts. Cut inside 10 sections of 500 tokens instead, and only 2 of 20 chunks
change. This is the same idea as
[cutting a file by its content](../../system-design/interview-problems/file-sync.md#solution-3--chunks-cut-by-content).

Contextual and late chunking weaken the reuse. A chunk's note or vector depends
on the whole document, so an edit elsewhere can make it outdated.
[A new embedding model](../../system-design/data-and-storage/vector-search.md#when-the-model-changes)
is a full rebuild, because vectors from two models cannot be compared.

## Trade-offs

### Size and overlap

Take 2,000 documents of 5,000 tokens each, vectors of 4,096 bytes, answers of 80
tokens, and 5 results per question. These are givens of the exercise. The
numbers come from `scripts/experiments/document-chunking.ts`.

| Size / overlap | Chunks | Vector memory | Tokens per question | Answer whole |
| -------------- | ------ | ------------- | ------------------- | ------------ |
| 800 / 400      | 24,000 | 98 MB         | 4,000               | 100%         |
| 400 / 0        | 26,000 | 106 MB        | 2,000               | 80%          |
| 200 / 0        | 50,000 | 205 MB        | 1,000               | 61%          |
| 200 / 80       | 82,000 | 336 MB        | 1,000               | 100%         |

Halving the size halves what each question costs and nearly doubles the vectors.
Overlap buys whole answers with more vectors and embedding work. It can also
return the same sentences twice, which wastes places in the top results. The
vector figures exclude the index structure around them, which
[vector search](../../system-design/data-and-storage/vector-search.md) covers.

Two rows keep every answer whole. The 800 / 400 row needs the fewest vectors,
but each question carries 4,000 tokens. The 200 / 80 row carries 1,000 and needs
more than three times the vectors. On cost alone, prefer it when many questions
share the index, because you pay for tokens on every question.

"Answer whole" is not the same as "answer found", because a large chunk mixes
topics and may rank lower. In Chroma's 2024 test, the recursive splitter
returned 5 chunks with an OpenAI embedding model. At 400 tokens without overlap
it found 89.5% of the needed tokens, and at 800 with 400 of overlap 85.4%. With
a small open model, though, overlap raised a token-count splitter from 77% to
82% and left the recursive one about the same[^chroma]. So measure on your own
data.

## Worked example

**The situation.** A company indexes the 2,000 documents above, which are policy
PDFs. The model may read about 4,000 retrieved tokens per question. Staff report
wrong answers about exceptions, such as "except for suspended accounts". All the
sizes are givens of the exercise.

**Step 1 — Read the parsed text.** Compare the parser output with 20 of the
hardest pages. If sentences from two columns are mixed, change the parser first,
because no chunk size repairs that.

**Step 2 — Collect questions.** Take 50 real questions and mark the answering
passage for each. Suppose the longest answer is 80 tokens.

**Step 3 — Pick a baseline.** Cut by section, then into 400 tokens with 80 of
overlap inside long sections. The overlap keeps every 80-token answer within a
section whole, and 5 results cost at most 2,000 tokens.

**Step 4 — Test parent-child for the exceptions.** A rule and its exception can
be far apart. Search 200-token children and return the parent section, capped at
800 tokens. Five parents are at most 4,000 tokens, which fits.

```chart
type: bar
title: Chance that one chunk holds an 80-token answer whole, with no overlap
unit: "%"
labels: ["200-token child", "400-token chunk", "800-token parent"]
series:
  - name: Answer whole
    values: [60.5, 80.3, 90.1]
source: Arithmetic, `scripts/experiments/document-chunking.ts`.
```

_Figure: A parent gives back much of what a small child cuts apart._

**Step 5 — Price contextual retrieval before trying it.** At 400 tokens and no
overlap there are 26,000 chunks. Each call reads a 5,000-token document and one
chunk, so the run reads 140 million tokens and writes 2.1 million, at 80 per
note. That is 14 times the collection. Run it only if step 4 still fails.

**Step 6 — Plan changes and access.** Give each chunk the fields above. When HR
restricts a policy, update its chunks' permissions at once. When a policy is
edited, re-embed only the changed sections.

**What this did not solve.** An exception written in another document is still
in another chunk.

## In an interview

Bring it up in any design that searches documents. A short answer is:

> I check the parser output first. Then I split by document structure under a
> token limit, with some overlap. A few hundred tokens is a start. Each chunk
> carries source, version, and access rights. I measure retrieval on real
> questions before adding model-written context or smaller child chunks.

Follow-up to expect: "How do you handle permissions?" Filter inside the search
by the asking user's rights, before any text reaches the model.

## Self-check

<details>
<summary>An answer is 50 tokens. What overlap guarantees it is whole in one chunk?</summary>

At least 49 tokens, given that the chunk size is 50 or more.

</details>

<details>
<summary>One sentence is added at the top of a document. Why might every chunk change?</summary>

Fixed-size cuts are counted from the start, so all later cuts move. Cutting
within sections limits the change.

</details>

<details>
<summary>Parent-child search asks for 5 results and returns 3 parents. Why?</summary>

Some matched children share a parent, and each parent is returned once. Ask for
more children if you need more parents.

</details>

<details>
<summary>A chunk says "the fee rose by 3%" without naming the product, so search misses it. What can you do?</summary>

Adding the heading path is the cheapest fix, if a heading names the product.
Contextual retrieval writes a note at one model call per chunk. Late chunking
needs no such call, but it needs a long-input embedding model.

</details>

## Related

- [Retrieval-Augmented Generation](./retrieval-augmented-generation.md) — the
  pipeline that uses these chunks.
- [Text Embeddings](./text-embeddings.md) — how a chunk becomes a vector.
- [Reranking](./reranking.md) — a second pass that reorders what was found.

## Sources

[^docling]:
    Christoph Auer et al. "Docling Technical Report." arXiv, 2024.
    <https://arxiv.org/abs/2408.09869>

[^olmocr]:
    Jake Poznanski et al. "olmOCR: Unlocking Trillions of Tokens in PDFs with
    Vision Language Models." arXiv, 2025. <https://arxiv.org/abs/2502.18443>

[^olmocr2]:
    Jake Poznanski, Luca Soldaini and Kyle Lo. "olmOCR 2: Unit Test Rewards for
    Document OCR." arXiv, 2025. <https://arxiv.org/abs/2510.19817>

[^omni]:
    Linke Ouyang et al. "OmniDocBench: Benchmarking Diverse PDF Document Parsing
    with Comprehensive Annotations." CVPR, 2025.
    <https://arxiv.org/abs/2412.07626>

[^ohr]:
    Junyuan Zhang et al. "OCR Hinders RAG: Evaluating the Cascading Impact of
    OCR on Retrieval-Augmented Generation." ICCV, 2025.
    <https://arxiv.org/abs/2412.02592>

[^late]:
    Michael Günther et al. "Late Chunking: Contextual Chunk Embeddings Using
    Long-Context Embedding Models." arXiv, 2024, revised 2025.
    <https://arxiv.org/abs/2409.04701>

[^anthropic]:
    Anthropic. "Contextual retrieval in AI systems." 2024.
    <https://www.anthropic.com/research/contextual-retrieval>

[^openai]:
    OpenAI. "Retrieval." API documentation. Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/retrieval>

[^bedrock]:
    Amazon Web Services. "How content chunking works for knowledge bases."
    Amazon Bedrock User Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html>

[^qu]:
    Renyi Qu, Ruixuan Tu and Forrest Bao. "Is Semantic Chunking Worth the
    Computational Cost?" Findings of NAACL, 2025.
    <https://arxiv.org/abs/2410.13070>

[^chroma]:
    Brandon Smith and Anton Troynikov. "Evaluating Chunking Strategies for
    Retrieval." Chroma technical report, 2024.
    <https://www.trychroma.com/research/evaluating-chunking>

[^caspari]:
    Laura Caspari et al. "When Is Complex Chunking Worth It? A Multi-Objective
    Evaluation of Chunking Methods at Scale." CIKM, 2026.
    <https://arxiv.org/abs/2608.16586>

[^densex]:
    Tong Chen et al. "Dense X Retrieval: What Retrieval Granularity Should We
    Use?" EMNLP, 2024. <https://arxiv.org/abs/2312.06648>

[^cast]:
    Yilin Zhang et al. "cAST: Enhancing Code Retrieval-Augmented Generation with
    Structural Chunking via Abstract Syntax Tree." Findings of EMNLP, 2025.
    <https://arxiv.org/abs/2506.15655>

[^azure]:
    Microsoft. "Document-level access control in Foundry IQ (Azure AI Search)."
    Microsoft Learn. Accessed December 2026.
    <https://learn.microsoft.com/en-us/azure/search/search-document-level-access-overview>
