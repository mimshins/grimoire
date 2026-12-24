/**
 * A toy model of one integration lane that tests changes in batches.
 * Givens: faults are independent, the pipeline always detects them, and a red
 * batch is split in half until each bad change is alone. No randomness: every
 * number is an exact expectation. Run: node scripts/experiments/continuous-integration.ts
 */
import assert from "node:assert/strict";

const DAY_MINUTES = 480;

const redChance = (size: number, bad: number) => 1 - (1 - bad) ** size;

/** Expected runs when each half is visited only if its parent was red. */
function expectedRuns(size: number, bad: number): number {
  let total = 1;
  for (let node = size; node > 1; node /= 2) {
    total += (size / node) * 2 * redChance(node, bad);
  }
  return total;
}

/** Changes merged or rejected in one working day. */
const decided = (size: number, minutes: number, bad: number) =>
  ((DAY_MINUTES / minutes) * size) / expectedRuns(size, bad);

// Check the closed form against a brute force over every good/bad pattern.
for (const size of [1, 2, 4, 8]) {
  let brute = 0;
  for (let mask = 0; mask < 2 ** size; mask++) {
    const faults = Array.from({ length: size }, (_, i) => (mask >> i) & 1);
    const weight = faults.reduce((w, f) => w * (f ? 0.2 : 0.8), 1);
    const count = (part: number[]): number =>
      part.length === 1 || !part.includes(1)
        ? 1
        : 1 +
          count(part.slice(0, part.length / 2)) +
          count(part.slice(part.length / 2));
    brute += weight * count(faults);
  }
  assert.ok(Math.abs(brute - expectedRuns(size, 0.2)) < 1e-9, `size ${size}`);
}

const SIZES = [1, 2, 4, 8, 16, 32];
for (const [minutes, bad] of [
  [30, 0.05],
  [10, 0.05],
  [30, 0.3],
]) {
  console.log(`\n${minutes} min pipeline, ${bad * 100}% of changes bad`);
  for (const size of SIZES) {
    console.log(
      `batch ${size}: red ${(redChance(size, bad) * 100).toFixed(1)}%, ` +
        `runs/batch ${expectedRuns(size, bad).toFixed(2)}, ` +
        `decided/day ${decided(size, minutes, bad).toFixed(1)}`,
    );
  }
}
