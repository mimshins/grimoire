/**
 * Numbers for content/frontend-engineering/web-performance/bundling-and-code-splitting.md.
 * Run: node scripts/experiments/bundling-and-code-splitting.ts
 *
 * 1. Compressed size of the same toy modules shipped as few or many files.
 * 2. The worked example's bytes after each step. All sizes are givens.
 */
import { brotliCompressSync } from "node:zlib";

let seed = 7;
const pick = (n: number) => {
  seed = (Math.imul(seed, 48271) >>> 0) % 2147483647;
  return seed % n;
};

const WORDS = [
  "user",
  "order",
  "price",
  "total",
  "item",
  "cart",
  "date",
  "name",
];
const word = () => WORDS[pick(WORDS.length)];
const modules = Array.from({ length: 200 }, (_, i) =>
  Array.from(
    { length: 6 },
    (_line, j) =>
      `export function ${word()}${i}_${j}(${word()}){if(!${word()}){return null}` +
      `return ${word()}.map((x)=>x.${word()}*${pick(1000)}).filter(Boolean)}`,
  ).join("\n"),
);

console.log("files  compressed bytes (toy code, Brotli, each file alone)");
for (const files of [1, 5, 20, 50, 200]) {
  const per = modules.length / files;
  let bytes = 0;
  for (let i = 0; i < files; i++) {
    const body = modules.slice(i * per, (i + 1) * per).join("\n");
    bytes += brotliCompressSync(body).length;
  }
  console.log(String(files).padStart(5), String(bytes).padStart(8));
}

// Worked example: compressed KB per module, all givens.
const kb = {
  framework: 45,
  shell: 25,
  dashboard: 30,
  reports: 35,
  charts: 110,
  editor: 130,
  iconsAll: 60,
  iconsUsed: 4,
  dates: 20,
  datesOld: 18,
};
const sum = (...names: (keyof typeof kb)[]) =>
  names.reduce((total, name) => total + kb[name], 0);

const all = sum(
  "framework",
  "shell",
  "dashboard",
  "reports",
  "charts",
  "editor",
  "iconsAll",
  "dates",
  "datesOld",
);
const base = sum("framework", "shell", "dashboard", "dates");
const steps: [string, number, number][] = [
  ["one bundle", all, all],
  [
    "split by route",
    base + kb.iconsAll,
    base + kb.iconsAll + sum("reports", "charts", "editor", "datesOld"),
  ],
  [
    "editor on demand",
    base + kb.iconsAll,
    base + kb.iconsAll + sum("reports", "charts", "datesOld"),
  ],
  [
    "direct icon imports",
    base + kb.iconsUsed,
    base + kb.iconsUsed + sum("reports", "charts", "datesOld"),
  ],
  [
    "one date library",
    base + kb.iconsUsed,
    base + kb.iconsUsed + sum("reports", "charts"),
  ],
];

// Transfer time alone on a given 1.6 Mbit/s link: KB * 8 / 1600 kbit/s.
console.log("\nstep                  dashboard KB  reports KB  dashboard s");
for (const [name, dashboard, reports] of steps) {
  console.log(
    name.padEnd(22),
    String(dashboard).padStart(10),
    String(reports).padStart(11),
    ((dashboard * 8) / 1600).toFixed(2).padStart(12),
  );
}
