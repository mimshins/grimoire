/**
 * The numbers in the LLM Evaluation entry: confidence intervals for a pass
 * rate, the difference between two versions, and the set size needed.
 *
 * Run: node scripts/experiments/llm-evaluation.ts
 */
import assert from "node:assert/strict";

const Z = 1.96; // 95% two-sided
const Z_POWER = 0.84; // 80% power
const points = (x: number) => (x * 100).toFixed(1);

/** Normal-approximation half-width for a pass rate. */
const halfWidth = (p: number, n: number) => Z * Math.sqrt((p * (1 - p)) / n);

/** Wilson score interval, NIST handbook section 7.2.4.1. */
function wilson(p: number, n: number): [number, number] {
  const z2 = (Z * Z) / n;
  const mid = p + z2 / 2;
  const half = Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n));
  return [(mid - half) / (1 + z2), (mid + half) / (1 + z2)];
}

console.log("80% pass rate: cases, normal half-width, Wilson interval");
for (const n of [20, 50, 100, 200, 500, 1000]) {
  const [low, high] = wilson(0.8, n);
  console.log(n, points(halfWidth(0.8, n)), points(low), points(high));
}

/** Old passes `a`, new passes `b`, `fixed` and `broken` count changed cases. */
function compare(
  n: number,
  a: number,
  b: number,
  fixed: number,
  broken: number,
) {
  assert.equal(b - a, fixed - broken);
  const pa = a / n;
  const pb = b / n;
  const d = pb - pa;
  const unpaired = Math.sqrt((pa * (1 - pa) + pb * (1 - pb)) / n);
  // Sample variance of the per-case differences (+1, -1 or 0).
  const paired = Math.sqrt((fixed + broken - n * d * d) / (n - 1) / n);
  console.log(
    `n=${n} ${a}->${b} fixed=${fixed} broken=${broken}: diff ${points(d)}, ` +
      `unpaired ±${points(Z * unpaired)}, paired ±${points(Z * paired)} ` +
      `(${points(d - Z * paired)} to ${points(d + Z * paired)})`,
  );
  return { low: d - Z * paired, unpairedLow: d - Z * unpaired };
}

const small = compare(50, 40, 43, 5, 2);
assert.ok(small.low < 0);
const large = compare(200, 160, 172, 16, 4);
assert.ok(large.low > 0 && large.unpairedLow < 0);

// Cases needed to detect 80% -> 86% four times out of five.
const k = (Z + Z_POWER) ** 2 / 0.06 ** 2;
console.log("needed, separate sets:", Math.ceil(k * (0.8 * 0.2 + 0.86 * 0.14)));
console.log(
  "needed, same cases, 10% change verdict:",
  Math.ceil(k * (0.1 - 0.06 ** 2)),
);

console.log(
  "75% per trial, all of 3 pass:",
  points(0.75 ** 3),
  "at least one:",
  points(1 - 0.25 ** 3),
);
console.log(
  "chance that 5 coin flips all agree:",
  2 * 0.5 ** 5,
  "for 6:",
  2 * 0.5 ** 6,
);

// 6 fixed, 1 broken on 20 cases: the interval excludes zero, a sign test does not.
const few = compare(20, 12, 17, 6, 1);
const signP = (2 * (1 + 7)) / 2 ** 7;
assert.ok(few.low > 0 && signP === 0.125);
console.log("sign test, 6 fixed and 1 broken:", signP);
