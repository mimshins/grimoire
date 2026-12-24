// Co-change counts for the worked example in Coupling and Cohesion. The history
// is a given of the exercise. Run: node scripts/experiments/coupling-and-cohesion.ts
import assert from "node:assert/strict";

type Pair = {
  a: string;
  b: string;
  together: number;
  ofA: number;
  ofB: number;
};

function coChange(commits: string[][], maxFiles = 100): Pair[] {
  const changes = new Map<string, number>();
  const shared = new Map<string, number>();
  for (const commit of commits) {
    if (commit.length > maxFiles) continue;
    const files = commit.toSorted();
    files.forEach((a, i) => {
      changes.set(a, (changes.get(a) ?? 0) + 1);
      for (const b of files.slice(i + 1)) {
        const key = `${a}\t${b}`;
        shared.set(key, (shared.get(key) ?? 0) + 1);
      }
    });
  }
  return [...shared].map(([key, together]) => {
    const [a, b] = key.split("\t");
    const [ofA, ofB] = [a, b].map(file => together / changes.get(file)!);
    return { a, b, together, ofA, ofB };
  });
}

const times = (n: number, ...files: string[]) =>
  Array.from({ length: n }, () => files);
const reformat = [
  "tax.ts",
  "pdf.ts",
  "total.ts",
  "money.ts",
  "check-age.ts",
  "check-qty.ts",
  ...Array.from({ length: 294 }, (_, i) => `other-${i}.ts`),
];
const history = [
  ...times(12, "tax.ts", "pdf.ts"),
  ...times(4, "tax.ts", "pdf.ts", "total.ts"),
  ...times(2, "tax.ts", "total.ts"),
  ...times(2, "tax.ts"),
  ...times(9, "pdf.ts"),
  ...times(2, "total.ts", "money.ts"),
  ...times(22, "total.ts"),
  ...times(2, "money.ts"),
  ...times(5, "check-age.ts"),
  ...times(7, "check-qty.ts"),
  reformat,
];

const pairs = coChange(history);
const row = (first: string, second: string) => {
  const pair = pairs.find(
    p => [p.a, p.b].includes(first) && [p.a, p.b].includes(second),
  );
  if (!pair) return [0, 0, 0];
  const [x, y] = pair.a === first ? [pair.ofA, pair.ofB] : [pair.ofB, pair.ofA];
  return [pair.together, Math.round(x * 100), Math.round(y * 100)];
};

const table = [
  ["tax.ts", "pdf.ts"],
  ["tax.ts", "total.ts"],
  ["total.ts", "money.ts"],
  ["check-age.ts", "check-qty.ts"],
].map(([a, b]) => ({ pair: `${a} + ${b}`, result: row(a, b) }));
for (const { pair, result } of table) {
  console.log(`${pair}: together, % of first, % of second = ${result}`);
}

assert.deepEqual(
  table.map(t => t.result),
  [
    [16, 80, 64],
    [6, 30, 20],
    [2, 7, 50],
    [0, 0, 0],
  ],
);
