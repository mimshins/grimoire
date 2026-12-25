/**
 * The numbers in content/frontend-engineering/web-performance/list-virtualization.md:
 * engine coordinate limits, the window of the worked example, the blank strip of a
 * fast scroll, and a prefix-sum tree checked against a plain loop.
 * Run: node scripts/experiments/list-virtualization.ts
 */
import { strictEqual } from "node:assert";

const say = (line: string) => console.log(line);

// Largest coordinate each engine's layout unit can hold, in CSS pixels.
const blinkWebKit = Math.floor((2 ** 31 - 1) / 64);
const gecko = Math.floor((2 ** 30 - 1) / 60);
say(`Chromium, WebKit: ${blinkWebKit} px. Gecko: ${gecko} px.`);
// Observed 25 December 2026 with a box set to height:100000000px, reading
// offsetHeight (not run by this script, it needs browsers):
//   headless Chrome 159, --force-device-scale-factor=1, 2, 3:
//     33554428, 16777214, 11184810
//   Playwright WebKit 27.2: 33554428
//   Playwright Firefox 157: 17895696 px at 17895697, 0 from 17895698 up
const chromeAt3 = 11_184_810;
say(
  `Rows of 36 px that fit in Chrome at scale 3: ${Math.floor(chromeAt3 / 36)}`,
);

// The worked example.
const rows = 20_000;
const rowHeight = 36;
const viewport = 720;
const overscan = 5;
const perRow = 8;

function windowOf(scrollTop: number) {
  const first = Math.floor(scrollTop / rowHeight);
  const last = Math.min(
    rows - 1,
    Math.ceil((scrollTop + viewport) / rowHeight) - 1,
  );
  const start = Math.max(0, first - overscan);
  const end = Math.min(rows - 1, last + overscan);
  return { first, last, start, end };
}

const w = windowOf(360_000);
say(`All rows: ${rows * perRow} elements. Spacer: ${rows * rowHeight} px.`);
say(
  `At scrollTop 360000: visible ${w.first}-${w.last}, rendered ${w.start}-${w.end}.`,
);
say(
  `Rendered rows: ${w.end - w.start + 1}, elements: ${(w.end - w.start + 1) * perRow}.`,
);
strictEqual(w.end - w.start + 1, 30);

// A fling at `speed` px/s while the main thread is busy for `busy` ms.
const speed = 6000;
const busy = 50;
const travelled = (speed * busy) / 1000;
say(
  `Fling: ${travelled} px travelled, ${overscan * rowHeight} px covered, ` +
    `${travelled - overscan * rowHeight} px blank.`,
);
say(`Overscan needed: ${Math.ceil(travelled / rowHeight)} rows.`);

// Prefix sums over row heights (a Fenwick tree).
class Heights {
  readonly tree: number[];
  steps = 0;
  constructor(count: number, estimate: number) {
    // Node i covers as many rows as its lowest set bit.
    this.tree = Array.from(
      { length: count + 1 },
      (_, i) => (i & -i) * estimate,
    );
  }
  add(index: number, delta: number) {
    for (let i = index + 1; i < this.tree.length; i += i & -i, this.steps++)
      this.tree[i] += delta;
  }
  offsetOf(index: number) {
    let sum = 0;
    for (let i = index; i > 0; i -= i & -i, this.steps++) sum += this.tree[i];
    return sum;
  }
  indexAt(offset: number) {
    let index = 0;
    for (
      let bit = 1 << Math.floor(Math.log2(this.tree.length - 1));
      bit > 0;
      bit >>= 1, this.steps++
    ) {
      const next = index + bit;
      if (next < this.tree.length && this.tree[next] <= offset) {
        index = next;
        offset -= this.tree[next];
      }
    }
    return Math.min(index, this.tree.length - 2);
  }
}

const heights = new Heights(rows, 36);
const plain = Array.from({ length: rows }, () => 36);
for (let n = 0; n < 3000; n++) {
  const i = (n * 7919) % rows;
  const h = 36 + (n % 5) * 18;
  heights.add(i, h - plain[i]);
  plain[i] = h;
}
let top = 0;
for (let i = 0; i < rows; i++) {
  if (i % 997 === 0) {
    strictEqual(heights.offsetOf(i), top);
    strictEqual(heights.indexAt(top), i);
    strictEqual(heights.indexAt(top + plain[i] - 1), i);
  }
  top += plain[i];
}
let worst = 0;
for (let i = 0; i < rows; i++) {
  heights.steps = 0;
  heights.add(i, 0);
  worst = Math.max(worst, heights.steps);
}
say(`Tree over ${rows} rows: at most ${worst} node updates per measured row.`);
say(`Plain offset array: up to ${rows} writes for the same change.`);
