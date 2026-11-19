# Technology Entry Template

Copy the block below to `content/<domain>/<section>/<slug>.md`, then link the
new file from that directory's `README.md`. `aliases`, `terms`, and `requires`
are optional — delete the ones that do not apply. The contract is
[`docs/authoring.md`](../authoring.md#technology); figures follow
[`docs/figures.md`](../figures.md).

````md
---
title: <Product Name>
summary: <One sentence: what it is and what it is for. At most 200 characters.>
type: technology
status: draft
tags: [<kebab-case>, <tags>]
last-verified: YYYY-MM-DD
covers: <Product and version the facts describe, e.g. PostgreSQL 18>
aliases: [<other names, if any>]
terms:
  <Feature this entry is the home of>: "#<its-heading>"
requires:
  - ../core-concepts/<concept-to-read-first>.md
---

# <Product Name>

## TL;DR

- <What it is, in one sentence.>
- <The mechanism that makes it good at its job.>
- <Its hardest limit.>
- <When to reach for it, and when not to.>

## What it is

<The problem it was built to solve, and the promise it makes. One short
paragraph on where it sits in a system.>

## How it works

<The data model first, then the path of a write and the path of a read. Link the
concept entries instead of re-explaining them.>

### <Data model>

### <Architecture>

```mermaid
sequenceDiagram
    accTitle: <Short name of the diagram>
    accDescr: <What it shows, in one sentence.>
    participant C as Client
    participant S as <Component>
    C->>S: <message>
```

_Figure: <The takeaway — what the reader should notice.>_

## What it is good at

- **<Workload>.** <Why: the mechanism above that makes it fit>[^source-key].

## Limits and failure modes

- **<Limit or failure>.** <What it looks like, the number where it starts if
  there is one, and what limits the damage>[^source-key].

## Operating it

<The few settings and numbers that decide how it behaves. A table works well.>

## Choosing it

**Reach for it when** <the conditions>.

**Look elsewhere when** <the conditions>, and what to weigh instead:

| Instead of it | When                  |
| ------------- | --------------------- |
| <Alternative> | <The deciding factor> |

## Worked example

**The situation.** <A realistic system, a constraint, and a goal. Say which
numbers are givens of the exercise.>

**Step 1 — <Model the data>.** <How the problem maps onto its data model.>

**Step 2 — <Size it>.** <The numbers, against its documented limits.>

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

**The result.** <One sentence. Then what the product did not solve.>

## In an interview

**Name it when** <the requirement that calls for it>.

**Say it in one breath:** "<The sentence you would actually say.>"

**Expect these follow-ups:**

- <Question>

## Self-check

<details>
<summary><A question that tests understanding, not recall of a phrase></summary>

<The answer, with the reasoning.>

</details>

## Related

- [<Concept>](../core-concepts/<entry>.md) — <the idea this product implements>.
- [<Technology>](./<entry>.md) — <how it differs, and when to prefer it>.

## Sources

[^source-key]:
    <Authors or organization>, "<Title>", <venue or documentation set and
    version>, <year>. <https://…>
````
