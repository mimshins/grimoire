---
name: review-entry
description: Use when the author asks for an entry to be reviewed or re-verified. Fact-checks every claim against its cited source, checks the entry and figure contracts and the three reader tests, and returns a verdict with findings; never rewrites the entry.
---

# review-entry

## Prerequisites

- The entry, verified by [verify-entry](../verify-entry/SKILL.md) since its last
  substantive change. If it was not, run that first, in a fresh agent.
- Its research pack in `.ai/workspace/<slug>/`, when it exists.
- [`docs/authoring.md`](../../../docs/authoring.md) and
  [`docs/figures.md`](../../../docs/figures.md).
- The ability to open the entry's sources. If sources cannot be opened, say so
  and review only what can be judged.

## Workflow

1. **Mechanical pass.** Run `pnpm check:content`. Any error is a blocking
   finding.
2. **Fact pass.** For each factual claim: find its footnote, open the source,
   and confirm the source says it — with that strength, for that version, in
   that context. Classify each claim as supported, overstated, unsupported, or
   wrong. A claim with no citation is unsupported unless it is common
   definition.
3. **Number pass.** Every number traces to a cited source or to a script in
   `scripts/experiments/`. Re-run the script and compare.
4. **Explanation pass.** Read as a newcomer: is each term defined at first use?
   Does each step follow from the last? Is anything correct in words but
   misleading in effect? Check the passages that explain against
   [explanation](../../../docs/authoring.md#explanation), and name the symptom
   from the [explain](../explain/SKILL.md) skill.
5. **Figure pass.** An interactive figure has a guide that explains every mark
   and control, and nothing shifts when it is operated. Each figure makes one point, has a caption stating the
   takeaway and a text alternative, and misleads nowhere: zero-based bars, one
   axis, labeled units, nothing by color alone.
6. **Reader tests.** Apply test (the worked example is realistic, its givens are
   named as givens, its numbers reproduce, and it teaches solving a similar
   problem). Review test (TL;DR and figures alone restore the concept),
   explain test (the body teaches why), trust test (nothing outruns its source).
7. **Originality.** Spot-check distinctive phrasing and the structure against
   the best-known sources on the topic.
8. **Freshness.** Flag version-specific or dated claims; propose a new
   `last-verified` only for an entry whose every claim was re-checked.
9. Report the verdict.

## Constraints

- Report findings; do not rewrite the entry. A factual mistake goes straight to
  [verify-entry](../verify-entry/SKILL.md) and is fixed without waiting for the
  author. Findings of taste, scope, or structure wait.
- Judge against sources, not against your own recall. Where your knowledge
  disagrees with a cited source, say so and name what would settle it.
- Recommend `reviewed`; never set it.
- Follow the precedence order in [`AGENTS.md`](../../../AGENTS.md#precedence).

## Useful commands

```sh
pnpm check:content
node scripts/experiments/<name>.ts
```

## Expected output

A verdict — **recommend reviewed** or **request changes** — and findings ordered
by severity (blocking, should fix, consider), each with `file:line`, what is
wrong, and the source or rule behind it. End with the claims checked and the
sources that could not be opened.

## References

- [`docs/authoring.md`](../../../docs/authoring.md#status),
  [reviewer](../../agents/reviewer.md),
  [ADR-004](../../../decisions/ADR-004-entry-contract.md)
