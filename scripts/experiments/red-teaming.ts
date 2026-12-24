// Arithmetic behind the Red Teaming entry. Run: node scripts/experiments/red-teaming.ts
import assert from "node:assert/strict";

const atLeastOnce = (p: number, k: number) => 1 - (1 - p) ** k;
// Largest rate that still gives zero successes in n tries 5% of the time.
const upperBound = (n: number) => 1 - 0.05 ** (1 / n);
// Zero-success tries needed before the bound drops to p.
const triesFor = (p: number) => Math.ceil(Math.log(0.05) / Math.log(1 - p));
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

console.log("independent attempts at p = 1%");
for (const k of [1, 10, 100, 1000]) console.log(k, pct(atLeastOnce(0.01, k)));

console.log("\nbound after zero successes: exact and 3/n");
for (const n of [30, 100, 300, 1000, 3000])
  console.log(n, pct(upperBound(n)), pct(3 / n));

// Figures from the Claude Opus 5.6 system card, section 5.2.1.
console.log("\nindependence against the reported k = 1, 10, 15");
for (const k of [1, 10, 15]) console.log(k, pct(atLeastOnce(0.0051, k)));

console.log("\ntwo goals, 0% and 2% per try, mean 1%");
for (const k of [1, 100])
  console.log(k, pct((atLeastOnce(0, k) + atLeastOnce(0.02, k)) / 2));

console.log("\nworked example");
console.log("bound after 200 silent tries", pct(upperBound(200)));
console.log(
  "that bound over 100 tries",
  pct(atLeastOnce(upperBound(200), 100)),
);
const target = 1 - 0.95 ** (1 / 100);
console.log("per-try rate for 5% over 100 tries", pct(target), target);
console.log("silent tries needed", triesFor(target));
console.log("judge: confirmed rate", pct(22 / 500));
console.log("judge: bound on missed share", pct(upperBound(100)));
console.log("judge: missed at most", Math.floor(upperBound(100) * 460));

console.log("\nfigure default: p 0.5%, n 100, k 1000");
console.log(
  pct(0.995 ** 100),
  pct(upperBound(100)),
  pct(atLeastOnce(0.005, 1000)),
);

assert.ok(upperBound(1000) < 3 / 1000);
assert.ok(Math.abs((1 - upperBound(50)) ** 50 - 0.05) < 1e-9);
assert.equal(atLeastOnce(0.3, 1).toFixed(2), "0.30");
