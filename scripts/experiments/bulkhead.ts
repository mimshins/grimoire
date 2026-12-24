/**
 * Reproducible numbers for `content/system-design/reliability/bulkhead.md`.
 *
 * Run: `node scripts/experiments/bulkhead.ts`
 *
 * 1. Shuffle sharding: with 8 workers and 2 workers per customer, the share of
 *    other customers that share 0, 1, or 2 workers with a given customer,
 *    against 4 fixed shards of 2; and the number of shuffle shards for 2,048
 *    virtual name servers taken 4 at a time.
 * 2. Worked example: Little's law (concurrency = arrival rate x time held)
 *    for three call types, the threads a slow dependency would need, how fast
 *    it drains spare threads, and what its partition can still serve.
 *
 * Pure arithmetic: no randomness, no inputs.
 */
const choose = (n: number, k: number) => {
  let result = 1n;
  for (let i = 0n; i < BigInt(k); i++) {
    result = (result * (BigInt(n) - i)) / (i + 1n);
  }
  return result;
};
const pct = (part: number, whole: number) =>
  Math.round((part / whole) * 1000) / 10;

console.log("Shuffle sharding, 8 workers, 2 per customer");
const shards = Number(choose(8, 2));
console.log(`possible shuffle shards\t${shards}`);
for (const shared of [0, 1, 2]) {
  const ways = Number(choose(2, shared) * choose(6, 2 - shared));
  console.log(
    `share exactly ${shared} worker(s)\t${ways}/${shards} = ${pct(ways, shards)}%`,
  );
}
console.log(`4 fixed shards: customers on the failed shard\t${pct(1, 4)}%`);
console.log(`shuffle: customers with the same pair\t${pct(1, shards)}%`);
console.log(`2,048 choose 4\t${choose(2048, 4).toLocaleString("en-US")}`);

console.log(
  "\nWorked example: threads needed = calls per second x seconds held",
);
const calls = [
  { name: "payments", rate: 40, p99: 0.5, headroom: 10 },
  { name: "search", rate: 300, p99: 0.05, headroom: 10 },
  { name: "recommendations", rate: 200, p99: 0.1, headroom: 10 },
];
const POOL = 100;
const TIMEOUT = 2;
let busy = 0;
let partitions = 0;
for (const call of calls) {
  const need = Math.round(call.rate * call.p99);
  busy += need;
  partitions += need + call.headroom;
  console.log(
    `${call.name}\thealthy ${need}\tpartition ${need + call.headroom}`,
  );
}
console.log(
  `healthy total\t${busy} of ${POOL}; partitions total ${partitions}`,
);

const recs = calls[2];
const healthy = Math.round(recs.rate * recs.p99);
const partition = healthy + recs.headroom;
console.log(
  `recommendations held to the ${TIMEOUT} s timeout needs\t${recs.rate * TIMEOUT}`,
);
console.log(
  `shared pool: ${POOL - busy} spare threads gone in\t${((POOL - busy) / recs.rate).toFixed(2)} s`,
);
console.log(
  `own partition: ${partition - healthy} spare threads gone in\t${((partition - healthy) / recs.rate).toFixed(2)} s`,
);
console.log(
  `own partition serves at most\t${partition / TIMEOUT} calls/s; turned away ${recs.rate - partition / TIMEOUT} calls/s`,
);
