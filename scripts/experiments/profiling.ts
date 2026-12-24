/**
 * The arithmetic behind the Profiling entry: how much a sampled share varies,
 * how often a small function is missed, and the worked example's budget.
 * Samples are assumed independent and taken at random.
 */
const percent = (value: number) => `${(value * 100).toFixed(2)}%`;

console.log("standard error of a 5% share, in points");
for (const n of [100, 1000, 10_000]) {
  console.log(n, (Math.sqrt((0.05 * 0.95) / n) * 100).toFixed(2));
}

console.log("chance that a 1% function gets no sample");
for (const n of [20, 100, 1000]) console.log(n, percent(0.99 ** n));

console.log("speedup when a part p becomes k times faster");
const speedup = (p: number, k: number) => 1 / (1 - p + p / k);
for (const p of [0.05, 0.2, 0.5, 0.9]) {
  console.log(p, speedup(p, 2).toFixed(2), speedup(p, Infinity).toFixed(2));
}

// Worked example, milliseconds per request.
const total = 480;
const cpu = 120;
const database = 300;
const databaseAfter = 40;
console.log("off-CPU, and the total if CPU were free", total - cpu);
console.log("after the query fix", total - database + databaseAfter);
console.log(
  "speedup of the request",
  speedup(database / total, database / databaseAfter).toFixed(2),
);
