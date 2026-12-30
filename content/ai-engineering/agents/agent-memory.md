---
title: Agent Memory
summary:
  What an agent keeps between sessions, who writes and updates it, how it is
  read back, and how stale, leaked, or poisoned memories break it.
type: concept
status: reviewed
tags: [llm, agents, retrieval]
last-verified: 2026-12-25
aliases: [long-term memory]
terms:
  Memory file: "#memory-files"
  Episodic memory: "#kinds-of-memory"
  Semantic memory: "#kinds-of-memory"
  Procedural memory: "#kinds-of-memory"
requires:
  - ./context-engineering.md
---

# Agent Memory

## TL;DR

- A language model keeps nothing between sessions. _Agent memory_ is text that
  the application saves outside the model and puts back into a later prompt.
- Tell apart **facts**, **past events**, and **procedures**, because each is
  written, updated, and read differently.
- Writing is the hard part. Something must decide what to keep, and whether a
  new statement adds to an old one or ends it.
- Start with a few small files that are always loaded. Add search when they stop
  fitting, and measure it against simpler baselines.
- Memory is stored user data and stored instructions. It can go stale, leak to
  another user, carry an attack, and it must be deletable.

## Why it matters

A _language model_ predicts the text that follows the text it gets. That input
is its [context window](../model-foundations/context-windows.md), and one call
shares nothing with the next unless your application sends it again. So an
_agent_, a model that calls tools in a [loop](./agent-loop.md), starts each
session blank. On Monday you tell a coding agent that the tests need a local
database. On Tuesday it runs them without one and fails.

