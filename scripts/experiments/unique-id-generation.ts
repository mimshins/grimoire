/**
 * The numbers in content/system-design/data-and-storage/unique-id-generation.md:
 * Snowflake bit budgets, birthday-bound collision odds, and a model of how
 * often an insert finds its index leaf page in memory.
 *
 * The page model keeps only the leaf level of a B+-tree: 100 keys a page and a
 * least-recently-used cache of 1,000 pages. A full page splits in half, except
 * that a key past the end of the last page starts a new one.
 *
 * Run: node scripts/experiments/unique-id-generation.ts
 */
import assert from "node:assert/strict";

const YEAR_MS = 365.25 * 86_400_000;

console.log("Bit budgets (time/worker/sequence)");
for (const [time, worker, seq] of [
  [41, 10, 12],
  [39, 16, 8],
  [42, 9, 12],
]) {
  console.log(
    `${time}/${worker}/${seq}: ${(2 ** time / YEAR_MS).toFixed(1)} years, ${2 ** worker} workers, ${2 ** seq} ids/ms each`,
  );
}
console.log(
  `Signed 64-bit overflow with a 23-bit shift: ${(2 ** 40 / YEAR_MS).toFixed(1)} years`,
);
console.log(
  `id passes 2^53 with a 22-bit shift after ${(2 ** 31 / 86_400_000).toFixed(1)} days`,
);

// P(some pair collides) ≈ 1 − exp(−n(n − 1) / 2N)
const collision = (n: number, space: number) =>
  -Math.expm1((-n * (n - 1)) / (2 * space));
const draws = (p: number, space: number) =>
  Math.sqrt(-2 * space * Math.log1p(-p));
assert.ok(Math.abs(collision(23, 365) - 0.5) < 0.01);

// The same probability without the approximation, for spaces that are small.
const exactCollision = (n: number, space: number) => {
  let distinct = 1;
  for (let i = 1; i < n; i++) distinct *= 1 - i / space;
  return 1 - distinct;
};
assert.ok(Math.abs(exactCollision(23, 365) - 0.5073) < 0.0001);

console.log("\nBirthday bound");
console.log(
  `UUIDv4 (122 bits): 50% at ${draws(0.5, 2 ** 122).toExponential(2)}, one in a million at ${draws(1e-6, 2 ** 122).toExponential(2)}`,
);
console.log(
  `UUIDv7 (74 bits), 10,000 ids in one ms: ${collision(10_000, 2 ** 74).toExponential(1)}`,
);
for (const n of [8, 32, 96]) {
  console.log(
    `${n} workers picking random 10-bit ids: ${(100 * exactCollision(n, 1024)).toFixed(1)}% share one`,
  );
}

const CAPACITY = 100;
const CACHE = 1000;

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function simulate(total: number, nextKey: (i: number) => number) {
  const pages: number[][] = [[]];
  const cache = new Set<number[]>();
  const measured = total / 10;
  let hits = 0;
  for (let i = 0; i < total; i++) {
    const key = nextKey(i);
    let lo = 0;
    let hi = pages.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (pages[mid][0] <= key) lo = mid;
      else hi = mid - 1;
    }
    const page = pages[lo];
    if (cache.delete(page)) {
      if (i >= total - measured) hits++;
    } else if (cache.size >= CACHE) {
      cache.delete(cache.values().next().value!);
    }
    cache.add(page);

    let at = page.length;
    while (at > 0 && page[at - 1] > key) at--;
    if (page.length < CAPACITY) {
      page.splice(at, 0, key);
    } else if (lo === pages.length - 1 && at === page.length) {
      pages.push([key]);
      cache.add(pages.at(-1)!);
    } else {
      const right = page.splice(CAPACITY / 2);
      (key < right[0] ? page : right).splice(
        key < right[0] ? at : at - CAPACITY / 2,
        0,
        key,
      );
      pages.splice(lo + 1, 0, right);
      cache.add(right);
    }
    if (cache.size > CACHE) cache.delete(cache.values().next().value!);
  }
  return {
    hit: (100 * hits) / measured,
    pages: pages.length,
    fill: (100 * total) / (pages.length * CAPACITY),
  };
}

console.log("\nLeaf page found in cache (last 10% of inserts)");
for (const total of [50_000, 100_000, 200_000, 500_000, 1_000_000]) {
  const random = mulberry32(1);
  for (const [name, nextKey] of [
    ["random", () => random()],
    ["ordered", i => i],
  ] as [string, (i: number) => number][]) {
    const { hit, pages, fill } = simulate(total, nextKey);
    console.log(
      `${total} ${name}: hit ${hit.toFixed(1)}%, ${pages} pages, ${fill.toFixed(0)}% full`,
    );
  }
}
