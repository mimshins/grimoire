import assert from "node:assert/strict";
import { test } from "node:test";

import { RESERVED_FILES } from "../../scripts/lib/contract.ts";
import {
  addDays,
  draw,
  empty,
  grade,
  marksOf,
  parseBackup,
  rankOf,
  streak,
} from "../assets/scripts/progress-model.ts";
import { sigilPath, sigilRows } from "../assets/scripts/sigil.ts";
import { cardsOf, figuresOf, layoutMap, parsePaths, wordsOf } from "./atlas.ts";
import { CONTENT_DIR } from "./build.ts";
import { loadContent } from "./content.ts";
import { GENERATED_FILES } from "./pages.ts";

const content = await loadContent(CONTENT_DIR);
const entries = content.order.filter(page => page.kind === "entry");

test("every entry has its own mirrored sigil, the same on every build", () => {
  const seen = new Map<string, string>();
  for (const { url } of entries) {
    const rows = sigilRows(url);
    assert.equal(rows.length, 9);
    for (const row of rows) assert.equal(row, [...row].toReversed().join(""));
    const path = sigilPath(url);
    assert.equal(path, sigilPath(url));
    assert.ok(!seen.has(path), `${url} looks like ${seen.get(path)}`);
    seen.set(path, url);
  }
});

test("no two sigils on the map overlap", () => {
  const realms = content.order
    .filter(page => page.children.some(child => child.kind === "entry"))
    .map(page => ({
      page,
      entries: page.children.filter(child => child.kind === "entry"),
    }));
  const { places, width, height } = layoutMap(realms);
  const all = [...places.values()];
  assert.equal(all.length, entries.length);
  all.forEach((a, i) => {
    assert.ok(a.x > 20 && a.x < width - 20 && a.y > 20 && a.y < height - 20);
    for (const b of all.slice(i + 1)) {
      assert.ok(
        Math.abs(a.x - b.x) >= 27 || Math.abs(a.y - b.y) >= 27,
        `(${a.x},${a.y}) and (${b.x},${b.y})`,
      );
    }
  });
});

test("cards keep the question and answer, without footnotes or ids", () => {
  const html = `<section class="sec" data-sec="self-check"><h2 id="self-check">Self-check</h2>
<details><summary>Why <code>a</code>?</summary><p id="x">Because.<sup><a href="#fn-1" data-footnote-ref id="r">1</a></sup></p></details>
<details><summary>Why <code>a</code>?</summary><p>Again.</p></details></section>`;
  const cards = cardsOf("a/b/", html);
  assert.deepEqual(
    cards.map(card => card.id),
    ["a/b/#why-a", "a/b/#why-a-1"],
  );
  assert.equal(cards[0].question, "Why <code>a</code>?");
  assert.equal(cards[0].answer, "<p>Because.</p>");
  assert.deepEqual(cardsOf("a/", "<p>No questions</p>"), []);
});

test("arcade figures carry their module, anchor, and first caption line", () => {
  const [figure] = figuresOf(
    "a/",
    '<figure class="figure figure--interactive" id="figure-2"><div class="interactive"><gr-cache-race></gr-cache-race></div><figcaption><span class="figure__num">Figure 2.</span> One wins. The other waits.</figcaption></figure>',
  );
  assert.equal(figure.id, "a/#figure-2");
  assert.equal(figure.name, "cache-race");
  assert.equal(figure.caption, "One wins.");
  assert.ok(!figure.html.includes('id="figure-2"'));
});

test("a path must name entries that exist, once each", () => {
  const [first, second] = entries;
  const path = (files: string[]) =>
    `- name: P\n  slug: p\n  promise: Q\n  entries: [${files.join(", ")}]\n`;
  assert.deepEqual(
    parsePaths(path([first.file, second.file]), content.pages).errors,
    [],
  );
  const errors = (files: string[]) =>
    parsePaths(path(files), content.pages).errors.join();
  assert.match(errors([first.file, "nope.md"]), /nope\.md is not an entry/);
  assert.match(errors([first.file, first.file]), /twice/);
  assert.match(errors([first.file]), /at least two/);
  assert.match(parsePaths("a: 1", content.pages).errors[0], /list/);
});

test("generated pages cannot be shadowed by a content file", () => {
  for (const file of GENERATED_FILES) assert.ok(RESERVED_FILES.includes(file));
});

test("a known card waits longer each time and a missed one returns tomorrow", () => {
  const day = "2026-12-30";
  let card = grade(undefined, true, day);
  assert.deepEqual(card, { box: 1, due: "2026-12-31", known: true });
  card = grade(card, true, day);
  assert.equal(card.due, "2027-01-02");
  for (let i = 0; i < 9; i += 1) card = grade(card, true, day);
  assert.equal(card.box, 5);
  assert.deepEqual(grade(card, false, day), {
    box: 1,
    due: "2026-12-31",
    known: false,
  });
});

test("a hand takes overdue cards first, then new ones, never early ones", () => {
  const cards = ["new", "late", "early", "later"].map(id => ({ id }));
  const schedule = {
    late: { due: "2026-12-20" },
    later: { due: "2026-12-22" },
    early: { due: "2026-12-30" },
  };
  const ids = (size: number) =>
    draw(cards, schedule, "2026-12-24", size).map(card => card.id);
  assert.deepEqual(ids(10), ["late", "later", "new"]);
  assert.deepEqual(ids(1), ["late"]);
});

test("a run survives one missed day, not two, and today is not required", () => {
  const days = (list: string[]) =>
    Object.fromEntries(list.map(day => [day, 1]));
  const today = "2027-01-02";
  assert.equal(streak({}, today), 0);
  assert.equal(streak(days(["2027-01-01", "2026-12-31"]), today), 2);
  assert.equal(streak(days([today, "2026-12-31"]), today), 2);
  assert.equal(streak(days([today, "2026-12-30"]), today), 1);
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
});

test("ranks and marks count only what was read", () => {
  assert.equal(rankOf(0).name, "Novice");
  assert.deepEqual(rankOf(2), {
    level: 0,
    name: "Novice",
    next: "Apprentice",
    left: 1,
  });
  assert.equal(rankOf(1000).next, null);
  const pages: Parameters<typeof marksOf>[1] = [
    { kind: "entry", url: "a/1/", realm: "a/", type: "concept" },
    { kind: "entry", url: "b/1/", realm: "b/", type: "problem" },
  ];
  const state = { ...empty(), read: { "a/1/": "2027-01-01", gone: "x" } };
  const marks = Object.fromEntries(
    marksOf(state, pages, "2027-01-02").map(mark => [mark.name, mark]),
  );
  assert.ok(marks["First light"].done);
  assert.ok(marks["Whole shelf"].done);
  assert.equal(marks.Wanderer.have, 1);
  assert.ok(!marks.Keeper.done);
});

test("a backup is accepted only in the shape it was saved in", () => {
  const state = { ...empty(), read: { "a/": "2027-01-01" } };
  const saved = JSON.stringify({ app: "grimoire", state });
  assert.deepEqual(parseBackup(saved), state);
  assert.throws(() => parseBackup('{"app":"other","state":{}}'));
  assert.throws(() => parseBackup('{"app":"grimoire","state":{"read":[]}}'));
  assert.throws(() => parseBackup("not json"), SyntaxError);
});

test("search words are distinct, lower case, and split at block edges", () => {
  assert.equal(
    wordsOf("<li>Quorum reads</li><li>quorum <b>wr</b>ites</li>"),
    "quorum reads writes",
  );
});
