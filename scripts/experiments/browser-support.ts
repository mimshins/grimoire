// Numbers for the Browser Support entry: what each position of the support line
// covers and what it costs. All inputs are givens of the exercise, not measurements.
// Run: node scripts/experiments/browser-support.ts
import assert from "node:assert/strict";

// [release year of the visitor's browser, share of visits in %]
const traffic = [
  [2026, 82],
  [2025, 9],
  [2024, 4],
  [2023, 2.2],
  [2022, 1.3],
  [2021, 0.8],
  [2020, 0.7],
] as const;

// Extra KB every visitor downloads to make up for features of that year.
const extraKb: Record<number, number> = {
  2021: 18,
  2022: 14,
  2023: 9,
  2024: 7,
  2025: 5,
  2026: 4,
};

const supported = (line: number) =>
  Math.round(
    traffic.reduce(
      (sum, [year, share]) => sum + (year >= line ? share : 0),
      0,
    ) * 10,
  ) / 10;

const cost = (line: number) =>
  traffic.reduce(
    (sum, [year]) => sum + (year > line ? (extraKb[year] ?? 0) : 0),
    0,
  );

assert.equal(supported(2020), 100);
assert.equal(cost(2026), 0);

for (const [line] of traffic) {
  console.log(
    `line ${line}: ${supported(line)}% supported, ${cost(line)} KB extra`,
  );
}

const budgetKb = 20;
const oldest = Math.min(
  ...traffic.map(([year]) => year).filter(year => cost(year) <= budgetKb),
);
const visits = 100_000;
console.log(
  `deepest line within ${budgetKb} KB: ${oldest}, leaves out ${Math.round(((100 - supported(oldest)) / 100) * visits)} of ${visits} visits`,
);
console.log(
  `2023 to 2021: +${(supported(2021) - supported(2023)).toFixed(1)} points, +${cost(2021) - cost(2023)} KB`,
);
