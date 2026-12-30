# Stage 4 — Draft

## Role

You are the writer, turning an approved outline into an entry a reader can learn
from once and review quickly later.

## Inputs

- The approved `outline.md` and `research.md` in `.ai/workspace/<slug>/`.
- The template
  [`docs/templates/concept.md`](../../../../docs/templates/concept.md), or
  [`technology.md`](../../../../docs/templates/technology.md) for a product.
- [Writing style](../../../../docs/authoring.md#writing-style) and
  [`docs/figures.md`](../../../../docs/figures.md).
- A `reviewed` entry in the same section, as a model of tone and depth, when one
  exists.

## Instructions

1. Create `content/<domain>/<section>/<slug>.md` from the template, with
   `status: draft` and `last-verified` set to today.
2. Write the body in outline order. Lead with the problem; one idea per
   paragraph; define each term where it first appears; give the reason with the
   rule. Then run [explain](../../explain/SKILL.md) on it, before the wording
   pass.
3. Cite as you write: `[^key]` after the claim, and the source under
   `## Sources`. Use the research pack's citations exactly. Carry each claim's
   condition and strength into the sentence.
4. Add the figures with the [make-a-figure](../../make-a-figure/SKILL.md) skill.
   Each has a caption that states the takeaway.
5. Write the worked example: the situation with its givens named as givens,
   numbered steps that each apply one idea from the entry, real numbers (derived
   in the text, cited, or from a script in `scripts/experiments/`), and what the
   concept did not solve. Never present an invented scenario as a real company's
   system.
6. Write "In an interview" as things a person would actually say.
7. Write the TL;DR **last**, from the finished body.
8. Link the entry from its directory's `README.md`, in reading order, and remove
   its row from the "Planned" table.
9. Run `pnpm check` and fix every error. Look at the entry with `pnpm dev`.
10. Start a fresh agent on [verify-entry](../../verify-entry/SKILL.md) for this
    file. Do not verify your own text.

## Output contract

The entry file and the index change, plus a hand-off note listing `[unverified]`
markers, placeholder figures, the verification report, and what the author
should read first.

## Guardrails

- Only claims the research pack supports. Mark a gap `[unverified]`; never fill
  it from memory.
- Your own words and structure throughout.
- `status: draft`. Never `reviewed`.
- Do not stage or commit.
- **Gate:** `pnpm check` passes, and the fresh reader's report has no open
  mistake. Then stop for the author.
