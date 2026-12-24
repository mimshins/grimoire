/**
 * Arithmetic behind content/software-engineering/testing/flaky-tests.md.
 * A model, not a measurement: every run of every test is independent.
 * Run: node scripts/experiments/flaky-tests.ts
 */
const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;

/** Chance that correct code gets a red build. */
const red = (p: number, tests: number, retries = 0) =>
  1 - (1 - p ** (retries + 1)) ** tests;

/** Chance that a build stays green although a race fails one test with chance q. */
const slips = (q: number, retries: number) => 1 - q ** (retries + 1);

const sizes = [100, 300, 1000, 3000, 10_000];
console.log("Red builds, no retries, by suite size", sizes.join(", "));
for (const p of [0.0001, 0.001, 0.01]) {
  console.log(`p=${pct(p, 2)}:`, sizes.map(n => pct(red(p, n))).join(", "));
}
console.log("1,000 tests at 0.1%, one retry:", pct(red(0.001, 1000, 1), 2));
console.log(
  "Highest p for 1,000 tests and 1% red:",
  pct(1 - 0.99 ** (1 / 1000), 4),
);
console.log("Race that fails 20% of runs slips through, by retries 0 to 3:");
console.log([0, 1, 2, 3].map(r => pct(slips(0.2, r))).join(", "));

console.log("Worked example");
console.log("30 tests at 2%, no retry:", pct(red(0.02, 30)));
console.log("30 tests at 2%, 2 retries:", pct(red(0.02, 30, 2), 3));
for (const r of [0, 2]) {
  const caught = 1 - slips(0.1, r);
  console.log(
    `race 10%, ${r} retries: caught per build ${pct(caught)},`,
    `seen at least once in 20 builds ${pct(1 - (1 - caught) ** 20)}`,
  );
}
console.log(
  "Green runs for 95% confidence that a 2% failure would have shown:",
  Math.ceil(Math.log(0.05) / Math.log(0.98)),
  "| for 0.2%:",
  Math.ceil(Math.log(0.05) / Math.log(0.998)),
);
console.log(
  "Runs for a 10% race to fail at least once with 95% confidence:",
  Math.ceil(Math.log(0.05) / Math.log(0.9)),
  "| 30 runs give",
  pct(1 - 0.9 ** 30),
);
