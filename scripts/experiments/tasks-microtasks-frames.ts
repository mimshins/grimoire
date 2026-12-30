/**
 * The worked example of "Tasks, Microtasks, and Frames": a search box that
 * filters 6,000 rows on the main thread while a user types 12 characters.
 * A deterministic model of one thread, not a measurement of a browser.
 * Run: node scripts/experiments/tasks-microtasks-frames.ts
 */
import assert from "node:assert/strict";

const ROWS = 6000;
const COST_PER_ROW = 0.05; // ms, a given
const KEYS = Array.from({ length: 12 }, (_, i) => i * 150); // ms
const FILTER = ROWS * COST_PER_ROW;
const SLICE = 10; // ms of rows between two yields
const DEBOUNCE = 200;

/** One full filter per keystroke, each as one task. */
function everyKey() {
  let free = 0;
  const waits = KEYS.map(at => {
    const start = Math.max(at, free);
    free = start + FILTER;
    return start - at;
  });
  return { runs: KEYS.length, worstWait: Math.max(...waits), done: free };
}

/** The filter starts when no key arrived for DEBOUNCE ms. */
function debounced() {
  let runs = 0;
  let done = 0;
  for (let i = 0; i < KEYS.length; i++) {
    const fire = KEYS[i] + DEBOUNCE;
    if (i + 1 < KEYS.length && KEYS[i + 1] < fire) continue;
    runs++;
    done = fire + FILTER;
  }
  return { runs, done };
}

const slices = Math.ceil(FILTER / SLICE);
const all = everyKey();
const late = debounced();
// HTML clamps only at a nesting level above 5, so in a chain that starts in an
// input handler the first six setTimeout(0) calls are free, then 4 ms each.
const clampExtra = Math.max(0, slices - 1 - 6) * 4;
// WebKit clamps from level 10 (DOMTimer.cpp), so there the first ten are free.
const clampExtraSafari = Math.max(0, slices - 1 - 10) * 4;

console.log(
  `one filter: ${FILTER} ms, long-task blocking part: ${FILTER - 50} ms`,
);
console.log(
  `every key: ${all.runs} runs, worst wait ${all.worstWait} ms, last result at ${all.done} ms`,
);
console.log(
  `debounce ${DEBOUNCE} ms: ${late.runs} run(s), result at ${late.done} ms`,
);
console.log(
  `sliced: ${slices} slices of ${SLICE} ms, ${SLICE / COST_PER_ROW} rows each, wait <= ${SLICE} ms`,
);
console.log(
  `setTimeout fallback adds at least ${clampExtra} ms per full run, ${clampExtraSafari} ms in Safari`,
);
// Every key cancels the run before it, so only the run after the last key ends.
const sliced = KEYS.at(-1)! + FILTER;
console.log(
  `slice and cancel: result at ${sliced} ms, fallback >= ${sliced + clampExtra} ms, in Safari >= ${sliced + clampExtraSafari} ms`,
);
assert.equal(sliced, 1950);

assert.equal(all.worstWait, 1650);
assert.equal(late.runs, 1);
assert.equal(slices, 30);
assert.equal(clampExtra, 92);
assert.equal(clampExtraSafari, 76);
