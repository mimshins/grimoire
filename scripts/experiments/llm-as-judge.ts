/**
 * The numbers in content/ai-engineering/evaluation-and-safety/llm-as-judge.md.
 * Deterministic. Run: node scripts/experiments/llm-as-judge.ts
 */
import assert from "node:assert/strict";

/** Counts of a judge against a person, on one pass-or-fail criterion. */
type Table = {
  passPass: number;
  passFail: number;
  failPass: number;
  failFail: number;
};

function agreement({ passPass, passFail, failPass, failFail }: Table) {
  // The first word is the person's label, the second is the judge's.
  const n = passPass + passFail + failPass + failFail;
  const raw = (passPass + failFail) / n;
  const chance =
    ((passPass + passFail) * (passPass + failPass) +
      (failPass + failFail) * (passFail + failFail)) /
    (n * n);
  return {
    raw,
    chance,
    kappa: (raw - chance) / (1 - chance),
    passRecall: passPass / (passPass + passFail),
    failRecall: failFail / (failPass + failFail),
    passPrecision: passPass / (passPass + failPass),
    failPrecision: failFail / (passFail + failFail),
  };
}

/** The pass rate the judge is expected to report. */
const reported = (truth: number, q1: number, q0: number) =>
  truth * q1 + (1 - truth) * (1 - q0);

/** Rogan and Gladen's correction, as in Lee et al. */
const corrected = (p: number, q1: number, q0: number) =>
  (p + q0 - 1) / (q0 + q1 - 1);

/** The 95% interval of Lee et al., equations 6 to 8. */
function interval(
  p: number,
  q1: number,
  q0: number,
  n: number,
  m1: number,
  m0: number,
) {
  const z = 1.96;
  const nAdj = n + z * z;
  const pAdj = (n * p + (z * z) / 2) / nAdj;
  const m1Adj = m1 + 2;
  const m0Adj = m0 + 2;
  const q1Adj = (m1 * q1 + 1) / m1Adj;
  const q0Adj = (m0 * q0 + 1) / m0Adj;
  const theta = corrected(pAdj, q1Adj, q0Adj);
  const var0 = (q0Adj * (1 - q0Adj)) / m0Adj;
  const var1 = (q1Adj * (1 - q1Adj)) / m1Adj;
  const shift = 2 * z * z * (-(1 - theta) * var0 + theta * var1);
  const half =
    (z *
      Math.sqrt(
        (pAdj * (1 - pAdj)) / nAdj +
          (1 - theta) ** 2 * var0 +
          theta ** 2 * var1,
      )) /
    (q0Adj + q1Adj - 1);
  const clip = (value: number) => Math.min(1, Math.max(0, value));
  return [clip(theta + shift - half), clip(theta + shift + half)];
}

const pct = (value: number) => `${(100 * value).toFixed(1)}%`;

console.log("Kappa table: 100 answers, 90 pass and 10 fail by the person");
const judge = agreement({
  passPass: 86,
  passFail: 4,
  failPass: 6,
  failFail: 4,
});
const always = agreement({
  passPass: 90,
  passFail: 0,
  failPass: 10,
  failFail: 0,
});
for (const [name, row] of [
  ["judge", judge],
  ["always pass", always],
] as const) {
  console.log(
    name,
    `raw ${pct(row.raw)}, chance ${row.chance.toFixed(3)}, kappa ${row.kappa.toFixed(2)},`,
    `pass precision ${pct(row.passPrecision)} recall ${pct(row.passRecall)},`,
    `fail precision ${pct(row.failPrecision)} recall ${pct(row.failRecall)}`,
  );
}
assert.equal(judge.raw, always.raw);
assert.equal(always.kappa, 0);

console.log("\nWorked example");
const q1 = 92 / 100;
const q0 = 45 / 60;
const p = 1640 / 2000;
const theta = corrected(p, q1, q0);
const [low, high] = interval(p, q1, q0, 2000, 100, 60);
console.log(`q1 ${q1}, q0 ${q0}, J ${(q1 + q0 - 1).toFixed(2)}`);
console.log(`reported ${pct(p)}, corrected ${pct(theta)}`);
console.log(`95% interval ${pct(low)} to ${pct(high)}`);
assert.ok(Math.abs(reported(theta, q1, q0) - p) < 1e-12);

const [low2, high2] = interval(p, q1, q0, 2000, 400, 240);
console.log(`with 4x the labels: ${pct(low2)} to ${pct(high2)}`);
const [low3, high3] = interval(p, q1, q0, 1e9, 100, 60);
console.log(`with unlimited outputs: ${pct(low3)} to ${pct(high3)}`);

const next = 1700 / 2000;
console.log(
  `new prompt reported ${pct(next)}, corrected ${pct(corrected(next, q1, q0))}, ` +
    `reported change ${pct(next - p)}, corrected change ${pct(corrected(next, q1, q0) - theta)}`,
);

console.log("\nCost of one run (prices are givens)");
const perCall = (1500 * 2 + 300 * 10) / 1e6;
const calls = 2000 * 3;
console.log(
  `per call $${perCall.toFixed(4)}, ${calls} calls $${(perCall * calls).toFixed(2)}`,
);
console.log(`labelling 160 answers at 3 minutes: ${(160 * 3) / 60} hours`);
