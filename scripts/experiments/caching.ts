/**
 * Reproducible data for the charts and the worked example in
 * `content/system-design/core-concepts/caching.md`.
 *
 * Run: `node scripts/experiments/caching.ts` (about a minute)
 *
 * The workload: 1,000,000 keys whose popularity follows a Zipf distribution
 * with exponent 1 (the key of rank r is requested in proportion to 1/r),
 * requested 5,000 times per second, each request drawn independently.
 *
 * 1. Skew: the share of requests that go to the most popular keys.
 * 2. Eviction: hit rate against cache size for LRU, LFU, and FIFO.
 * 3. Shift: the same three policies after the popular keys change.
 * 4. Expiry: hit rate of an LRU cache as the TTL grows.
 * 5. Worked example: a four-node tier loses one node, or starts empty.
 * 6. The fixed request sequence of the `cache-eviction` figure.
 *
 * Each cache is a function `(key, now) => hit` that loads the key on a miss;
 * request `i` arrives at `i / RATE` seconds. Keys are integers below `KEYS`, so
 * the bookkeeping lives in typed arrays. `queue` evicts from the head and loads
 * at the tail: with `promote`, a hit moves the key back to the tail (LRU);
 * without it, nothing moves (FIFO). `lfu` keeps one queue per use count, and
 * ties go to the least recently used key. In the shifted trace, the popularity
 * ranks move to keys that were unpopular before.
 *
 * `jitter` shortens each TTL by a random share, up to that fraction. A cache
 * that starts empty loads its popular keys together, so they also expire
 * together, once per TTL. `settled` removes that wave: entries loaded during
 * the first TTL get a random part of it, as in a cache that has run for long.
 *
 * Deterministic: a seeded generator (mulberry32), no other randomness.
 */
const KEYS = 1_000_000;
const RATE = 5_000;
const WARM = 9_000_000;
const MEASURED = 4_500_000;
const AFTER = 1_500_000;

function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cumulative = new Float64Array(KEYS);
let total = 0;
for (let rank = 1; rank <= KEYS; rank++) {
  total += 1 / rank;
  cumulative[rank - 1] = total;
}

