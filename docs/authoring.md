# Authoring

The contract every entry follows, and the pipeline that produces one. It is
enforced by `pnpm check:content`
([`scripts/lib/contract.ts`](../scripts/lib/contract.ts)); when the check and
this document disagree, this document wins and the check is fixed. The reasons
are in [ADR-004](../decisions/ADR-004-entry-contract.md).

## What an entry is for

An entry is read twice: once to **learn** the concept, and many times to
**review** it — before an interview, a design review, or a decision. So every
entry is layered: the idea in a minute, then the mechanics, then the judgment.

Four tests decide whether an entry is done:

1. **Review test.** Reading only the TL;DR and the figures brings the concept
   back.
2. **Explain test.** After the body, the reader can explain _why_ it works, not
   only what it is.
3. **Apply test.** After the worked example, the reader could solve a similar
   problem on their own.
4. **Trust test.** Every factual claim traces to a source, and nothing is stated
   more confidently than its source allows.

## Frontmatter

```yaml
---
title: Consistent Hashing
summary: One sentence that says what it is and why it matters.
type: concept
status: draft
tags: [partitioning, hashing]
last-verified: 2026-11-19
---
```

| Field           | Rule                                                                             |
| --------------- | -------------------------------------------------------------------------------- |
| `title`         | The concept's name. The `#` heading in the body must match it.                   |
| `summary`       | One sentence, at most 200 characters. Shown under the title and in search.       |
| `type`          | The [entry type](#entry-types). It decides the sections.                         |
| `status`        | `draft` or `reviewed` — see [Status](#status).                                   |
| `tags`          | A non-empty list of `kebab-case` tags. Reuse existing tags first.                |
| `last-verified` | The date (`YYYY-MM-DD`) the facts were last checked against sources.             |
| `covers`        | Technology entries only, required: the product and version described.            |
| `aliases`       | Optional. Other names for the entry — see [Cross-references](#cross-references). |
| `terms`         | Optional. Sub-topics this entry is the home of, each with its heading.           |
| `requires`      | Optional. Entries to read first, as relative paths.                              |

Index pages (`README.md`) need only `title` and `summary`.

## Entry types

An entry type is a fixed list of `##` sections in a fixed order. No other `##`
headings are allowed; use `###` inside a section for structure.

### Concept

Template: [`templates/concept.md`](./templates/concept.md).

| Section           | Required | Answers                                                           |
| ----------------- | -------- | ----------------------------------------------------------------- |
| `TL;DR`           | yes      | The whole idea in three to five bullets. Written last.            |
| `Why it matters`  | yes      | The problem that makes the concept necessary.                     |
| `How it works`    | yes      | The mechanics, built up step by step.                             |
| `Trade-offs`      | yes      | What it costs, its variants, and the alternatives to it.          |
| `Failure modes`   | no       | How it breaks, and what each failure looks like.                  |
| `In practice`     | no       | Where real systems use it, with sources.                          |
| `Worked example`  | yes      | A realistic problem solved step by step with the entry's ideas.   |
| `In an interview` | yes      | When to bring it up, how to say it, and the follow-ups to expect. |
| `Self-check`      | yes      | Questions with hidden answers, for active recall.                 |
| `Related`         | no       | Links to neighboring entries, each with a reason to follow it.    |
| `Sources`         | yes      | The footnotes — see [Sources](#sources).                          |

### Technology

Template: [`templates/technology.md`](./templates/technology.md). A technology
entry describes one product — a database, a broker, a proxy — well enough to
choose it, defend the choice, and know where it stops. It is not a tutorial: no
installation steps, and commands only where they make a mechanism concrete.

| Section                    | Required | Answers                                                          |
| -------------------------- | -------- | ---------------------------------------------------------------- |
| `TL;DR`                    | yes      | What it is and when to reach for it, in three to five bullets.   |
| `What it is`               | yes      | The problem it was built for, and the promise it makes.          |
| `How it works`             | yes      | Its data model and architecture: how a write and a read travel.  |
| `What it is good at`       | yes      | The workloads it fits, each with the mechanism that makes it so. |
| `Limits and failure modes` | yes      | What it does not do, where it bends, and how it breaks.          |
| `Operating it`             | no       | The few settings and numbers that decide how it behaves.         |
| `Choosing it`              | yes      | When to pick it, when not to, and what to weigh it against.      |
| `Worked example`           | yes      | A realistic problem solved with it, step by step.                |
| `In an interview`          | yes      | When to name it, how to say it, and the follow-ups to expect.    |
| `Self-check`               | yes      | Questions with hidden answers, for active recall.                |
| `Related`                  | no       | The concepts it implements and the technologies beside it.       |
| `Sources`                  | yes      | The footnotes — see [Sources](#sources).                         |

- **`covers` names the version**: `covers: PostgreSQL 18`. Products change;
  every limit, default, and number is true of that version, and is cited to that
  version's documentation where one exists.
- **Link the concepts, do not re-teach them.** A technology entry says how the
  product implements replication or indexing in a sentence, and links the
  concept entry for the idea itself.
- **Prefer the vendor's own documentation, papers, and engineering posts** by
  the people who built or run it. A benchmark is quoted with its hardware and
  date, or not at all.
- **No comparisons by adjective.** "Faster" and "more scalable" need a number, a
  mechanism, or a source.

### Problem

Template: [`templates/problem.md`](./templates/problem.md). A problem entry is
one interview question answered in full: a design case ("Design a chat system")
or a focused question ("How do you keep a cache and a database consistent?"). It
applies the concept entries; it never re-teaches them.

| Section           | Required | Answers                                                           |
| ----------------- | -------- | ----------------------------------------------------------------- |
| `TL;DR`           | yes      | The recommended answer and why it wins, in three to five bullets. |
| `The problem`     | yes      | The question as asked, and what makes it hard.                    |
| `Requirements`    | yes      | What the system must do, how well, and what is out of scope.      |
| `Estimates`       | no       | The numbers that decide the design. Skipped when none do.         |
| `Three solutions` | yes      | Three real answers, one `###` each — see the rules below.         |
| `Comparison`      | yes      | One table: the three against the requirements.                    |
| `Recommendation`  | yes      | The one to pick, why, and what would change the answer.           |
| `Failure modes`   | no       | How the recommended design breaks, and what limits each failure.  |
| `In an interview` | yes      | How to drive the conversation, what to say, and the follow-ups.   |
| `Self-check`      | yes      | Questions with hidden answers, for active recall.                 |
| `Related`         | no       | The concept and technology entries the answer rests on.           |
| `Sources`         | yes      | The footnotes — see [Sources](#sources).                          |

- **Assume nothing, explain everything.** The reader may meet every part here
  for the first time, so the page must make sense without following a link:
  - **State each assumption, and why it is reasonable** — "we assume a reader
    tolerates a five-second-old count, because nobody acts on it". An unstated
    assumption is a defect.
  - **Say what each component is and why it is there** the first time it
    appears, in one or two plain sentences, then link its entry for the depth.
    "Put Kafka in front" explains nothing.
  - **Walk the main request through each solution** step by step: who calls
    whom, what is stored, what the user sees.
  - **Give the reason with every choice and every number**: why this store, this
    key, this timeout, and what would go wrong with the obvious alternative.
  - **Define a term or an acronym where it first appears.**
- **Exactly three solutions, all defensible.** Each is one a competent engineer
  would ship under some set of requirements. A strawman teaches nothing. Order
  them from the simplest to the most involved.
- **Each solution says the same things**: how it works, with a figure when it
  has a shape; what it is good at; what it costs; and where it breaks.
- **One recommendation, tied to the requirements.** Say which requirement
  decided it, and which change to the requirements would pick another solution.
- **The givens are givens.** Traffic, sizes, and targets are stated as the
  exercise's own. A real company's design is described only with a citation, and
  never as "how X does it" from recall.
- **Estimates are derived in the text**, step by step, from the givens.

#### The worked example

"In practice" says where real systems use the concept. The **worked example**
puts the reader in the chair: one realistic problem, solved from start to end
with what the entry just taught.

- **Open with the situation**: a system, a constraint, and a goal a reader will
  recognize from real work. State the givens, and say plainly that they are
  givens of the exercise — an invented scenario is never presented as a real
  company's system. If it retells a real system, every detail is cited.
- **Solve it in numbered steps.** Each step applies one idea from the entry: the
  mechanism, then a trade-off decided, then a failure mode checked.
- **Use numbers.** Every number is derived in the text, quoted from a cited
  source, or produced by a script in `scripts/experiments/`.
- **Show at least one figure**, and prefer an interactive one when the reader
  can try the decision themselves.
- **End with what the concept did not solve**, and the result in one sentence.

Self-check questions use `<details>`, with a blank line after the `<summary>` so
the answer is parsed as Markdown:

```md
<details>
<summary>What moves when a node joins?</summary>

Only the keys between the new node and its predecessor.

</details>
```

## Writing style

- **Lead with the problem.** Show what goes wrong without the concept before
  explaining the concept.
- **Build up.** One new idea per paragraph, each resting on the one before.
  Start with the simplest version that is true; add the complications after.
- **Define a term where it first appears**, in italics, and use that one term
  from then on.
- **Be concrete.** Prefer an example, a number, or a figure to an adjective.
  Every number has a source or a script behind it.
- **Say why.** A rule without its reason is forgotten; give the reason in the
  same sentence.
- **Plain, direct sentences.** Active voice, present tense, no filler, no hype.
  If a sentence can be cut without losing meaning, cut it.
- **Show it.** Reach for a figure when the idea has shape, sequence, or
  magnitude, and for an **interactive** one whenever the idea is a mechanism the
  reader can operate — see [figures](./figures.md).
- **Explain by showing** — see [explanation](#explanation).
- **Use plain language that sounds like a person** — see
  [plain language](#plain-language).
- **Code is minimal.** The fewest lines that make the point, in a named
  language, correct as written.
- **Callouts are rare.** Use a [callout](#markdown) for the one thing a reader
  must not miss, not for emphasis.
- **Link generously** to other entries, with relative links to the `.md` file.

### Explanation

A page can be correct, short, and still teach nothing. These rules are for the
passages that explain: the problem, the mechanism, the trade-offs, and the
failures. A summary, a cheat sheet, or a self-check stays brief. The
[explain](../.ai/skills/explain/SKILL.md) skill applies them to a page.

- **Carry one situation through the section.** Give it real values: a key, a
  price, a time. Give it a person when somebody notices the damage. Come back to
  it, instead of inventing a new one for each point.
- **Start with the simplest thing that could work.** Show it working, then name
  what is wrong with it. Each mechanism answers one of those faults. What it
  leaves unsolved is the reason for the next section.
- **Show it, then name it.** The reader sees the thing happen and then gets the
  word for it. Add the other names the field uses. Say so when a word misleads,
  or means something else next door.
- **Trace one case.** Follow a single request, row, or token through every step,
  with its value at each one. A rule about any case comes after the trace.
- **Do the sum on the page.** State the givens, show the arithmetic, and say
  what the result means next to the alternative. A number alone is not large or
  small.
- **Give each guarantee its edge.** Say what it promises, to whom, and the
  nearest thing it does not promise.
- **Rank the damage.** Say which failure is a nuisance and which one loses data
  or money. The reader has to know where to be careful.
- **Finish the trade-off.** Say what you gain, what you pay, and the condition
  under which you would choose it. "It depends" has to say on what.
- **Separate the neighbors.** When readers mix up two ideas, put them side by
  side, and give the one question that tells them apart.
- **Weigh the evidence.** Say what a study measured, when, and where it is weak.
  Give a common belief a fair hearing before you correct it.
- **Use the figure.** The text walks through it and names its parts
  ([figures](./figures.md#walking-through-a-figure)).

The sources still bind. An invented situation is a given of the page, and never
a claim about a real system. A number in it is a given, or is derived in the
text.

### Plain language

Many readers have English as a second language, and many read on a phone. Two
standards apply to every page, in this order.

**First, clear.** The structure follows Simplified Technical English
(ASD-STE100), in its form for explanatory text:

- A sentence has at most 25 words and one idea. A step in a procedure has at
  most 20.
- No semicolons. Write two sentences.
- Say who does what: "the leader sends the log", unless the actor is unknown or
  does not matter.
- Use the simple verb ("remove", "start", "analyze"), in the present or the
  simple past where that loses nothing.
- One name for one thing, on the whole page. Define a technical term once.
- Three or more steps or conditions are a list. A paragraph has one topic and at
  most six sentences.

**Then, human.** Write the way a good senior colleague explains at a whiteboard:

- Show the reasoning in the connecting words: "because", "so", "which means".
- Vary the length of sentences. A row of clipped ones is as tiring as a long
  one.
- Join clauses with words or a full stop, not with a dash in every other
  sentence.
- Skip the "not X but Y" contrast unless somebody really believes X.
- Stop when the point is made: no closing line that repeats the paragraph, no
  third item for rhythm, no announcement of what comes next.

**When they disagree,** accuracy wins over both. A hedge, a condition, or a
limit is never cut to shorten a sentence. Sentence length and the named actor
follow the first list; rhythm and word choice follow the second.

### Markdown

Entries are GitHub-flavored Markdown, so they read correctly on GitHub and on
the site. Beyond the basics:

- **Callouts** use GitHub's alert syntax: `> [!NOTE]`, `> [!TIP]`,
  `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`.
- **Figures** are fenced blocks — `mermaid`, `chart`, `figure` — followed by a
  caption. See [figures](./figures.md).
- **Links** between entries are relative paths to the `.md` file
  (`./sharding.md#choosing-a-shard-key`); the site rewrites them. Content links
  never leave `content/`.
- **Images** live in a directory named after the entry, beside it, and always
  have alt text.

## Sources

- **Cite with footnotes.** Put `[^key]` after the claim, and define every source
  under `## Sources` with authors, title, venue, year, and a link.
- **Every source is cited; every citation has a source.** The check enforces
  both directions.
- **Prefer primary sources**: the paper, the specification, the official
  documentation, the engineering post by the people who built it. A secondary
  explanation is a lead to the primary source, not a substitute for it.
- **Numbers need provenance.** A number is quoted from a cited source, or
  produced by a script committed under `scripts/experiments/` and named in the
  figure's `source`.
- **Never fabricate** a fact, a quote, a number, or a source. What cannot be
  verified is left out, or marked `[unverified]` while the entry is a draft.
- **`last-verified`** is the date someone last opened every source and checked
  every claim. An entry not verified for a year is reported as stale.

## Cross-references

The handbook is a graph, not a list: every idea has one home, and every other
entry points to it.

- **One home per topic.** A topic is explained in exactly one entry. Any other
  entry that needs it gives one sentence and a link. If two entries explain the
  same thing, one of them is wrong.
- **Link on first mention.** The first time an entry leans on another entry's
  idea, the words are a link to that entry, or to the section inside it
  (`./replication.md#failover`).
- **`Related` gives the reason.** Each link there says why a reader would follow
  it from here.
- **`requires` names what to read first** — the entries without which this one
  does not make sense. Keep it to the true prerequisites, usually one to three.
  The site shows them under the title as "Read first". They cannot form a cycle.
- **`aliases` are the entry's other names**: `dogpile effect` for Cache
  Stampede, `2PC` for Two-Phase Commit. Search finds the entry by any of them.
- **`terms` are the sub-topics the entry is the home of**, each with the heading
  that explains it:

  ```yaml
  aliases: [index, indexes]
  terms:
    B-tree: "#b-trees"
    LSM tree: "#lsm-trees"
  requires:
    - ./data-modeling.md
  ```

  Add a term when a reader might look for it by name and it has no entry of its
  own. When it later gets its own entry, the term moves there.

- **A name has one home.** A title, alias, or term may belong to one entry only;
  the check refuses a second claim.

Two things are generated from these, so nothing is maintained by hand:
**"Referenced by"**, at the end of every entry, lists the entries that link to
it; and the **Index of Terms** lists every title, alias, and term in
alphabetical order.

## Booklets

A booklet is a short book in `content/booklets/<slug>/`: read in order, on the
web or as a PDF ([ADR-016](../decisions/ADR-016-booklets.md)). Its chapters
follow the same rules as entries for style, plain language, sources,
originality, figures, and status. This section holds what differs.

### The index

The booklet's `README.md` has `title`, `summary`, and `status`. The text before
its first `##` is the preface. Each `##` is a part, and lists its chapters in
reading order. A part whose name starts with "Part" gets a page of its own in
the PDF. A planned chapter is a line without a link.

A booklet needs a [scene for its cover](./design.md#booklets) before it is
published, and it is **published whole**. Until its `status` is `reviewed`,
`pnpm dev` shows it and the site leaves it out. Only the author sets that
status, and the check refuses it while a chapter is planned or still a draft.

### The chapters

A chapter's frontmatter has the shared fields and `chapter`: its number, or the
letter of an appendix. Its type decides its `##` sections:

| Type       | For                                   | Sections, in order                                                                                                                                                                                                                               |
| ---------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `chapter`  | Teaching a subject                    | TL;DR, Why it matters, How it works, Worked example, Trade-offs and failure modes, Tips and tricks, Cheat sheet, Self-check, Exercises, Mini-project, Sources, Further reading                                                                   |
| `role`     | Postgres in the place of another tool | TL;DR, The problem, Requirements, How it works, Three solutions (exactly three `###`), Comparison, Recommendation, Failure modes, Observe it, When to leave Postgres, Cheat sheet, Self-check, Exercises, Mini-project, Sources, Further reading |
| `open`     | A chapter with a plan of its own      | Its own, and at least one source                                                                                                                                                                                                                 |
| `appendix` | Solutions, cheat sheets, a glossary   | Its own                                                                                                                                                                                                                                          |

Template: [`templates/chapter.md`](./templates/chapter.md).

- **A chapter may teach what an entry owns.** This is the one exception to
  [one home per topic](#cross-references). It uses its own words and the
  booklet's example, and links to the entry. When a fact is corrected in one,
  check the other.
- **`terms` fill the index at the back of the PDF**, each with the heading that
  explains it. Several chapters may name the same term. Quote a name that YAML
  reads as a value: `"NULL"`. There are no `aliases` or `requires`.
- **Name the chapter in a cross-reference**, because the PDF adds its page: a
  link whose text is "chapter 7" prints as "chapter 7 (page 88)".
- **No interactive figures.** Paper cannot run them. Page layouts and plans are
  [drawings in text](./figures.md#drawings-in-text).
- **Solutions go in an appendix**, so a reader does not see them by accident.
- **Files a reader runs**, such as a seed script, live beside the chapters, and
  a chapter links to them. Markdown under the booklet's `code/` directory, such
  as a library's `README.md`, is one of these files and not a chapter.

The stages are those of the [pipeline](#pipeline), run for each chapter by the
[write-booklet](../.ai/skills/write-booklet/SKILL.md) skill.

## Originality

Grimoire is written in its own words. Other handbooks, courses, and articles —
including paid ones — may show which topics matter and may be cited, but their
text, structure, examples, and figures are never copied or closely paraphrased.
Draw figures from scratch; quote sparingly and with attribution.

## Status

| Status     | Means                                                                       |
| ---------- | --------------------------------------------------------------------------- |
| `draft`    | Written, not yet trusted. May carry `[unverified]` and `TODO` markers.      |
| `reviewed` | Checked against its sources, passes the four tests, accepted by the author. |

Only the author moves an entry to `reviewed`. An AI reviewer can recommend it;
it cannot grant it. A `reviewed` entry cannot carry `[unverified]` or `TODO`
markers. Any substantive change to a `reviewed` entry goes through
[verification](#verification) again. A correction keeps the status.

## Verification

One mistake costs the reader's trust in every other page. So each page is
verified before it is reviewed, by a **fresh reader** who did not write it
([ADR-017](../decisions/ADR-017-verification-stage.md)). The
[verify-entry](../.ai/skills/verify-entry/SKILL.md) skill has the method.

The reader opens every source, and finds the passage behind each cited sentence.
They redo every sum, run the page's scripts, and play the worked example
through. They compare the text with its figures, and with the other pages that
state the same fact.

- **Look for the lost condition first.** Most mistakes are true statements
  without their limit, or claims stronger than their source. Ask of each
  guarantee and each number when it is false. A default, a version, a setting,
  and a scale belong in the sentence.
- **Fix a mistake when you find it**, old or new, in your task or outside it.
  The source decides what is right, so nobody has to be asked. Make the smallest
  change that is true. Report what you changed and why.
- **Follow it to the end.** The same mistake is often in the summary, a table, a
  figure, a script, a self-check, and a neighboring page. Search for all of
  them.
- **Change nothing without evidence.** A wrong fix is worse than an old mistake.
  Measured output is never edited to fit the text.
- **Say what was not checked.** A source that nobody could open is reported, and
  then `last-verified` does not move.

## Pipeline

An entry moves through seven stages. Each has one output and one gate; nothing
skips a gate.

| #   | Stage    | Output                                             | Gate                                                   |
| --- | -------- | -------------------------------------------------- | ------------------------------------------------------ |
| 1   | Scope    | Title, slug, section, the questions it must answer | The author agrees it is one entry, in the right place  |
| 2   | Research | A research pack: claims, each tied to a source     | Every planned claim has a primary source or is dropped |
| 3   | Outline  | Sections, key points, and the planned figures      | The author approves the outline                        |
| 4   | Draft    | The entry, `status: draft`, listed in its index    | `pnpm check` passes                                    |
| 5   | Verify   | The corrected entry, and a report                  | A fresh reader opened every source, and none disagrees |
| 6   | Review   | Findings against this contract and the sources     | No blocking finding remains                            |
| 7   | Accept   | `status: reviewed`, `last-verified` set            | The author says so                                     |

Scope, research, and outline are working material: they live in
`.ai/workspace/<slug>/` (gitignored) or in the author's head, never in
`content/`. The entry itself is the only durable output.
