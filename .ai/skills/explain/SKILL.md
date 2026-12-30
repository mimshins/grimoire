---
name: explain
description: Use when drafting or revising a passage that has to teach — how something works, why it matters, what it costs, or how it fails. Finds where a page tells instead of shows, and repairs only those places with a carried example, a trace, a worked sum, or a figure walk-through.
---

# explain

Turns a correct page into one a reader learns from. The rules are in
[`docs/authoring.md`](../../../docs/authoring.md#explanation). This skill is the
method. It was distilled from reading how _Designing Data-Intensive
Applications_ (Kleppmann and Riccomini, second edition) builds an explanation.
It takes habits from that book, and nothing else
([originality](../../../docs/authoring.md#originality)).

## Prerequisites

- The whole page, read once from top to bottom before any edit.
- [Explanation](../../../docs/authoring.md#explanation),
  [plain language](../../../docs/authoring.md#plain-language), and
  [walking through a figure](../../../docs/figures.md#walking-through-a-figure).
- The page's sources, when a repair needs a fact that is not on the page.

## Workflow

1. **Read as a newcomer.** Mark each place where you would have to stop. Use the
   symptoms below. Leave a passage that already works: most pages need three to
   six repairs, and some need none.
2. **Choose the situation.** Look for one on the page first, in "Why it matters"
   or in the worked example, and carry that one. Invent one only when there is
   none. Take it from the page's own subject.
3. **Repair the marked places**, in reading order, with the repair in the table.
4. **Pay for what you add.** Cut the sentence that the example made unnecessary.
   A page grows by about a tenth at most. Never cut a condition, a limit, or a
   citation to pay.
5. **Pass the wording** through [asd-ste100](../asd-ste100/SKILL.md) and
   [humanizer](../humanizer/SKILL.md).
6. **Check that no fact moved.** Every claim keeps its strength, its citation,
   and its conditions. A summary, an interview answer, or a self-check that
   repeats the claim still agrees with it.

| Symptom                                                                 | Repair                                                                         |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| A definition opens the section, and the reader has not met the problem  | Show the event first, in two or three sentences, and then give the name         |
| The finished design appears at once                                     | Start from the simplest version, name its fault, and let the design answer it   |
| Letters stand for everything: node A, key _k_, value _v_                | Put in values the reader can picture, and keep them for the section             |
| A list of facts with no order                                           | Trace one case through them, or say which one matters most                      |
| A number with nothing beside it                                         | Show the sum, and compare the result with the alternative                       |
| "Can cause inconsistency", "may hurt performance"                       | Say what the user sees, and how bad it is                                       |
| A guarantee with no limit                                               | Add the nearest thing it does not promise                                       |
| Two terms that readers confuse, explained pages apart or not contrasted | Give the one question that separates them                                       |
| "It depends", or gains and costs with no verdict                        | Say on what, and which way you would go under which condition                   |
| A section that starts from nothing                                      | Open it with the fault that the last section left                               |
| A figure followed by a new subject                                      | Walk one path through it, with the names and values drawn                       |
| A race or a stale read told only in prose                               | Add a timeline with real values. Show the failure, and then the repair          |

## Example

Before. The names come first, and nobody is reading or writing:

> Two guarantees name what users notice when a follower lags. **Read-your-writes:**
> a session's reads reflect its own earlier writes. **Monotonic reads:**
> successive reads never go back in time.

After. The reader sees each failure, and then gets its name and its edge:

> Mina moves her delivery from 18:00 to 19:00. The leader stores it and
> confirms. The page reloads from a follower that is half a second behind, and it
> says 18:00. Mina thinks that the change was lost, so she makes it again. The
> guarantee she misses is _read-your-writes_: a session's reads reflect its own
> earlier writes. It promises nothing about anyone else. The courier may still
> see 18:00 for a moment, and that is allowed.

The definition and its strength did not change. What changed is that the reader
knows why anybody would want it.

## Constraints

- **Do not import the book.** Its text, its running examples, its figures, and
  its chapter order stay out. That includes the examples that everybody repeats:
  the two-function shell database, the doctors on call, the shared grocery cart,
  the celebrity's followers, the friends who check a sports score.
- **Add no fact without a source.** A given is named as a given. A derived number
  shows its derivation. A page that needs a new fact goes to the
  [researcher](../../agents/researcher.md).
- **Do not take its sentences as a model.** The book writes long ones and refers
  ahead often. Our limits on sentence length and on announcements stand.
- Do not turn a page into a story. One situation, a few sentences at a time.
- Keep headings, terms, and links. Other pages point at them.
- Do not expand a TL;DR, a cheat sheet, a table, or a self-check.
- A `reviewed` page keeps its status only when no claim changed. Report anything
  else to the author.

## Useful commands

```sh
python3 .ai/skills/asd-ste100/scripts/ste-lint.py --disable synonym-rotation <page>
pnpm check:content                       # the contracts
pnpm sweep:figures <page> --shots <dir>  # when a figure was added or changed
```

## Expected output

The page with its repairs, and a short note: the places that were marked, the
repair for each, any new figure, and anything on the page that looked wrong.

## References

- [`docs/authoring.md`](../../../docs/authoring.md#explanation),
  [`docs/figures.md`](../../../docs/figures.md#walking-through-a-figure),
  [make-a-figure](../make-a-figure/SKILL.md),
  [writer](../../agents/writer.md)