const random = mulberry32(20261119);
function sampleRank() {
  const target = random() * total;
  let lo = 0;
  let hi = KEYS - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const trace = Int32Array.from({ length: WARM + MEASURED + AFTER }, sampleRank);
const shifted = Int32Array.from(
  { length: AFTER },
  () => (sampleRank() + KEYS / 2) % KEYS,
);

function queue(
  capacity: number,
  {
    promote,
    ttl = Infinity,
    jitter = 0,
    settled = false,
  }: { promote: boolean; ttl?: number; jitter?: number; settled?: boolean },
) {
  const draw = mulberry32(20261230);
  const END = KEYS;
  const next = new Int32Array(KEYS + 1);
  const prev = new Int32Array(KEYS + 1);
  const expiry = new Float64Array(KEYS);
  let size = 0;
  const unlink = (key: number) => {
    next[prev[key]] = next[key];
    prev[next[key]] = prev[key];
  };
  const cache = (key: number, now = 0) => {
    const cached = expiry[key] !== 0;
    const hit = expiry[key] > now;
    if (hit && !promote) return true;
    if (cached) {
      unlink(key);
    } else if (size < capacity) {
      size++;
    } else {
      const victim = next[END];
      unlink(victim);
      expiry[victim] = 0;
    }
    prev[key] = prev[END];
    next[key] = END;
    next[prev[END]] = key;
    prev[END] = key;
    if (!hit) {
      const share = settled && now < ttl ? draw() : 1 - jitter * draw();
      expiry[key] = now + ttl * share;
    }
    return hit;
  };
  cache.clear = () => {
    expiry.fill(0);
    next[END] = prev[END] = END;
    size = 0;
  };
  cache.clear();
  return cache;
}

const lru = (
  capacity: number,
  ttl?: number,
  jitter?: number,
  settled?: boolean,
) => queue(capacity, { promote: true, ttl, jitter, settled });
const fifo = (capacity: number) => queue(capacity, { promote: false });

function lfu(capacity: number) {
  const NONE = -1;
  const uses = new Int32Array(KEYS);
  const next = new Int32Array(KEYS);
  const prev = new Int32Array(KEYS);
  const head = new Map<number, number>();
  const tail = new Map<number, number>();
  let least = 1;
  let size = 0;
  const take = (key: number) => {
    const count = uses[key];
    if (prev[key] === NONE) head.set(count, next[key]);
    else next[prev[key]] = next[key];
    if (next[key] === NONE) tail.set(count, prev[key]);
    else prev[next[key]] = prev[key];
    if (head.get(count) !== NONE) return;
    head.delete(count);
    tail.delete(count);
    if (least === count) least++;
  };
  const put = (key: number, count: number) => {
    const last = tail.get(count) ?? NONE;
    uses[key] = count;
    prev[key] = last;
    next[key] = NONE;
    if (last === NONE) head.set(count, key);
    else next[last] = key;
    tail.set(count, key);
  };
  return (key: number) => {
    const count = uses[key];
    if (count > 0) {
      take(key);
      put(key, count + 1);
      return true;
    }
    if (size < capacity) {
      size++;
    } else {
      const victim = head.get(least)!;
      take(victim);
      uses[victim] = 0;
    }
    put(key, 1);
    least = 1;
    return false;
  };
}

const POLICIES = { LRU: lru, LFU: lfu, FIFO: fifo };
const percent = (value: number) => (value * 100).toFixed(1);
const entries = (share: number) => Math.round((KEYS * share) / 100);

/** `(key, now) => hit`, loading the key on a miss. */
type Cache = (key: number, now: number) => boolean;

function hitRate(cache: Cache, requests: Int32Array, from: number, to: number) {
  let hits = 0;
  for (let i = from; i < to; i++) {
    if (cache(requests[i], i / RATE)) hits++;
  }
  return hits / (to - from);
}

console.log("1. Share of requests that go to the most popular keys (%)");
for (const share of [0.1, 1, 10, 20, 30, 50]) {
  console.log(
    `top ${share}%\t${percent(cumulative[entries(share) - 1] / total)}`,
  );
}
console.log(
  `the most popular key\t${percent(1 / total)}, or ${Math.round(RATE / total)} requests/s`,
);

console.log("\n2. Hit rate by cache size, as a share of the keys (%)");
console.log("size\tLRU\tLFU\tFIFO");
for (const share of [1, 2, 5, 10, 20, 30]) {
  const rates = Object.values(POLICIES).map(policy => {
    const cache = policy(entries(share));
    hitRate(cache, trace, 0, WARM);
    return percent(hitRate(cache, trace, WARM, WARM + MEASURED));
  });
  console.log(`${share}%\t${rates.join("\t")}`);
}

console.log(
  "\n3. Cache of 10% of the keys: before and after popularity shifts",
);
console.log("policy\tbefore\tafter (the next 300 s)");
for (const [name, policy] of Object.entries(POLICIES)) {
  const cache = policy(entries(10));
  hitRate(cache, trace, 0, WARM);
  const before = hitRate(cache, trace, WARM, WARM + MEASURED);
  const after = hitRate(cache, shifted, 0, AFTER);
  console.log(`${name}\t${percent(before)}\t${percent(after)}`);
}

const load = (rate: number) => Math.round((1 - rate) * RATE);

console.log("\n4. LRU cache of 30% of the keys: hit rate by TTL");
console.log("TTL\tjitter\thit rate (%)\tmisses/s");
for (const [ttl, jitter] of [
  [60, 0],
  [300, 0],
  [900, 0],
  [900, 0.1],
  [Infinity, 0],
]) {
  const cache = lru(entries(30), ttl, jitter);
  hitRate(cache, trace, 0, WARM);
  const rate = hitRate(cache, trace, WARM, WARM + MEASURED);
  console.log(
    `${ttl === Infinity ? "none" : `${ttl} s`}\t${jitter * 100}%\t${percent(rate)}\t${load(rate)}`,
  );
}

console.log(
  "\n5. Worked example: four LRU nodes, 30% of the keys, TTL 900 s, jitter 10%",
);
const NODES = 4;
const WINDOWS = [0, 1, 10, 60, 120, 300];
const nodeOf = (key: number) => Math.imul(key + 1, 2654435761) >>> 30;
for (const [label, lost] of [
  ["one node lost", [0]],
  ["all nodes empty", [0, 1, 2, 3]],
] as const) {
  const nodes = Array.from({ length: NODES }, () =>
    lru(entries(30) / NODES, 900, 0.1, true),
  );
  const tier = (key: number, now: number) => nodes[nodeOf(key)](key, now);
  hitRate(tier, trace, 0, WARM);
  const steady = hitRate(tier, trace, WARM, WARM + MEASURED);
  console.log(
    `${label}\n  before\thit rate ${percent(steady)}%\t${load(steady)} misses/s`,
  );
  for (const node of lost) nodes[node].clear();
  const start = WARM + MEASURED;
  for (let w = 1; w < WINDOWS.length; w++) {
    const from = start + WINDOWS[w - 1] * RATE;
    const to = start + WINDOWS[w] * RATE;
    const rate = hitRate(tier, trace, from, to);
    console.log(
      `  ${WINDOWS[w - 1]}-${WINDOWS[w]} s\thit rate ${percent(rate)}%\t${load(rate)} misses/s`,
    );
  }
}

console.log("\n6. The figure's sequence, in a cache of 3 entries (hits of 24)");
const SEQUENCE = "ABACABDABEFGABABHCHCHCHC";
for (const [name, policy] of Object.entries(POLICIES)) {
  const cache = policy(3);
  const hits = [...SEQUENCE].map(key => (cache(key.charCodeAt(0)) ? 1 : 0));
  const upTo = (end: number) =>
    hits.slice(0, end).reduce<number>((sum, hit) => sum + hit, 0);
  console.log(
    `${name}\tafter 8: ${upTo(8)}\tafter 16: ${upTo(16)}\tafter 24: ${upTo(24)}`,
  );
}
