/**
 * Arithmetic behind content/ai-engineering/agents/agents-and-workflows.md.
 * A step is right with probability `p`. A check flags a share `c` of wrong
 * results and a share `f` of right ones; a flagged step is redone once and the
 * redo is accepted. Steps are independent and one wrong step fails the task.
 */
import assert from "node:assert/strict";

const checked = (p: number, c: number, f: number) =>
  p * (1 - f) + (p * f + (1 - p) * c) * p;

assert.equal(checked(0.5, 1, 0), 0.75); // Rescue half of the wrong attempts.
assert.equal(checked(0.5, 0, 1), 0.25); // Spoil half of the right attempts.

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

console.log("No check: task success by steps");
for (const p of [0.99, 0.95, 0.9])
  console.log(p, [1, 5, 10, 20, 50].map(n => `${n}:${pct(p ** n)}`).join(" "));

console.log("\np=0.95, 20 steps");
for (const [c, f] of [
  [0, 0],
  [0.8, 0],
  [0.8, 0.1],
  [0.05, 0.1],
]) {
  const q = checked(0.95, c, f);
  console.log(`c=${c} f=${f} step=${pct(q)} task=${pct(q ** 20)}`);
}

console.log(
  "\nMajority of 3 independent voters at 0.9:",
  pct(0.9 ** 3 + 3 * 0.9 ** 2 * 0.1),
);

console.log("\nWorked example, p=0.95 per step");
const q = checked(0.95, 0.8, 0);
console.log("checked step:", pct(q));
console.log("5 steps, no checks:", pct(0.95 ** 5));
console.log("5 steps, 3 checked:", pct(q ** 3 * 0.95 ** 2));
console.log("12 agent steps, no checks:", pct(0.95 ** 12));
console.log(
  "extra model calls per 1000 tasks:",
  Math.round(1000 * 3 * 0.05 * 0.8),
);
