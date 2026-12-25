// A model of one job on a page, not a measurement. It gives the numbers in
// content/frontend-engineering/browser/web-workers.md, and the figure
// site/assets/figures/worker-lanes.ts uses the same rules.
import assert from "node:assert/strict";

const FRAME = 16.7; // ms between frames at 60 Hz
const RENDER = 4; // ms of main-thread time to produce one frame (a given)
const COPY = 5; // ms per MB, on each side of one copy (a given)

type Mode = "main" | "slice8" | "slice40" | "copy" | "transfer";
/** Main-thread work: it may not start before `ready`, and cannot be interrupted. */
type Block = { ready: number; length: number };

function blocksFor(mode: Mode, job: number, mb: number, back: number): Block[] {
  if (mode === "main") return [{ ready: 0, length: job }];
  if (mode === "copy" || mode === "transfer") {
    const send = mode === "copy" ? COPY * mb : 0;
    const reply = mode === "copy" ? COPY * back : 0;
    // send, then (worker reads, computes, writes), then receive
    return [
      { ready: 0, length: send },
      { ready: send + send + job + reply, length: reply },
    ];
  }
  const slice = mode === "slice8" ? 8 : 40;
  return Array.from({ length: Math.ceil(job / slice) }, (_, i) => ({
    ready: 0,
    length: Math.min(slice, job - i * slice),
  }));
}

/** `back` is the size of the answer. The figure returns as much as it sends. */
function run(mode: Mode, job: number, mb: number, back = mb) {
  let free = 0; // when the main thread is next idle
  let frame = 1; // next frame that is due, at frame * FRAME
  let dropped = 0;
  let done = 0;
  let longest = 0;
  const paintUntil = (time: number) => {
    while (frame * FRAME <= time) {
      const start = Math.max(frame * FRAME, free);
      if (start > time) break;
      const latest = Math.floor(start / FRAME + 1e-9);
      dropped += latest - frame;
      free = start + RENDER;
      frame = latest + 1;
    }
  };
  for (const { ready, length } of blocksFor(mode, job, mb, back)) {
    paintUntil(Math.max(free, ready));
    free = Math.max(free, ready) + length;
    done = free;
    longest = Math.max(longest, length);
  }
  paintUntil(free);
  return { dropped, done: Math.round(done), longest };
}

assert.equal(run("transfer", 600, 8).dropped, 0);
assert.equal(run("slice8", 600, 8).dropped, 0);
assert.ok(run("main", 600, 8).dropped > 30);

const modes: Mode[] = ["main", "slice40", "slice8", "copy", "transfer"];
const table = (job: number, mb: number) => {
  console.log(`\njob ${job} ms, data ${mb} MB`);
  console.table(
    Object.fromEntries(modes.map(mode => [mode, run(mode, job, mb)])),
  );
};
console.log("\nworked example: 600 ms job, 0.1 MB answer");
console.table({
  "8 MB sent each time": run("copy", 600, 8, 0.1),
  "worker holds the rows": run("copy", 600, 0, 0.1),
});
for (const job of [10, 50, 200, 600])
  for (const mb of [0.1, 1, 8]) table(job, mb);
