/**
 * Numbers for content/system-design/interview-problems/ride-hailing.md: the
 * load estimates, and greedy against batched matching on random positions.
 * `--redis` also measures memory and speed of a Redis geo index (needs Docker).
 * Run: node scripts/experiments/ride-hailing.ts [--redis]
 */
import assert from "node:assert";
import { execFileSync } from "node:child_process";

const online = 1_000_000;
const everySeconds = 4;
const ridesPerDay = 10_000_000;
const peakFactor = 3;
const tripSeconds = 20 * 60;
const cityDrivers = 50_000;
const cityKm2 = 1600;

const peakRides = (ridesPerDay / 86_400) * peakFactor;
console.log("position updates/s", online / everySeconds);
console.log(
  "ride requests/s peak",
  peakRides.toFixed(0),
  "average",
  (ridesPerDay / 86_400).toFixed(0),
);
console.log(
  "updates per request",
  (online / everySeconds / peakRides).toFixed(0),
);
console.log("trips running at peak", (peakRides * tripSeconds).toFixed(0));
console.log("largest city updates/s", cityDrivers / everySeconds);
console.log("drivers per km2", cityDrivers / cityKm2);
console.log(
  "drivers within 2 km",
  ((cityDrivers / cityKm2) * Math.PI * 4).toFixed(0),
);

// Seeded generator, so every run prints the same numbers.
let seed = 1;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};

/** Cheapest total assignment of every row to a distinct column (Hungarian method). */
function assign(cost: number[][]) {
  const n = cost.length;
  const m = cost[0].length;
  const u = Array(n + 1).fill(0);
  const v = Array(m + 1).fill(0);
  const owner = Array(m + 1).fill(0);
  const way = Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    owner[0] = i;
    let column = 0;
    const slack = Array(m + 1).fill(Infinity);
    const used = Array(m + 1).fill(false);
    do {
      used[column] = true;
      const row = owner[column];
      let delta = Infinity;
      let next = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const reduced = cost[row - 1][j - 1] - u[row] - v[j];
        if (reduced < slack[j]) {
          slack[j] = reduced;
          way[j] = column;
        }
        if (slack[j] < delta) {
          delta = slack[j];
          next = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[owner[j]] += delta;
          v[j] -= delta;
        } else slack[j] -= delta;
      }
      column = next;
    } while (owner[column] !== 0);
    do {
      owner[column] = owner[way[column]];
      column = way[column];
    } while (column);
  }
  let total = 0;
  for (let j = 1; j <= m; j++) if (owner[j]) total += cost[owner[j] - 1][j - 1];
  return total;
}

/** Each rider in arrival order takes the nearest driver still free. */
function greedy(cost: number[][]) {
  const taken = new Set();
  let total = 0;
  for (const row of cost) {
    let best = -1;
    row.forEach((d, j) => {
      if (!taken.has(j) && (best < 0 || d < row[best])) best = j;
    });
    taken.add(best);
    total += row[best];
  }
  return total;
}

assert.strictEqual(
  assign([
    [2, 4],
    [3, 9],
  ]),
  7,
);
assert.strictEqual(
  greedy([
    [2, 4],
    [3, 9],
  ]),
  11,
);

const side = 5; // km
const point = () => [random() * side, random() * side];
console.log("\nmean pickup distance in metres, 5 km square, 2,000 trials");
console.log("requests drivers greedy batched saving");
for (const [riders, drivers] of [
  [1, 20],
  [5, 10],
  [20, 20],
  [20, 40],
  [20, 200],
]) {
  let g = 0;
  let b = 0;
  for (let trial = 0; trial < 2000; trial++) {
    const d = Array.from({ length: drivers }, point);
    const cost = Array.from({ length: riders }, () => {
      const [x, y] = point();
      return d.map(([a, c]) => Math.hypot(x - a, y - c));
    });
    g += greedy(cost);
    b += assign(cost);
  }
  const mean = (t: number) => Math.round((t / 2000 / riders) * 1000);
  console.log(
    riders,
    drivers,
    mean(g),
    mean(b),
    `${(100 * (1 - b / g)).toFixed(0)}%`,
  );
}

if (process.argv.includes("--redis")) {
  // 50,000 drivers in a 40 km square, which is 0.36 degrees at the equator.
  // redis-benchmark puts a zero-padded integer below -r in __rand_int__, so
  // __rand_int__e-5 is a coordinate in that square, and each write moves one of
  // 36,000 existing drivers to a random point in it.
  const steps = 36_000;
  const load = (member: string) =>
    `redis-cli eval "math.randomseed(1) for i=0,${cityDrivers - 1} do redis.call('geoadd','city',math.random()*${steps / 1e5},math.random()*${steps / 1e5},${member}) end return 1" 0 >/dev/null`;
  const shell = `
redis-server --save '' --daemonize yes >/dev/null; sleep 1
used() { redis-cli info memory | grep '^used_memory:' | cut -d: -f2 | tr -d '\\r'; }
before=$(used)
${load("'driver:'..i")}
echo "bytes per driver in one sorted set: $(( ($(used) - before) / ${cityDrivers} ))"
redis-cli flushall >/dev/null
${load("string.format('driver:%012d',i)")}
echo "found within 2 km of the centre: $(redis-cli geosearch city fromlonlat 0.18 0.18 byradius 2 km | wc -l)"
where() { redis-cli geopos city driver:000000000007 | tr '\\n' ' '; }
from=$(where)
for run in 1 2 3; do
redis-benchmark -q -c 1 -n 5000 geosearch city fromlonlat 0.18 0.18 byradius 2 km asc count 20
redis-benchmark -q -c 50 -n 500000 -r ${steps} geoadd city __rand_int__e-5 __rand_int__e-5 driver:__rand_int__
done
echo "drivers after the writes: $(redis-cli zcard city), one moved from $from to $(where)"
redis-server --version
`;
  console.log(
    execFileSync("docker", ["run", "--rm", "redis:8.12", "sh", "-c", shell], {
      encoding: "utf8",
    }),
  );
}
