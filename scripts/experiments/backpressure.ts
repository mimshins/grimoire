/**
 * Reproducible numbers for the worked example in
 * `content/system-design/reliability/backpressure.md`.
 *
 * Run: `node scripts/experiments/backpressure.ts`
 *
 * An ingestion service receives 1,200 events/s for a 10-minute peak, then
 * 600 events/s for 10 minutes; its workers drain 1,000 events/s. Events are
 * 2,000 bytes each. These are givens of the exercise. Two queues in front of
 * the workers are compared:
 *
 * 1. Unbounded: every event is accepted.
 * 2. Bounded at 2,000 events (Little's law: 1,000 events/s x 2 s): an event
 *    that finds the queue full is rejected.
 *
 * A fluid model stepped every 10 ms: arrivals and service are continuous
 * rates, the queue is first in, first out, and an event's wait is the
 * backlog ahead of it divided by the drain rate. No randomness.
 */
const PEAK = { rate: 1200, seconds: 600 };
const AFTER = { rate: 600, seconds: 600 };
const DRAIN = 1000;
const EVENT_BYTES = 2000;
const TARGET_WAIT = 2;
const STEP = 0.01;

function run(capacity: number) {
  let backlog = 0;
  let offered = 0;
  let rejected = 0;
  let fullAt = null;
  let emptyAt = null;
  let peakEnd = null;
  const waitAtMinute = [];
  const total = PEAK.seconds + AFTER.seconds;
  const steps = Math.round(total / STEP);
  for (let i = 0; i <= steps; i++) {
    const t = i * STEP;
    if (i % Math.round(120 / STEP) === 0) {
      waitAtMinute.push(Math.round((backlog / DRAIN) * 10) / 10);
    }
    if (i === steps) break;
    const rate = t < PEAK.seconds ? PEAK.rate : AFTER.rate;
    const arriving = rate * STEP;
    offered += arriving;
    backlog = Math.max(0, backlog + arriving - DRAIN * STEP);
    if (backlog > capacity) {
      rejected += backlog - capacity;
      backlog = capacity;
    }
    if (fullAt === null && backlog >= capacity - 1e-6) fullAt = t + STEP;
    if (t >= PEAK.seconds && emptyAt === null && backlog < 1e-6) {
      emptyAt = t + STEP;
    }
    if (i === Math.round(PEAK.seconds / STEP) - 1) {
      peakEnd = { backlog, rejected, offered };
    }
  }
  return { waitAtMinute, fullAt, emptyAt, peakEnd };
}

const round = (value: number) => Math.round(value);
const capacity = DRAIN * TARGET_WAIT;
const unbounded = run(Infinity);
const bounded = run(capacity);

console.log("Unbounded queue");
console.log(
  `  backlog at end of peak: ${round(unbounded.peakEnd!.backlog)} events`,
);
console.log(
  `  memory at end of peak: ${round((unbounded.peakEnd!.backlog * EVENT_BYTES) / 1e6)} MB`,
);
console.log(
  `  wait of an event arriving at end of peak: ${round(unbounded.peakEnd!.backlog / DRAIN)} s`,
);
console.log(
  `  backlog empty again at: ${round(unbounded.emptyAt!)} s (${round(unbounded.emptyAt! - PEAK.seconds)} s after the peak)`,
);
console.log("");
console.log(
  `Bounded queue, capacity ${capacity} (${DRAIN}/s x ${TARGET_WAIT} s)`,
);
console.log(`  full after: ${round(bounded.fullAt!)} s`);
console.log(`  wait once full: ${round(capacity / DRAIN)} s`);
console.log(
  `  rejected during the peak: ${round(bounded.peakEnd!.rejected)} of ${round(bounded.peakEnd!.offered)} offered (${((bounded.peakEnd!.rejected / bounded.peakEnd!.offered) * 100).toFixed(1)}%)`,
);
console.log(
  `  rejected per second once full: ${PEAK.rate - DRAIN} of ${PEAK.rate} (${(((PEAK.rate - DRAIN) / PEAK.rate) * 100).toFixed(1)}%)`,
);
console.log("");
console.log("Chart: wait of an event arriving at minute 0, 2, ..., 20 (s)");
console.log(`  unbounded: [${unbounded.waitAtMinute.join(", ")}]`);
console.log(`  bounded:   [${bounded.waitAtMinute.join(", ")}]`);
