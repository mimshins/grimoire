/**
 * The entry contract as data. `docs/authoring.md` is the source of truth; this
 * file is how `pnpm check:content` enforces it. When they disagree, fix this
 * file.
 */

export type Sections = {
  title: string;
  required: boolean;
  subsections?: number;
}[];

/**
 * Section headings (`##`) per entry type, in their required order. A section
 * with `subsections` holds exactly that many `###` headings.
 */
export const ENTRY_TYPES: Record<string, Sections> = {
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
  technology: [
    { title: "TL;DR", required: true },
    { title: "What it is", required: true },
    { title: "How it works", required: true },
    { title: "What it is good at", required: true },
    { title: "Limits and failure modes", required: true },
    { title: "Operating it", required: false },
    { title: "Choosing it", required: true },
    { title: "Worked example", required: true },
    { title: "In an interview", required: true },
    { title: "Self-check", required: true },
    { title: "Related", required: false },
    { title: "Sources", required: true },
  ],
  problem: [
    { title: "TL;DR", required: true },
    { title: "The problem", required: true },
    { title: "Requirements", required: true },
    { title: "Estimates", required: false },
    { title: "Three solutions", required: true, subsections: 3 },
    { title: "Comparison", required: true },
    { title: "Recommendation", required: true },
    { title: "Failure modes", required: false },
    { title: "In an interview", required: true },
    { title: "Self-check", required: true },
    { title: "Related", required: false },
    { title: "Sources", required: true },
  ],
};

/**
 * Section headings per chapter type of a booklet. `null` leaves the sections
 * to the chapter.
 */
export const CHAPTER_TYPES: Record<string, Sections | null> = {
  chapter: [
    { title: "TL;DR", required: true },
    { title: "Why it matters", required: true },
    { title: "How it works", required: true },
    { title: "Worked example", required: true },
    { title: "Trade-offs and failure modes", required: true },
    { title: "Tips and tricks", required: true },
    { title: "Cheat sheet", required: true },
    { title: "Self-check", required: true },
    { title: "Exercises", required: true },
    { title: "Mini-project", required: true },
    { title: "Sources", required: true },
    { title: "Further reading", required: true },
  ],
  role: [
    { title: "TL;DR", required: true },
    { title: "The problem", required: true },
    { title: "Requirements", required: true },
    { title: "How it works", required: true },
    { title: "Three solutions", required: true, subsections: 3 },
    { title: "Comparison", required: true },
    { title: "Recommendation", required: true },
    { title: "Failure modes", required: true },
    { title: "Observe it", required: true },
    { title: "When to leave Postgres", required: true },
    { title: "Cheat sheet", required: true },
    { title: "Self-check", required: true },
    { title: "Exercises", required: true },
    { title: "Mini-project", required: true },
    { title: "Sources", required: true },
    { title: "Further reading", required: true },
  ],
  open: null,
  appendix: null,
};

/** A line of a drawing in text that is longer than this leaves the PDF page. */
export const DRAWING_MAX = 84;

/** Frontmatter fields an entry type requires beyond the shared ones. */
export const TYPE_FIELDS: Record<string, { name: "covers"; hint: string }[]> = {
  technology: [
    {
      name: "covers",
      hint: "the product and version the facts describe, e.g. PostgreSQL 18",
    },
  ],
};

/** A generated page owns this content path; no file may use it. */
export const RESERVED_FILES = [
  "terms.md",
  "map.md",
  "library.md",
  "paths.md",
  "booklets.md",
  "booklets/README.md",
  "practice.md",
  "arcade.md",
  "notes.md",
  "progress.md",
];

export const STATUSES = ["draft", "reviewed"];

/**
 * Markers that must be resolved before an entry is `reviewed`. Go's
 * `context.TODO()` is not one.
 */
export const UNRESOLVED = /\[unverified\]|<!--\s*TODO|(?<!\.)\bTODO\b/;

/** An entry older than this (days since `last-verified`) is reported stale. */
export const STALE_AFTER_DAYS = 365;

export const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const SUMMARY_MAX = 200;
