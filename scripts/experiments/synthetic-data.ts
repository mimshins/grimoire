/**
 * Toy model collapse and the worked-example arithmetic for
 * content/ai-engineering/building-with-models/synthetic-data.md.
 * The "model" is a table of shares over 12 kinds of question. Fitting is
 * counting, and generating is drawing from the table. Run: node <this file>.
 */
import assert from "node:assert/strict";

const REAL = [60, 40, 30, 20, 16, 12, 8, 6, 4, 2, 1, 1];
const BATCH = 200;
const RUNS = 2000;
type Mode = "replace" | "keep" | "accumulate";

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sample(counts: number[], n: number, random: () => number) {
  const total = counts.reduce((a, b) => a + b, 0);
  const out = counts.map(() => 0);
  for (let i = 0; i < n; i++) {
    let left = random() * total;
    let k = 0;
    while (left >= counts[k]) left -= counts[k++];
    out[k]++;
  }
  return out;
}

function next(train: number[], mode: Mode, random: () => number) {
  const batch = sample(train, BATCH, random);
  if (mode === "replace") return batch;
  const base = mode === "keep" ? REAL : train;
  return batch.map((n, k) => n + base[k]);
}

/** Total variation distance from the real shares, in percent. */
function distance(train: number[]) {
  const total = train.reduce((a, b) => a + b, 0);
  return (
    50 *
    train.reduce((sum, n, k) => sum + Math.abs(n / total - REAL[k] / BATCH), 0)
  );
}

const GENERATIONS = [0, 1, 2, 5, 10, 20, 50];
for (const mode of ["replace", "keep", "accumulate"] as const) {
  const kinds = GENERATIONS.map(() => 0);
  const far = GENERATIONS.map(() => 0);
  for (let run = 0; run < RUNS; run++) {
    const random = mulberry32(run + 1);
    let train = REAL;
    for (let g = 0; g <= GENERATIONS.at(-1)!; g++) {
      const i = GENERATIONS.indexOf(g);
      if (i >= 0) {
        kinds[i] += train.filter(n => n > 0).length / RUNS;
        far[i] += distance(train) / RUNS;
      }
      train = next(train, mode, random);
    }
  }
  console.log(mode, "generations", GENERATIONS.join(" "));
  console.log("  kinds known", kinds.map(v => v.toFixed(1)).join(" "));
  console.log("  distance %", far.map(v => v.toFixed(1)).join(" "));
}

const missing = (share: number, n: number) => (1 - share) ** n;
for (const share of [1 / 200, 2 / 200, 4 / 200]) {
  console.log(
    `share ${share * 100}% absent from ${BATCH} draws:`,
    (100 * missing(share, BATCH)).toFixed(1) + "%",
  );
}

// Worked example: survivors of each filter, rounded down as whole tickets.
let left = 600;
for (const [name, keep] of [
  ["format", 0.95],
  ["judge", 0.8],
  ["duplicates", 0.75],
] as const) {
  left = Math.floor(left * keep);
  console.log(`after ${name}:`, left);
}
assert.equal(left, 342);

function wilson(right: number, n: number) {
  const z = 1.96;
  const p = right / n;
  const centre = (p + z ** 2 / (2 * n)) / (1 + z ** 2 / n);
  const half =
    (z * Math.sqrt((p * (1 - p)) / n + z ** 2 / (4 * n * n))) /
    (1 + z ** 2 / n);
  return [centre - half, centre + half].map(v => Math.round(v * 100));
}
console.log("8 of 10, 95% interval:", wilson(8, 10));
console.log("80 of 100, 95% interval:", wilson(80, 100));

assert.equal(next(REAL, "replace", mulberry32(1)).length, REAL.length);
assert.ok(
  next(REAL, "keep", mulberry32(1)).every(n => n > 0),
  "kept real data never loses a kind",
);
