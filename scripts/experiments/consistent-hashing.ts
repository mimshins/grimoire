/**
 * Reproducible data for the charts in
 * `content/system-design/core-concepts/consistent-hashing.md`.
 *
 * Run: `node scripts/experiments/consistent-hashing.ts`
 *
 * 1. Remapping: the share of keys whose owner changes when a cluster grows
 *    from N to N+1 nodes, for modulo placement and for a hash ring.
 * 2. Balance: the busiest node's load relative to the mean, as the number of
 *    virtual nodes per physical node grows.
 *
 * 3. Worked example: a cache tier growing from 12 to 16 nodes — keys moved by
 *    modulo placement, by a ring in one step, and by a ring one node at a
 *    time; then the balance at 16 nodes and where a failed node's keys land.
 *
 * Deterministic: SHA-256 positions, fixed key set, no randomness.
 */
import { createHash } from "node:crypto";

const KEYS = 100_000;
const RING_VNODES = 200;

const position = (text: string) =>
  createHash("sha256").update(text).digest().readUInt32BE(0);

const keys = Array.from({ length: KEYS }, (_, i) => position(`key-${i}`));

type Point = [position: number, node: number];

function ring(nodes: number, vnodes: number) {
  const points: Point[] = [];
  for (let node = 0; node < nodes; node++) {
    for (let v = 0; v < vnodes; v++) {
      points.push([position(`node-${node}#${v}`), node]);
    }
  }
  points.sort((a, b) => a[0] - b[0]);
  return points;
}

function owner(points: Point[], key: number) {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] < key) lo = mid + 1;
    else hi = mid;
  }
  return points[lo === points.length ? 0 : lo][1];
}

const round = (value: number) => Math.round(value * 10) / 10;

console.log("Remapping when a cluster grows from N to N+1 nodes (% of keys)");
console.log("N\tmodulo\tring");
for (const nodes of [4, 8, 16, 32, 64]) {
  let modulo = 0;
  let consistent = 0;
  const before = ring(nodes, RING_VNODES);
  const after = ring(nodes + 1, RING_VNODES);
  for (const key of keys) {
    if (key % nodes !== key % (nodes + 1)) modulo++;
    if (owner(before, key) !== owner(after, key)) consistent++;
  }
  console.log(
    `${nodes}\t${round((modulo / KEYS) * 100)}\t${round((consistent / KEYS) * 100)}`,
  );
}

console.log("\nBusiest node vs mean load, 10 nodes (ratio)");
console.log("vnodes\tmax/mean");
for (const vnodes of [1, 2, 5, 10, 20, 50, 100, 200, 500]) {
  const points = ring(10, vnodes);
  const load = new Array(10).fill(0);
  for (const key of keys) load[owner(points, key)]++;
  console.log(`${vnodes}\t${(Math.max(...load) / (KEYS / 10)).toFixed(2)}`);
}

const VNODES = 150;
const moved = (before: Point[], after: Point[]) =>
  keys.filter(key => owner(before, key) !== owner(after, key)).length;
const share = (count: number) => round((count / KEYS) * 100);

console.log("\nWorked example: a cache tier grows from 12 to 16 nodes");
console.log(
  `modulo, 12 -> 16 in one step\t${share(keys.filter(key => key % 12 !== key % 16).length)}%`,
);
console.log(
  `ring, 12 -> 16 in one step\t${share(moved(ring(12, VNODES), ring(16, VNODES)))}%`,
);
for (let nodes = 12; nodes < 16; nodes++) {
  console.log(
    `ring, ${nodes} -> ${nodes + 1}\t\t\t${share(moved(ring(nodes, VNODES), ring(nodes + 1, VNODES)))}%`,
  );
}

const sixteen = ring(16, VNODES);
const load = new Array(16).fill(0);
for (const key of keys) load[owner(sixteen, key)]++;
console.log(
  `busiest node vs mean at 16 nodes, ${VNODES} positions each\t${(Math.max(...load) / (KEYS / 16)).toFixed(2)}`,
);

for (const vnodes of [1, VNODES]) {
  const full = ring(16, vnodes);
  const failed = 7;
  const survivors = full.filter(([, node]) => node !== failed);
  const received = new Map();
  let lost = 0;
  for (const key of keys) {
    if (owner(full, key) !== failed) continue;
    lost++;
    const heir = owner(survivors, key);
    received.set(heir, (received.get(heir) ?? 0) + 1);
  }
  const largest = Math.max(...received.values());
  console.log(
    `node fails, ${vnodes} position(s) each\t${share(lost)}% of keys move to ${received.size} node(s); largest single share ${round((largest / lost) * 100)}%`,
  );
}
