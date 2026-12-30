/** Unit tests for the site engine's pure parts. Run with `pnpm test`. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { createHighlighter } from "shiki";

import { bindingOf } from "./booklet.ts";
import { niceScale, parseChartSpec, renderChart } from "./chart.ts";
import {
  dropDrafts,
  extractLinks,
  loadContent,
  namesOf,
  parseSource,
  partsOf,
  termsPage,
} from "./content.ts";
import { createMarkdown, fenceLanguages, THEMES } from "./markdown.ts";
import { pageUrl, relativeUrl, slugify } from "./urls.ts";

test("pageUrl maps indexes to directories and entries to their own path", () => {
  assert.equal(pageUrl("README.md"), "");
  assert.equal(pageUrl("system-design/README.md"), "system-design/");
  assert.equal(
    pageUrl("system-design/core/caching.md"),
    "system-design/core/caching/",
  );
});

test("relativeUrl links pages and assets from any depth", () => {
  assert.equal(relativeUrl("", "a/b/"), "a/b/");
  assert.equal(relativeUrl("a/b/", ""), "../../");
  assert.equal(relativeUrl("a/b/", "a/c/"), "../c/");
  assert.equal(relativeUrl("a/b/", "a/b/"), "./");
  assert.equal(relativeUrl("a/b/", "assets/x.css"), "../../assets/x.css");
});

test("slugify matches GitHub anchors and de-duplicates", () => {
  const seen = new Map();
  assert.equal(slugify("TL;DR", seen), "tldr");
  assert.equal(slugify("Trade-offs", seen), "trade-offs");
  assert.equal(slugify("How it works", seen), "how-it-works");
  assert.equal(slugify("How it works", seen), "how-it-works-1");
});

test("parseSource splits frontmatter and reports where the body starts", () => {
  const { data, body, bodyLine } = parseSource("---\ntitle: A\n---\n\n# A\n");
  assert.deepEqual(data, { title: "A" });
  assert.equal(body, "\n# A\n");
  assert.equal(bodyLine, 4);
});

test("extractLinks skips fenced code, including nested fences", () => {
  const body =
    "[a](./a.md)\n````md\n```js\n[no](./no.md)\n```\n````\n[b](./b.md#x)\n";
  assert.deepEqual(
    extractLinks(body).map(link => link.href),
    ["./a.md", "./b.md#x"],
  );
});

test("extractLinks sees a fence that opens a list item", () => {
  const body = "1. ```go\n   f[T](x)\n   ```\n\n   [a](./a.md)\n";
  assert.deepEqual(
    extractLinks(body).map(link => link.href),
    ["./a.md"],
  );
});

test("extractLinks tells a generic call from a link", () => {
  const body = "`NewID[T](n)`, [`Sort`](./a.md), and `x` [b](./b.md) `y`\n";
  assert.deepEqual(
    extractLinks(body).map(link => link.href),
    ["./a.md", "./b.md"],
  );
});

test("niceScale picks round ticks and honors a zero baseline", () => {
  assert.deepEqual(niceScale(0, 98.5).ticks, [0, 20, 40, 60, 80, 100]);
  const scale = niceScale(1.07, 3.09, { zero: false });
  assert.equal(scale.min, 1);
  assert.equal(scale.max, 3.5);
});

test("parseChartSpec rejects specs a chart cannot honestly draw", () => {
  const base = "type: bar\ntitle: T\nsource: S\nlabels: [a, b]\n";
  assert.deepEqual(
    parseChartSpec(`${base}series:\n  - name: x\n    values: [1, 2]\n`).errors,
    [],
  );
  assert.match(
    parseChartSpec(`${base}series:\n  - name: x\n    values: [1]\n`).errors[0],
    /one value per label/,
  );
  assert.match(
    parseChartSpec(`${base}series:\n  - name: x\n    values: [1, -2]\n`)
      .errors[0],
    /non-negative/,
  );
  assert.match(
    parseChartSpec("type: pie\ntitle: T\nsource: S\nlabels: [a]\nseries: []\n")
      .errors[0],
    /type must be/,
  );
  const six = Array.from(
    { length: 6 },
    (_, i) => `  - name: s${i}\n    values: [1, 2]\n`,
  ).join("");
  assert.ok(
    parseChartSpec(`${base}series:\n${six}`).errors.some(error =>
      /at most 5/.test(error),
    ),
  );
});

test("renderChart draws block bars with a legend and a table view", () => {
  const { spec } = parseChartSpec(
    "type: bar\ntitle: T\nunit: '%'\nsource: S\nlabels: [a]\nseries:\n  - name: x\n    values: [50]\n  - name: y\n    values: [100]\n",
  );
  const html = renderChart(spec!);
  assert.match(html, /bars__cells/);
  assert.match(html, /--p: 50%/);
  assert.match(html, /chart__legend/);
  assert.match(html, /--p: 100%/);
  assert.match(html, /<td>100%<\/td>/);
});

test("the Markdown pipeline applies the authoring conventions", async () => {
  const highlighter = await createHighlighter({
    themes: Object.values(THEMES),
    langs: [],
  });
  const target = { file: "b.md", url: "b/" };
  const markdown = createMarkdown({
    highlighter,
    pages: new Map([["b.md", target]]),
    assets: new Set(),
    figures: new Set(),
  });
  const body = [
    "# Title",
    "",
    "## TL;DR",
    "",
    "See [b](./b.md#x) and a claim[^k], cited again[^k].",
    "",
    "```mermaid",
    "flowchart LR",
    "  a --> b",
    "```",
    "",
    "_Figure: The takeaway._",
    "",
    "> [!TIP]",
    "> Short and useful.",
    "",
    "## Sources",
    "",
    "[^k]: A source.",
    "",
  ].join("\n");
  const out = await markdown.render({ file: "a.md", url: "a/", body });

  assert.equal(out.title, "Title");
  assert.deepEqual(out.errors, []);
  assert.equal(out.uses.mermaid, true);
  assert.doesNotMatch(out.html, /<h1/);
  assert.match(out.html, /<section class="sec" data-sec="tldr">/);
  assert.match(out.html, /href="\.\.\/b\/#x"/);
  assert.match(
    out.html,
    /<figure class="figure figure--diagram" id="figure-1">/,
  );
  assert.match(
    out.html,
    /<figcaption><span class="figure__num">Figure 1\.<\/span> The takeaway\.<\/figcaption>/,
  );
  assert.match(
    out.html,
    /<aside class="callout callout--tip">\s*<p class="callout__label">Tip<\/p>/,
  );
  assert.doesNotMatch(out.html, /aria-describedby/);
  assert.doesNotMatch(out.html, /Footnotes/);
  assert.equal(out.html.match(/<a [^>]*data-footnote-backref/g)?.length, 1);
  assert.deepEqual(
    out.toc.map(item => item.slug),
    ["tldr", "sources"],
  );

  const broken = await markdown.render({
    file: "a.md",
    url: "a/",
    body: "[x](./missing.md)\n",
  });
  assert.deepEqual(broken.errors, ["unresolved link: ./missing.md"]);
});

test("an interactive figure renders its element, attributes, and guide", async () => {
  const highlighter = await createHighlighter({
    themes: Object.values(THEMES),
    langs: [],
  });
  const markdown = createMarkdown({
    highlighter,
    pages: new Map(),
    assets: new Set(),
    figures: new Set(["hash-ring"]),
  });
  const body =
    '```figure\nname: hash-ring\nalt: A ring.\nnodes: 3\nguide:\n  - "**Squares** are nodes."\n  - Keys follow.\n```\n\n_Figure: Only one arc moves._\n';
  const out = await markdown.render({ file: "a.md", url: "a/", body });
  assert.deepEqual(out.errors, []);
  assert.deepEqual([...out.uses.figures], ["hash-ring"]);
  assert.match(out.html, /<gr-hash-ring nodes="3">/);
  assert.doesNotMatch(out.html, /guide="/);
  assert.match(out.html, /<li><strong>Squares<\/strong> are nodes\.<\/li>/);
  assert.match(out.html, /Reading this figure/);

  const bare = await markdown.render({
    file: "a.md",
    url: "a/",
    body: "```figure\nname: hash-ring\nalt: A ring.\n```\n",
  });
  assert.match(bare.errors[0], /guide is required/);
});

test("fenceLanguages lists code languages and ignores figure fences", () => {
  assert.deepEqual(fenceLanguages("```ts\n```\n```chart\n```\n~~~sh\n~~~\n"), [
    "ts",
    "sh",
  ]);
});

test("loadContent links entries: requires, backlinks, and the term index", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "grimoire-content-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const page = (title: string, extra: string, body: string) =>
    `---\ntitle: ${title}\nsummary: s\n${extra}---\n\n# ${title}\n\n${body}\n`;
  await mkdir(path.join(dir, "core"));
  await writeFile(
    path.join(dir, "README.md"),
    page("Home", "", "- [Core](./core/README.md)"),
  );
  await writeFile(
    path.join(dir, "core/README.md"),
    page("Core", "", "- [Caching](./caching.md)\n- [Stampede](./stampede.md)"),
  );
  await writeFile(
    path.join(dir, "core/caching.md"),
    page(
      "Caching",
      'aliases: [cache]\nterms:\n  Hit rate: "#hit-rate"\n',
      "## Hit rate\n\nSee [stampedes](./stampede.md) and [a site](https://example.com).",
    ),
  );
  await writeFile(
    path.join(dir, "core/stampede.md"),
    page("Stampede", "requires: [./caching.md]\n", "Text."),
  );

  const content = await loadContent(dir);
  const caching = content.pages.get("core/caching.md")!;
  const stampede = content.pages.get("core/stampede.md")!;
  assert.deepEqual(stampede.requires, [caching]);
  assert.deepEqual(stampede.referencedBy, [caching]);
  assert.deepEqual(caching.referencedBy, [stampede]);
  assert.deepEqual(content.pages.get("core/README.md")!.referencedBy, []);
  assert.deepEqual(namesOf(caching), [
    { name: "cache", anchor: "" },
    { name: "Hit rate", anchor: "#hit-rate" },
  ]);

  const terms = termsPage(content)!;
  assert.equal(terms.url, "terms/");
  assert.match(
    terms.body,
    /## C\n\n- \[cache\]\(\.\/core\/caching\.md\) — in Caching\n- \[Caching\]/,
  );
  assert.match(
    terms.body,
    /- \[Hit rate\]\(\.\/core\/caching\.md#hit-rate\) — in Caching/,
  );
  content.pages.set(terms.file, terms);
  assert.equal(termsPage(content), null);
});

test("a captioned text block is a drawing, numbered by its chapter", async () => {
  const highlighter = await createHighlighter({
    themes: Object.values(THEMES),
    langs: [],
  });
  const markdown = createMarkdown({
    highlighter,
    pages: new Map(),
    assets: new Set(),
    figures: new Set(),
  });
  const { html } = await markdown.render({
    file: "a.md",
    url: "a/",
    data: { chapter: 7 },
    body: "```text A <page>\n│ a < b │\n```\n\n_Figure: It fits._\n\n```text\nplain\n```\n",
  });
  assert.match(
    html,
    /<pre role="img" aria-label="A &lt;page&gt;">│ a &lt; b │<\/pre>/,
  );
  assert.match(html, /class="drawing" style="--chars:9"/);
  assert.match(html, /Figure 7\.1\./);
  assert.equal(html.match(/<figure/g)?.length, 1);
});

test("a booklet stands apart, and is dropped until it is reviewed", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "grimoire-booklet-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const write = async (file: string, status: string, body: string) => {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(
      path.join(dir, file),
      `---\ntitle: T\nsummary: s\nstatus: ${status}\n---\n\n# T\n\n${body}\n`,
    );
  };
  await write("README.md", "draft", "- [Core](./core/README.md)");
  await write("core/README.md", "draft", "- [One](./one.md)");
  await write("core/one.md", "draft", "Text.");
  const index =
    "Hello.\n\n## Start\n\n- [B](./b.md)\n\n## Part I: More\n\n- [A](./a.md)\n- Planned";
  for (const [slug, status] of [
    ["done", "reviewed"],
    ["open", "draft"],
  ]) {
    await write(`booklets/${slug}/README.md`, status, index);
    await write(`booklets/${slug}/a.md`, status, "## X\n\nText.");
    await write(
      `booklets/${slug}/b.md`,
      status,
      "[own](#y) [a](./a.md#x) [one](../../core/one.md) [seed](./seed.sql) ![p](./p.png) claim[^k]\n\n## Y\n\n## Sources\n\n[^k]: S.\n\n## Further reading\n\n- A book.",
    );
    await writeFile(path.join(dir, `booklets/${slug}/seed.sql`), "");
    await writeFile(path.join(dir, `booklets/${slug}/p.png`), "");
    await write(`booklets/${slug}/code/README.md`, status, "A file to run.");
  }

  const content = await loadContent(dir);
  assert.deepEqual(content.root!.unlisted, []);
  assert.equal(content.booklets.length, 2);
  dropDrafts(content);
  assert.deepEqual(
    content.order.map(page => page.file),
    [
      "README.md",
      "core/README.md",
      "core/one.md",
      "booklets/done/README.md",
      "booklets/done/b.md",
      "booklets/done/a.md",
    ],
  );
  assert.equal(content.pages.size, 6);
  assert.deepEqual(content.assets, [
    "booklets/done/code/README.md",
    "booklets/done/p.png",
    "booklets/done/seed.sql",
  ]);
  const [booklet] = content.booklets;
  assert.deepEqual(
    partsOf(booklet).map(({ title, chapters }) => [
      title,
      chapters.map(chapter => chapter.url),
    ]),
    [
      ["Start", ["booklets/done/b/"]],
      ["Part I: More", ["booklets/done/a/"]],
    ],
  );

  const highlighter = await createHighlighter({
    themes: Object.values(THEMES),
    langs: [],
  });
  const markdown = createMarkdown({
    highlighter,
    pages: content.pages,
    assets: new Set(content.assets),
    figures: new Set(),
  });
  const page = content.pages.get("booklets/done/b.md")!;
  const { html, errors } = await markdown.render(
    page,
    bindingOf(booklet, page),
  );
  assert.deepEqual(errors, []);
  assert.match(html, /<h2 id="b--y">/);
  assert.match(html, /href="#b--y"[^>]*>own</);
  assert.match(
    html,
    /href="#a--x"[^>]*>a \(page <span data-page-of="a--x">000<\/span>\)<\/a>/,
  );
  assert.match(
    html,
    /href="https:\/\/mimshins\.github\.io\/grimoire\/core\/one\/"/,
  );
  assert.match(html, /grimoire\/booklets\/done\/seed\.sql"/);
  assert.match(html, /src="\.\.\/p\.png"/);
  assert.match(html, /href="#b--user-content-fn-k"/);
  assert.match(html, /id="b--user-content-fn-k"/);
  const [sources, further] = html
    .split('data-sec="sources"')[1]
    .split('data-sec="further-reading"');
  assert.match(sources, /data-footnotes/);
  assert.doesNotMatch(further, /data-footnotes/);
});
