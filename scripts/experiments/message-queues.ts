/**
 * Reproducible data for the worked example in
 * `content/system-design/core-concepts/message-queues.md`.
 *
 * Run: `node scripts/experiments/message-queues.ts`
 *
 * A queue in front of a pool of workers during a sale: orders arrive at 50 per
 * second, jump to 400 per second for ten minutes, and fall back. Each worker
 * handles 25 messages per second. The simulation steps one second at a time
 * and serves the oldest message first.
 *
 * 1. The backlog every five minutes, for 6 and for 12 workers.
 * 2. The peak backlog, the longest wait of any message, and how long after the
 *    burst the queue is empty again.
 * 3. The arithmetic behind the other steps: workers needed with no queue, the
 *    size of a week of retained events, and one stalled partition's share.
 *
 * Deterministic: fixed rates, no randomness.
 */
const BASE_RATE = 50;
const BURST_RATE = 400;
const BURST_START = 5 * 60;
const BURST_END = 15 * 60;
const HORIZON = 45 * 60;
const PER_WORKER = 25;
const MARKS = [0, 5, 10, 15, 20, 25, 30, 35, 40];

const arrivals = (second: number) =>
  second >= BURST_START && second < BURST_END ? BURST_RATE : BASE_RATE;

function simulate(workers: number) {
  const capacity = workers * PER_WORKER;
  const waiting = [];
  const marks = new Map<number, number>();
  let backlog = 0;
  let peak = 0;
  let longestWait = 0;
  let emptyAt = null;

  for (let second = 0; second <= HORIZON; second++) {
    if (second % 60 === 0) marks.set(second / 60, backlog);
    waiting.push({ at: second, count: arrivals(second) });
    backlog += arrivals(second);

    let budget = capacity;
    while (budget > 0 && waiting.length > 0) {
      const oldest = waiting[0];
      const served = Math.min(budget, oldest.count);
      oldest.count -= served;
      budget -= served;
      backlog -= served;
      longestWait = Math.max(longestWait, second - oldest.at);
      if (oldest.count === 0) waiting.shift();
    }

    peak = Math.max(peak, backlog);
    if (second >= BURST_END && backlog === 0 && emptyAt === null) {
      emptyAt = second;
    }
  }
  return { capacity, marks, peak, longestWait, emptyAt };
}

console.log("Backlog at each minute mark (thousands of messages)");
console.log(`minute\t${MARKS.join("\t")}`);
const runs = [6, 12].map(workers => ({ workers, ...simulate(workers) }));
for (const run of runs) {
  const row = MARKS.map(minute => run.marks.get(minute)! / 1000);
  console.log(`${run.workers} workers\t${row.join("\t")}`);
}

console.log("\nPeak, longest wait, and time to drain after the burst ends");
for (const run of runs) {
  const drain = run.emptyAt! - BURST_END;
  console.log(
    `${run.workers} workers (${run.capacity}/s)\tpeak ${run.peak}\tlongest wait ${run.longestWait} s\tempty ${drain} s after the burst (${(drain / 60).toFixed(1)} min)`,
  );
}

const EVENT_BYTES = 1000;
const RETENTION_DAYS = 7;
const PARTITIONS = 24;
const perDay = BASE_RATE * 86_400;
console.log("\nArithmetic for the other steps");
console.log(
  `workers to absorb the burst with no queue\t${BURST_RATE / PER_WORKER} (baseline needs ${BASE_RATE / PER_WORKER})`,
);
console.log(
  `events per day at the base rate\t${perDay} (${(perDay * EVENT_BYTES) / 1e9} GB at 1 kB each)`,
);
console.log(
  `retained for ${RETENTION_DAYS} days\t${((perDay * EVENT_BYTES * RETENTION_DAYS) / 1e9).toFixed(1)} GB per copy`,
);
console.log(
  `one stalled partition of ${PARTITIONS}\t${((1 / PARTITIONS) * 100).toFixed(1)}% of orders, falling behind by ${(BASE_RATE / PARTITIONS).toFixed(1)} messages per second`,
);
