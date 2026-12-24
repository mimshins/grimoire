/** Numbers for the hot-key entry: load per node, copies needed, copy placement. */
const nodes = 10;
const limit = 100_000;
const background = 200_000 / nodes;
const hot = 300_000;
const servers = 100;
const ttl = 1;
const valueKB = 10;

const refresh = servers / ttl;
console.log("hot node, no change:", background + hot);
console.log("hot node, 20 nodes:", 200_000 / 20 + hot);
console.log("hot node bytes, Gbit/s:", (hot * valueKB * 8) / 1e6);
console.log(
  "local copy: key reads at shard/s:",
  refresh,
  "hot node:",
  background + refresh,
);
for (const fetch of [0.005, 0.1]) {
  console.log(
    `no coalescing, fetch ${fetch * 1000} ms: shard reads/s`,
    refresh * (hot / servers) * fetch,
  );
}
console.log(
  "copies to stay under the limit:",
  Math.ceil(hot / (limit - background)),
);
console.log(
  "copies to stay under 70%:",
  Math.ceil(hot / (0.7 * limit - background)),
);
console.log("10 copies, one per node:", background + hot / nodes);

// N copies hashed onto N nodes at random.
const n = nodes;
console.log(
  "expected distinct nodes:",
  (n * (1 - (1 - 1 / n) ** n)).toFixed(1),
);
const fact = (k: number): number => (k <= 1 ? 1 : k * fact(k - 1));
// ways to put n copies in n nodes with at most 2 on each: j nodes hold two.
let ok = 0;
for (let j = 0; j <= n / 2; j++) {
  const singles = n - 2 * j;
  ok +=
    (fact(n) / (fact(j) * fact(singles) * fact(n - j - singles))) *
    (fact(n) / 2 ** j);
}
console.log("chance some node gets 3+ copies:", (1 - ok / n ** n).toFixed(2));
console.log("hot node with 3 copies:", background + (3 * hot) / n);

const writes = 50_000;
console.log("sub-counters at 1,000 writes/s:", writes / 1_000);
console.log(
  "batched writes/s:",
  servers,
  "increments lost per server crash:",
  writes / servers,
);
console.log(
  "sum on every view, sub-reads/s:",
  hot * 100,
  "summed once a second per server:",
  servers * 100,
);
