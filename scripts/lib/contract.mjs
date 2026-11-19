/**
 * The entry contract as data. `docs/authoring.md` is the source of truth; this
 * file is how `pnpm check:content` enforces it. When they disagree, fix this
 * file.
 */

/** Section headings (`##`) per entry type, in their required order. */
export const ENTRY_TYPES = {
  concept: [
    { title: "TL;DR", required: true },
    { title: "Why it matters", required: true },
    { title: "How it works", required: true },
    { title: "Trade-offs", required: true },
    { title: "Failure modes", required: false },
    { title: "In practice", required: false },
    { title: "Worked example", required: true },
    { title: "In an interview", required: true },
    { title: "Self-check", required: true },
    { title: "Related", required: false },
    { title: "Sources", required: true },
  ],
};

export const STATUSES = ["draft", "reviewed"];

/** Markers that must be resolved before an entry is `reviewed`. */
export const UNRESOLVED = /\[unverified\]|<!--\s*TODO|\bTODO\b/;

/** An entry older than this (days since `last-verified`) is reported stale. */
export const STALE_AFTER_DAYS = 365;

export const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const SUMMARY_MAX = 200;
