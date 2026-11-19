/**
 * Reproducible arithmetic for the worked example in
 * `content/system-design/core-technologies/flink.md`.
 *
 * Run: `node scripts/experiments/flink.mjs`
 *
 * The inputs are the givens of the exercise, not measurements of a real
 * system: a payment stream at a fixed peak rate, a one-minute event-time
 * window per card, and a checkpoint that takes a fixed time to complete.
 *
 * 1. State: how many windows are open at once, and what their counters weigh.
 * 2. Replay: the records read again after a crash, by checkpoint interval, and
 *    the time to work through them while new records keep arriving.
 * 3. Sink: how long a transactional sink withholds a result, by interval.
 * 4. Failure: the records replayed by one crash 45 seconds after a checkpoint.
 */
const RATE = 20_000;
const CAPACITY = 40_000;
const SUBTASKS = 32;
const WINDOW = 60;
const WATERMARK_DELAY = 30;
const ALLOWED_LATENESS = 60;
const COUNTER_BYTES = 100;
const CHECKPOINT_DURATION = 5;
const INTERVALS = [10, 30, 60, 300];
const CRASH_AFTER = 45;

const lifetime = WINDOW + WATERMARK_DELAY + ALLOWED_LATENESS;
const openWindows = Math.ceil(lifetime / WINDOW);
const countersPerWindow = RATE * WINDOW;
const counters = openWindows * countersPerWindow;
const megabytes = (counters * COUNTER_BYTES) / 1e6;

console.log("1. State");
console.log(`   a window's state lives ${lifetime} s after the window opens`);
console.log(`   windows open at once: ${openWindows}`);
console.log(`   counters per window, at most: ${countersPerWindow}`);
console.log(`   counters in total, at most: ${counters}`);
console.log(
  `   state: ${megabytes} MB, ${megabytes / SUBTASKS} MB per subtask`,
);

console.log("2. Replay after a crash, worst case, and 3. transactional delay");
for (const interval of INTERVALS) {
  const span = interval + CHECKPOINT_DURATION;
  const replayed = span * RATE;
  const catchUp = replayed / (CAPACITY - RATE);
  console.log(
    `   every ${interval} s: ${replayed} records (${replayed / 1000}k), ` +
      `caught up in ${catchUp} s; a committed result waits up to ${span} s`,
  );
}

console.log("4. One crash");
console.log(
  `   ${CRASH_AFTER} s after the checkpoint began: ${CRASH_AFTER * RATE} records read again`,
);