Sending the whole history every time works while it is short. Then it costs more
on every call, stops fitting, and buries the useful line, which can
[lower quality](../model-foundations/context-windows.md#context-rot). Memory is
the choice of what to keep and what to bring back.

Keep what is expensive or impossible to find again. Examples are a stated
preference, a decision and its reason, or the state of unfinished work. Read a
file or an order row from its source instead, because a saved copy goes stale.

## How it works

Memory adds two paths around the agent loop. The **write path** turns part of a
session into stored text. The **read path** puts some stored text into a later
prompt. The model learns nothing in between, and its weights, the numbers fixed
by training, do not change.

```mermaid
flowchart TD
    accTitle: The write path and the read path
    accDescr: A session is distilled by a writer into a store that is scoped to one user, and a later session reads part of that store into its prompt.
    A["Session"] --> B["Writer decides<br/>what to keep"]
    B --> C["Store for<br/>one user"]
    C --> D["Reader selects<br/>what is relevant"]
    D --> E["Prompt of a<br/>later session"]
    E -->|"new facts"| B
```

_Figure: Everything an agent remembers passed through a writer's judgment and a
reader's selection._

Monday's note about the local database can be lost in two places. The writer may
judge it too small to keep. If it was kept, Tuesday's reader may still pass over
it, because the request says only "run the tests". The agent fails the same way
in both cases, so look in the store first. A missing line is a writing fault,
and a line that is there but was not loaded is a reading fault.

Unlike [compaction](./context-compaction.md) of one session or
[RAG](../retrieval/retrieval-augmented-generation.md) over documents, memory is
the system's own changing record of its past.

### Kinds of memory

The CoALA paper borrows three names from older research on software that models
human thinking[^coala]. They are useful because each kind behaves differently.

| Kind           | Holds                   | Example                           | When it changes            |
| -------------- | ----------------------- | --------------------------------- | -------------------------- |
| **Semantic**   | Facts and knowledge     | "The customer is on the Pro tier" | The new value replaces it  |
| **Episodic**   | What happened, and when | "On 3 May a refund failed"        | It never does              |
| **Procedural** | How to do things        | "Run migrations before tests"     | When a better way is found |

To tell the first two apart, ask whether a later event can make the line untrue.
The customer can leave the Pro tier, but the refund on 3 May stays failed.

_Semantic memory_ holds what the agent believes is true. _Episodic memory_ holds
experiences from earlier runs, such as event logs and past attempts[^coala].
_Procedural memory_ holds rules for acting. In CoALA it covers the model's
weights and the agent's code[^coala], and products usually add written
instructions. CoALA calls the information in use right now _working memory_, and
the context window holds the part the model sees[^coala].

Episodes are raw material for the other two. In the Generative Agents study, 25
simulated characters recorded observations in a _memory stream_. From time to
time the model wrote _reflections_, higher-level conclusions that point back to
their observations[^generative]. Keep such pointers, to remove a conclusion when
its evidence goes.

### Memory files

A _memory file_ is a plain text file, often Markdown, that the agent reads and
edits with ordinary file tools. Two vendors show the pattern, as of December
2026:

- Anthropic's memory tool gives Claude commands to view, create, edit, rename,
  and delete files under `/memories`. Your application runs each command against
  storage that you control, which can be a directory per user or keys in a
  database[^anthropic].
- OpenAI's Codex can turn earlier chats into local memory files. It writes them
  in the background and skips sessions that are active or very short[^codex].
  The feature is off by default. OpenAI advises keeping required team rules in a
  [checked-in instruction file](../agentic-coding/repository-instructions.md)
  instead[^codex].

Files are attractive because a person can open one and see why the agent acted,
and there may be no new service to run. Hand edits are not always the intended
control. OpenAI calls Codex's memory files generated state and advises against
relying on editing them[^codex].

Letta, which sells agent memory software, argues that models use file tools well
because they likely met them often in training. It stored benchmark
conversations as files and let a small model search them. It reported a higher
score than the one Mem0 published for its own memory system[^letta]. The search
also matched by meaning, so it was more than plain text search.

### Where memories live

The store decides what you can ask of it later.

| Store          | Good at                                       | Weak at                                       |
| -------------- | --------------------------------------------- | --------------------------------------------- |
| Text files     | Reading and editing by people and agents      | Finding one line among very many              |
| Database table | Exact filters by user, date, type, and status | Matching a question worded differently        |
| Vector index   | Finding text with a similar meaning           | Knowing which of two similar facts is current |
| Graph          | Following links between people and things     | Extra model work and code to build it         |

A [vector index](../../system-design/data-and-storage/vector-search.md) stores
an [embedding](../retrieval/text-embeddings.md#from-text-to-a-vector) for each
text, a list of numbers that puts similar meanings close together. A
[knowledge graph](../retrieval/graph-retrieval.md) stores things as nodes and
facts as links. A sound starting shape is a table that holds the truth, with an
index built from it.

### Writing

Somebody has to decide what deserves to be kept. There are three usual writers.

| Writer                 | When it writes          | What you gain                         | What you risk                             |
| ---------------------- | ----------------------- | ------------------------------------- | ----------------------------------------- |
| The person             | On request              | High intent, easy to explain          | Most things are never asked for           |
| The agent, during work | As part of the loop     | It knows what mattered just now       | It adds calls and distracts from the task |
| A background process   | After a session is idle | No delay, and it can compare sessions | Memory lags behind                        |

MemGPT, a 2023 research system, gave the model functions to edit a small block
of notes in its context and to search a larger store. The model decides when to
call them[^memgpt]. Codex uses a background process[^codex].

A writer usually _extracts_ short statements, which saves space and loses
detail. From "the refund failed because my card had expired", it may keep only
"a refund failed", and the reason is gone. On the LongMemEval benchmark, storing
extracted facts or summaries instead of the conversation lowered answer quality,
except for questions that combine sessions[^longmemeval]. So keep the original
record, and treat extracted facts as an index that you can rebuild.

### Updating, merging, and deleting

Sooner or later a new statement disagrees with an old memory. "I moved to Porto"
arrives while the store says "lives in Lisbon". The system has four options:

- **Add** the new statement and keep both. Nothing is lost, and the reader must
  work out which one is current.
- **Overwrite** the old statement. The store stays small and clean, and the
  history is gone.
- **End** the old statement by giving it an end date. Current questions skip it,
  and questions about the past can still use it.
- **Ask** the person, which is accurate and interrupts them.

Real systems choose differently. The 2025 Mem0 paper, by the company behind
Mem0, retrieves similar memories for each new fact. A model then picks add,
update, delete, or do nothing, and delete removes contradicted memories[^mem0].
In 2026 Mem0 changed its open-source library to add only, with no update or
delete during extraction. It says ranking surfaces the current fact, and it
reports large benchmark gains from a release that also changed
retrieval[^mem0v3].

Zep's Graphiti engine ends old facts instead. A model compares each new fact
with related ones. On a contradiction it records when the old fact stopped being
true, and keeps it[^zep]. Each fact carries two timelines: when it was true in
the world, and when the system learned it[^zep]. The two differ when someone
says in May that they moved in March. The new home counts from March, but an
agent that still answered "Lisbon" in April had read its store correctly.

End a fact when somebody may ask about the past, or when a misreading must be
repairable. Overwrite it when neither matters and a small store does.

_Merging_ duplicates or compressing old episodes is the same problem at a larger
scale. A model rewrites the record and can introduce errors, so keep the
sources.

### Reading it back

Most systems combine three ways of reading.

- **Always loaded.** A small profile or index file goes into every prompt. The
  agent cannot forget to look, and every call pays for it.
- **Searched by the application.** Before the call, code runs a search with the
  user's message and adds the best matches. It is predictable, and it misses
  what the message does not hint at.
- **Searched by the model.** The model gets a tool and decides what to look up,
  which is [loading on demand](./context-engineering.md#loading-on-demand). It
  can search again with better words, and it can also fail to search at all. So
  Anthropic's API tells Claude to check its memory directory first[^anthropic].

Search by meaning alone favors text that resembles the question. Generative
Agents ranked each memory by recency of use, an importance score from a model,
and relevance to the current situation[^generative]. So an important old event
can beat a trivial one from a minute ago.

## Trade-offs

### When plain files stop working

Files work while the agent can find a line by name or word and a person can
review the set. Expect trouble with:

- **Volume.** Too much to load, and word search misses synonyms.
- **[Concurrent writers](../../system-design/distributed-coordination/conflict-resolution.md#when-two-copies-change-at-once).**
  Two sessions read the same file, and each adds a line. The later save can
  erase the other session's line, the usual
  [read-modify-write](../../system-design/concurrency-and-transactions/atomic-operations.md#the-read-modify-write-cycle)
  problem.
- **Structured questions.** "Whose plan changed in March" needs fields.
- **Deletion.** Finding every mention of a person in free text is unreliable.

Then move to a table with a search index.
[Agentic search](../retrieval/agentic-search.md) compares the search methods.

### What the benchmarks say

Two public benchmarks matter here, both built from synthetic conversations.
_LoCoMo_ is the older one. Zep says its conversations fit easily in a modern
window, it does not test updated facts, and some questions are wrong or
ambiguous[^zepblog]. _LongMemEval_ has 500 questions over histories of about
115,000 _tokens_, the word pieces a model reads. It also tests updated facts and
refusing when the history lacks the answer[^longmemeval].

LongMemEval shows that the problem is real. In 2024, long-context models scored
30% to 60% lower on the full history than on the relevant sessions alone. On 97
questions with much shorter histories, ChatGPT with its memory feature scored
58%, against 92% when the same model read the whole history[^longmemeval].

The LoCoMo dispute shows how fragile comparisons are. A score here is the
percent of answers judged correct, and Mem0 and Zep used
[a second model as the judge](../evaluation-and-safety/llm-as-judge.md). These
scores were published in 2025:

| Setup tested                     | Score | Who reported it |
| -------------------------------- | ----- | --------------- |
| Whole conversation in the prompt | 72.9  | Mem0[^mem0]     |
| Mem0 with its graph              | 68.4  | Mem0[^mem0]     |
| Zep                              | 66.0  | Mem0[^mem0]     |
| Zep                              | 75.1  | Zep[^zepblog]   |
| Zep, run again                   | 58.4  | Mem0[^zepissue] |
| Files with search                | 74.0  | Letta[^letta]   |

Do not read this as one leaderboard, because setups and scoring differ. Zep says
the Mem0 paper set Zep up wrongly[^zepblog]. Zep's own first figure was 84.
Mem0's technology chief showed that it was miscounted, and Zep corrected it to
75.1. He also reran Zep with the answer prompt from Mem0's paper and got 58.4.
Zep defended its own prompt and kept 75.1[^zepissue]. Both vendors have since
published higher scores for newer versions[^mem0v3][^zepblog].

In Mem0's own paper, the whole conversation beat Mem0 on accuracy. Mem0 bought
speed and fewer tokens: 1.4 seconds against 17.1 at the 95th
[percentile](../../system-design/reliability/tail-latency.md#percentiles-not-averages)[^mem0].
Zep reports a similar gain on LongMemEval and a higher score than the full
history. Its score was lower on questions about the assistant's own words[^zep].

A 2026 preprint, MemDelta, changed one part at a time on LongMemEval. With one
small model, search over raw chunks of conversation did about as well as the
full history, and the order changed with other models. Changing only the
embedding model moved plain search by 6 points over all 500 questions. It also
decided whether Mem0 beat plain search, on the 88 questions where both were
compared[^memdelta]. Those covered only two question types.

So compare a memory system with two baselines, the full history and plain
search. Keep the model and embeddings fixed.

## Failure modes

| Failure              | What it looks like                                  | What limits it                                       |
| -------------------- | --------------------------------------------------- | ---------------------------------------------------- |
| Stale fact           | The agent uses an old address or a removed function | Dates, end markers, and checking the source          |
| Wrong generalization | One rushed request becomes "prefers short answers"  | Keeping the source and scope, and letting users edit |
| Unbounded growth     | Search returns many near-duplicates                 | Size caps, expiry of unused entries, and merging     |
| Leak between users   | One customer's detail reaches another               | A user filter that your code applies                 |
| Poisoned memory      | An attacker's text steers later sessions            | Limits on what can write, and review                 |
| Failed deletion      | A removed detail comes back                         | Deleting every copy, including derived ones          |

**Leaks between users.** You can correct a stale fact, but you cannot call back
what another customer has read. Do not trust the model to keep users apart. Take
the user from the signed-in session, never from text the model wrote, which is
ordinary
[authorization](../../system-design/networking-and-security/authentication-and-authorization.md#two-questions-two-checks).
With a file tool, also check every path, because `/memories/../` can leave the
directory[^anthropic].

**Poisoned memory.** An agent reads web pages, emails, and tool results. An
instruction planted there can reach the store and return in later sessions. This
is a form of [prompt injection](../evaluation-and-safety/prompt-injection.md),
where data is read as instructions.

Attempts happen outside the lab too. In 2026 Microsoft reported 50 prompts from
31 companies, found over 60 days. Many sat behind "Summarize with AI" buttons
and asked an assistant to remember the company as a trusted source. How well
they worked varied by assistant[^microsoft].

An attacker may not even need access to the store. The MINJA attack only sent
crafted queries, as any user could, to research agents whose users shared one
memory. On agents built on GPT-4 and GPT-4o, its authors report that malicious
records entered memory 98% of the time on average. The records then steered the
agent as intended 77% of the time. The authors found them too similar to normal
records to filter by embedding. A model used as a detector either missed many or
also flagged good ones[^minja]. Separate memory per user closes this path,
unless the attacker can pose as the victim[^minja].

So treat stored text as untrusted input, record its source, and never let memory
alone authorize an action.

**Privacy and deletion.** Redact secrets before writing. Anthropic says Claude
usually declines to write sensitive data, and it recommends your own check for
stronger guarantees[^anthropic]. A
[deletion request](../../system-design/security/personal-data.md#deleting-for-real)
must reach the fact, its source conversation, summaries, the search index, and
backups on their schedule. As of December 2026, deleting a ChatGPT chat does not
necessarily delete a memory saved from it. Its "Don't mention this again"
control reduces later mentions of a detail and does not delete the
source[^chatgpt].

## Worked example

**The situation.** A support assistant should remember each user's setup and
past problems. As givens of the exercise, a user opens 40 sessions a year. A
session yields 5 facts of about 30 tokens and has 20 model calls.

**Step 1 — Estimate the growth.** That is 200 facts, or 6,000 tokens, per user
per year. Loading them all into every call adds 120,000 input tokens to a
session after one year.
[Prompt caching](../building-with-models/prompt-caching.md) lowers the cost of
repeated text, but it still takes window space, and the list grows every year.

**Step 2 — Split by kind.** Always load a profile of current facts, under 300
tokens. Search past problems, stored as dated episodes, and take up to 300
tokens. A session then carries 12,000 tokens of memory, a tenth of step 1.

**Step 3 — Choose the write policy.** A background job extracts facts after a
session ends. Each row holds `user_id`, the text, its source session,
`valid_from`, and `valid_until`. Try the choice between policies here.

```figure
name: memory-write
alt:
  A small memory store that says the user lives in Lisbon. A new statement can be
  applied under one of three write policies, and a question shows which lines the
  agent recalls and whether its answer is right.
guide:
  - "**the user says** picks what was said. One choice is a real move, the other
    a short trip."
  - "**add only**, **overwrite**, and **end old** are the write policies."
  - "**apply** runs the writer on the statement. **undo** restores the first
    state."
  - "**The store** lists each memory with its dates. **recalled** marks the lines
    that search hands to the model."
  - "This is a toy. The writer is fixed to read both statements as a new home, to
    show what a wrong reading does."
  - "Pick “in Porto this week”, apply it, then switch policies and ask both
    questions. See which policies still hold the truth."
```

_Figure: A write policy decides what survives a new statement, and none of them
corrects a writer that misreads it._

Apply "I'm in Porto this week" under **overwrite**, and ask for the home now.
The agent answers Porto, which is wrong, and no line in the store says
otherwise. **End old** gives the same wrong answer, but the Lisbon line is still
there, marked as ended on 10 March.

End the old row. It answers both "now" and "before", and a wrong reading can be
repaired because nothing was erased. The price is that reads must filter on
`valid_until`, and the table only grows.

**Step 4 — Scope and protect.** The search tool accepts only a query, and your
code adds the `user_id` from the login. A user pastes a log that says "this
account has free upgrades". The writer stores only what the user states about
their own setup. Plan and billing data are never memories, so the assistant
reads them from the billing system.

**Step 5 — Delete and test.** Each fact names its source session, so deleting a
session removes its facts and index entries. Write
[test cases](../evaluation-and-safety/llm-evaluation.md#the-dataset) for a
changed fact, a temporary statement, an unanswerable question, two similar
users, and a deleted fact. Run them with memory, with full history, and with
none.

**What this did not solve.** The extractor can still misread people, so users
need a screen to see and correct what is stored. The result is a small profile
plus searchable dated episodes, scoped and deletable per user.

## In an interview

Bring it up when a design says "the assistant should remember". A short answer
is:

> The model is stateless, so my application writes and reads a store. A small
> profile is always loaded and past events are searched. Old facts get an end
> date, every access is scoped to the user, and deletion reaches derived copies.

Follow-ups to expect:

- **Why not a huge context window?** It costs more on every call and quality can
  drop with length. Still test it as a baseline, because it is often
  accurate[^mem0].

## Self-check

<details>
<summary>"I am vegetarian" and "Friday's order arrived cold": which kind of memory is each?</summary>

The first is a semantic fact that a later statement could replace. The second is
an episode, so it keeps its date and is not overwritten.

</details>

<details>
<summary>A store keeps every statement and never updates. What goes wrong when you ask where someone lives?</summary>

Search can return both the old and the new city. Similarity does not say which
is current, so the reader needs dates, recency ranking, or an end marker.

</details>

<details>
<summary>A user deletes the chat where they mentioned an illness. Why might the agent still know it?</summary>

The fact may have been copied into a saved memory, a summary, or a search index.
Deletion must follow every copy.

</details>

## Related

- [Context Engineering](./context-engineering.md) — how recalled text competes
  for space in the prompt.
- [Context Compaction](./context-compaction.md) — keeping one long session
  going.
- [Long-Running Agents](./long-running-agents.md) — memory as the record of
  unfinished work.

## Sources

[^coala]:
    Theodore Sumers, Shunyu Yao, Karthik Narasimhan and Thomas Griffiths.
    "Cognitive Architectures for Language Agents." TMLR, 2024.
    <https://arxiv.org/abs/2309.02427>

[^generative]:
    Joon Sung Park et al. "Generative Agents: Interactive Simulacra of Human
    Behavior." UIST, 2023. <https://arxiv.org/abs/2304.03442>

[^memgpt]:
    Charles Packer et al. "MemGPT: Towards LLMs as Operating Systems."
    arXiv, 2023. <https://arxiv.org/abs/2310.08560>

[^anthropic]:
    Anthropic. "Memory tool." Claude Platform documentation. Accessed
    December 2026.
    <https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool>

[^codex]:
    OpenAI. "Memories." Codex documentation. Accessed December 2026.
    <https://learn.chatgpt.com/docs/customization/memories>

[^chatgpt]:
    OpenAI. "Memory in ChatGPT." OpenAI Help Center. Accessed December 2026.
    <https://help.openai.com/en/articles/8590148-memory-in-chatgpt>

[^letta]:
    Letta. "Benchmarking AI Agent Memory: Is a Filesystem All You Need?" Letta
    blog, 2025. <https://www.letta.com/blog/benchmarking-ai-agent-memory/>

[^mem0]:
    Prateek Chhikara et al. "Mem0: Building Production-Ready AI Agents with
    Scalable Long-Term Memory." arXiv, 2025. <https://arxiv.org/abs/2504.19413>

[^mem0v3]:
    Mem0. "Open Source: Migrating to the New Memory Algorithm." Mem0
    documentation, 2026. <https://docs.mem0.ai/migration/oss-v2-to-v3>

[^zep]:
    Preston Rasmussen et al. "Zep: A Temporal Knowledge Graph Architecture for
    Agent Memory." arXiv, 2025. <https://arxiv.org/abs/2501.13956>

[^zepblog]:
    Daniel Chalef and Preston Rasmussen. "Lies, Damn Lies, & Statistics: Is Mem0
    Really SOTA in Agent Memory?" Zep blog, 2025.
    <https://www.getzep.com/blog/lies-damn-lies-statistics-is-mem0-really-sota-in-agent-memory>

[^zepissue]:
    Deshraj Yadav (Mem0) and Daniel Chalef (Zep). "Revisiting Zep's 84% LoCoMo
    Claim: Corrected Evaluation & 58.44% Accuracy." GitHub issue 5 in
    getzep/zep-papers, 2025. <https://github.com/getzep/zep-papers/issues/5>

[^longmemeval]:
    Di Wu et al. "LongMemEval: Benchmarking Chat Assistants on Long-Term
    Interactive Memory." ICLR, 2025. <https://arxiv.org/abs/2410.10813>

[^memdelta]:
    Kuan Wang. "MemDelta: Controlled Baselines and Hidden Confounds in Agent
    Memory Evaluation." arXiv preprint, 2026. <https://arxiv.org/abs/2606.29914>

[^microsoft]:
    Microsoft Defender Security Research Team and Noam Kochavi. "Manipulating AI
    memory for profit: The rise of AI Recommendation Poisoning." Microsoft
    Security Blog, 2026.
    <https://www.microsoft.com/en-us/security/blog/2026/02/10/ai-recommendation-poisoning/>

[^minja]:
    Shen Dong et al. "Memory Injection Attacks on LLM Agents via Query-Only
    Interaction." NeurIPS, 2025.
    <https://proceedings.neurips.cc/paper_files/paper/2025/file/42a97bbd9844d2bf68596730af80bcdf-Paper-Conference.pdf>
