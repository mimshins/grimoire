// One slot, ten items with fixed true click rates (givens of the exercise).
// Compares a greedy recommender with one that explores on 10% of requests.
// Run: node scripts/experiments/recommender-systems.ts
import assert from "node:assert/strict";

const RATES = [0.02, 0.03, 0.03, 0.04, 0.04, 0.05, 0.05, 0.06, 0.07, 0.1];
const BEST = RATES.length - 1;
const WARMUP = 20; // impressions per item before either policy starts
const ROUNDS = 20_000;
const RUNS = 2_000;
const CHECKPOINTS = [500, 1000, 2000, 5000, 10_000, 20_000];

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulate(epsilon: number) {
  const rateAt = CHECKPOINTS.map(() => 0);
  let foundBest = 0;
  for (let run = 0; run < RUNS; run++) {
    const random = mulberry32(run + 1);
    const shown = RATES.map(() => WARMUP);
    const clicks = RATES.map(rate => {
      let n = 0;
      for (let i = 0; i < WARMUP; i++) if (random() < rate) n++;
      return n;
    });
    const favorite = () => {
      let top = 0;
      for (let i = 1; i < RATES.length; i++)
        if (clicks[i] / shown[i] > clicks[top] / shown[top]) top = i;
      return top;
    };
    // Expected click rate of the choices made, which removes click noise.
    let expected = 0;
    let next = 0;
    for (let round = 1; round <= ROUNDS; round++) {
      const item =
        random() < epsilon ? Math.floor(random() * RATES.length) : favorite();
      shown[item]++;
      if (random() < RATES[item]) clicks[item]++;
      expected += RATES[item];
      if (round === CHECKPOINTS[next]) rateAt[next++] += expected / round;
    }
    if (favorite() === BEST) foundBest++;
  }
  return {
    ctr: rateAt.map(sum => Number(((100 * sum) / RUNS).toFixed(2))),
    foundBest: Number(((100 * foundBest) / RUNS).toFixed(1)),
  };
}

const greedy = simulate(0);
const explore = simulate(0.1);
const mean = RATES.reduce((a, b) => a + b) / RATES.length;
const missed = (1 - RATES[BEST]) ** WARMUP;
const exploreCost = 0.1 * (RATES[BEST] - mean);

console.log("checkpoints", CHECKPOINTS.join(", "));
console.log("greedy  ", greedy);
console.log("explore ", explore);
console.log("mean rate %", (100 * mean).toFixed(2));
console.log("best item gets no warm-up click %", (100 * missed).toFixed(1));
console.log("cost of exploring, points", (100 * exploreCost).toFixed(2));

assert.ok(explore.foundBest > greedy.foundBest);
assert.ok(explore.ctr.at(-1)! > greedy.ctr.at(-1)!);
