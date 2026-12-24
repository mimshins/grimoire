/**
 * Reproducible numbers for
 * `content/system-design/operations/deployment-strategies.md`.
 *
 * Run: `node scripts/experiments/deployment-strategies.ts`
 *
 * 1. Exposure: the rollout model drawn by the `rollout-exposure` figure — ten
 *    instances, ten steps of 60,000 requests, a baseline error rate of 0.5% and
 *    a bad release at 4%. For each strategy, with and without an automatic
 *    rollback, it prints the requests that failed because of the bug and the
 *    peak number of instances running.
 * 2. Canary size: how many requests a canary and its baseline each need before
 *    a one-sided two-proportion z-test (normal approximation, alpha 0.01,
 *    power 0.9) separates a regressed error rate from 0.5%, and how long that
 *    takes at a given share of 100 requests per second.
 *
 * Deterministic: no randomness.
 */
const STEPS = 10;
const REQUESTS = 60_000;
const BASE = 0.005;
const BUG = 0.04;
const WEIGHTS = [0, 0.05, 0.05, 0.25, 0.25, 0.5, 0.5, 1, 1, 1];

type Strategy = "rolling" | "blue-green" | "canary";

function plan(strategy: Strategy, bug: boolean, rollback: boolean) {
  const steps = [];
  let rolledBackAt = null;
  for (let t = 0; t < STEPS; t++) {
    let share;
    let capacity;
    if (strategy === "rolling") {
      share = Math.min(10, 2 * t) / 10;
      capacity = t >= 1 && t <= 5 ? 12 : 10;
    } else if (strategy === "blue-green") {
      share = t >= 2 ? 1 : 0;
      capacity = t >= 1 && t <= 4 ? 20 : 10;
      if (rolledBackAt !== null) {
        share = 0;
        capacity = t <= rolledBackAt ? 20 : 10;
      }
    } else {
      share = WEIGHTS[t];
      capacity = share === 0 || share === 1 ? 10 : 10 + Math.ceil(share * 10);
      if (rolledBackAt !== null) {
        share = 0;
        capacity = 10;
      }
    }
    steps.push({ t, share, capacity });
    const canRollBack = strategy !== "rolling" && rollback;
    if (bug && canRollBack && share > 0 && rolledBackAt === null) {
      rolledBackAt = t + 1;
    }
  }
  const exposed = steps.reduce((sum, step) => sum + step.share, 0);
  return {
    failedByBug: bug ? Math.round(exposed * REQUESTS * (BUG - BASE)) : 0,
    peak: Math.max(...steps.map(step => step.capacity)),
  };
}

console.log("1. Requests failed by the bug, and peak instances");
for (const strategy of ["rolling", "blue-green", "canary"] as const) {
  for (const rollback of [false, true]) {
    if (strategy === "rolling" && rollback) continue;
    const { failedByBug, peak } = plan(strategy, true, rollback);
    const label = `${strategy}${rollback ? ", automatic rollback" : ""}`;
    console.log(
      `  ${label.padEnd(32)} failed by bug ${String(failedByBug).padStart(6)}   peak ${peak}`,
    );
  }
}

const Z_ALPHA = 2.3263;
const Z_POWER = 1.2816;

function perGroup(p0: number, p1: number) {
  const mean = (p0 + p1) / 2;
  const a = Z_ALPHA * Math.sqrt(2 * mean * (1 - mean));
  const b = Z_POWER * Math.sqrt(p0 * (1 - p0) + p1 * (1 - p1));
  return Math.ceil((a + b) ** 2 / (p1 - p0) ** 2);
}

console.log("\n2. Requests needed per group, and time at a share of 100 req/s");
for (const p1 of [0.04, 0.01]) {
  const n = perGroup(BASE, p1);
  const times = [0.05, 0.1, 0.25]
    .map(share => `${share * 100}%: ${Math.ceil(n / (share * 100))} s`)
    .join(", ");
  console.log(`  0.5% -> ${p1 * 100}%: ${n} requests (${times})`);
}
console.log(
  `  requests at 10% for 5 minutes: ${0.1 * 100 * 300}; at 5% for 10 minutes: ${0.05 * 100 * 600}`,
);
