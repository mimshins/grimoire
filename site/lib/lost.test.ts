/** Unit tests for the page of a missing address. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { addressOf, closest } from "../assets/scripts/lost-model.ts";
import type { Page } from "./types.ts";
import { linkFrom } from "./urls.ts";

const PAGES = [
  { url: "system-design/caching/", title: "Caching" },
  { url: "system-design/sharding/", title: "Sharding" },
  { url: "software-engineering/testing-strategy/", title: "Testing Strategy" },
  { url: "system-design/circuit-breaker/", title: "Circuit Breaker" },
  { url: "system-design/oltp-vs-olap/", title: "Transactional or Analytical" },
];

test("an address is read below the base, however it was typed", () => {
  for (const typed of ["a/b", "a/b/", "a/b.html", "a/b.md", "a/b/index.html"]) {
    assert.equal(addressOf(`/grimoire/${typed}`, "/grimoire/"), "a/b/");
  }
  assert.equal(addressOf("/a/b/", "/"), "a/b/");
  assert.equal(addressOf("/grimoire/%E0%A4%A", "/grimoire/"), "%E0%A4%A/");
});

test("the closest pages come from the last part of the address, or the title", () => {
  const first = (address: string) => closest(address, PAGES)[0]?.title;
  assert.equal(first("system-design/cachng/"), "Caching");
  assert.equal(first("old/place/circuit_breakers/"), "Circuit Breaker");
  assert.equal(first("caching-stratgies/"), "Caching");
  assert.equal(first("transactional-analytical/"), PAGES[4].title);
  assert.equal(first("wp-login.php/"), undefined);
  assert.equal(first("/"), undefined);
});

test("links start at the base only on a page that has one", () => {
  const at = (url: string, base?: string) =>
    linkFrom({ url, base } as Page)("map/");
  assert.equal(at("library/"), "../map/");
  assert.equal(at("404.html", "/grimoire/"), "/grimoire/map/");
});
