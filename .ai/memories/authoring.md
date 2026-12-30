---
description:
  What agents most often get wrong when writing or editing entries, with links
  to the rules. Read before touching content/.
last-verified: 2026-12-30
---

# Authoring orientation

The contract is [`docs/authoring.md`](../../docs/authoring.md); this is only
where agents slip.

- **Recall is not a source.** Every factual claim needs a footnote to a source
  that was actually opened. Unsourced means `[unverified]` or cut
  ([sources](../../docs/authoring.md#sources)).
- **Only the author sets `status: reviewed`**
  ([status](../../docs/authoring.md#status)). New and changed entries are
  `draft`.
- **The sections are fixed** per entry type, in order; no extra `##` headings.
  Use `###` inside a section.
- **One home per topic.** Check `aliases` and `terms` across `content/` before
  explaining anything; link to the owner instead. Declare the new entry's own
  names and its `requires`
  ([cross-references](../../docs/authoring.md#cross-references)).
- **Technology entries** (`type: technology`) describe one product at a named
  version (`covers`), link concepts instead of re-teaching them, and use
  [`docs/templates/technology.md`](../../docs/templates/technology.md).
- **Problem entries** (`type: problem`) follow the author's explicit rule:
  assume nothing, explain everything
  ([the contract](../../docs/authoring.md#problem)). State each assumption and
  its reason, say what every component is before linking it, walk the request
  through all three solutions. The exemplar is
  [`url-shortener.md`](../../content/system-design/interview-problems/url-shortener.md).
- **Sweep figures** with `pnpm sweep:figures <slug> --shots <dir>` and look at
  the pictures before handing off.
- **GFM drops uncited footnotes**, so a source that is never cited silently
  disappears; the check fails on it.
- **The worked example is required** and is not "In practice": it solves one
  realistic problem step by step, with givens named as givens and numbers from a
  script or a source
  ([the contract](../../docs/authoring.md#the-worked-example)).
- **Agents define before they show.** The usual draft opens a section with a
  term and lists facts under it. Let the reader meet the problem first, in one
  situation with real values, and walk through each figure in the text
  ([explanation](../../docs/authoring.md#explanation), the
  [explain](../skills/explain/SKILL.md) skill).
- **Mechanisms get interactive figures**, each with a `guide` in the block.
- **A figure is a fence plus a caption** on the next line (`_Figure: …_`), and
  needs a text alternative ([figures](../../docs/figures.md)). Charts need real
  data with a `source`.
- **A new entry must be linked from its directory's `README.md`**, or the check
  fails; link order is the site's reading order.
- **Own words only.** Other handbooks and courses are leads, never text to adapt
  ([originality](../../docs/authoring.md#originality)).
- **The exemplar** for tone, depth, and figure use is
  [`consistent-hashing.md`](../../content/system-design/core-concepts/consistent-hashing.md).
- **A finished page still has mistakes, and its writer does not see them.** An
  audit in December 2026 found several on a typical page, although most pages
  were `reviewed`. Half were a lost condition or a claim stronger than its
  source. So a fresh agent runs [verify-entry](../skills/verify-entry/SKILL.md)
  on every new or changed page
  ([ADR-017](../../decisions/ADR-017-verification-stage.md)).
- **Fix a mistake when you find it**, and then on every page, figure, and script
  that repeats it. Do not leave it as a finding for the author.
- **Worked examples break in the failure case.** Play each one through with a
  crash, a retry, and a late event at every step.
- **Reading does not find everything.** About one figure in ten was wrong only
  as a picture: merged arrows, cut labels, a caption about another state.
  Replaying the booklets found counts and claims that did not repeat. Look at
  the pictures, and run the blocks.
- **Queue runs in few lanes, and give each run to a small number of agents.** A
  shared queue with sixteen agents stood still for half an hour.
- **Facts about AI products age in weeks.** Name the model, the version, and the
  month next to each one.
- **A booklet's chapter is not an entry.** It has other sections, may re-teach
  an entry's topic, and has no interactive figures
  ([booklets](../../docs/authoring.md#booklets)).
- Working material goes in `.ai/workspace/<slug>/` (gitignored), never in
  `content/`.
