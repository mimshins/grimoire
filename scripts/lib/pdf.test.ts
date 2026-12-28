/** Unit test for the page numbers of a PDF. Run with `pnpm test`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { pagesOf } from "./pdf.ts";

test("pagesOf walks a nested page tree and decodes names", () => {
  const pdf = Buffer.from(
    [
      "%PDF-1.4",
      "2 0 obj\n<</Type /Page>>\nendobj",
      "3 0 obj\n<</Type /Page>>\nendobj",
      "4 0 obj\n<</Type /Page>>\nendobj",
      "5 0 obj\n<</Type /Pages\n/Kids [4 0 R 2 0 R]>>\nendobj",
      "6 0 obj\n<</Type /Pages\n/Kids [5 0 R 3 0 R]>>\nendobj",
      "7 0 obj\n<</a--b [3 0 R /XYZ 6 579.2 0]\n/caf#c3#a9 [2 0 R /XYZ 0 0 0]>>\nendobj",
      "8 0 obj\n<</Length 9>> stream\n/Kids [9]\nendstream\nendobj",
      "9 0 obj\n<</Type /Catalog\n/Pages 6 0 R\n/Dests 7 0 R>>\nendobj",
    ].join("\n"),
    "latin1",
  );
  const { places, count } = pagesOf(pdf);
  assert.equal(count, 3);
  assert.deepEqual(
    [...places],
    [
      ["a--b", 3],
      ["café", 2],
    ],
  );
  assert.throws(() => pagesOf(Buffer.from("%PDF-1.4")), /no page tree/);
});
