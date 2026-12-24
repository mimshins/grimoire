/**
 * Reproducible numbers for the worked example and its chart in
 * `content/system-design/distributed-coordination/failover.md`.
 *
 * Run: `node scripts/experiments/failover.ts`
 *
 * Model: a monitor expects a heartbeat every INTERVAL seconds and declares the
 * primary dead once `misses` heartbeats in a row have failed. A crash or a
 * stall begins at some moment between two heartbeats (the phase).
 *
 * 1. Detection: how long after a crash the monitor declares it, over every
 *    phase — the shortest and the longest delay.
 * 2. Stalls: for each stall in the exercise's log, the share of phases at
 *    which it swallows `misses` heartbeats in a row and triggers a failover
 *    of a primary that was alive.
 * 3. Downtime: the longest detection delay plus the fixed steps, against the
 *    recovery time objective.
 *
 * The stall log, the step durations, and the objective are givens of the
 * exercise, not measurements of a real system. Deterministic: the phases are
 * an even grid, no randomness.
 */
const INTERVAL = 2;
const DECIDE = 2;
const PROMOTE = 8;
const REDIRECT = 3;
const OBJECTIVE = 30;
const STALLS = [1, 1, 2, 2, 3, 3, 4, 5, 7, 9, 13, 31];
const THRESHOLDS = [3, 5, 8, 9, 17];
const PHASES = 1000;

const phases = Array.from(
  { length: PHASES },
  (_, step) => ((step + 0.5) / PHASES) * INTERVAL,
);

/** Heartbeats are due at INTERVAL, 2 × INTERVAL, …; the last good one was at 0. */
function missedInARow(start: number, length: number) {
  let missed = 0;
  for (let due = INTERVAL; due < start + length; due += INTERVAL) {
    if (due >= start) missed++;
  }
  return missed;
}

function detection(misses: number) {
  const delays = phases.map(start => misses * INTERVAL - start);
  return {
    shortest: Math.round(Math.min(...delays)),
    longest: Math.round(Math.max(...delays)),
  };
}

function stallOutcome(length: number, misses: number) {
  const hits = phases.filter(
    start => missedInARow(start, length) >= misses,
  ).length;
  return hits / PHASES;
}

console.log(
  `Heartbeat every ${INTERVAL} s; decide ${DECIDE} s, promote ${PROMOTE} s, redirect ${REDIRECT} s; objective ${OBJECTIVE} s.`,
);
console.log(`Stall log (s): ${STALLS.join(", ")}\n`);

const rows = THRESHOLDS.map(misses => {
  const { shortest, longest } = detection(misses);
  const shares = STALLS.map(length => stallOutcome(length, misses));
  const always = shares.filter(share => share === 1).length;
  const sometimes = shares.filter(share => share > 0 && share < 1).length;
  const downtime = longest + DECIDE + PROMOTE + REDIRECT;
  return {
    misses,
    "detected after (s)": `${shortest}–${longest}`,
    "worst downtime (s)": downtime,
    "meets objective": downtime <= OBJECTIVE ? "yes" : "no",
    "stalls: always": always,
    "stalls: by timing": sometimes,
    "stalls: can trigger": always + sometimes,
  };
});
console.table(rows);

const fiveSeconds = stallOutcome(5, 3);
console.log(
  `A 5 s stall with 3 misses triggers at ${Math.round(fiveSeconds * 100)}% of phases.`,
);
console.log(
  `Chart labels: ${rows.map(row => `"${row.misses} misses, ${row["worst downtime (s)"]} s"`).join(", ")}`,
);
console.log(
  `Chart values: ${rows.map(row => row["stalls: can trigger"]).join(", ")}`,
);
