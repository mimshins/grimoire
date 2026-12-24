/**
 * Reproducible numbers for the worked example in
 * `content/system-design/core-technologies/kubernetes.md`.
 *
 * Run: `node scripts/experiments/kubernetes.ts`
 *
 * 1. CPU limits: the wall time of a burst of CPU work under a quota that is
 *    refilled every 100 ms. The model: the burst starts at the top of a period,
 *    every thread has its own core, and nothing else in the container runs.
 * 2. Packing: how many pods fit on the worked example's nodes, before and
 *    after one node is lost.
 *
 * Deterministic: plain arithmetic on the givens.
 */
const PERIOD_MS = 100;

/** Wall time for `threads` threads that each need `cpuMs` of CPU. */
function wallMs(cpuMs: number, threads: number, limitMilli: number) {
  const quota = (limitMilli / 1000) * PERIOD_MS;
  let left = cpuMs * threads;
  let elapsed = 0;
  // Each pass is one period: the threads run until the quota or the work ends.
  while (left > Math.min(quota, PERIOD_MS * threads)) {
    left -= Math.min(quota, PERIOD_MS * threads);
    elapsed += PERIOD_MS;
  }
  return elapsed + left / threads;
}

console.log("One thread, 120 ms of CPU:");
for (const limit of [250, 500, 1000]) {
  console.log(`  limit ${limit}m: ${wallMs(120, 1, limit)} ms`);
}
console.log(`  no limit: 120 ms`);
console.log("Four threads, 50 ms of CPU each, limit 1000m:");
console.log(`  ${wallMs(50, 4, 1000)} ms (no limit: 50 ms)`);

const NODES = 3;
const FREE_CPU_MILLI = 3800 - 1500;
const FREE_MEMORY_MI = 14_000 - 6000;
const REPLICAS = 6;
const PEAK_MILLI = 2400;
const MEMORY_MI = 640;

for (const request of [600, 1000]) {
  const perNode = Math.min(
    Math.floor(FREE_CPU_MILLI / request),
    Math.floor(FREE_MEMORY_MI / MEMORY_MI),
  );
  const all = perNode * NODES;
  const lost = perNode * (NODES - 1);
  console.log(
    `request ${request}m: ${perNode} per node, ${all} slots, ${lost} after one node is lost, ${Math.max(0, REPLICAS - lost)} pending`,
  );
}

const survivors = (REPLICAS / NODES) * (NODES - 1);
console.log(
  `peak per pod: ${PEAK_MILLI / REPLICAS}m with ${REPLICAS} pods, ${PEAK_MILLI / survivors}m with ${survivors}`,
);
