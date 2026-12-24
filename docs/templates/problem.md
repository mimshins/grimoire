# Problem Entry Template

Copy the block below to `content/<domain>/interview-problems/<slug>.md`, then
link the new file from that directory's `README.md`. `requires` is optional; a
problem entry declares no `terms`. The contract is
[`docs/authoring.md`](../authoring.md#problem); figures follow
[`docs/figures.md`](../figures.md).

````md
---
title: <Design a Chat System, or the question as an interviewer asks it>
summary: <One sentence: the question and what decides the answer. At most 200 characters.>
type: problem
status: draft
tags: [<kebab-case>, <tags>]
last-verified: YYYY-MM-DD
requires:
  - ../<section>/<concept-the-answer-rests-on>.md
---

# <The same title>

## TL;DR

- <The recommended answer, in one sentence.>
- <The requirement that decides it.>
- <What it costs.>
- <When another solution wins instead.>

## The problem

<The question as asked. Then what makes it hard: the tension between two
requirements that a naive design cannot satisfy.>

## Requirements

**It must:** <the few functions that matter>.

**How well:** <latency, availability, consistency, and scale targets, stated as
givens of the exercise>.

**Out of scope:** <what you would agree with the interviewer to leave out>.

**Assumptions:** <each thing the question left open, what is assumed, and why
that is reasonable>.

## Estimates

<Derive only the numbers that decide something, and say what each decides.>

## Three solutions

### Solution 1 — <The simplest one that works>

<How it works: the main request walked through step by step. Say what each
component is and why it is there the first time it appears.>

```mermaid
flowchart TD
    accTitle: <Short name of the diagram>
    accDescr: <What it shows, in one sentence.>
    A[<Part>] --> B[<Part>]
```

_Figure: <The takeaway — what the reader should notice.>_

- **Good at:** <what, and the mechanism that makes it so>.
- **Costs:** <what>.
- **Breaks when:** <the condition, with a number if there is one>.

### Solution 2 — <A different idea, not a bigger Solution 1>

### Solution 3 — <The most involved one>

## Comparison

| Requirement     | <Solution 1> | <Solution 2> | <Solution 3> |
| --------------- | ------------ | ------------ | ------------ |
| <A requirement> | <Result>     | <Result>     | <Result>     |

## Recommendation

**Pick <solution>.** <The requirement that decides it, and why.>

**Choose differently when** <a change in the requirements, and what to pick>.

## Failure modes

- **<Failure>.** <What it looks like in the recommended design, and what limits
  the damage>.

## In an interview

**Open with** <the questions that settle the requirements>.

**Say it in one breath:** "<The sentence you would actually say.>"

**Expect these follow-ups:**

- <Question> <Short answer, or a link to the entry that has it.>

## Self-check

<details>
<summary><A question that changes a requirement and asks what follows></summary>

<The answer, with the reasoning.>

</details>

## Related

- [<Entry>](../<section>/<entry>.md) — <what the answer takes from it>.

## Sources

[^source-key]:
    <Authors>. "<Title>." <Venue>, <Year>. <https://example.com/primary-source>
````
