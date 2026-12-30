/**
 * Reproducible numbers for `content/system-design/reliability/request-hedging.md`
 * and its figure, `site/assets/figures/hedge-delay.ts`.
 *
 * Run: `node scripts/experiments/request-hedging.ts`
 *
 * The model, shared with the figure: one call to a replica takes a log-normal
 * service time (median 8 ms, sigma 0.3), plus, with probability 4%, a slow
 * episode of 40 ms plus an exponential time (mean 150 ms), plus a queueing wait
 * of Exp(1) × 8 ms × ρ / (1 − ρ) at server utilization ρ. A hedge goes to a
 * second replica after the hedge delay; the request takes whichever copy
 * answers first. Each hedge sent adds one request of load, so utilization
 * becomes ρ × (1 + hedged share). Under correlated slowness the second replica
 * shares the first one's slow episode. Percentiles are nearest-rank.
 *
 * 1. The figure: 200 seeded requests, every setting of its three controls.
 * 2. The worked example: 100,000 requests, a hedge at the p95, a brownout that
 *    triples every service time, and a hedge budget of 10% of requests.
 */
const SEED = 13;
const MEDIAN = 8;
const SIGMA = 0.3;
const SLOW_SHARE = 0.04;
const SLOW_FLOOR = 40;
const SLOW_MEAN = 150;
const SERVICE = 8;
const CAP = 0.98;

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

/** One replica's draws for one request. */
type Replica = { base: number; slow: number; queue: number };

/** The first call and its hedge. */
type Request = [Replica, Replica];

function draws(count: number, seed: number) {
  const random = mulberry32(seed);
  const exp = () => -Math.log(1 - random());
  const normal = () =>
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const replica = () => ({
    base: MEDIAN * Math.exp(SIGMA * normal()),
    slow: random() < SLOW_SHARE ? SLOW_FLOOR + SLOW_MEAN * exp() : 0,
    queue: exp(),
  });
  return Array.from({ length: count }, (): Request => [replica(), replica()]);
}

const wait = (rho: number) =>
  (SERVICE * Math.min(rho, CAP)) / (1 - Math.min(rho, CAP));
const rank = (sorted: number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];

const latency = (r: Replica, w: number, slow = r.slow) =>
  r.base + slow + r.queue * w;

type Setting = {
  /** Percentile of the hedge delay, or null for no hedge. */
  hedgeAt: number | null;
  correlated: boolean;
  rho: number;
};

function run(requests: Request[], { hedgeAt, correlated, rho }: Setting) {
  const plain = requests.map(([a]) => latency(a, wait(rho)));
  const sorted = [...plain].toSorted((x, y) => x - y);
  const delay = hedgeAt === null ? Infinity : rank(sorted, hedgeAt);
  let share = 0;
  for (let i = 0; i < 50; i++) {
    const w = wait(rho * (1 + share));
    share =
      requests.filter(([a]) => latency(a, w) > delay).length / requests.length;
  }
  const w = wait(rho * (1 + share));
  let sent = 0;
  const final = requests.map(([a, b]) => {
    const first = latency(a, w);
    if (first <= delay) return first;
    sent++;
    const second = latency(b, w, correlated ? a.slow : b.slow);
    return Math.min(first, delay + second);
  });
  const loaded = rho * (1 + share);
  return {
    plain: sorted,
    final: final.toSorted((x, y) => x - y),
    delay,
    share: sent / requests.length,
    loaded,
  };
}

const fmt = (value: number) => (value === Infinity ? "-" : value.toFixed(1));
const stats = (sorted: number[]) =>
  [0.5, 0.95, 0.99, 0.999].map(q => fmt(rank(sorted, q))).join("\t");

console.log("1. Figure: 200 requests (p50, p95, p99, p99.9 in ms)");
console.log(
  "load\treplicas\thedge\tdelay\textra%\tutil%\tp50\tp95\tp99\tp99.9",
);
const figure = draws(200, SEED);
for (const [load, rho] of [
  ["normal", 0.3],
  ["hot", 0.75],
] as const) {
  for (const correlated of [false, true]) {
    for (const hedgeAt of [null, 0.5, 0.9, 0.95, 0.99]) {
      const r = run(figure, { hedgeAt, correlated, rho });
      const label = hedgeAt === null ? "none" : `p${hedgeAt * 100}`;
      console.log(
        `${load}\t${correlated ? "corr" : "indep"}\t${label}\t${fmt(r.delay)}\t${(r.share * 100).toFixed(1)}\t${Math.round(r.loaded * 100)}\t${stats(r.final)}`,
      );
    }
  }
}

console.log("\n2. Worked example: 100,000 requests at 30% utilization");
const many = draws(100_000, SEED + 1);
const base = run(many, { hedgeAt: null, correlated: false, rho: 0.3 });
console.log(`no hedge\t\t${stats(base.plain)}`);
const p95 = run(many, { hedgeAt: 0.95, correlated: false, rho: 0.3 });
console.log(
  `hedge at p95 (${fmt(p95.delay)} ms)\t${stats(p95.final)}\textra ${(p95.share * 100).toFixed(1)}%`,
);
const shared = run(many, { hedgeAt: 0.95, correlated: true, rho: 0.3 });
console.log(`same, slowness shared\t${stats(shared.final)}`);
const both = many.filter(([a, b]) => a.slow && b.slow).length;
console.log(
  `both copies in a slow episode\t${((both / many.length) * 100).toFixed(2)}%`,
);

// The queueing wait is a multiple of the service time, so it triples too.
const slowed = many.map(([a]) => a.base * 3 + a.slow + a.queue * wait(0.9) * 3);
const over = slowed.filter(value => value > p95.delay).length / many.length;
console.log(
  `brownout (service x3 -> 90% busy), fixed delay ${fmt(p95.delay)} ms: ${(over * 100).toFixed(1)}% of calls pass it`,
);
for (const budget of [1, 0.1]) {
  const extra = Math.min(over, budget);
  console.log(
    `  budget ${budget * 100}%: hedges add ${(extra * 100).toFixed(1)}% -> ${(90 * (1 + extra)).toFixed(1)}% utilization`,
  );
}
