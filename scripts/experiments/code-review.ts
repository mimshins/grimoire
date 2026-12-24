/**
 * Review waiting time for the Code Review entry. The team's review time is one
 * server, arrivals are random and service times are exponential (M/M/1), so
 * the mean wait is ρ/(1−ρ) service times. Every input is a given.
 *
 * Run: node scripts/experiments/code-review.ts
 */
const DAY = 8; // working hours in a day
const LINES_PER_DAY = 1500;
const MINUTES_PER_100_LINES = 10;

function queue(size: number, overhead: number, reviewHours: number) {
  const changes = LINES_PER_DAY / size;
  const minutes = overhead + (size / 100) * MINUTES_PER_100_LINES;
  const work = (changes * minutes) / 60; // review hours needed per day
  const load = work / reviewHours;
  // One change, stretched over the day because review fills only part of it.
  const service = ((minutes / 60) * DAY) / reviewHours;
  const wait = load < 1 ? (load / (1 - load)) * service : Infinity;
  return { changes, minutes, work, load, service, wait };
}

const rows = (overhead: number, reviewHours: number) =>
  [200, 400, 600, 800, 1200, 1600].map(size => {
    const q = queue(size, overhead, reviewHours);
    return {
      size,
      changes: Number(q.changes.toFixed(2)),
      minutes: q.minutes,
      workHours: Number(q.work.toFixed(2)),
      load: `${Math.round(q.load * 100)}%`,
      serviceHours: Number(q.service.toFixed(2)),
      waitHours: Number(q.wait.toFixed(1)),
    };
  });

for (const [overhead, hours] of [
  [20, 4],
  [5, 4],
  [20, 5],
]) {
  console.log(`\noverhead ${overhead} min, ${hours} review hours a day`);
  console.table(rows(overhead!, hours!));
}

console.assert(Math.abs(queue(800, 20, 4).wait - 11.9) < 0.05, "baseline");
console.assert(queue(200, 20, 4).wait === Infinity, "overload");
