// Numbers for content/system-design/data-and-storage/geospatial-indexing.md.
// Run: node scripts/experiments/geospatial-indexing.ts
// Deterministic: a fixed seed, no dependencies.
import assert from "node:assert/strict";

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

function geohash(lat: number, lon: number, length: number) {
  const range = [
    [-180, 180],
    [-90, 90],
  ];
  let out = "";
  let char = 0;
  for (let bit = 0; bit < length * 5; bit++) {
    const axis = bit % 2; // longitude first, then latitude
    const value = axis === 0 ? lon : lat;
    const mid = (range[axis][0] + range[axis][1]) / 2;
    const upper = value >= mid ? 1 : 0;
    range[axis][1 - upper] = mid;
    char = (char << 1) | upper;
    if (bit % 5 === 4) {
      out += BASE32[char];
      char = 0;
    }
  }
  return out;
}

assert.equal(geohash(57.64911, 10.40744, 11), "u4pruydqqvj");

console.log("point 57.64911,10.40744:", geohash(57.64911, 10.40744, 8));
// Two points about 7 m apart, one on each side of the prime meridian.
console.log("west of meridian:", geohash(51.4779, -0.00005, 8));
console.log("east of meridian:", geohash(51.4779, 0.00005, 8));

// Cell size in meters at the equator, the worst case for width.
const cell = (length: number) => ({
  w: 40_075_017 / 2 ** Math.ceil((length * 5) / 2),
  h: 20_003_931 / 2 ** Math.floor((length * 5) / 2),
});

let seed = 2026;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const RADIUS = 500;
const PER_KM2 = 30_000 / 600;
const circleKm2 = Math.PI * (RADIUS / 1000) ** 2;
console.log(
  `\ncouriers in the circle: ${(circleKm2 * PER_KM2).toFixed(0)} (${circleKm2.toFixed(3)} km²)`,
);

// Average over query points: how many cells touch the circle, and their area.
const TRIALS = 100_000;
for (const length of [5, 6, 7]) {
  const { w, h } = cell(length);
  const kx = Math.ceil(RADIUS / w);
  const ky = Math.ceil(RADIUS / h);
  let touching = 0;
  for (let t = 0; t < TRIALS; t++) {
    const x = random() * w;
    const y = random() * h;
    for (let i = -kx; i <= kx; i++) {
      for (let j = -ky; j <= ky; j++) {
        const dx = Math.max(i * w - x, 0, x - (i + 1) * w);
        const dy = Math.max(j * h - y, 0, y - (j + 1) * h);
        if (dx * dx + dy * dy <= RADIUS * RADIUS) touching++;
      }
    }
  }
  const block = (2 * kx + 1) * (2 * ky + 1);
  for (const [name, cells] of [
    ["block", block],
    ["touching", touching / TRIALS],
  ] as const) {
    const km2 = (cells * w * h) / 1e6;
    console.log(
      `length ${length} (${w.toFixed(0)}x${h.toFixed(0)} m) ${name}: ${cells.toFixed(1)} cells, ${km2.toFixed(2)} km², ${(km2 * PER_KM2).toFixed(0)} candidates, ${(km2 / circleKm2).toFixed(1)}x the circle`,
    );
  }
}

// Only the query's own cell: share of true matches that are lost.
{
  const { w, h } = cell(6);
  let inside = 0;
  let missed = 0;
  for (let t = 0; t < TRIALS * 10; t++) {
    const x = random() * w;
    const y = random() * h;
    const r = RADIUS * Math.sqrt(random());
    const a = random() * 2 * Math.PI;
    const px = x + r * Math.cos(a);
    const py = y + r * Math.sin(a);
    inside++;
    if (px < 0 || px >= w || py < 0 || py >= h) missed++;
  }
  console.log(
    `\nown cell only, length 6: misses ${((100 * missed) / inside).toFixed(0)}% of matches`,
  );
}

// A courier at 5 m/s reporting every 5 s: how often is the cell a new one?
{
  const { w, h } = cell(7);
  const step = 5 * 5;
  let moved = 0;
  for (let t = 0; t < TRIALS * 10; t++) {
    const x = random() * w;
    const y = random() * h;
    const a = random() * 2 * Math.PI;
    const nx = x + step * Math.cos(a);
    const ny = y + step * Math.sin(a);
    if (nx < 0 || nx >= w || ny < 0 || ny >= h) moved++;
  }
  console.log(
    `updates that change a length-7 cell: ${((100 * moved) / (TRIALS * 10)).toFixed(0)}%`,
  );
}
console.log(`location writes per second: ${30_000 / 5}`);
