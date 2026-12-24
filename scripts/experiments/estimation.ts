/**
 * Monte Carlo forecasts from weekly throughput, for
 * content/software-engineering/working-in-a-team/estimation.md.
 * The history and the backlog are givens of the exercise.
 * Run: node scripts/experiments/estimation.ts
 */
const HISTORY = [5, 3, 6, 0, 4, 7, 2, 5, 4, 3, 6, 3];
const TRIALS = 10_000;

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Weeks each trial needs to finish `backlog` items, sorted. */
function weeksNeeded(history: number[], backlog: number) {
  const next = random(1);
  return Array.from({ length: TRIALS }, () => {
    let done = 0;
    let weeks = 0;
    while (done < backlog) {
      done += history[Math.floor(next() * history.length)];
      weeks++;
    }
    return weeks;
  }).toSorted((a, b) => a - b);
}

/** Items each trial finishes in `weeks` weeks, sorted. */
function itemsDone(history: number[], weeks: number) {
  const next = random(1);
  return Array.from({ length: TRIALS }, () => {
    let done = 0;
    for (let w = 0; w < weeks; w++) {
      done += history[Math.floor(next() * history.length)];
    }
    return done;
  }).toSorted((a, b) => a - b);
}

const share = (sorted: number[], limit: number) =>
  ((sorted.filter(value => value <= limit).length / TRIALS) * 100).toFixed(1);

const mean = HISTORY.reduce((a, b) => a + b) / HISTORY.length;
console.log(`mean ${mean} items a week, backlog 40 = ${40 / mean} weeks`);

for (const backlog of [40, 48]) {
  const weeks = weeksNeeded(HISTORY, backlog);
  const at = (p: number) => weeks[Math.ceil((p / 100) * TRIALS) - 1];
  console.log(
    `backlog ${backlog}: p50 ${at(50)}, p70 ${at(70)}, p85 ${at(85)}, p95 ${at(95)}`,
  );
  for (const w of [8, 9, 10, 11, 12, 13, 14, 15, 16]) {
    console.log(`  done by week ${w}: ${share(weeks, w)}%`);
  }
}

const inNine = itemsDone(HISTORY, 9);
for (const p of [50, 85, 95]) {
  // At least this many items in at least p% of the trials.
  console.log(
    `9 weeks, ${p}% sure of at least ${inNine[Math.floor((1 - p / 100) * TRIALS)]} items`,
  );
}

// A history without the week that delivered nothing.
const trimmed = HISTORY.filter(value => value > 0);
const weeks = weeksNeeded(trimmed, 40);
console.log(
  `without the zero week: p85 ${weeks[8499]}, by week 9 ${share(weeks, 9)}%`,
);
