# Chapter Template

Copy the block below to `content/booklets/<booklet>/<slug>.md`, then turn the
chapter's planned line in the booklet's `README.md` into a link. The contract is
[`docs/authoring.md`](../authoring.md#booklets); figures follow
[`docs/figures.md`](../figures.md).

A `role` chapter replaces the sections from "Why it matters" to "Tips and
tricks" with: The problem, Requirements, How it works, Three solutions (three
`###`), Comparison, Recommendation, Failure modes, Observe it, and When to leave
Postgres.

````md
---
title: <Chapter title>
summary: <One sentence: what the reader can do after it. At most 200 characters.>
type: chapter
status: draft
tags: [<kebab-case>, <tags>]
last-verified: YYYY-MM-DD
chapter: <number>
terms:
  <Term the reader may look up>: "#<its-heading>"
---

# <Chapter title>

## TL;DR

## Why it matters

<A concrete moment in the running example: something is slow, lost, or wrong.>

## How it works

### <One idea>

```text <what the drawing shows, for a reader who cannot see it>
<a page layout or a plan, at most 84 characters wide>
```

_Figure: <The takeaway.>_

## Worked example

## Trade-offs and failure modes

## Tips and tricks

## Cheat sheet

## Self-check

## Exercises

## Mini-project

## Sources

[^key]: <Author>, [_<Title>_](https://…), <venue>, <year>.

## Further reading

- <Book or course, and one line on why to read it.>
````
