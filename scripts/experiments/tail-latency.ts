/**
 * Reproducible numbers for `content/system-design/reliability/tail-latency.md`
 * and its figure, `site/assets/figures/fan-out-tail.ts`, which uses the same
 * model and the same seed.
 *
 * Run: `node scripts/experiments/tail-latency.ts`
 *
 * The backend model: a call is slow with probability p. A fast call takes a
 * log-normal time with a median of 10 ms (sigma 0.4); a slow call takes 100 ms
 * plus an exponential time with a mean of 150 ms. A user request fans out to N
 * calls and waits for the slowest, so its latency CDF is F(x)^N.
 *
 * 1. Percentiles of one call and of one user request, exact from F(x)^N.
 * 2. The share of user requests with at least one slow call, counted over
 *    10,000 simulated requests (seeded), against 1 - (1 - p)^N.
 * 3. Worked example: a page that fans out to 50 shards against a p99 SLO.
 *
 * Deterministic: closed-form percentiles and a seeded generator.
 */
const MEDIAN = 10;
const SIGMA = 0.4;
const SLOW_FLOOR = 100;
const SLOW_MEAN = 150;
const REQUESTS = 10_000;
const SEED = 42;

function erf(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 -
    t *
      (0.254829592 +
        t *
          (-0.284496736 +
            t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
      Math.exp(-x * x);
  return x < 0 ? -y : y;
}

const cdf = (x: number, p: number) => {
  const fast = 0.5 * (1 + erf(Math.log(x / MEDIAN) / (SIGMA * Math.SQRT2)));
  const slow = x > SLOW_FLOOR ? 1 - Math.exp(-(x - SLOW_FLOOR) / SLOW_MEAN) : 0;
  return (1 - p) * fast + p * slow;
};

function quantile(q: number, p: number) {
  let lo = Math.log(0.1);
  let hi = Math.log(100_000);
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (cdf(Math.exp(mid), p) < q) lo = mid;
    else hi = mid;
  }
  return Math.exp(hi);
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulatedSlowShare(n: number, p: number) {
  const random = mulberry32(SEED);
  let slow = 0;
  for (let r = 0; r < REQUESTS; r++) {
    let hit = false;
    for (let c = 0; c < n; c++) if (random() < p) hit = true;
    if (hit) slow++;
  }
  return slow / REQUESTS;
}

const ms = (value: number) =>
  value < 10 ? value.toFixed(1) : String(Math.round(value));
const pct = (value: number) => (value * 100).toFixed(1);

console.log("Percentiles in ms: one call vs one user request (slowest of N)");
console.log(
  "p\tN\tcall p50/p99/p99.9\trequest p50/p99/p99.9\tslow: sim/formula",
);
for (const p of [0.001, 0.01, 0.05]) {
  for (const n of [1, 10, 50, 100]) {
    const call = [0.5, 0.99, 0.999].map(q => ms(quantile(q, p)));
    const user = [0.5, 0.99, 0.999].map(q => ms(quantile(q ** (1 / n), p)));
    const formula = 1 - (1 - p) ** n;
    console.log(
      `${p * 100}%\t${n}\t${call.join(" / ")}\t\t${user.join(" / ")}\t\t${pct(simulatedSlowShare(n, p))}% / ${pct(formula)}%`,
    );
  }
}

console.log("\nDean and Barroso's examples, 1 - (1 - p)^N");
console.log(`p = 1/100, N = 100\t${pct(1 - 0.99 ** 100)}%`);
console.log(`p = 1/10,000, N = 2,000\t${pct(1 - 0.9999 ** 2000)}%`);
console.log(`p = 1/100, N = 20 (self-check)\t${pct(1 - 0.99 ** 20)}%`);

console.log("\nWorked example: 50 shards, SLO = 99% of pages under 200 ms");
const SHARDS = 50;
const over200 = 0.005;
const over150 = 0.008;
const share = (q: number) => 1 - (1 - q) ** SHARDS;
console.log(
  `per-shard p99 at 200 ms -> pages over 200 ms\t${pct(share(0.01))}%`,
);
const allowed = 1 - 0.99 ** (1 / SHARDS);
console.log(
  `allowed per-shard share over 200 ms\t${(allowed * 100).toFixed(3)}% (shard percentile p${(100 - allowed * 100).toFixed(2)})`,
);
console.log(`no mitigation (0.5% per shard)\t\t${pct(share(over200))}%`);
const atMostOne =
  (1 - over200) ** SHARDS + SHARDS * over200 * (1 - over200) ** (SHARDS - 1);
console.log(`answer with 49 of 50 shards\t\t${pct(1 - atMostOne)}%`);
const hedged = over200 * over150;
console.log(
  `hedge at 50 ms (per-call ${(hedged * 100).toFixed(3)}%)\t${pct(share(hedged))}%`,
);
console.log(
  `hedge at 50 ms, if primary and hedge slow together\t${pct(share(over200))}%`,
);
