---
title: Agentic Search
summary:
  Letting a model choose its searches, read the results, and search again, which
  answers questions one search cannot, at a price in tokens and delay.
type: concept
status: reviewed
tags: [llm, agents, retrieval]
last-verified: 2026-12-30
aliases: [agentic RAG, agentic retrieval]
terms:
  Just-in-time retrieval: "#just-in-time-retrieval"
  Deep research: "#deep-research"
requires:
  - ./retrieval-augmented-generation.md
  - ../building-with-models/tool-calling.md
---

# Agentic Search

## TL;DR

- In _agentic search_ the model writes each query, reads what comes back, and
  decides whether to search again. One-shot retrieval searches once, before the
  model runs.
- It helps when the next query depends on the last result: chains of facts,
  vague questions, and words you learn only by reading.
- Plain keyword search over files is a strong tool for agents. Studies disagree
  on how much a vector index adds, so give both when you can.
- Every step resends what the model has already read. With the givens of this
  entry, three searches cost about five times the input tokens of one-shot
  retrieval.
- Cap the searches, and stop when each claim has a source. More searching does
  not reliably mean a better answer.

## Why it matters

[Retrieval-augmented generation](./retrieval-augmented-generation.md) (RAG) in
its simplest form searches once. It takes the question, fetches the passages
that match, and puts them in front of the model. Call this _one-shot_ retrieval.

Now ask: "Who is on call for the service that sends password reset email?" One
document says that a service named courier sends the email. A second says that
team Falcon owns courier. A third lists who is on call for Falcon. The question
names neither courier nor Falcon, so one search has little chance to find the
second and third documents.

A question like this needs several _hops_, where each fact found leads to the
next lookup. Trivedi and colleagues showed that one search from the question is
not enough for such questions. What to retrieve depends on what has already been
worked out[^ircot]. Their method, IRCoT, alternates a reasoning sentence with a
search. With GPT-3 in 2022, it raised their retrieval recall by at least 11
points on each of four datasets[^ircot]. _Recall_ is the share of the needed
passages that the search actually returned.

## How it works

