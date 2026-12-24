// The arithmetic behind the Technical Debt entry. Every input is a given of the
// exercise, matching `site/assets/figures/debt-budget.ts`.
import { strict as assert } from "node:assert";

type File = { name: string; changes: number; extra: number; fix: number };

const FILES: File[] = [
  { name: "checkout", changes: 48, extra: 2, fix: 40 },
  { name: "pricing", changes: 20, extra: 3, fix: 40 },
  { name: "search", changes: 30, extra: 1, fix: 20 },
  { name: "reports", changes: 4, extra: 4, fix: 30 },
  { name: "tax rules", changes: 1, extra: 6, fix: 60 },
  { name: "old importer", changes: 0, extra: 8, fix: 50 },
];
const BUDGET = 80;

const interest = (f: File) => f.changes * f.extra;
const sum = (files: File[], of: (f: File) => number) =>
  files.reduce((total, f) => total + of(f), 0);

function inOrder(rank: (f: File) => number) {
  const picked: File[] = [];
  for (const f of FILES.toSorted((a, b) => rank(b) - rank(a))) {
    if (sum(picked, p => p.fix) + f.fix <= BUDGET) picked.push(f);
  }
  return picked;
}

const subsets = FILES.reduce<File[][]>(
  (sets, f) => sets.concat(sets.map(set => [...set, f])),
  [[]],
);
const best = subsets
  .filter(set => sum(set, f => f.fix) <= BUDGET)
  .reduce((a, b) => (sum(b, interest) > sum(a, interest) ? b : a));

const plans = {
  "worst code first": inOrder(f => f.extra),
  "most changed first": inOrder(f => f.changes),
  "best set": best,
};

console.log("interest per year, hours");
for (const f of FILES) console.log(`  ${f.name}: ${interest(f)}`);
console.log(`  total: ${sum(FILES, interest)}`);
for (const [name, set] of Object.entries(plans)) {
  const spent = sum(set, f => f.fix);
  const saved = sum(set, interest);
  console.log(
    `${name}: ${set.map(f => f.name).join(" + ")}; spends ${spent} h, ` +
      `saves ${saved} h a year, pays back in ${((spent / saved) * 12).toFixed(1)} months`,
  );
}
for (const f of best) {
  console.log(`${f.name} breaks even after ${f.fix / f.extra} changes`);
}
const halved = sum(best, interest) / 2;
console.log(`best set, if a fix removes half the extra: ${halved} h a year`);
console.log(
  `Stripe: debt ${((13.5 / 41.1) * 100).toFixed(0)}% of the week, all maintenance ${((17.3 / 41.1) * 100).toFixed(0)}%`,
);
console.log(
  `Code Red: alert/healthy ${(17544.5 / 7815.6).toFixed(2)}, warning/healthy ${(13934.6 / 7815.6).toFixed(2)}, defects ${(3.7 / 0.25).toFixed(1)}`,
);

assert.equal(sum(best, interest), 156);
assert.equal(sum(plans["worst code first"], interest), 16);
assert.equal(sum(plans["most changed first"], interest), 126);
