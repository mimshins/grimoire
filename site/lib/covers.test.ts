/** Unit tests for the scenes on the booklets' covers. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { COLORS, sceneOf, SCENES, sceneSvg } from "./covers.ts";

test("every scene fills the cover and uses only the colors there are", () => {
  for (const [name, rows] of Object.entries(SCENES)) {
    assert.equal(rows.length, 72, name);
    for (const [y, row] of rows.entries()) {
      assert.equal(row.length, 104, `${name}, row ${y}`);
      const unknown = [...row].filter(cell => cell !== "." && !COLORS[cell]);
      assert.deepEqual(unknown, [], `${name}, row ${y}`);
    }
  }
});

test("a scene is split by color without losing a pixel", () => {
  const layers = sceneOf("booklets/all-you-need-is-postgres/")!;
  const drawn = layers.flatMap(({ rows }) => [...rows.join("")]);
  const wanted = [...SCENES["all-you-need-is-postgres"].join("")];
  assert.equal(
    drawn.filter(cell => cell === "#").length,
    wanted.filter(cell => cell !== ".").length,
  );
});

test("a booklet without a scene has a plain cover", () => {
  assert.equal(sceneOf("booklets/not-drawn-yet/"), null);
  assert.equal(sceneSvg("booklets/not-drawn-yet/"), "");
});
