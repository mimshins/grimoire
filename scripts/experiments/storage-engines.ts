// Numbers for content/system-design/data-and-storage/storage-engines.md.
// Run: node scripts/experiments/storage-engines.ts
import assert from "node:assert/strict";

// --- Givens of the worked example -----------------------------------------
const LIVE = 64e9; // bytes of live rows
const ROW = 100; // bytes changed by one update
const PAGE = 8192; // B-tree page
const FILL = 2 / 3; // how full a B-tree page is
const INTERVAL = 300; // seconds between checkpoints
const MEMTABLE = 64e6;
const T = 10; // size ratio between levels
const FALSE_POSITIVE = 0.01; // Bloom filter

const levels = Math.round(Math.log10(LIVE / MEMTABLE) / Math.log10(T));
// Log + flush + the merges at each level (upper estimate).
const leveledWa = 1 + 1 + levels * T;
const tieredWa = 1 + 1 + levels;
console.log({ levels, leveledWa, tieredWa });

const pages = LIVE / (PAGE * FILL);
console.log("pages (millions)", (pages / 1e6).toFixed(1));

for (const [rate, interval] of [
  [5_000, INTERVAL],
  [25_000, INTERVAL],
  [25_000, 1800],
]) {
  const updates = rate * interval;
  // Distinct pages hit by `updates` uniform random updates.
  const dirty = pages * (1 - Math.exp(-updates / pages));
  const share = dirty / updates;
  // Each dirty page: one full image in the log, one write in place.
  const perUpdate = ROW + share * 2 * PAGE;
  console.log(rate, interval, {
    updatesMillions: updates / 1e6,
    dirtyMillions: +(dirty / 1e6).toFixed(2),
    dirtyGB: Math.round((dirty * PAGE) / 1e9),
    share: +share.toFixed(2),
    btreeWa: Math.round(perUpdate / ROW),
    btreeMBs: Math.round((rate * perUpdate) / 1e6),
    leveledMBs: (rate * ROW * leveledWa) / 1e6,
    tieredMBs: (rate * ROW * tieredWa) / 1e6,
  });
}

console.log("space GB", {
  btree: Math.round(LIVE / FILL / 1e9),
  leveled: Math.round((LIVE * (1 + 1 / T + 1 / T ** 2)) / 1e9),
  tieredWorst: (LIVE * T) / 1e9,
});
console.log("wasted file reads per lookup", {
  leveled: +(levels * FALSE_POSITIVE).toFixed(2),
  tiered: +(levels * (T - 1) * FALSE_POSITIVE).toFixed(2),
});

// --- The interactive figure -----------------------------------------------
Object.assign(globalThis, {
  HTMLElement: Object,
  customElements: { define() {} },
});
const { simulate, MAX_INSERTS } =
  await import("../../site/assets/figures/lsm-bytes.ts");

for (const policy of ["leveled", "tiered"] as const) {
  for (const pattern of ["new", "same"] as const) {
    const s = simulate(MAX_INSERTS, policy, pattern);
    console.log(policy, pattern, {
      lsmWritten: s.lsmWritten,
      treeWritten: s.treeWritten,
      lsmStored: s.lsmStored,
      treeStored: s.treeStored,
      pages: s.pages.length,
      runs: s.levels.map((l: number[][]) => l.length),
    });
    // Every key is found, in order, in the B-tree pages.
    const keys = s.pages.flat();
    assert.deepEqual(
      keys,
      keys.toSorted((a, b) => a - b),
    );
    assert.equal(keys.length, s.live);
    assert.equal(new Set([...s.levels.flat(2), ...s.memtable]).size, s.live);
    assert.ok(s.pages.length <= 24);
  }
}
