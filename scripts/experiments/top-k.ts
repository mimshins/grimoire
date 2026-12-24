// Arithmetic and simulations for content/system-design/interview-problems/top-k.md.
// Run: node scripts/experiments/top-k.ts

// --- Estimates: every input is a given of the exercise ---
const perDay = 10e9;
const average = perDay / 86_400;
const peak = 3 * average;
console.log("views/s average, peak", Math.round(average), Math.round(peak));
console.log("views per hour", Math.round(perDay / 24));
console.log("log per day TB", (perDay * 100) / 1e12);

const distinct = { minute: 1e6, hour: 10e6, day: 50e6, ever: 500e6 };
const entries = {
  minutes: 60 * distinct.minute,
  hours: 24 * distinct.hour,
  ever: distinct.ever,
  // two day buckets, kept until the nightly recount replaces them
  recentDays: 2 * distinct.day,
  // running totals for the two moving windows
  running: distinct.hour + distinct.day,
};
console.log(
  "sorted sets GB at 100 B",
  ((entries.minutes + entries.hours + entries.ever) * 100) / 1e9,
);
const stateEntries = Object.values(entries).reduce((a, b) => a + b, 0);
console.log("stream state GB at 50 B", (stateEntries * 50) / 1e9);
console.log("sorted-set commands/s at peak", Math.round(3 * peak));
console.log("nodes at 100k/s", Math.ceil((3 * peak) / 100_000));
const nodes = Math.ceil((3 * peak) / 100_000);
console.log(
  "hour union, entries read per node",
  Math.round(entries.minutes / nodes),
);
console.log(
  "day union, entries read per node",
  Math.round(entries.hours / nodes),
);
console.log("stream workers at 20k/s", Math.ceil(peak / 20_000));
console.log("hot video (5%) views/s at peak", Math.round(peak * 0.05));
console.log("hour entries per worker of 20", distinct.hour / 20);

// --- Count-Min sketch size for the exercise ---
// Views of the video of rank r in one hour under Zipf(1) over 10M videos.
let harmonic = 0;
for (let r = 1; r <= distinct.hour; r++) harmonic += 1 / r;
const hourViews = perDay / 24;
const at = (r: number) => hourViews / r / harmonic;
console.log("rank 100 views/hour", Math.round(at(100)));
console.log("rank 100 minus rank 101", Math.round(at(100) - at(101)));
console.log("share of rank 100 %", ((at(100) / hourViews) * 100).toFixed(3));
const allowed = 0.01 * at(100);
const epsilon = allowed / hourViews;
const width = Math.ceil(Math.E / epsilon);
const depth = Math.ceil(Math.log(1 / 0.01));
const sketchMB = (width * depth * 4) / 1e6;
console.log(
  "allowed error",
  Math.round(allowed),
  "width",
  width,
  "depth",
  depth,
);
console.log("sketch MB", sketchMB.toFixed(1));
const collectors = 200;
console.log(
  "sketches MB/s, 200 collectors every 30 s",
  (sketchMB * collectors) / 30,
);
console.log(
  "raw events MB/s average, peak",
  (average * 100) / 1e6,
  (peak * 100) / 1e6,
);
const perCollector30s = (peak / collectors) * 30;
console.log(
  "peak views per collector per 30 s",
  Math.round(perCollector30s),
  "exact partial counts MB at most",
  (perCollector30s * 20) / 1e6,
);
console.log(
  "exact partial counts MB/s at most",
  (perCollector30s * 20 * collectors) / 30 / 1e6,
);
console.log("one hour of minute sketches MB", (sketchMB * 60).toFixed(0));
// 60 minute + 24 hour sketches, 2 running sums, 1 all-time sum of 8-byte cells
console.log("merger MB", (sketchMB * (60 + 24 + 2 + 2)).toFixed(0));
console.log(
  "MB/s if the allowed error is 10x larger",
  ((sketchMB / 10) * collectors) / 30,
);

// --- Simulation: how wrong is a merge? ---
let seed = 1;
const random = () => {
  seed = (seed * 48_271) % 2_147_483_647;
  return seed / 2_147_483_647;
};

