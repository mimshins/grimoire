/**
 * Numbers for content/system-design/operations/autoscaling.md.
 *
 * 1. Mean wait in an M/M/c queue (random arrivals, exponential service times,
 *    one shared first-in first-out queue), in multiples of the service time.
 * 2. A fleet that follows a traffic spike, with a start-up delay. The figure
 *    `site/assets/figures/fleet-lag.ts` runs the same model.
 *
 * Deterministic, no inputs.
 */

/** Erlang's C formula: the chance that an arrival finds all c servers busy. */
function erlangC(c: number, rho: number) {
  const offered = c * rho;
  let term = 1; // offered^k / k!
  let sum = 0;
  for (let k = 0; k < c; k++) {
    sum += term;
    term *= offered / (k + 1);
  }
  const busy = term / (1 - rho);
  return busy / (sum + busy);
}
const meanWait = (c: number, rho: number) => erlangC(c, rho) / (c * (1 - rho));

console.log("Mean wait / service time");
for (const rho of [0.5, 0.6, 0.7, 0.8, 0.9, 0.95])
  console.log(
    `${rho * 100}%`,
    [1, 4, 16, 64]
      .map(c => `c=${c}: ${meanWait(c, rho).toFixed(3)}`)
      .join("  "),
  );

const STEP = 15; // seconds
const STEPS = (45 * 60) / STEP;
const PER_INSTANCE = 100; // requests a second
const BASE = 400;
const PEAK = 2000;
const WINDOW = (5 * 60) / STEP;
const SPIKE = 10 * 60;
const EARLY = 6 * 60;
const HOLD_END = 25 * 60;
const SCHEDULED = 36; // instances: the peak, spread evenly over three zones
const FALL = 5 * 60;

function demandAt(t: number, rise: number) {
  if (t < SPIKE) return BASE;
  if (t < HOLD_END)
    return BASE + (PEAK - BASE) * Math.min(1, (t - SPIKE) / rise);
  return PEAK - (PEAK - BASE) * Math.min(1, (t - HOLD_END) / FALL);
}

type Setup = {
  target: number;
  delay: number;
  min: number;
  rise: number;
  scheduled: boolean;
};

function simulate({ target, delay, min, rise, scheduled }: Setup) {
  const each = PER_INSTANCE * target;
  let ready = Math.max(min, Math.ceil(BASE / each));
  let starting: number[] = []; // the time at which each one is ready
  const recent: number[] = [];
  let over = 0;
  let paid = 0;
  let peak = ready;
  for (let i = 0; i < STEPS; i++) {
    const t = i * STEP;
    const due = starting.filter(at => at <= t).length;
    ready += due;
    starting = starting.slice(due);

    // The controller sees the demand of the step before, and counts
    // instances that are still starting, so it does not order them twice.
    const seen = demandAt(Math.max(0, t - STEP), rise);
    const total = ready + starting.length;
    const ratio = seen / (total * each);
    let wanted = Math.abs(ratio - 1) <= 0.1 ? total : Math.ceil(seen / each);
    if (scheduled && t >= EARLY && t < HOLD_END)
      wanted = Math.max(wanted, SCHEDULED);
    wanted = Math.max(wanted, min);
    recent.push(wanted);
    if (recent.length > WINDOW) recent.shift();

    if (wanted > total) {
      for (let n = total; n < wanted; n++) starting.push(t + delay);
    } else {
      // Scale in only to the highest recommendation of the last five minutes.
      let extra = total - Math.max(...recent);
      while (extra > 0 && starting.length) {
        starting.pop();
        extra--;
      }
      if (extra > 0) ready -= extra;
    }
    const demand = demandAt(t, rise);
    over += Math.max(0, demand - ready * PER_INSTANCE) * STEP;
    paid += (ready + starting.length) * STEP;
    peak = Math.max(peak, ready + starting.length);
  }
  return { over: Math.round(over), hours: paid / 3600, peak };
}

const base: Setup = {
  target: 0.6,
  delay: 180,
  min: 4,
  rise: 30,
  scheduled: false,
};
const cases: [string, Partial<Setup>][] = [
  ["reactive", {}],
  ["reactive, 30 s start", { delay: 30 }],
  ["reactive, 5 min start", { delay: 300 }],
  ["reactive, target 50%", { target: 0.5 }],
  ["reactive, target 90%", { target: 0.9 }],
  ["reactive, ramp over 8 min", { rise: 480 }],
  ["minimum 24", { min: 24 }],
  ["scheduled from minute 6", { scheduled: true }],
  ["minimum 36 all the time", { min: 36 }],
];
console.log("\nSpike: requests over capacity, instance-hours, most instances");
for (const [name, change] of cases)
  console.log(name, simulate({ ...base, ...change }));

const total = Array.from({ length: STEPS }, (_, i) =>
  demandAt(i * STEP, 30),
).reduce((a, b) => a + b * STEP, 0);
console.log("total requests", total);

console.log("\nWorked example");
for (const zones of [1, 3]) {
  const needed = Math.ceil(PEAK / (PER_INSTANCE * 0.6));
  const n = Math.ceil(needed / zones) * zones;
  const left = zones === 1 ? n : (n / zones) * (zones - 1);
  console.log(
    `${zones} zones: ${n} instances, load ${((PEAK / (left * PER_INSTANCE)) * 100).toFixed(0)}% with one zone lost, ${n * 20} connections at a pool of 20, ${n * 10} at 10, ${n * 4} vCPUs`,
  );
}
console.log(
  "half again of 20 load-tested instances",
  Math.ceil(PEAK / PER_INSTANCE) * 1.5,
);
