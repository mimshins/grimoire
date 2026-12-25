// Arithmetic and code checks behind content/frontend-engineering/interview-problems/data-grid.md
import assert from "node:assert/strict";

const rows = 1_000_000;
const columns = 50;
const cellJson = 15; // given: bytes per cell as JSON
const rowPx = 32;
const columnPx = 150;
const linkBits = 50_000_000; // given: 50 Mbit/s
const overscan = { rows: 5, columns: 2 };

const seconds = (bytes: number) => (bytes * 8) / linkBits;
const cellsFor = (width: number, height: number) => {
  const r = Math.ceil(height / rowPx);
  const c = Math.ceil(width / columnPx);
  return {
    visible: r * c,
    rendered: (r + 2 * overscan.rows) * (c + 2 * overscan.columns),
  };
};
const maxBox = {
  chromiumAndWebKit: Math.floor((2 ** 31 - 1) / 64),
  firefox: Math.floor((2 ** 30 - 1) / 60),
};

// Capped spacer: the scrollbar's range maps onto the real range, both ends exact.
const spacerPx = 5_000_000;
const toReal = (scrollTop: number) =>
  (scrollTop / (spacerPx - 640)) * (rows * rowPx - 640);
assert.equal(toReal(0), 0);
assert.equal(toReal(spacerPx - 640), rows * rowPx - 640);
assert.ok(spacerPx < maxBox.chromiumAndWebKit / 6);

console.log({
  cells: rows * columns,
  typedArrayFloorMB: (rows * columns * 8) / 1e6,
  allRowsJsonMB: (rows * columns * cellJson) / 1e6,
  allRowsSeconds: seconds(rows * columns * cellJson),
  blockOf100RowsKB: (100 * columns * cellJson) / 1e3,
  blockMs: seconds(100 * columns * cellJson) * 1000,
  cacheOf50BlocksMB: (50 * 100 * columns * cellJson) / 1e6,
  cellsOnOnePage: 100 * columns,
  laptop: cellsFor(1200, 640),
  bigScreen: cellsFor(3840, 2160),
  allRowsPx: rows * rowPx,
  maxBox,
  maxRowsFirefox: Math.floor(maxBox.firefox / rowPx),
  maxRowsChromium: Math.floor(maxBox.chromiumAndWebKit / rowPx),
  scrollScale: (rows * rowPx - 640) / (spacerPx - 640),
  rowsPerTrackPixel: rows / 640,
  viewIdsMB: (rows * 8) / 1e6,
  viewsFor200UsersGB: (200 * rows * 8) / 1e9,
});

// The selection code from the entry.
type Range = [from: number, to: number];
type Selection = { viewId: string; all: boolean; flipped: Range[] };

const isSelected = (s: Selection, at: number) =>
  s.all !== s.flipped.some(([from, to]) => at >= from && at <= to);

function setRange(s: Selection, [a, b]: Range, on: boolean): Selection {
  const rest = s.flipped.flatMap(([c, d]) => {
    const kept: Range[] = [];
    if (c < a) kept.push([c, Math.min(d, a - 1)]);
    if (d > b) kept.push([Math.max(c, b + 1), d]);
    return kept;
  });
  return { ...s, flipped: on === s.all ? rest : [...rest, [a, b]] };
}

// Every short sequence of operations must agree with a plain array of flags.
let seed = 7;
const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
for (let run = 0; run < 2000; run++) {
  let s: Selection = { viewId: "v", all: false, flipped: [] };
  let plain: boolean[] = Array(20).fill(false);
  for (let step = 0; step < 8; step++) {
    const on = next(2) === 1;
    if (next(8) === 0) {
      s = { viewId: "v", all: on, flipped: [] };
      plain = plain.map(() => on);
    } else {
      const a = next(20);
      const b = a + next(20 - a);
      s = setRange(s, [a, b], on);
      plain = plain.map((was, at) => (at >= a && at <= b ? on : was));
    }
    plain.forEach((want, at) => assert.equal(isSelected(s, at), want));
  }
}

// The export cell from the entry.
function csvText(value: string): string {
  const safe = /^[=+\-@\t\r\n＝＋－＠]/.test(value) ? `\t${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
assert.equal(csvText("=1+2"), '"\t=1+2"');
assert.equal(csvText('say "hi", then'), '"say ""hi"", then"');
console.log("scroll, selection and csvText checks passed");
