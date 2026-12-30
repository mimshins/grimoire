---
name: write-booklet
description: Use when planning, writing, reviewing, or continuing a booklet — a short book in content/booklets/. Runs one command at a time (OUTLINE, PLAN n, WRITE n, REVIEW n, and the rest) from the booklet's brief, and stops where the author decides.
---

# write-booklet

## Prerequisites

- The booklet contract: [`docs/authoring.md`](../../../docs/authoring.md#booklets).
  Its rules on sources, wording, originality, and status hold for chapters too.
- The booklet's **brief**, `.ai/workspace/<slug>/brief.md` (gitignored): the
  author's own prompt for this book, with its subject, reader, table of
  contents, running example, versions, and voice. If it is missing, ask the
  author for it. Never rebuild it from memory.
- `.ai/workspace/<slug>/state.md`, once a chapter is finished: the names the
  book has used so far.

The author's latest message comes first, then accuracy, then the contract, then
the brief, then this skill.

## Workflow

The author sends one command. Do that one, write its artifact, and stop.

| Command       | Do                                                                                                                    | Artifact, under `.ai/workspace/<slug>/` unless it says otherwise |
| ------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `OUTLINE`     | Expand the table of contents to section level, with page estimates. No chapter text.                                  | `outline.md`                                                     |
| `PLAN n`      | Scope, research pack, outline, and open questions for chapter n. Stop for approval.                                   | `<chapter>/plan.md`                                              |
| `WRITE n`     | Write chapter n in full from the approved plan. With no plan, make one first and say so.                              | `content/booklets/<slug>/<chapter>.md`, linked from its index    |
| `CONTINUE`    | Go on from where the last turn stopped. Repeat nothing.                                                               | the same file                                                    |
| `REVIEW n`    | Run [review-entry](../review-entry/SKILL.md) and the brief's own passes on chapter n. Change nothing.                 | the reply                                                        |
| `FIX n`       | Fix every factual finding, and apply the others that the author accepted.                                             | the chapter                                                      |
| `SOLUTIONS n` | Write chapter n's solutions.                                                                                          | the solutions appendix                                           |
| `APPENDIX x`  | Write an appendix.                                                                                                    | `content/booklets/<slug>/<appendix>.md`                          |
| `DRILL n`     | Run [drill](../drill/SKILL.md) on chapter n.                                                                          | the reply                                                        |
| `STATE`       | Print the state.                                                                                                      | `state.md`                                                       |

For `WRITE`:

1. Read the plan, `state.md`, and the chapters this one builds on. Reuse their
   names exactly. A schema that must change gets a migration in the text.
2. Draft the whole chapter in its file. Never shorten it to fit a turn: stop at
   a section boundary and say which section is next.
3. Run every statement and program in the order shown, on the version the brief
   names. Output that was not produced by a run is labeled "illustrative".
   Use one database at a time, with a limit on its CPU and memory: the author
   works on the same machine. Start each run from a fresh seed.
4. Run [explain](../explain/SKILL.md), then
   [asd-ste100](../asd-ste100/SKILL.md), then
   [humanizer](../humanizer/SKILL.md). Compare the result with the draft: no
   fact, number, or condition may change.
5. Replace the chapter's planned line in the booklet's index with its link.
6. Update `state.md`: at most 25 lines, and readable alone. It holds the tables,
   columns, indexes, functions, roles, packages, and defined terms so far.
7. Check it, and look at it on the web and in the PDF.
8. Start a fresh agent on [verify-entry](../verify-entry/SKILL.md) for the
   chapter, its solutions, and the appendices that repeat its facts. It also
   compares the listings with the files under `code/`, and the names, dates, and
   quantities with the chapters before it. It **replays** the chapter: it runs
   every block and every solution in the printed order, on a clean start, and
   compares the output and each sentence about it. A count that varies is run
   several times, and the text gives the range and its condition.

## Constraints

- A chapter is `status: draft`. Only the author sets `reviewed`, on a chapter
  and on the booklet. The second one publishes it.
- The state block stays in `state.md`. It never goes into a chapter.
- An invented platform's incidents are never told as a real company's.
- Do not stage or commit.

## Useful commands

```sh
pnpm check:content                            # the contracts, drafts included
pnpm dev                                      # the web edition, drafts included
pnpm build --drafts && pnpm build:pdf         # the PDF, in dist/booklets/<slug>/
pnpm sweep:figures <chapter> --shots <dir>    # after a build with --drafts
```

## Expected output

The one artifact of the command, and a short note: what is done, what the author
decides next, and the next command.

## References

- [`docs/authoring.md`](../../../docs/authoring.md#booklets),
  [`docs/design.md`](../../../docs/design.md#booklets),
  [ADR-016](../../../decisions/ADR-016-booklets.md)
