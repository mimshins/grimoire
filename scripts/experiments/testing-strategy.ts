// Every suite of the "test-mix" figure: 3 levels x (none, few, many).
// The bugs, counts, times and false-failure rates are givens of the exercise.
// Run: node scripts/experiments/testing-strategy.ts
const LEVELS = [
  { name: "unit", tests: [0, 40, 400], seconds: 0.01, flake: 0.00001 },
  { name: "integration", tests: [0, 10, 80], seconds: 1, flake: 0.0005 },
  { name: "end-to-end", tests: [0, 5, 40], seconds: 30, flake: 0.005 },
];
const AMOUNTS = ["none", "few", "many"];
// Smallest amount (1 few, 2 many) at which each level sees the bug, 0 if never.
const BUGS: [string, number[]][] = [
  ["quantity ignored", [1, 1, 1]],
  ["free shipping uses > for >=", [2, 0, 0]],
  ["discount applied twice", [2, 0, 0]],
  ["query reads wrong column", [0, 1, 1]],
  ["failed payment keeps order", [0, 2, 0]],
  ["double click, two orders", [0, 2, 0]],
  ["pay button sends nothing", [0, 0, 1]],
  ["page reads wrong field", [0, 0, 1]],
  ["gift card refund screen", [0, 0, 2]],
  ["shipping rule misunderstood", [0, 0, 0]],
];

for (const u of [0, 1, 2]) {
  for (const i of [0, 1, 2]) {
    for (const e of [0, 1, 2]) {
      const mix = [u, i, e];
      const caught = BUGS.filter(([, need]) =>
        need.some((n, level) => n > 0 && mix[level] >= n),
      ).length;
      const seconds = LEVELS.reduce(
        (sum, l, k) => sum + l.tests[mix[k]] * l.seconds,
        0,
      );
      const green = LEVELS.reduce(
        (p, l, k) => p * (1 - l.flake) ** l.tests[mix[k]],
        1,
      );
      console.log(
        `${mix.map((a, k) => `${LEVELS[k].name}=${AMOUNTS[a]}`).join(" ")}: ` +
          `${caught}/${BUGS.length} bugs, ${Math.round(seconds)} s, ` +
          `false red ${((1 - green) * 100).toFixed(1)}%`,
      );
    }
  }
}
