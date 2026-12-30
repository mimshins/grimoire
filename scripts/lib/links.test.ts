/** Unit tests for the link check. Run with `pnpm test`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { externalLinks, judgeLink } from "./links.ts";

test("external links are found in both forms, and not in code", () => {
  const body = [
    "See [the paper](https://a.example/p) and [a page](./b.md).",
    "`<https://code.example>`",
    "```sh",
    "curl <https://fence.example>",
    "```",
    "    <https://b.example/spec>",
  ].join("\n");
  assert.deepEqual(externalLinks(body), [
    { href: "https://a.example/p", line: 1 },
    { href: "https://b.example/spec", line: 6 },
  ]);
});

test("a dead page, a moved page, and a site that blocks scripts differ", () => {
  const verdict = (...args: Parameters<typeof judgeLink>) =>
    judgeLink(...args).verdict;
  const href = "https://a.example/x";
  assert.equal(verdict(href, 200, ""), "ok");
  assert.equal(verdict(href, 404, ""), "dead");
  assert.equal(verdict(href, 404, "https://a.example/y"), "dead");
  assert.deepEqual(judgeLink(`${href}#part`, 200, "https://a.example/y"), {
    verdict: "moved",
    note: "→ https://a.example/y#part",
  });
  assert.equal(verdict(href, 403, ""), "blocked");
  assert.equal(verdict(href, 0, ""), "blocked");
});

test("a slash, www, or a DOI is not a move", () => {
  const verdict = (href: string, moved: string) =>
    judgeLink(href, 200, moved).verdict;
  assert.equal(verdict("http://a.example/x", "https://www.a.example/x/"), "ok");
  assert.equal(verdict("https://doi.org/10.1/x", "https://b.example/x"), "ok");
});
