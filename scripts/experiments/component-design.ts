// How many states can a button's boolean props spell, and how many mean something?
// Run: node scripts/experiments/component-design.ts
import assert from "node:assert/strict";

const flags = ["primary", "danger", "ghost", "small", "large", "loading"];

const combos = Array.from({ length: 2 ** flags.length }, (_, mask) =>
  Object.fromEntries(flags.map((flag, i) => [flag, Boolean(mask & (1 << i))])),
);

// A button has one look and one size. Loading goes with any of them.
const atMostOne = (combo: Record<string, boolean>, group: string[]) =>
  group.filter(flag => combo[flag]).length <= 1;
const meaningful = combos.filter(
  combo =>
    atMostOne(combo, ["primary", "danger", "ghost"]) &&
    atMostOne(combo, ["small", "large"]),
);

const variants = ["default", "primary", "danger", "ghost"];
const sizes = ["small", "medium", "large"];
const named = variants.length * sizes.length * 2;
assert.equal(meaningful.length, named);

console.log(`booleans: ${flags.length}, combinations: ${combos.length}`);
console.log(`meaningful: ${meaningful.length}`);
console.log(`contradictions: ${combos.length - meaningful.length}`);
console.log(`with one more boolean: ${combos.length * 2}`);
