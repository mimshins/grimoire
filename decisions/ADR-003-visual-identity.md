# ADR-003 — Visual Identity: Pixel Display, Geist, Phosphor

- **Status:** Accepted
- **Date:** 2026-11-19
- **Topic:** design / brand

## Context

The handbook needed an identity that feels technical and distinctive without
getting in the way of long-form reading, works in light and dark themes and on
paper, and gives figures a consistent, accessible color system. The author chose
the direction directly, in a design review of the first build, pointing at the
console language of their other tools as the reference; the proposal stage was
waived.

## Decision

1. **Typefaces.** _undefined medium_ (a 5×7 pixel-grid monospace) is the display
   face, for the wordmark, `h1`, `h2`, and chart titles only, at multiples of
   10px with a double strike for weight. _Geist_ is the text face. _Geist Mono_
   is the face for code and all metadata. All three are SIL OFL-1.1, self-hosted
   and unmodified, with their licenses shipped beside them.
2. **Accent.** Phosphor green — `#3dff8a` on dark, `#00753b` on light — is the
   accent, used for the logo, links, the current location, focus, and selection.
   Amber — `#ffb000` on dark, `#8f5c00` on light — is the second voice, for
   attention. Neither is a block background.
3. **Ink neutrals, both themes designed.** Neutrals carry the screen's green
   tint (`#0a0d0b` page on dark, `#f3f5f3` on light). Colors are tokens declared
   once with `light-dark()`; the toggle flips `color-scheme`.
4. **Chart palette.** Five series colors in a fixed order — phosphor, amber,
   cyan, magenta, violet — with separate light and dark steps, plus three
   reserved status colors. Validated on the figure surfaces (`#ffffff` light,
   `#111612` dark): both themes pass for chroma, adjacent separation under color
   vision deficiencies, and normal-vision separation. Two results are accepted
   knowingly: the light-theme amber is under 3:1 contrast with the surface, and
   the dark-theme colors exceed a conventional chart palette's lightness band.
   Every chart therefore ships exact values at its marks and a table view.
5. **Component language.** Typed, not drawn: bracketed mono tags instead of
   pills; outlined blocks with a label in the top border instead of tinted cards
   or accent side bars; navigation as a tree on a single rail; thin chevrons for
   disclosure.
6. **Figures share the language.** Bars are rows of blocks, marks are square,
   plots and diagrams sit in a dot-grid well, values are monospace, chart titles
   use the display face, and nothing glows or casts a shadow.
7. **Print is a first-class target**, with a forced light palette and whole
   figures.

## Options considered

- **A serif "old book" identity** to match the name. Rejected by the author in
  favor of a geeky, technical feel shared with their other work.
- **System font stacks only.** Zero bytes and zero licensing, but no identity
  and different metrics on every platform.
- **The pixel face for all headings.** Rejected: under 20px and at `h3` depth a
  pixel grid costs legibility where a handbook has the most headings.
- **Tinted cards with an accent side bar** for callouts, the TL;DR, and the
  current navigation row. Built first and rejected by the author on sight.
- **A brand-neutral chart palette** (blue-led, eight hues, smooth rounded bars),
  built first. It passed every palette check, and the author rejected it on
  sight: figures read as a different product from the page around them.
- **Dark-theme series colors stepped down into the conventional lightness
  band.** They pass that check, but a mid green is no longer phosphor. Kept
  bright, because marks are thin blocks rather than large fills.
- **A glow on the logo and on diagram notes.** Rejected by the author.

## Rationale

The pixel face gives the handbook a voice in the few places a reader glances at;
Geist keeps the thousands of words smooth. One language across chrome and
figures makes the handbook read as a single instrument, and it is a language the
author already maintains elsewhere. Typed labels and hairlines keep the chrome
quiet and print well.

## Consequences

- Display sizes must stay on the 10px grid; fluid display type is not allowed.
- Changing a series color or a chart surface requires re-validating the palette
  and a new ADR.
- The light-theme accent is a deep green rather than the emitted phosphor, to
  keep text contrast above WCAG AA.
- Charts are capped at five series; more means "Other" or a second chart.
- Bright dark-theme marks rely on staying thin. A future chart form with large
  filled areas needs deeper steps and a new validation.
- `light-dark()` requires browsers from 2024 onward.
- Rules live in [`docs/design.md`](../docs/design.md) and
  [`docs/figures.md`](../docs/figures.md).