const ITEMS = 100_000;
const EVENTS = 2_000_000;
const SHARDS = 10;
const K = 100;
const cumulative = new Float64Array(ITEMS);
for (let i = 0, total = 0; i < ITEMS; i++) {
  total += 1 / (i + 1);
  cumulative[i] = total;
}
const draw = () => {
  const x = random() * cumulative[ITEMS - 1]!;
  let low = 0;
  let high = ITEMS - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (cumulative[mid]! < x) low = mid + 1;
    else high = mid;
  }
  return low;
};

const top = (counts: ArrayLike<number>, n: number) =>
  Array.from({ length: counts.length }, (_, i) => i)
    .toSorted((a, b) => counts[b]! - counts[a]! || a - b)
    .slice(0, n);

// Each shard is a region. In a "mixed" region half of the views follow the
// region's own taste: the same popularity curve over a different ordering.
function stream(local: number) {
  seed = 1;
  const shards = Array.from({ length: SHARDS }, () => new Uint32Array(ITEMS));
  const total = new Uint32Array(ITEMS);
  for (let e = 0; e < EVENTS; e++) {
    const shard = Math.floor(random() * SHARDS);
    let item = draw();
    if (random() < local) item = (item * 7919 + shard * 104_729) % ITEMS;
    shards[shard]![item]!++;
    total[item]!++;
  }
  return { shards, total };
}

for (const local of [0, 0.5]) {
  const { shards, total } = stream(local);
  const truth = top(total, K);
  console.log(`\nregional taste ${local * 100}%, K=${K}, ${SHARDS} shards`);
  for (const length of [100, 200, 1000]) {
    const merged = new Uint32Array(ITEMS);
    for (const shard of shards)
      for (const item of top(shard, length)) merged[item]! += shard[item]!;
    const got = top(merged, K);
    const found = got.filter(item => truth.includes(item)).length;
    const short = got.filter(item => merged[item]! < total[item]!).length;
    console.log(
      `  lists of ${length}: ${found}/100 right, ${short} counts too low`,
    );
  }
  // Partitioned by ID instead: each item's whole count is on one shard.
  const byId = new Uint32Array(ITEMS);
  for (let s = 0; s < SHARDS; s++) {
    const own = total.map((count, item) => (item % SHARDS === s ? count : 0));
    for (const item of top(own, K)) byId[item] = total[item]!;
  }
  const exact = top(byId, K).every((item, i) => item === truth[i]);
  console.log(`  by video ID, lists of 100: exact = ${exact}`);

  // Count-Min: one sketch per shard, added cell by cell.
  const rows = 5;
  const salts = [
    0x9e37_79b1, 0x85eb_ca6b, 0xc2b2_ae35, 0x27d4_eb2f, 0x1656_67b1,
  ];
  for (const w of [2_000, 20_000, 200_000]) {
    const slot = (item: number, row: number) => {
      let h = Math.imul(item ^ salts[row]!, 0x2c1b_3c6d);
      h = Math.imul(h ^ (h >>> 15), 0x297a_2d39);
      return row * w + (((h ^ (h >>> 16)) >>> 0) % w);
    };
    const sketch = new Uint32Array(rows * w);
    const candidates = new Set<number>();
    for (const shard of shards) {
      for (let item = 0; item < ITEMS; item++)
        if (shard[item]!)
          for (let row = 0; row < rows; row++)
            sketch[slot(item, row)]! += shard[item]!;
      for (const item of top(shard, 1000)) candidates.add(item);
    }
    const estimate = new Uint32Array(ITEMS);
    let worst = 0;
    for (const item of candidates) {
      let low = Infinity;
      for (let row = 0; row < rows; row++)
        low = Math.min(low, sketch[slot(item, row)]!);
      estimate[item] = low;
      worst = Math.max(worst, low - total[item]!);
    }
    const found = top(estimate, K).filter(item => truth.includes(item)).length;
    console.log(
      `  count-min ${rows}x${w}: ${found}/100 right, worst overcount ${worst}, rank 100 has ${total[truth[K - 1]!]}`,
    );
  }
}
