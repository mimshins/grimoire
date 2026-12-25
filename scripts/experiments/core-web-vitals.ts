// Numbers for content/frontend-engineering/web-performance/core-web-vitals.md.
// Run: node scripts/experiments/core-web-vitals.ts
import assert from "node:assert/strict";

// The toy page of the shift-score figure: a 360 by 640 viewport, full-width
// blocks, late banner (80), image (200), and a web font that grows the
// headline from 64 to 96.
const HEIGHT = 640;
function page(step: number, reserve: boolean[]) {
  const [banner, image, font] = [step > 0, step > 1, step > 2];
  const heights = [
    56,
    banner || reserve[0] ? 80 : 0,
    font && !reserve[2] ? 96 : 64,
    image || reserve[1] ? 200 : 0,
    160,
    56,
    400,
  ];
  const present = [true, banner, true, image, true, true, true];
  let top = 0;
  return heights.map((height, i) => {
    const block = { top, height, present: present[i] };
    top += height;
    return block;
  });
}

function shift(step: number, reserve: boolean[]) {
  const before = page(step - 1, reserve);
  const moved = page(step, reserve).flatMap((block, i) => {
    const old = before[i];
    const unseen = !old.present || Math.min(old.top, block.top) >= HEIGHT;
    return old.top === block.top || unseen ? [] : [{ old, block }];
  });
  if (moved.length === 0) return { impact: 0, distance: 0, score: 0 };
  const top = Math.min(...moved.flatMap(m => [m.old.top, m.block.top]));
  const end = Math.max(
    ...moved.flatMap(m => [
      m.old.top + m.old.height,
      m.block.top + m.block.height,
    ]),
  );
  const impact = (Math.min(HEIGHT, end) - top) / HEIGHT;
  const distance =
    Math.max(...moved.map(m => Math.abs(m.block.top - m.old.top))) / HEIGHT;
  return { impact, distance, score: impact * distance };
}

console.log("Layout shift scores: banner, image, font, sum");
for (let mask = 0; mask < 8; mask++) {
  const reserve = [0, 1, 2].map(bit => Boolean(mask & (1 << bit)));
  const scores = [1, 2, 3].map(step => shift(step, reserve));
  const sum = scores.reduce((total, s) => total + s.score, 0);
  console.log(
    `reserved [${reserve.map(Number)}]`,
    scores.map(s => s.score.toFixed(3)).join(" "),
    sum.toFixed(3),
  );
}
const first = shift(1, [false, false, false]);
console.log("banner step", first);
assert.equal(first.impact, 0.9125);
assert.equal(first.distance, 0.125);

// The LCP worked example. All inputs are givens, in milliseconds.
const TTFB = 800;
function lcp(start: number, download: number, scriptDone: number) {
  const loaded = start + download;
  const rendered = Math.max(loaded, scriptDone) + 100;
  return {
    ttfb: TTFB,
    loadDelay: start - TTFB,
    download,
    renderDelay: rendered - loaded,
    total: rendered,
  };
}
const cases = {
  today: lcp(2300, 900, 3700),
  smallerImage: lcp(2300, 450, 3700),
  earlyImage: lcp(900, 900, 3700),
  both: lcp(900, 900, 0),
};
console.table(cases);
assert.equal(cases.today.total, 3800);
assert.equal(cases.smallerImage.total, 3800);
assert.equal(cases.earlyImage.total, 3800);
assert.equal(cases.both.total, 1900);
