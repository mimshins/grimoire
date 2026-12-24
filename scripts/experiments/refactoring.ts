// The order-total example of content/software-engineering/code-design/refactoring.md.
// Compares the original function with the "tidied" one on every subtotal up to
// 20,000 cents, for guests and members. Run: node scripts/experiments/refactoring.ts
import assert from "node:assert/strict";

const discount = (cents: number, member: boolean) =>
  member ? Math.round(cents / 10) : 0;
const shipping = (cents: number) => (cents < 5000 ? 500 : 0);

/** Ships free when the amount after the discount reaches 5,000 cents. */
const original = (cents: number, member: boolean) => {
  const due = cents - discount(cents, member);
  return due + shipping(due);
};
/** The slip: shipping now reads the amount before the discount. */
const tidied = (cents: number, member: boolean) =>
  cents - discount(cents, member) + shipping(cents);

const differ: { cents: number; member: boolean }[] = [];
const inputs = [false, true].flatMap(member =>
  Array.from({ length: 20_000 }, (_, i) => ({ cents: i + 1, member })),
);
for (const input of inputs) {
  if (
    original(input.cents, input.member) !== tidied(input.cents, input.member)
  ) {
    differ.push(input);
  }
}

for (const [cents, member, due] of [
  [2000, false, 2500],
  [8000, false, 8000],
  [8000, true, 7200],
  [5400, true, 5360],
] as const) {
  assert.equal(original(cents, member), due);
}
assert.equal(tidied(5400, true), 4860);
assert.ok(differ.every(input => input.member));

console.log(`inputs: ${inputs.length}`);
console.log(`inputs where the result changed: ${differ.length}`);
console.log(`subtotals: ${differ[0].cents} to ${differ.at(-1)!.cents} cents`);
console.log(`share: ${((differ.length / inputs.length) * 100).toFixed(1)}%`);
