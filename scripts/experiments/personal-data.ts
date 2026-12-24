// Numbers for content/system-design/security/personal-data.md.
// Run: node scripts/experiments/personal-data.ts
import { readFileSync } from "node:fs";

const figure = readFileSync(
  new URL("../../site/assets/figures/unique-rows.ts", import.meta.url),
  "utf8",
);
const rows = [...figure.matchAll(/"(\d{5}) (\S+) ([FM]) (\w+)",/g)].map(
  ([, zip, born, sex, reason]) => ({ zip, born, sex, reason }),
);

type Row = (typeof rows)[number];
function measure(label: string, key: (row: Row) => string) {
  const groups = [...Map.groupBy(rows, key).values()];
  const alone = groups.filter(group => group.length === 1).length;
  const smallest = Math.min(...groups.map(group => group.length));
  const exposed = groups
    .filter(
      group =>
        group.length > 1 && group.every(row => row.reason === group[0].reason),
    )
    .reduce((sum, group) => sum + group.length, 0);
  console.log(
    `${label}: ${alone} of ${rows.length} unique, k=${smallest}, ${exposed} exposed by one shared reason`,
  );
}

measure("ZIP, full date, sex", r => `${r.zip} ${r.born} ${r.sex}`);
measure("ZIP, year, sex", r => `${r.zip} ${r.born.slice(0, 4)} ${r.sex}`);
measure(
  "3 digits, decade, sex",
  r => `${r.zip.slice(0, 3)} ${r.born.slice(0, 3)} ${r.sex}`,
);
measure("3 digits, decade", r => `${r.zip.slice(0, 3)} ${r.born.slice(0, 3)}`);

// Laplace mechanism for a count: one person changes it by at most 1.
console.log("\nepsilon  scale  std dev  P(|noise| <= 5)");
for (const epsilon of [1, 0.5, 0.1]) {
  const scale = 1 / epsilon;
  console.log(
    `${epsilon}  ${scale}  ${(Math.SQRT2 * scale).toFixed(2)}  ${((1 - Math.exp(-5 / scale)) * 100).toFixed(1)}%`,
  );
}
for (const count of [4000, 40]) {
  console.log(
    `std dev at epsilon 0.5 as a share of ${count}: ${(((Math.SQRT2 * 2) / count) * 100).toFixed(2)}%`,
  );
}

// Worked example: one year of weekly releases about the same people.
for (const [label, epsilon] of [
  ["0.5 each week", 0.5],
  ["budget 1 for the year", 1 / 52],
  ["budget 1, quarterly", 0.25],
] as const) {
  const releases = label.endsWith("quarterly") ? 4 : 52;
  console.log(
    `${label}: total epsilon ${(releases * epsilon).toFixed(0)}, std dev per count ${(Math.SQRT2 / epsilon).toFixed(1)}`,
  );
}
