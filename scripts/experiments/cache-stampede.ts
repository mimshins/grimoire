/**
 * Reproducible numbers for the worked example in
 * `content/system-design/reliability/cache-stampede.md`.
 *
 * Run: `node scripts/experiments/cache-stampede.ts`
 *
 * One hot key, read by 8 application instances at 2,000 requests a second in
 * total (Poisson arrivals, each request on a random instance). Recomputing the
 * value takes 0.8 s; the TTL is 60 s. For each strategy the script counts the
 * recomputes that start between a value's expiry (or its first early refresh)
 * and the moment the first new value is written — the stampede — and, for
 * probabilistic early expiration (XFetch, Vattani et al., VLDB 2015), how early
 * the refresh happened and how many recomputes the key costs per hour.
 *
 * Deterministic: a seeded PRNG (mulberry32), fixed seeds per run.
 */
const RATE = 2000;
const INSTANCES = 8;
const DELTA = 0.8;
const TTL = 60;
const CYCLES = 400;
const BETAS = [0.5, 1, 2, 4];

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

/**
 * One cycle: the value was written at time 0 and expires at TTL. Walk the
 * arrivals until the first recompute finishes. `beta` null means no early
 * expiration; `coalesce` means one in-flight recompute per instance.
 */
type Cycle = { started: number; early: number; length: number };
type Summary = {
  mean: number;
  p99: number;
  max: number | undefined;
  early: number;
  perHour: number;
};

function cycle(
  random: () => number,
  beta: number | null,
  coalesce: boolean,
): Cycle {
  const inFlight = new Set<number>();
  let t = 0;
  let first = Infinity;
  let started = 0;
  let early = 0;
  for (;;) {
    t += -Math.log(1 - random()) / RATE;
    if (t >= first + DELTA) break;
    const instance = Math.floor(random() * INSTANCES);
    const u = 1 - random();
    const gap = beta === null ? 0 : -DELTA * beta * Math.log(u);
    if (t + gap < TTL) continue;
    if (coalesce && inFlight.has(instance)) continue;
    inFlight.add(instance);
    if (started === 0) {
      first = t;
      early = Math.max(0, TTL - t);
    }
    started += 1;
  }
  return { started, early, length: first + DELTA };
}

function run(beta: number | null, coalesce: boolean, seed: number): Summary {
  const random = mulberry32(seed);
  const results = Array.from({ length: CYCLES }, () =>
    cycle(random, beta, coalesce),
  );
  const mean = (key: keyof Cycle) =>
    results.reduce((sum, result) => sum + result[key], 0) / CYCLES;
  const counts = results
    .map(result => result.started)
    .toSorted((a, b) => a - b);
  return {
    mean: mean("started"),
    p99: counts[Math.floor(CYCLES * 0.99)],
    max: counts.at(-1),
    early: mean("early"),
    perHour: (3600 * mean("started")) / mean("length"),
  };
}

const fixed = (n: number) => n.toFixed(2);
const report = (name: string, r: Summary) =>
  console.log(
    `${name.padEnd(34)} mean ${fixed(r.mean).padStart(8)}  p99 ${String(r.p99).padStart(5)}  max ${String(r.max).padStart(5)}  early ${r.early.toFixed(1).padStart(5)} s  per hour ${r.perHour.toFixed(0).padStart(6)}`,
  );

console.log(
  `Hot key: ${RATE} req/s over ${INSTANCES} instances, recompute ${DELTA} s, TTL ${TTL} s, ${CYCLES} expiries each.`,
);
console.log(
  `Expected herd without protection: rate x recompute = ${RATE * DELTA}.`,
);
report("No protection", run(null, false, 1));
report("Singleflight per instance", run(null, true, 2));
for (const beta of BETAS) {
  report(`XFetch beta ${beta}`, run(beta, false, 10 + beta * 10));
  report(`XFetch beta ${beta} + singleflight`, run(beta, true, 20 + beta * 10));
}
