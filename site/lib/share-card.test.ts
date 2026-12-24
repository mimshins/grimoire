import assert from "node:assert/strict";
import { test } from "node:test";
import { inflateSync } from "node:zlib";

import { CARD, missingGlyphs, shareCard, wrap } from "./share-card.ts";
import type { Atlas, Page } from "./types.ts";

const home = {
  kind: "home",
  url: "",
  data: { summary: "A handbook." },
} as Page;
const section = {
  kind: "section",
  url: "topics/",
  title: "Topics",
  parent: home,
  data: { summary: "All of them." },
} as Page;
const entryNamed = (title: string, summary: string, url = "topics/one/") =>
  ({
    kind: "entry",
    url,
    title,
    parent: section,
    data: { summary },
  }) as Page;
const atlasOf = (page: Page) => {
  const realm = { page: section, hue: 150, entries: [page] };
  return {
    realmOf: new Map([
      [section, realm],
      [page, realm],
    ]),
    entries: [{ url: page.url, realm }],
  } as Atlas;
};

/** The size and the pixels of a card, read back the way a viewer would. */
function decode(png: Buffer) {
  assert.equal(png.toString("latin1", 1, 4), "PNG");
  const chunks: Record<string, Buffer> = {};
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    chunks[png.toString("latin1", at + 4, at + 8)] = png.subarray(
      at + 8,
      at + 8 + length,
    );
    at += length + 12;
  }
  return {
    width: chunks.IHDR.readUInt32BE(0),
    height: chunks.IHDR.readUInt32BE(4),
    pixels: inflateSync(chunks.IDAT),
  };
}

test("a card is a whole PNG at the size the page declares", () => {
  const page = entryNamed("Caching", "Keep a copy close.");
  for (const target of [page, section, home]) {
    const { width, height, pixels } = decode(shareCard(target, atlasOf(page)));
    assert.deepEqual({ width, height }, CARD);
    assert.equal(pixels.length, (CARD.width + 1) * CARD.height);
  }
});

test("every page gets its own card, the same on every build", () => {
  const one = entryNamed("Caching", "Keep a copy close.");
  const two = entryNamed("Caching", "Keep a copy close.", "topics/two/");
  const draw = (page: Page) => shareCard(page, atlasOf(page));
  assert.ok(draw(one).equals(draw(one)));
  assert.ok(!draw(one).equals(draw(two)));
});

test("the longest title and summary still fit", () => {
  const page = entryNamed(
    "How Do You Migrate a Live Database Without Any Downtime at All?",
    "A summary that says a good deal about its subject. ".repeat(4).trim(),
  );
  assert.doesNotThrow(() => shareCard(page, atlasOf(page)));
});

test("text wraps between words and never splits one", () => {
  assert.deepEqual(wrap("one two three", 7), ["one two", "three"]);
  assert.equal(wrap("indivisible", 5), null);
});

test("a character the face cannot draw is reported, not skipped", () => {
  assert.deepEqual(missingGlyphs(entryNamed("Caching 漢", "A – b")), ["漢"]);
});
