/**
 * Timing model for the worked example in the Streaming and Server Components
 * entry. All delays are givens of the exercise. Render and network time are
 * ignored, so the output shows only what waiting for data costs.
 */
import { strict as assert } from "node:assert";

const delay = { product: 90, seller: 40, reviews: 600, related: 1500 };

/** The seller query needs the product's seller id, so it starts after it. */
const ready = {
  product: delay.product,
  seller: delay.product + delay.seller,
  reviews: delay.reviews,
  related: delay.related,
};

type Part = keyof typeof ready;

/** A group reaches the screen with its slowest part, and never before the shell. */
function plan(shell: Part[], boundaries: Part[][]) {
  const at = (parts: Part[]) => Math.max(...parts.map(part => ready[part]));
  const first = at(shell);
  const later = boundaries.map(parts => Math.max(first, at(parts)));
  return { first, later, complete: Math.max(first, ...later) };
}

const sequential = Object.values(delay).reduce((sum, ms) => sum + ms, 0);
const blocked = Math.max(...Object.values(ready));
const fine = plan(["product"], [["seller"], ["reviews"], ["related"]]);
const chosen = plan(["product", "seller"], [["reviews"], ["related"]]);
const coarse = plan(["product", "seller"], [["reviews", "related"]]);

assert.equal(sequential, 2230);
assert.equal(blocked, 1500);
assert.deepEqual(fine, { first: 90, later: [130, 600, 1500], complete: 1500 });
assert.deepEqual(chosen, { first: 130, later: [600, 1500], complete: 1500 });
assert.deepEqual(coarse, { first: 130, later: [1500], complete: 1500 });

console.log({ sequential, blocked, fine, chosen, coarse });
