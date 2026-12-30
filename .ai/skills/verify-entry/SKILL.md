---
name: verify-entry
description: Use after a draft or a substantive change to an entry or a booklet chapter, before anyone reviews it, and whenever somebody finds a mistake on a page. A fresh reader opens every source, redoes every number, compares the page with its figures and neighbors, and fixes each mistake at once.
---

# verify-entry

The rules are in
[`docs/authoring.md`](../../../docs/authoring.md#verification). This skill is
the method. The classes below come from an audit of every page in December 2026
([ADR-017](../../../decisions/ADR-017-verification-stage.md)).

## Prerequisites

- **You did not write the page.** The writer hands it to a fresh agent with no
  memory of the draft. If you wrote it, start one, and give it this skill and the
  file.
- The page, its research pack when it exists, and the means to open its sources.

## Workflow

Assume that the page has a mistake, and try to find it. Do not improve the style.

1. **Links.** Run `pnpm check:links <page>`. Replace a dead link and an address
   that has moved, after you see that the new page holds the same text. A site that blocks scripts is opened another way: the
   author's copy, the publisher's data, or web.archive.org.
2. **Sources.** Open every source. For each sentence that cites it, find the
   passage, and compare the number, the unit, the version, the condition, and
   the strength. Check the citation too: authors, title, year. A search summary
   is not the source, and neither is your memory.
3. **Uncited facts.** Find a primary source, weaken the claim, or cut it.
4. **Numbers.** Redo every sum and every rounding. Run the page's script in
   `scripts/experiments/` and compare its output. Read the script as well,
   because it can have the bug. Follow each number through the summary, the
   TL;DR, the tables, the figures, the worked example, and the self-check.
5. **Logic.** Play the worked example through, step by step, as the person who
   has to do it. Ask what happens when a step fails, runs twice, or runs late.
   Look for a sentence elsewhere on the page that says the opposite.
6. **Code.** Check names, flags, and defaults in the documentation of the
   version that the page names. Run a short snippet that needs nothing else.
7. **Figures.** Build, run `pnpm sweep:figures <page> --shots <dir>`, and open
   the picture of every figure, also at phone width. Compare each value, label,
   and arrow with the text, the caption, the `guide`, and the text alternative.
   The source does not show two lines that merge or a label that is cut. Compare
   an interactive figure with its module in `site/assets/figures/` too.
8. **Neighbors.** Search `content/` for the same fact. Two pages that disagree
   mean that one is wrong. Find out which.
9. **Fix each mistake when you find it**, with the smallest change that makes
   the page true. Then follow it through the page, every page that repeats it,
   and its script or figure.
10. **Check your own fixes.** Reread each one in its context. A fix that added a
    fact, a design step, or a guarantee goes to another fresh reader.
11. Set `last-verified` only when every source was opened and every claim was
    checked. Run `pnpm check`.

## What to look for

Half of what the audit found was in the first two rows.

| Class              | What it looks like                                                                          | How to find it                                                             |
| ------------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `missing-condition` | A true statement without its limit: a default, a version, a setting, a scale               | Ask of each guarantee and number: when is this false?                      |
| `source-says-less` | "Can" became "does", "often" became "most", one team's result became a rule                 | Read the source's sentence and the page's sentence side by side            |
| `contradiction`    | The TL;DR, a table, or a self-check answer disagrees with the body                          | Read the short parts last, against the body                                |
| `wrong-logic`      | A cause that does not cause, or a step order that loses data                                | Play the scenario through with a failure at each step                      |
| `bad-citation`     | The source is real and does not contain the claim, or it has moved                          | Find the passage, not only the page                                        |
| `wrong-number`     | A percentage for percentage points, the wrong denominator, a rounded part used in a sum     | Redo it from the givens                                                    |
| `outdated`         | A deprecated setting, a renamed product, a "current" version                                | Read the vendor's present page and its deprecation notes                   |
| `uncited`          | "Most", "the usual", "nobody" with nothing behind it                                        | Search for these words                                                     |
| `bad-code`         | An error path that is never reached, or a flag that does something else                     | Run it, with the failing input too                                         |
| `figure-mismatch`  | A caption, a text alternative, or a label that describes an older version of the figure     | Read it beside the drawing                                                 |

## Constraints

- **A wrong fix is the worst result.** With no evidence against the text, leave
  it.
- Never change measured output or a frozen listing to fit the text. The text
  changes.
- A source that nobody could open is reported. The page is not called verified.
- For an invented scenario, choose the smallest consistent repair, and report it.
- Keep `status`. Never stage or commit.
- Run no database or container unless the task allows it. Printed output that was
  not run again is reported.

## Useful commands

```sh
pnpm check:links <page>              # dead and moved links; the page's slug or path
node scripts/experiments/<name>.ts   # the numbers behind the page
pnpm check                           # when everything is fixed
```

## Expected output

The corrected page, and a report: the sources opened out of the sources cited,
each mistake with its class and its evidence, the sources that did not open, what
was not checked, and any repair the author should read. When a class keeps coming
back, propose the rule or the check that would have stopped it.

## References

- [`docs/authoring.md`](../../../docs/authoring.md#verification),
  [review-entry](../review-entry/SKILL.md),
  [ADR-017](../../../decisions/ADR-017-verification-stage.md)
