// Sampling arithmetic for the Monitoring Real Users entry. Run: node scripts/experiments/monitoring-real-users.ts
import assert from "node:assert/strict";

// Chance that a sample at rate s holds none of k affected sessions.
const miss = (k: number, s: number) => (1 - s) ** k;

// Inverse of the standard normal CDF (Acklam's rational approximation).
function z(p: number): number {
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269,
    -30.66479806614716, 2.506628277459239,
  ];
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866,
    66.80131188771972, -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    0.007784695709041462, 0.3224671290700398, 2.445134137142996,
    3.754408661907416,
  ];
  const poly = (k: number[], x: number) => k.reduce((sum, v) => sum * x + v, 0);
  if (p < 0.02425 || p > 0.97575) {
    const q = Math.sqrt(-2 * Math.log(Math.min(p, 1 - p)));
    const tail = poly(c, q) / (poly(d, q) * q + 1);
    return p < 0.5 ? tail : -tail;
  }
  const q = p - 0.5;
  return (poly(a, q * q) * q) / (poly(b, q * q) * q * q + 1);
}

// Given of the exercise: load times are lognormal, median 1,800 ms, sigma 0.6.
const quantile = (p: number) => 1800 * Math.exp(0.6 * z(p));

// 95% range of the sample 75th percentile, from the normal approximation to the rank.
function p75Range(n: number) {
  const half = 1.96 * Math.sqrt((0.75 * 0.25) / n);
  return { low: 0.75 - half, high: 0.75 + half };
}

assert.ok(Math.abs(z(0.75) - 0.67449) < 1e-4);
assert.ok(Math.abs(z(0.975) - 1.95996) < 1e-4);
assert.ok(Math.abs(miss(1, 0.1) - 0.9) < 1e-12);

console.log("true p75 ms", Math.round(quantile(0.75)));
for (const k of [1, 10, 20, 100, 1000]) {
  for (const s of [0.01, 0.1]) {
    console.log(`k=${k} s=${s} seen=${(100 * (1 - miss(k, s))).toFixed(1)}%`);
  }
}
console.log(
  "k needed for 95% at s=0.1:",
  Math.ceil(Math.log(0.05) / Math.log(0.9)),
);
console.log(
  "k needed for 95% at s=0.01:",
  Math.ceil(Math.log(0.05) / Math.log(0.99)),
);
console.log(
  "estimate of k=20 at s=0.1: sd",
  Math.sqrt((20 * 0.9) / 0.1).toFixed(1),
);
for (const n of [40, 200, 1000, 2000, 10_000, 20_000]) {
  const { low, high } = p75Range(n);
  console.log(
    `n=${n} quantiles ${(100 * low).toFixed(1)}-${(100 * high).toFixed(1)} ms ${Math.round(quantile(low))}-${Math.round(quantile(high))}`,
  );
}
