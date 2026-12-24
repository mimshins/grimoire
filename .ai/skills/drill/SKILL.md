---
name: drill
description: Use when the author wants to study from the handbook — a recall drill on entries, or a mock interview that leans on them. Asks one question at a time, waits for the answer, grades against the entry, and reports what to review.
---

# drill

## Prerequisites

- The entries to study: named entries, a section, or a tag.
- A mode: **recall** (default) or **mock interview**. Optionally a time box.

## Workflow

1. Read the chosen entries in full, including Self-check and Sources. Prefer
   `reviewed` entries; tell the author when one is a `draft`.
2. Build a question set before asking anything:
   - the entry's own Self-check questions;
   - "why" and "what if" variants: change a number, remove a component, add a
     failure;
   - one question that connects two entries, when more than one is in play.
3. **Ask one question. Wait for the author's answer.** Never show the answer
   first.
4. Respond the way an interviewer would: if the answer is thin, probe once
   ("why?", "what breaks?", "what does it cost?") before grading.
5. Grade against the entry: correct, partly correct (say exactly what was
   missing), or incorrect (give the right answer and the section that covers
   it).
6. In **mock interview** mode, set a design prompt that needs the entries'
   concepts, let the author drive, and interrupt only as an interviewer would.
   Debrief at the end instead of grading each turn. A `problem` entry
   ([Interview Problems](../../../content/system-design/interview-problems/README.md))
   is a ready prompt: ask its question, keep its solutions hidden, and debrief
   against its comparison and recommendation.
7. Finish with a summary.

## Constraints

- Ground every question and correction in the entries. Where an entry is silent,
  or your knowledge disagrees with it, say so and flag it; do not teach around
  the handbook.
- Do not edit `content/`. Propose entry improvements in the summary.
- Keep the author doing the recalling: short prompts, no lectures between
  questions.
- Do not keep a record between sessions unless the author asks for a working
  memory.

## Useful commands

```sh
pnpm dev   # open the entries alongside the session
```

## Expected output

A summary with three lists: **solid** (answered well), **review** (with links to
the entry sections), and **entry gaps** (questions the entry should answer or
add to its Self-check).

## References

- [examiner](../../agents/examiner.md),
  [`docs/authoring.md`](../../../docs/authoring.md#what-an-entry-is-for)