Agentic search hands the search box to the model. You describe a search function
to it as a [tool](../building-with-models/tool-calling.md#describing-a-tool).
The model replies with a call, your program runs it, and the result goes back
into the conversation. This repeats until the model answers instead of calling.
The general form of this cycle is the [agent loop](../agents/agent-loop.md).

```figure
name: hop-search
alt:
  Two columns answer the same three-hop question. One-shot searches once and
  cannot find who is on call. The agentic side searches three times, finds the
  name, and costs five times the input tokens.
guide:
  - "**Next step** moves both sides forward together. **Back** and **Reset**
    return."
  - "**Search** lines are queries. **Read** lines are pages that came back.
    **Answer** lines are what the user gets."
  - "**input tokens** is everything sent to the model so far, counting what is
    sent again on each call."
  - "**seconds** adds model time and search time."
  - "The pages, names and costs are invented givens, not measurements of a real
    system."
  - "Step to the end. Watch which new word each search uses, and how the agentic
    token count grows faster at each step."
```

_Figure: The second and third queries can only be written after reading, so no
single query from the question replaces them._

After the first search, both sides have read the same page, which names courier.
One-shot has to answer now, so it reports that the on-call name was not found.
The agent searches for "courier owner" instead. The runbook that comes back
names team Falcon, and only then can it search for "Falcon on call" and find
Dana. The name cost 17,600 input tokens and 8.9 seconds. One-shot stopped at
3,500 tokens and 3.8 seconds, without it.

### When one search is not enough

| The question                                         | Why one search fails                            | What searching again does               |
| ---------------------------------------------------- | ----------------------------------------------- | --------------------------------------- |
| Needs several hops                                   | Later facts share few words with the question   | Builds the next query from the last one |
| Is vague: "why is checkout slow?"                    | Nothing says what to look for                   | Looks around first, then narrows        |
| Uses other words than the documents                  | The right names are not known yet               | Learns the names from early results     |
| Asks for all of something: every caller of an API    | A fixed number of results cuts the list         | Searches until no new items appear      |
| Has one fact in one document: "what is the timeout?" | It usually does not fail. Stay with one search. | Adds cost and delay                     |

A single better query is the cheaper fix when only the wording is wrong, and RAG
systems often
[rewrite the query](./retrieval-augmented-generation.md#rewriting-the-query)
before searching. Rewriting could turn "password reset email" into "account
recovery message". It could not produce "Falcon", because that word sits in a
document that nobody has read yet.

Some models are trained for this. Search-R1 used reinforcement learning, which
trains a model by rewarding good final results. The model learned to write
several queries while it reasons. Its authors report an average relative gain of
24% in answer scores over several RAG setups. That result is for a
7-billion-parameter Qwen2.5 model on seven question-answering
datasets[^searchr1]. The model could take at most four actions per question, and
each search returned three passages[^searchr1].

### Tools and their results

An agent usually gets several ways to look, because each finds a different kind
of thing.

| Tool                                                                                                                              | Finds                                     | Misses                       |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------- |
| [Keyword search](../../system-design/core-technologies/elasticsearch.md#the-inverted-index-and-relevance), such as `grep` or BM25 | Exact names, codes, error messages        | The same idea in other words |
| [Vector search](../../system-design/data-and-storage/vector-search.md) over [embeddings](./text-embeddings.md)                    | Text with a similar meaning               | Rare identifiers, at times   |
| File or table listing                                                                                                             | What exists, from names and folders       | Anything inside the files    |
| Web search and page fetch                                                                                                         | Public and recent facts                   | Private data                 |
| SQL query                                                                                                                         | Exact counts, filters and joins over rows | Facts that live in free text |

`grep` is a command that prints the lines of files that contain a pattern. BM25
is a formula that ranks documents by how many of the query's words they hold,
giving rare words more weight.

What a tool returns matters as much as what it finds, because every returned
word takes room in the model's context. Anthropic's advice to tool builders,
from 2025, is concrete. It comes down to four habits[^tools].

- Return the matching lines with a little text around them, not the whole file.
- Use readable names instead of long random IDs. Anthropic reports that Claude
  then hallucinated less and was more precise in retrieval tasks.
- Offer a short and a detailed form. In their example the short one took 72
  tokens and the detailed one 206.
- Page or truncate long output, and say in the result how to narrow the search.
  Claude Code caps a tool response at 25,000 tokens by default.

A common shape is search first, then read. The search returns titles and short
snippets, and a second tool opens one document in full. In BrowseComp-Plus, a
research benchmark, giving GPT-4.1 such a reader raised accuracy from 35% to
44%. An open-weight model, Qwen3-32B, gained only about one point. It used the
reader rarely, about once in four questions[^bcplus].

### Plain text search or an index

Many [coding agents](../agentic-coding/coding-agents.md#finding-the-code) search
source files with `grep` or its faster relative ripgrep[^cursorgrep]. A vector
index takes more work: you cut the files into [chunks](./document-chunking.md),
embed them, and update the index as files change. The case for plain text search
rests on four points:

- **Freshness.** Text search reads the files as they are now. Cursor notes that
  an agent which cannot find its own latest edit by exact text often wastes
  tokens hunting for it[^cursorgrep]. Anthropic says that Claude Code's `glob`
  and `grep` avoid stale indexes[^jit].
- **Exact names.** Code is full of identifiers that either match or do not.
- **Retries are cheap for a model.** When a query finds nothing, the model can
  try a better one.
- **Nothing to run.** There is no embedding model or vector store.

It is not free on large code bases. Cursor reports `rg` runs of more than 15
seconds in very large repositories, and built an index for regular expression
search to fix that[^cursorgrep]. So "no index" and "text search" are two
separate choices.

The evidence on whether meaning-based search adds value is mixed:

| Study                           | Finding                                                                                                                                                    | Limit to keep in mind                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Cursor, 2025[^cursor]           | Adding semantic search to `grep` gave 12.5% higher accuracy on code questions, on average                                                                  | A vendor's test of its own embedding model and product |
| Sen and colleagues, 2026[^grep] | First experiment: `grep` beat reranked vector search in every pairing of model and agent program, when results came back directly                          | 116 questions about long chat histories, not code      |
| Same study                      | With results written to files that the model then reads, vector search won in half of the pairings                                                         | How results are delivered changed the ranking          |
| Same study                      | Second experiment, which varied the amount of unrelated history: vector search often led, even with direct results, though `grep` scored higher on average | Its two experiments report different scores            |
| Xue and colleagues, 2026[^emb]  | Much of the lead of embeddings over BM25 in code search came from how the tests were set up                                                                | Ranks files. BM25 was tuned on the test queries        |
| Same study                      | Embeddings still led when a query named no rare identifier. Fusing both beat either one                                                                    | Code only                                              |
| Same study                      | Inside an agent, with the model fixed, `grep`, a BM25 index and an embedding index scored within about 0.04 on finding files to edit                       | 96 tasks, one agent. Changing the model mattered more  |
| BrowseComp-Plus[^bcplus]        | Swapping BM25 for an embedding model raised GPT-5 from 56% to 70% accuracy, with slightly fewer searches                                                   | Web documents, not code                                |

The Cursor gain ranged from 6.5% to 23.5% by model. In a live test, users kept
only 0.3% more of the agent's code. The figure was 2.6% on code bases of 1,000
files or more[^cursor]. Cursor concluded that its agent does best with both
tools[^cursor].

Taken together, the results suggest that `grep` is often enough when the asker
knows the identifiers. Meaning-based search earns its cost when they do not.
That conclusion is reasoning, not a finding of any one study. An engineer who
wants every use of `courier` already has the word to match. A new colleague may
ask what mails out the reset links, in words that the code never uses. Joining
the two kinds of search is called
[hybrid search](../../system-design/data-and-storage/vector-search.md#hybrid-search),
and a [reranker](./reranking.md) can sort the merged list.
[Test on your own questions](../evaluation-and-safety/llm-evaluation.md),
because every row above used different data and models.

### Just-in-time retrieval

The usual RAG pipeline loads likely material before the model starts.
_Just-in-time retrieval_ instead gives the model short handles, such as file
paths, links or saved queries, and lets it load content when it needs it[^jit].
A programmer works this way, opening a file because its name looks right.

The saving is large when most material turns out to be irrelevant. As givens,
take 50 files of 2,000 tokens each and a 2,000-token prompt. Loading everything
sends 102,000 tokens, even if one call answers. The other way starts with a
1,000-token list of file names and opens three files, one at a time. Each file
adds its 2,000 tokens and the 100-token call that opened it. So the four calls
send 3,000, 5,100, 7,200 and 9,300 tokens, or 24,600 in all. That is about a
quarter of loading everything. The advantage shrinks with each further file,
because every later call sends it again.

It costs three things:

- **Time.** Anthropic notes that exploring at run time is slower than using data
  that was fetched ahead[^jit].
- **Misses.** Without good guidance, an agent can waste context on dead ends or
  fail to find the key information[^jit].
- **Setup.** Someone has to give the model good tools and guidance to find its
  way[^jit].

A mix is common. Claude Code loads the project's instruction file up front and
finds other files with `glob` and `grep` as it goes[^jit]. Keeping the context
small also guards against
[context rot](../model-foundations/context-windows.md#context-rot).

### Deep research

_Deep research_ is agentic search stretched to minutes, ending in a written
report with citations. The system plans, searches, reads, checks what is still
missing, searches again if something is missing, and then writes the report.

Anthropic describes one design for its Research feature, from 2025. A lead agent
writes a plan and starts several
[_subagents_](../agents/multi-agent-systems.md), which are separate model
sessions with their own context. Each searches one direction in parallel and
returns its findings. The lead decides whether more is needed, and a last step
matches claims to sources[^multi]. Anthropic reports that running searches in
parallel cut research time by up to 90% on complex questions[^multi].

```mermaid
flowchart TD
  accTitle: One deep research run in a lead and subagent design
  accDescr: The lead agent plans, subagents search in parallel and return findings, and the lead either sends out more searches or passes the findings to a citation step that produces the report.
  Q["Question"] --> L["Lead agent plans"]
  L --> A["Subagent searches<br/>direction A"]
  L --> B["Subagent searches<br/>direction B"]
  A --> D{"Lead: enough?"}
  B --> D
  D -->|No| L
  D -->|Yes| C["Match claims<br/>to sources"]
  C --> R["Report with citations"]
```

_Figure: The run loops back to the lead until the findings are enough, and
citations are attached at the end[^multi]._

It also reports the price. Agents used about four times the tokens of a chat,
and these multi-agent systems about fifteen times. Parallel agents suit broad
questions with independent parts. They suit tasks poorly when every step depends
on the last[^multi]. The on-call question is one of those. A subagent sent to
find who is on call has nothing to search for until another has found Falcon.

Google offers research as a managed agent. As of December 2026, its Gemini Deep
Research preview searches the web, plus your files if you add them. It can also
show you its plan for approval. It estimates about 80 searches, 250,000 input
tokens and 60,000 output tokens for a typical task, with a limit of 60
minutes[^gemini]. That is about 70 times the input of the one-shot call in this
entry, though the two do different jobs.

A research agent reads pages that strangers wrote, and a page can carry
instructions aimed at the model. Google warns about this for web pages and
uploaded files[^gemini]. The attack is called
[prompt injection](../evaluation-and-safety/prompt-injection.md).

### Knowing when to stop

Stopping too early leaves a hop unanswered. Stopping too late wastes money, and
the extra pages can crowd out the good ones.

A 2026 study followed six open-weight research agents on BrowseComp-Plus.
Between 77% and 94% of search rounds added no new evidence. Wrong runs were
about two to three times longer than correct ones[^diag]. Across the six agents,
more searching did not predict better accuracy. Finding the needed documents
predicted it far better[^diag].

So give the loop two kinds of stop, and treat the following as design advice:

- **A hard cap** on searches, time or tokens, which holds even when the model
  wants to continue.
- **An evidence test**: each claim in the answer points to a passage that was
  actually read, and no open subquestion remains.
- **A way to give up.** After several searches that add nothing, the agent says
  what it could not find.

In the on-call question, two facts have a page after the second search, but who
is on call is still open. The third search closes that gap, so the agent stops.

Anthropic also writes effort rules into its prompts. A simple fact gets 3 to 10
tool calls, and a broad study gets many subagents[^multi].

### How it is measured

_BrowseComp_ is a 2025 benchmark of 1,266 questions whose answers are short and
easy to check but hard to find[^browsecomp]. People who tried them solved 29%,
and gave up on the rest after about two hours. At release, GPT-4o with browsing
answered 1.9% and OpenAI Deep Research 51.5%[^browsecomp]. These numbers date
from early 2025. The authors also found that models with browsing judged their
own confidence worse[^browsecomp].

The live web changes daily, so two runs are hard to compare. _BrowseComp-Plus_
fixes the collection at about 100,000 documents and 830 questions. That
separates the effect of the model from the effect of the search engine[^bcplus].

Short answers say nothing about a report's quality. _DeepResearch Bench_ sets
100 research tasks and scores the report against a reference with
[a model as judge](../evaluation-and-safety/llm-as-judge.md). A model also
checks each cited statement against the cited page[^drb]. In runs from spring
2025, citation accuracy for the research products from OpenAI, Google and
Perplexity ranged from 75% to 83%[^drb]. So the judge rejected roughly one cited
statement in six to one in four. Check the citations that matter, as
[answering with citations](./retrieval-augmented-generation.md#answering-with-citations)
explains.

## Trade-offs

Each call to the model resends the whole conversation, including every earlier
result. With three searches there are four calls. The prompt is sent four times,
the first result three times, the second twice, and the third once. So input
grows roughly with the square of the number of searches, as the chart in the
worked example shows.

[Prompt caching](../building-with-models/prompt-caching.md) lowers the price of
the resent part. In the three-search case, 10,800 of the 17,600 tokens were sent
before, so a cache can serve them. It does not remove the extra model calls.

| Approach           | Good at                            | What you pay                         | Pick it when                              |
| ------------------ | ---------------------------------- | ------------------------------------ | ----------------------------------------- |
| One-shot retrieval | Single facts, fast answers         | Misses chains and unknown words      | Questions look alike and one page answers |
| Agentic search     | Hops, vague questions, fresh files | More tokens, delay, less predictable | The next query depends on the last result |
| Deep research      | Broad questions that need a report | Minutes and many model calls         | The answer is worth far more than the run |
| Knowledge graph    | Links between known entities       | Building and updating the graph      | The same kinds of links are asked about   |

The last row is [Knowledge Graphs for Retrieval](./graph-retrieval.md), which
does the joining before the question arrives.

## Worked example

**The situation.** A company has an assistant over its internal documents. It
answers 10,000 questions a day, and 2,000 of them need several hops. Today it
uses one-shot retrieval. These givens belong to the exercise:

- The instructions, tool definitions and question take 2,000 tokens.
- One search returns 1,500 tokens. A tool call writes 100 tokens and an answer
  writes 300.
- A model call waits 0.5 seconds, then writes 100 tokens per second. A search
  takes 0.3 seconds.

**Step 1 — Price one question each way.** One-shot sends 2,000 + 1,500 = 3,500
input tokens. It takes 0.3 + 0.5 + 3 = 3.8 seconds. Three searches make four
model calls of 2,000, 3,600, 5,200 and 6,800 tokens, or 17,600 in all. Each
search round takes 1.5 + 0.3 = 1.8 seconds, so the total is 3 × 1.8 + 3.5 = 8.9
seconds.

**Step 2 — Do not make everything agentic.** If every question ran three
searches, the day would send 176 million input tokens, against 35 million now.
The 8,000 easy questions would also wait longer for the same answer.

**Step 3 — Route by need.** If a classifier could send exactly the 2,000 hard
questions to the agent, the total is 8,000 × 3,500 + 2,000 × 17,600 = 63.2
million. Without a classifier, run one-shot first and start the agent when the
passages do not answer. If the agent starts again from the question, that costs
35 million plus 35.2 million, or 70.2 million.

**Step 4 — Cap the loop.** Allow six searches. A question that hits the cap
sends 47,600 tokens. After the cap, the assistant reports what it found and what
is missing.

```chart
type: bar
title: Input tokens for one question, by number of searches
subtitle: 2,000-token prompt, 1,600 tokens added per search, all calls summed
labels: ["One-shot", "1 search", "2 searches", "3 searches", "6 searches", "10 searches"]
series:
  - name: Input tokens
    values: [3500, 5600, 10800, 17600, 47600, 110000]
source: Arithmetic, `scripts/experiments/agentic-search.ts`.
```

_Figure: Ten searches cost about six times as much input as three, not three
times._

**Step 5 — Choose the tools and results.** Give the agent keyword and vector
search that return the five best snippets, plus a tool that opens one document.
Keep each result near 1,500 tokens, because every later call pays for it again.

**The result.** Escalation costs about twice today's input tokens, against five
times for agentic search everywhere.

**What this did not solve.** A wrong or missing document stays wrong however
often you search.

## In an interview

Raise it when questions need facts from several places, or when the data changes
too fast to index. A short answer is:

> One-shot retrieval searches once from the question. Agentic search lets the
> model search, read, and search again, so later queries can use what it
> learned. It costs more tokens and time, so I cap it and use it only where one
> search fails.

Follow-ups to expect:

- **Does an agent remove the need for a vector index?** Sometimes. Text search
  works well when names are known. Meaning-based search helps when they are not.
- **Why do tokens grow faster than the number of searches?** Each call resends
  all earlier results.
- **How do you keep latency down?** Run independent searches in parallel, return
  short results, and answer easy questions with one search.
- **How do you know it works?** Measure answer accuracy, citation support and
  searches per question on your own set.

## Self-check

<details>
<summary>Why can a rewritten query not replace a second hop?</summary>

The second query needs a word that sits in a document the first search returns.
Nobody can write it before reading that document.

</details>

<details>
<summary>A 2,000-token prompt, 1,600 tokens added per search, two searches. How many input tokens in all?</summary>

Three calls send 2,000, 3,600 and 5,200 tokens, so 10,800.

</details>

<details>
<summary>An agent's average searches doubled and accuracy did not change. Where do you look first?</summary>

At whether the needed documents are ever returned. If the search tool cannot
find them, more searching only adds cost.

</details>

<details>
<summary>A study finds that <code>grep</code> beat vector search inside an agent. What do you check before you copy that choice?</summary>

Check what was searched, such as code or chat histories, and what the questions
looked like. Check how results reached the model, because that changed the
ranking in one study. Then test both on your own questions.

</details>

## Related

- [Retrieval-Augmented Generation](./retrieval-augmented-generation.md) — the
  one-shot pipeline this entry builds on.
- [Tool Calling](../building-with-models/tool-calling.md) — how a model asks
  your program to run a search.
- [Knowledge Graphs for Retrieval](./graph-retrieval.md) — another way to answer
  questions that cross documents.
- [Vector Search](../../system-design/data-and-storage/vector-search.md) — the
  index behind meaning-based search.

## Sources

[^ircot]:
    Harsh Trivedi et al. "Interleaving Retrieval with Chain-of-Thought Reasoning
    for Knowledge-Intensive Multi-Step Questions." ACL, 2023.
    <https://arxiv.org/abs/2212.10509>

[^searchr1]:
    Bowen Jin et al. "Search-R1: Training LLMs to Reason and Leverage Search
    Engines with Reinforcement Learning." COLM, 2025.
    <https://arxiv.org/abs/2503.09516>

[^jit]:
    Anthropic. "Effective context engineering for AI agents." Engineering
    blog, 2025.
    <https://www.anthropic.com/research/effective-context-engineering-for-ai-agents>

[^tools]:
    Anthropic. "Writing effective tools for agents — with agents." Engineering
    blog, 2025. <https://www.anthropic.com/research/writing-tools-for-agents>

[^multi]:
    Anthropic. "How we built our multi-agent research system." Engineering
    blog, 2025. <https://www.anthropic.com/research/multi-agent-research-system>

[^cursor]:
    Stefan Heule, Emily Jia and Naman Jain. "Improving agent with semantic
    search." Cursor blog, 2025. <https://cursor.com/blog/semsearch>

[^cursorgrep]:
    Vicent Marti. "Fast regex search: indexing text for agent tools." Cursor
    blog, 2026. <https://cursor.com/blog/fast-regex-search>

[^grep]:
    Sahil Sen et al. "Is Grep All You Need? How Agent Harnesses Reshape Agentic
    Search." arXiv, 2026. <https://arxiv.org/abs/2605.15184>

[^emb]:
    Siqiao Xue et al. "Embeddings vs. Grep: Rethinking the Dense Advantage in
    Code Search." arXiv, 2026. <https://arxiv.org/abs/2611.20455>

[^browsecomp]:
    Jason Wei et al. "BrowseComp: A Simple Yet Challenging Benchmark for
    Browsing Agents." arXiv, 2025. <https://arxiv.org/abs/2504.12516>

[^bcplus]:
    Zijian Chen et al. "BrowseComp-Plus: A Fair and Disentangled Evaluation
    Benchmark for Deep Search Agents." ACL, 2026.
    <https://cs.uwaterloo.ca/~jimmylin/publications/Chen_etal_ACL2026_BCP.pdf>

[^gemini]:
    Google. "Gemini Deep Research agent." Gemini API documentation. Accessed
    December 2026. <https://aistudio.google.com/docs/deep-research>

[^drb]:
    Mingxuan Du et al. "DeepResearch Bench: A Comprehensive Benchmark for Deep
    Research Agents." ICLR, 2026.
    <https://proceedings.iclr.cc/paper_files/paper/2026/file/465f22be10e07b301c6ed58f0472f704-Paper-Conference.pdf>

[^diag]:
    Qi Liu et al. "Diagnosing Search Behavior and Failure Modes in Long-Horizon
    Search Agents." arXiv, 2026. <https://arxiv.org/abs/2608.01913>
