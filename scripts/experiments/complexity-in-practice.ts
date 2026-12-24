/**
 * Numbers for the "Complexity in Practice" entry. Counts steps and copies only,
 * never time, so every run prints the same output.
 * Run: node scripts/experiments/complexity-in-practice.ts
 */
import { strict as assert } from "node:assert";

const format = (value: number) => Math.round(value).toLocaleString("en-US");

console.log("Steps by input size");
for (const n of [10, 1_000, 1_000_000]) {
  console.log(
    `n=${format(n)}  log2=${Math.log2(n).toFixed(1)}  nlog2=${format(n * Math.log2(n))}  n^2=${format(n * n)}`,
  );
}
console.log(
  `2^n at n=30: ${format(2 ** 30)}, at n=60: ${(2 ** 60).toExponential(2)}`,
);

/** Old elements copied while appending n items, if every growth moves the array. */
function copies(n: number, grow: (size: number) => number) {
  let capacity = 0;
  let copied = 0;
  for (let size = 1; size <= n; size++) {
    if (size <= capacity) continue;
    copied += size - 1;
    capacity = grow(size);
  }
  return copied;
}

const APPENDS = 1_000_000;
const policies = {
  double: (size: number) => 2 * (size - 1) || 1,
  // CPython 3.15 list_resize, Objects/listobject.c
  "CPython (about 1/8 extra)": (size: number) =>
    size + Math.floor(size / 8) + 6 - ((size + Math.floor(size / 8) + 6) % 4),
  "add 1,000 slots": (size: number) => size + 999,
};
console.log(`\nCopies made by ${format(APPENDS)} appends`);
for (const [name, grow] of Object.entries(policies)) {
  const total = copies(APPENDS, grow);
  console.log(
    `${name}: ${format(total)} (${(total / APPENDS).toFixed(2)} per append)`,
  );
}
assert.ok(copies(APPENDS, policies.double) < 2 * APPENDS);

/** Comparisons to drop duplicates from n distinct ids by scanning a list. */
const scan = (n: number) => (n * (n - 1)) / 2;
/** Given of the exercise: the set work for one row costs as much as 20 comparisons. */
const set = (n: number) => 20 * n;
const PER_SECOND = 100_000_000; // given of the exercise

console.log("\nWorked example");
for (const n of [1_000, 100_000, 1_000_000]) {
  console.log(
    `n=${format(n)}  scan=${format(scan(n))} (${scan(n) / PER_SECOND} s)  set=${format(set(n))} (${set(n) / PER_SECOND} s)`,
  );
}
let cross = 2;
while (scan(cross) <= set(cross)) cross++;
console.log(`set is cheaper from n=${cross}`);
assert.equal(cross, 42);

console.log(
  `\nTrailing-space scan, 20,000 spaces: ${format((20_000 * 20_001) / 2)} checks`,
);
