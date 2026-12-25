// Numbers for "Design a Live Dashboard". Deterministic, no network, no dependencies.
// Run: node scripts/experiments/live-dashboard.ts
import assert from "node:assert/strict";

// Givens of the exercise.
const charts = 12;
const seriesPerChart = 10;
const columns = 900; // device pixels across one plot
const plotHeight = 300; // device pixels
const series = charts * seriesPerChart;

// Pixel widths: CSS width of the screen, columns of charts, CSS pixels of margin per chart, DPR.
const screens = [
  ["laptop", 1440, 3, 40, 2],
  ["wall", 3840, 4, 60, 1],
] as const;
for (const [name, width, across, margin, dpr] of screens) {
  console.log(`${name}: plot ${(width / across - margin) * dpr} device pixels`);
}

console.log(`series ${series}, live points per second ${series}`);
for (const [label, seconds] of [
  ["1 hour", 3600],
  ["24 hours", 86400],
] as const) {
  console.log(
    `${label}: ${seconds / columns} samples per column, raw points ${series * seconds}, ` +
      `raw values as Float32 ${(series * seconds * 4) / 1e6} MB`,
  );
}
console.log(
  `reduced vertices (min and max per column) ${series * columns * 2}`,
);
console.log(`ring buffers ${(series * columns * 2 * 4) / 1e3} kB`);
console.log(`canvas bitmaps ${(charts * columns * plotHeight * 4) / 1e6} MB`);

// Stream message: one [series, time, value] triple for every series, as JSON.
let seed = 1;
const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
const now = Date.UTC(2026, 11, 25, 14, 0, 0);
const points = Array.from({ length: series }, (_, s) => [
  s,
  now,
  Math.round(random() * 5000) / 10,
]);
const message = `event: points\nid: 123456789\ndata: ${JSON.stringify({ now, points })}\n\n`;
console.log(
  `message ${message.length} bytes, per day ${(message.length * 86400) / 1e6} MB`,
);

// SVG path data for one series with two points in each column.
let path = "M0 150";
for (let x = 0; x < columns; x++) {
  path += `L${x} ${(random() * plotHeight).toFixed(1)}L${x} ${(random() * plotHeight).toFixed(1)}`;
}
console.log(
  `path ${path.length} characters, all series ${(path.length * series) / 1e6} million per redraw`,
);

// A one-second spike in 24 hours of latency, reduced to 900 columns in three ways.
const day = Array.from({ length: 86400 }, () => 90 + random() * 20);
day[50_000] = 2000;
const perColumn = day.length / columns;
const buckets = Array.from({ length: columns }, (_, i) =>
  day.slice(i * perColumn, (i + 1) * perColumn),
);
const top = (values: number[]): number => Math.round(Math.max(...values));
console.log(
  `tallest point drawn: raw ${top(day)}, average ${top(buckets.map(b => b.reduce((a, v) => a + v, 0) / b.length))}, ` +
    `every ${perColumn}th ${top(buckets.map(b => b[0]!))}, min and max ${top(buckets.map(b => Math.max(...b)))} ms`,
);

// The ring of buckets printed in the entry, checked for gaps, late data, and repeats.
class Series {
  readonly min: Float32Array;
  readonly max: Float32Array;
  private newest = 0; // bucket number since 1970
  readonly size: number;
  readonly width: number;
  constructor(size: number, width: number) {
    this.size = size;
    this.width = width;
    this.min = new Float32Array(size).fill(NaN);
    this.max = new Float32Array(size).fill(NaN);
  }
  advance(time: number): void {
    const next = Math.floor(time / this.width);
    for (
      let b = Math.max(this.newest + 1, next - this.size + 1);
      b <= next;
      b++
    ) {
      this.min[b % this.size] = this.max[b % this.size] = NaN;
    }
    this.newest = Math.max(this.newest, next);
  }
  add(time: number, value: number): void {
    this.advance(time);
    const b = Math.floor(time / this.width);
    if (b <= this.newest - this.size) return;
    const i = b % this.size;
    const empty = Number.isNaN(this.min[i]!);
    this.min[i] = empty ? value : Math.min(this.min[i]!, value);
    this.max[i] = empty ? value : Math.max(this.max[i]!, value);
  }
}

const s = new Series(5, 1000);
s.add(10_000, 1);
s.add(13_000, 4); // 11 and 12 are silent
assert.ok(Number.isNaN(s.max[11 % 5]!) && Number.isNaN(s.max[12 % 5]!));
s.add(11_000, 7); // late
s.add(11_000, 7); // repeated
assert.equal(s.max[11 % 5], 7);
s.add(8_000, 99); // older than the window, and its slot belongs to second 13
assert.equal(s.max[13 % 5], 4);
s.advance(30_000);
assert.ok(s.max.every(Number.isNaN));
console.log("ring buffer checks passed");
