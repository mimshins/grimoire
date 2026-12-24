// Two test suites with the same coverage for one small function, scored by
// hand-written mutants. Also the time of a round in the worked example.
// Run: node scripts/experiments/verification-loops.ts

type Fee = (total: number, member: boolean) => number;

const original: Fee = (total, member) => (member || total >= 50 ? 0 : 5);

const mutants: [string, Fee][] = [
  [">= becomes >", (t, m) => (m || t > 50 ? 0 : 5)],
  ["50 becomes 51", (t, m) => (m || t >= 51 ? 0 : 5)],
  ["50 becomes 40", (t, m) => (m || t >= 40 ? 0 : 5)],
  ["|| becomes &&", (t, m) => (m && t >= 50 ? 0 : 5)],
  ["fee 5 becomes 0", (t, m) => (m || t >= 50 ? 0 : 0)],
];

const weak: [number, boolean][] = [
  [80, false],
  [20, false],
  [20, true],
];
const strong: [number, boolean][] = [...weak, [50, false], [49, false]];

for (const [name, cases] of [
  ["weak", weak],
  ["strong", strong],
] as const) {
  const survivors = mutants.filter(([, mutant]) =>
    cases.every(([t, m]) => mutant(t, m) === original(t, m)),
  );
  const killed = mutants.length - survivors.length;
  console.log(
    `${name}: ${cases.length} tests, killed ${killed} of ${mutants.length}, survivors: ${survivors.map(([label]) => label).join(", ") || "none"}`,
  );
}

// Times in seconds are givens of the exercise, cheapest first.
const round = { lint: 3, types: 10, unit: 30, browser: 90 };
const rounds = 5;
const all = Object.values(round).reduce((a, b) => a + b, 0);
const cheap = round.lint + round.types;
console.log(`full round: ${all} s`);
console.log(`${rounds} type errors, fail fast: ${rounds * cheap} s`);
console.log(`${rounds} type errors, run everything: ${rounds * all} s`);
