// Numbers for content/ai-engineering/evaluation-and-safety/agent-evaluation.md.
// Run: node scripts/experiments/agent-evaluation.ts
import assert from "node:assert/strict";

const TRIALS = 5;
const K = 3;

const choose = (n: number, k: number): number => {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return k > n ? 0 : r;
};
/** Unbiased estimates from one task with c successes in n trials. */
const passAll = (c: number, n: number, k: number) =>
  choose(c, k) / choose(n, k);
const passAny = (c: number, n: number, k: number) =>
  1 - choose(n - c, k) / choose(n, k);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = (x: number) => `${(100 * x).toFixed(1)}%`;

/** 95% Wilson score interval for `share` of `n`. */
function wilson(share: number, n: number) {
  const z = 1.96;
  const mid = share + (z * z) / (2 * n);
  const half = z * Math.sqrt((share * (1 - share)) / n + (z * z) / (4 * n * n));
  const d = 1 + (z * z) / n;
  return [(mid - half) / d, (mid + half) / d];
}

assert.equal(passAll(4, 5, 3), 0.4);
assert.equal(passAny(4, 5, 3), 1);
assert.equal(passAll(5, 5, 3), 1);
assert.equal(passAny(0, 5, 3), 0);

for (const [p, k] of [
  [0.75, 3],
  [0.75, 8],
  [0.9, 8],
]) {
  console.log(
    `p=${p} k=${k}: pass@k ${pct(1 - (1 - p) ** k)}, pass^k ${pct(p ** k)}`,
  );
}

// Successes out of TRIALS for each of 20 tasks: givens of the worked example.
const agents = {
  A: {
    wins: [...Array(14).fill(5), ...Array(6).fill(0)],
    dollars: 0.4,
    minutes: 4,
  },
  B: {
    wins: [...Array(10).fill(4), ...Array(10).fill(3)],
    dollars: 0.3,
    minutes: 3,
  },
};
for (const [name, a] of Object.entries(agents)) {
  const n = a.wins.length * TRIALS;
  const ok = a.wins.reduce((x, y) => x + y, 0);
  console.log(
    `${name}: ${ok}/${n}, pass^1 ${pct(ok / n)}, pass^${K} ${pct(mean(a.wins.map(c => passAll(c, TRIALS, K))))}, ` +
      `pass@${K} ${pct(mean(a.wins.map(c => passAny(c, TRIALS, K))))}, cost $${(n * a.dollars).toFixed(0)}, ` +
      `per success $${((n * a.dollars) / ok).toFixed(2)}, agent time ${n * a.minutes} min`,
  );
}

const [low, high] = wilson(0.7, 20);
console.log(`70% of 20 tasks: 95% interval ${pct(low)} to ${pct(high)}`);
