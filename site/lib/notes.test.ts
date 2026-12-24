import assert from "node:assert/strict";
import test from "node:test";

import {
  anchor,
  find,
  flatten,
  groupNotes,
  newer,
  parseNotes,
  toMarkdown,
  type Note,
  type Passage,
} from "../assets/scripts/notes-model.ts";

const TEXT =
  "A cache holds copies.\nA miss is slow. A stampede is many misses at once.\nA miss is slow, so plan for it.";

const remember = (text: string, quote: string, from = 0) => {
  const start = text.indexOf(quote, from);
  return anchor(flatten(text), start, start + quote.length)!;
};
const found = (text: string, note: Passage) => {
  const place = find(flatten(text), note);
  return place && text.slice(place.start, place.end);
};
const note = (id: string, edited: number, more = {}): Note => ({
  id,
  url: "a/b/",
  title: "B",
  quote: "",
  before: "",
  after: "",
  note: "text",
  created: 1,
  edited,
  ...more,
});

test("a passage is found again after the paragraph is reflowed", () => {
  const saved = remember(TEXT, "holds copies.\nA miss");
  assert.equal(saved.quote, "holds copies. A miss");
  const reflowed = TEXT.replace("A cache holds", "A cache\n  holds");
  assert.equal(found(reflowed, saved), "holds copies.\nA miss");
});

test("of two equal passages, the one with the same neighbors is found", () => {
  const second = TEXT.lastIndexOf("A miss is slow");
  const saved = remember(TEXT, "A miss is slow", second);
  const longer = `A miss is slow. ${TEXT}`;
  assert.equal(
    find(flatten(longer), saved)?.start,
    longer.lastIndexOf("A miss is slow"),
  );
});

test("a short quote whose passage is gone does not jump to another one", () => {
  const saved = remember(TEXT, "stampede");
  assert.equal(found("Another entry about a stampede of cattle.", saved), null);
  assert.equal(found("Nothing here.", saved), null);
});

test("blank space around a selection is left out, and blank alone is nothing", () => {
  const start = TEXT.indexOf("\nA miss");
  assert.equal(anchor(flatten(TEXT), start, start + 8)?.quote, "A miss");
  assert.equal(anchor(flatten(TEXT), start, start + 1), null);
  assert.equal(anchor(flatten(""), 0, 0), null);
});

test("merging takes notes that are new or newer, and never older ones", () => {
  const mine = [note("a", 5), note("b", 5)];
  const theirs = [note("a", 4), note("b", 6), note("c", 1)];
  assert.deepEqual(
    newer(mine, theirs).map(item => item.id),
    ["b", "c"],
  );
});

test("a file's notes are checked, and one from before notes has none", () => {
  assert.deepEqual(parseNotes(undefined), []);
  const [clean] = parseNotes([note("a", 1, { extra: "<script>" })]);
  assert.ok(!("extra" in clean));
  for (const bad of [{}, "x", [null], [{ id: "a" }], [note("", 1)]]) {
    assert.throws(() => parseNotes(bad), /damaged/);
  }
});

test("Markdown keeps reading order, and notes on entries that are gone", () => {
  const pages: Parameters<typeof groupNotes>[1] = [
    { kind: "section", url: "a/", title: "A" },
    { kind: "entry", url: "a/b/", title: "B" },
    { kind: "entry", url: "a/c/", title: "C" },
  ];
  const groups = groupNotes(
    [
      note("1", 1, { url: "gone/", title: "Gone" }),
      note("2", 1, { url: "a/c/", quote: "said", note: "" }),
      note("3", 1),
    ],
    pages,
  );
  assert.equal(
    toMarkdown(groups, url => `https://x/${url}`),
    "# Notes from Grimoire\n\n## [B](https://x/a/b/)\n\ntext\n\n## [C](https://x/a/c/)\n\n> said\n\n## Gone\n\ntext\n",
  );
});
