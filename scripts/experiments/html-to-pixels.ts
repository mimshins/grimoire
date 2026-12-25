/**
 * First-paint times for the worked example in "From HTML to Pixels". A toy
 * model with given durations, shared with the entry's interactive figure.
 *
 * Run: node scripts/experiments/html-to-pixels.ts
 */
import assert from "node:assert/strict";

import { type Page, simulate } from "../../site/assets/figures/first-paint.ts";

const base: Page = {
  kind: "classic",
  position: "after",
  download: 500,
  scanner: true,
};

const cases: [string, Partial<Page>][] = [
  ["classic, head after CSS", {}],
  ["classic, head before CSS", { position: "before" }],
  ["same, no preload scanner", { position: "before", scanner: false }],
  ["classic, end of body", { position: "end" }],
  ["defer, head", { kind: "defer" }],
  ["async, head", { kind: "async" }],
];

for (const [name, change] of cases) {
  const { paint, run } = simulate({ ...base, ...change });
  console.log(
    `${name.padEnd(28)} paint ${paint} ms, script runs at ${run[0]} ms`,
  );
}

// The faster script used in the text and the self-check.
const fast = { ...base, download: 100 };
console.log("100 ms script, after CSS:", simulate(fast).paint);
console.log(
  "100 ms script, before CSS:",
  simulate({ ...fast, position: "before" }).paint,
);

assert.equal(simulate(base).paint, 650);
assert.equal(simulate({ ...base, kind: "defer" }).paint, 300);
