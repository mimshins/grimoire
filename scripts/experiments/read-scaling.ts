/**
 * Reproducible numbers for the worked example and the chart in
 * `content/system-design/data-and-storage/read-scaling.md`, using the same load
 * model as the `replica-load` figure.
 *
 * Run: `node scripts/experiments/read-scaling.ts`
 *
 * The model's givens (they are givens of the exercise, not measurements):
 * - every node can do CAPACITY read-equivalents of work per second;
 * - a write costs WRITE_COST read-equivalents on the leader, and the same again
 *   on every replica, which must apply it;
 * - when replicas exist, FRESH of the reads that reach the database must see
 *   the latest data and go to the leader; the rest split evenly over replicas;
 * - writes land uniformly on ITEMS items, so a replica read is stale when its
 *   item changed within the lag: p = 1 - exp(-writes * lag / ITEMS).
 *
 * Deterministic: closed-form arithmetic, no randomness.
 */
const CAPACITY = 10_000;
const WRITE_COST = 2;
const FRESH = 0.1;
const ITEMS = 1_000_000;

export function loads({
  reads,
  writes,
  replicas,
  hit,
  lag = 0,
}: {
  reads: number;
  writes: number;
  replicas: number;
  hit: number;
  lag?: number;
}) {
  const misses = reads * (1 - hit);
  const apply = writes * WRITE_COST;
  const toLeader = replicas === 0 ? misses : misses * FRESH;
  const perReplica = replicas === 0 ? 0 : (misses - toLeader) / replicas;
  const leader = apply + toLeader;
  const replica = replicas === 0 ? 0 : apply + perReplica;
  const changed = 1 - Math.exp((-writes * lag) / ITEMS);
  const stale = reads === 0 ? 0 : ((misses - toLeader) / reads) * changed;
  return { misses, leader, replica, busiest: Math.max(leader, replica), stale };
}

/** Percent of capacity, to one decimal. Divides once, so 50.25 rounds up. */
const percent = (work: number) => Math.round(work / (CAPACITY / 1000)) / 10;
const pct = (work: number) => `${percent(work)}%`;
const n = (value: number) => Math.round(value).toLocaleString("en-US");

const READS = 60_000;
const WRITES = 1_500;

console.log("Worked example (reads 60,000/s, writes 1,500/s)");
console.log(`  read/write ratio: ${READS / WRITES}:1`);
console.log(
  `  before the index, 4,000 reads/s per node: ${READS / 4_000} nodes`,
);
const one = loads({ reads: READS, writes: WRITES, replicas: 0, hit: 0 });
console.log(`  one node, no cache: ${n(one.leader)} = ${pct(one.leader)}`);
const cached = loads({ reads: READS, writes: WRITES, replicas: 0, hit: 0.85 });
console.log(
  `  cache 85%: misses ${n(cached.misses)}; leader alone ${n(cached.leader)} = ${pct(cached.leader)}`,
);
for (const replicas of [2, 3]) {
  const r = loads({ reads: READS, writes: WRITES, replicas, hit: 0.85 });
  console.log(
    `  ${replicas} replicas: leader ${n(r.leader)} = ${pct(r.leader)}, each replica ${n(r.replica)} = ${pct(r.replica)}`,
  );
}
const cold = loads({ reads: READS, writes: WRITES, replicas: 3, hit: 0 });
console.log(
  `  cold cache, 3 replicas: leader ${n(cold.leader)} = ${pct(cold.leader)}, replica ${n(cold.replica)} = ${pct(cold.replica)}`,
);
for (const lag of [1, 300]) {
  const r = loads({
    reads: READS,
    writes: WRITES,
    replicas: 3,
    hit: 0.85,
    lag,
  });
  console.log(
    `  lag ${lag}s: share of all reads that may be stale ${(r.stale * 100).toFixed(2)}%`,
  );
}
const doubled = loads({ reads: READS, writes: 3_000, replicas: 3, hit: 0.85 });
console.log(
  `  writes 3,000/s, 3 replicas: replica ${n(doubled.replica)} = ${pct(doubled.replica)}`,
);
console.log(
  `  writes at which applying them alone fills a node: ${n(CAPACITY / WRITE_COST)}/s`,
);

console.log("\nChart: busiest node, % of capacity, by replica count (hit 85%)");
const counts = [0, 1, 2, 3, 4, 6, 8];
for (const writes of [1_500, 3_500]) {
  const values = counts.map(replicas => {
    const r = loads({ reads: READS, writes, replicas, hit: 0.85 });
    return percent(r.busiest);
  });
  console.log(`  writes ${n(writes)}/s: [${values.join(", ")}]`);
}
