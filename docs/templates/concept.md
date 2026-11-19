# Concept Entry Template

Copy the block below to `content/<domain>/<section>/<slug>.md`, then link the
new file from that directory's `README.md`. `aliases`, `terms`, and `requires`
are optional — delete the ones that do not apply. The contract is
[`docs/authoring.md`](../authoring.md); figures follow
[`docs/figures.md`](../figures.md).

````md
---
title: <Concept Name>
summary: <One sentence: what it is and why it matters. At most 200 characters.>
type: concept
status: draft
tags: [<kebab-case>, <tags>]
last-verified: YYYY-MM-DD
aliases: [<other names for this concept, if any>]
terms:
  <Sub-topic this entry is the home of>: "#<its-heading>"
requires:
  - ./<entry-to-read-first>.md
---

# <Concept Name>

## TL;DR

- <What it is, in one sentence.>
- <The property that makes it worth using.>
- <What it costs, or where it stops working.>
- <When to reach for it.>

## Why it matters

<The problem, shown concretely: what goes wrong without this concept.>

## How it works

<The simplest true version first. One new idea per subsection.>

### <First mechanism>

```mermaid
sequenceDiagram
    accTitle: <Short name of the diagram>
    accDescr: <What it shows, in one sentence.>
    participant A as <Role>
    participant B as <Role>
    A->>B: <message>
```

_Figure: <The takeaway — what the reader should notice.>_

## Trade-offs

<What it costs. Variants in a table. The alternatives, and when each wins.>

## Failure modes

- **<Failure>.** <What it looks like, and what limits the damage.>

## In practice

- **<System>** <how it uses the concept>[^source-key].

## Worked example

**The situation.** <A realistic system, a constraint, and a goal. Say which
numbers are givens of the exercise.>

**Step 1 — <Apply the mechanism>.** <What it does here, with numbers.>

**Step 2 — <Decide a trade-off>.** <The choice, and why.>

**Step 3 — <Check a failure>.** <What breaks, and what limits it.>

```figure
name: <module-name>
alt: <What the figure shows, for a reader who cannot run it.>
guide:
  - "**<A mark>** is <what it means>."
  - "**<A color or outline>** means <what it tells you>."
  - "Try <an action> and watch <what changes>."
```

_Figure: <The takeaway.>_

**The result.** <One sentence. Then what the concept did not solve.>

## In an interview

**Bring it up when** <the situation that calls for it>.

**Say it in one breath:** "<The sentence you would actually say.>"

**Expect these follow-ups:**

- <Question>

## Self-check

<details>
<summary><A question that tests understanding, not recall of a phrase></summary>

<The answer, with the reasoning.>

</details>

## Related

- [<Entry>](./<entry>.md) — <why to read it next>.

## Sources

[^source-key]:
    <Authors>. "<Title>." <Venue>, <Year>. <https://example.com/primary-source>
````
