/** Unit tests for the contract checks. Run with `pnpm test`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Page } from "../../site/lib/types.ts";
import {
  anchors,
  checkBooklet,
  checkChapter,
  checkEntry,
  checkExperiments,
  checkFigures,
  checkNameOwners,
  checkPageBasics,
  checkReferences,
  findRequireCycle,
  type Issue,
  scan,
} from "./rules.ts";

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
    frontmatterError: null,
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
const messages = (issues: Issue[]) =>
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
  const refused = (extra: string) => {
    const marked = entry({ data: { status: "reviewed" }, extra });
    return messages(checkEntry(marked, scan(marked.body), { today })).some(m =>
      /cannot carry/.test(m),
    );
  };
  assert.ok(refused("This is [unverified]."));
  assert.ok(refused("TODO(mim): find the number."));
  assert.ok(!refused("Go has `context.TODO()` for this."));

  const old = entry({ data: { "last-verified": "2024-01-01" } });
  const issues = checkEntry(old, scan(old.body), { today });
  assert.ok(
    issues.some(
      issue => issue.level === "warning" && /re-verify/.test(issue.message),
    ),
  );
});

test("a named experiment script must exist, inside a chart too", () => {
  const body =
    "From `scripts/experiments/a.ts`.\n\n```chart\nsource: `scripts/experiments/b.ts`.\n```\n";
  assert.deepEqual(
    checkExperiments(body, { scripts: new Set(["a.ts"]), offset: 10 }),
    [{ line: 14, message: "no such script: scripts/experiments/b.ts" }],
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

test("an anchor keeps the underscore inside a name", () => {
  const body = "## 3. pg_cron\n## _Emphasis_ and `run_at`\n";
  assert.deepEqual([...anchors(body)], ["3-pg_cron", "emphasis-and-run_at"]);
});

test("a problem entry compares exactly three solutions", () => {
  const problem = (count: number) => {
    const page = entry({
      sections: [
        "TL;DR",
        "The problem",
        "Requirements",
        "Three solutions",
        "Comparison",
        "Recommendation",
        "In an interview",
        "Self-check",
        "Sources",
      ],
      data: { type: "problem" },
    });
    const solutions = Array.from(
      { length: count },
      (_, index) => `### Solution ${index + 1}\n`,
    ).join("\n");
    page.body = page.body.replace(
      "## Comparison\n",
      `${solutions}\n## Comparison\n\n### By cost\n`,
    );
    return messages(checkEntry(page, scan(page.body), { today }));
  };
  assert.deepEqual(problem(3), []);
  for (const count of [0, 2, 4]) {
    assert.deepEqual(problem(count), [
      `"## Three solutions" needs exactly 3 "###" headings, found ${count}`,
    ]);
  }
});

test("a technology entry has its own sections and needs covers", () => {
  const sections = [
    "TL;DR",
    "What it is",
    "How it works",
    "What it is good at",
    "Limits and failure modes",
    "Choosing it",
    "Worked example",
    "In an interview",
    "Self-check",
    "Sources",
  ];
  const good = entry({
    sections,
    data: { type: "technology", covers: "Redis 8" },
  });
  assert.deepEqual(checkEntry(good, scan(good.body), { today }), []);

  const bare = entry({ sections, data: { type: "technology" } });
  assert.match(
    messages(checkEntry(bare, scan(bare.body), { today }))[0],
    /covers is required for a technology entry/,
  );

  const wrong = entry({ data: { type: "technology", covers: "Redis 8" } });
  const found = messages(checkEntry(wrong, scan(wrong.body), { today }));
  assert.ok(
    found.some(m => m.includes('"## Why it matters" is not a section')),
  );
});

test("cross-reference fields are well-formed and resolve", () => {
  const pages: Record<string, Pick<Page, "kind" | "data">> = {
    "./other.md": { kind: "entry", data: { title: "Other" } },
    "./README.md": { kind: "section", data: {} },
  };
  const resolve = (href: string) => pages[href];
  const check = (data: object) => {
    const page = entry({ data });
    return checkReferences(page, {
      anchors: anchors(page.body),
      resolve,
    }).map(issue => issue.message);
  };

  assert.deepEqual(
    check({
      aliases: ["cache"],
      terms: { "Hit rate": "#how-it-works" },
      requires: ["./other.md"],
    }),
    [],
  );
  assert.match(check({ aliases: "cache" })[0], /aliases must be a list/);
  assert.match(check({ terms: ["x"] })[0], /terms must map a name/);
  assert.match(check({ terms: { X: "how" } })[0], /must point to a heading/);
  assert.match(check({ terms: { X: "#nope" } })[0], /not a heading here/);
  assert.match(check({ requires: "./other.md" })[0], /requires must be a list/);
  assert.match(check({ requires: ["./README.md"] })[0], /is not an entry/);
  assert.match(check({ requires: ["./gone.md"] })[0], /is not an entry/);
});

test("a name has one home, and requires cannot form a cycle", () => {
  type Named = Pick<Page, "file" | "data"> & { requires: Named[] };
  const page = (
    file: string,
    data: Page["data"],
    requires: Named[] = [],
  ): Named => ({ file, data, requires });
  const caching = page("caching.md", {
    title: "Caching",
    aliases: ["Cache"],
    terms: { "Cache stampede": "#stampede" },
  });
  const stampede = page("stampede.md", {
    title: "Cache Stampede",
    aliases: ["dogpile effect"],
  });
  const issues = checkNameOwners([caching, stampede]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].file, "caching.md");
  assert.match(issues[0].message, /already names stampede\.md/);
  assert.deepEqual(checkNameOwners([stampede]), []);

  const a = page("a.md", { title: "A" });
  const b = page("b.md", { title: "B" }, [a]);
  assert.equal(findRequireCycle([a, b]), null);
  a.requires.push(b);
  assert.deepEqual(findRequireCycle([a, b]), ["a.md", "b.md", "a.md"]);
});

test("a chapter follows its own type, number, and drawing width", () => {
  const drawing = (line: string) =>
    `\`\`\`text\n${line}\n\`\`\`\n\n_Figure: x._\n`;
  const check = (data: Page["data"], extra = "") =>
    messages(checkChapter({ data }, scan(extra)));
  assert.deepEqual(check({ type: "open", chapter: 0 }), []);
  assert.deepEqual(check({ type: "appendix", chapter: "A" }), []);
  assert.equal(check({ type: "chapter", chapter: "A" }).length, 1);
  assert.equal(check({ type: "chapter" }).length, 1);
  assert.equal(check({ type: "appendix", chapter: 3 }).length, 1);
  assert.equal(check({ type: "open", chapter: 1, aliases: ["x"] }).length, 1);

  const open = { type: "open", chapter: 1 };
  assert.deepEqual(check(open, drawing("─".repeat(56))), []);
  assert.match(check(open, drawing("─".repeat(57)))[0], /57 characters wide/);
  assert.match(check(open, drawing("a → b"))[0], /cannot draw →/);
  assert.deepEqual(check(open, "```text\na → b\n```\n"), []);
  assert.match(check(open, "```figure\n```\n")[0], /interactive/);

  const page = entry({ data: { type: "chapter" } });
  const asChapter = { ...page, kind: "chapter" as const };
  const found = messages(checkEntry(asChapter, scan(page.body), { today }));
  assert.ok(found.includes('missing required section "## Exercises"'));
  const free = {
    ...asChapter,
    data: { ...page.data, type: "appendix" },
  };
  assert.deepEqual(checkEntry(free, scan("## Any\n"), { today }), []);
  assert.match(
    messages(checkEntry(page, scan(page.body), { today }))[0],
    /type must be one of: concept/,
  );
});

test("a booklet is published only when every chapter is ready", () => {
  const chapter = (number: number, status: string) =>
    ({ file: `${number}.md`, data: { chapter: number, status } }) as Page;
  const check = (status: string, children: Page[], body: string) =>
    messages(checkBooklet({ data: { status }, children }, scan(body)));
  const ready = [chapter(0, "reviewed"), chapter(1, "reviewed")];
  const listed = "- For whom\n\n## Part I\n\n- [One](./1.md)\n";
  assert.deepEqual(check("reviewed", ready, listed), []);
  assert.deepEqual(
    check("draft", [chapter(0, "draft")], `${listed}- Later\n`),
    [],
  );
  assert.match(
    check("reviewed", ready, `${listed}- Later\n`)[0],
    /planned chapter/,
  );
  assert.match(
    check("reviewed", [chapter(0, "draft")], listed)[0],
    /0\.md is not reviewed/,
  );
  assert.match(check("reviewed", [], "## Part I\n")[0], /needs chapters/);
  assert.match(
    check("draft", [chapter(1, "draft"), chapter(1, "draft")], listed)[0],
    /two chapters are "1"/,
  );
});
