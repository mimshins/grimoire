/** Unit tests for the contract checks. Run with `pnpm test`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  anchors,
  checkEntry,
  checkFigures,
  checkPageBasics,
  scan,
} from "./rules.mjs";

const SECTIONS = [
  "TL;DR",
  "Why it matters",
  "How it works",
  "Trade-offs",
  "Worked example",
  "In an interview",
  "Self-check",
  "Sources",
];

function entry({ sections = SECTIONS, data = {}, extra = "" } = {}) {
  const body = [
    "# Caching",
    "",
    ...sections.flatMap(title => [`## ${title}`, "", "A claim[^a].", ""]),
    "[^a]: A source.",
    extra,
  ].join("\n");
  return {
    file: "system-design/core-concepts/caching.md",
    hasFrontmatter: true,
    data: {
      title: "Caching",
      summary: "Keep answers close.",
      type: "concept",
      status: "draft",
      tags: ["caching"],
      "last-verified": "2026-11-19",
      ...data,
    },
    body,
  };
}

const today = new Date("2026-11-20");
const messages = issues =>
  issues.filter(issue => issue.level !== "warning").map(issue => issue.message);

test("a well-formed entry passes", () => {
  const page = entry();
  const scanned = scan(page.body);
  assert.deepEqual(checkPageBasics(page, scanned), []);
  assert.deepEqual(checkEntry(page, scanned, { today }), []);
});

test("sections must be known, complete, and in order", () => {
  const swapped = entry({
    sections: ["Why it matters", "TL;DR", ...SECTIONS.slice(2)],
  });
  assert.ok(
    messages(checkEntry(swapped, scan(swapped.body), { today })).some(m =>
      /out of order/.test(m),
    ),
  );

  const missing = entry({
    sections: SECTIONS.filter(title => title !== "Self-check"),
  });
  assert.ok(
    messages(checkEntry(missing, scan(missing.body), { today })).includes(
      'missing required section "## Self-check"',
    ),
  );

  const unknown = entry({
    sections: [...SECTIONS.slice(0, 2), "History", ...SECTIONS.slice(2)],
  });
  assert.ok(
    messages(checkEntry(unknown, scan(unknown.body), { today })).some(m =>
      /not a section of a concept entry/.test(m),
    ),
  );
});

test("sources and citations must match in both directions", () => {
  const uncited = entry({ extra: "[^b]: Never cited." });
  assert.ok(
    messages(checkEntry(uncited, scan(uncited.body), { today })).includes(
      "source [^b] is never cited",
    ),
  );

  const undefinedRef = entry({ extra: "More[^c]." });
  assert.ok(
    messages(
      checkEntry(undefinedRef, scan(undefinedRef.body), { today }),
    ).includes("citation [^c] has no source"),
  );
});

test("frontmatter rules: status, tags, dates, title", () => {
  const bad = entry({
    data: { status: "final", tags: ["Not Kebab"], "last-verified": "soon" },
  });
  const found = messages(checkEntry(bad, scan(bad.body), { today }));
  assert.ok(found.some(m => /status must be/.test(m)));
  assert.ok(found.some(m => /must be kebab-case/.test(m)));
  assert.ok(found.some(m => /last-verified must be a date/.test(m)));

  const mismatch = entry({ data: { title: "Cache" } });
  assert.ok(
    checkPageBasics(mismatch, scan(mismatch.body)).some(issue =>
      /must match the title/.test(issue.message),
    ),
  );
});

test("a reviewed entry cannot carry unresolved markers, and old ones are stale", () => {
  const marked = entry({
    data: { status: "reviewed" },
    extra: "This is [unverified].",
  });
  assert.ok(
    messages(checkEntry(marked, scan(marked.body), { today })).some(m =>
      /cannot carry/.test(m),
    ),
  );

  const old = entry({ data: { "last-verified": "2024-01-01" } });
  const issues = checkEntry(old, scan(old.body), { today });
  assert.ok(
    issues.some(
      issue => issue.level === "warning" && /re-verify/.test(issue.message),
    ),
  );
});

test("figures need a caption, a valid spec, and a text alternative", () => {
  const good =
    "```mermaid\nflowchart LR\n  accTitle: T\n  accDescr: D\n  a --> b\n```\n\n_Figure: The point._\n";
  assert.deepEqual(checkFigures(scan(good), { figures: new Set() }), []);

  const bare = "```mermaid\nflowchart LR\n  a --> b\n```\n\nNo caption here.\n";
  const found = checkFigures(scan(bare), { figures: new Set() }).map(
    issue => issue.message,
  );
  assert.ok(found.some(m => /needs a caption/.test(m)));
  assert.ok(found.some(m => /accTitle/.test(m)));

  const chart =
    "```chart\ntype: bar\ntitle: T\nlabels: [a]\nseries:\n  - name: x\n    values: [1]\n```\n_Figure: x._\n";
  assert.ok(
    checkFigures(scan(chart), { figures: new Set() }).some(issue =>
      /source is required/.test(issue.message),
    ),
  );

  const unguided =
    "```figure\nname: nope\nalt: Something.\n```\n_Figure: x._\n";
  assert.ok(
    checkFigures(scan(unguided), { figures: new Set(["nope"]) }).some(issue =>
      /guide is required/.test(issue.message),
    ),
  );

  const figure =
    "```figure\nname: nope\nalt: Something.\nguide:\n  - One thing.\n  - Another thing.\n```\n_Figure: x._\n";
  assert.ok(
    checkFigures(scan(figure), { figures: new Set() }).some(issue =>
      /no module/.test(issue.message),
    ),
  );
});

test("scan ignores headings inside nested fences", () => {
  const body = "## Real\n````md\n```js\n## Not real\n```\n````\n## Also real\n";
  assert.deepEqual([...anchors(body)], ["real", "also-real"]);
});
