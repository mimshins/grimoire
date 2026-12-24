// Arithmetic behind content/ai-engineering/building-with-models/fine-tuning-and-distillation.md.
import assert from "node:assert/strict";

const n = (x: number) => x.toLocaleString("en-US");
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

const d = 4096;
const full = d * d;
console.log(`full layer ${d} x ${d}: ${n(full)}`);
for (const r of [1, 16, 64, 512, 2048, 4096]) {
  console.log(`rank ${r}: ${n(2 * d * r)} (${pct((2 * d * r) / full)})`);
}
assert.equal(2 * d * 16, 131_072);

const weights = 8e9;
console.log(
  `8 billion weights: 16-bit ${(weights * 2) / 1e9} GB, 4-bit ${(weights * 0.5) / 1e9} GB`,
);

for (const t of [1, 4]) {
  const e = [6, 4, 1].map(z => Math.exp(z / t));
  const total = e.reduce((a, b) => a + b);
  console.log(
    `temperature ${t}: ${e.map(x => `${((x / total) * 100).toFixed(1)}%`).join(" ")}`,
  );
}

for (const size of [300, 1000]) {
  const half = 1.96 * Math.sqrt((0.9 * 0.1) / size);
  console.log(
    `test set ${size} at 90% correct: plus or minus ${(half * 100).toFixed(1)} points`,
  );
}

const tickets = 50_000;
const before = tickets * 3000;
const after = tickets * 600;
console.log(
  `input tokens a day: ${n(before)} prompted, ${n(after)} tuned, ${n(before - after)} saved`,
);
