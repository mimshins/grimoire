// Does an AI draft save time? The model behind the figure and the worked example
// in content/ai-engineering/building-with-models/ai-interfaces.md.
// Givens: a person checks each draft, redoes by hand the errors they notice, and
// every unnoticed error costs some minutes later.
import assert from "node:assert/strict";

type Case = {
  hand: number; // minutes to do the task by hand
  check: number; // minutes to check one draft
  errors: number; // share of drafts that are wrong
  noticed: number; // share of wrong drafts the checker catches
  missCost: number; // minutes lost later per wrong draft that gets through
};

const atDesk = (c: Case) => c.check + c.errors * c.noticed * c.hand;
const later = (c: Case) => c.errors * (1 - c.noticed) * c.missCost;
const total = (c: Case) => atDesk(c) + later(c);
const breakEven = (c: Case) => c.hand - (total(c) - c.check);
const missedPer100 = (c: Case) => 100 * c.errors * (1 - c.noticed);

const base: Case = {
  hand: 6,
  check: 2,
  errors: 0.2,
  noticed: 0.6,
  missCost: 30,
};
const cases: [string, Case][] = [
  ["draft only", base],
  ["sources and differences", { ...base, check: 1.5, noticed: 0.8 }],
  ["skimming", { ...base, check: 0.5, noticed: 0.2 }],
  ["draft only, error costs 600", { ...base, missCost: 600 }],
];

const round = (value: number) => Math.round(value * 100) / 100;
for (const [name, c] of cases) {
  console.log(
    `${name}: desk ${round(atDesk(c))}, later ${round(later(c))}, total ${round(total(c))} (hand ${c.hand}), break-even check ${round(breakEven(c))}, missed per 100 ${round(missedPer100(c))}`,
  );
}

assert.equal(round(total(base)), 5.12);
assert.equal(round(breakEven(base)), 2.88);
assert.equal(round(total(cases[1][1])), 3.66);
assert.equal(round(total(cases[2][1])), 5.54);
assert.equal(round(atDesk(cases[2][1])), 0.74);
assert.equal(round(total({ ...base, missCost: 600 })), 50.72);
assert.equal(round(total({ ...cases[1][1], missCost: 600 })), 26.46);
// At the break-even check time, both ways cost the same.
assert.equal(round(total({ ...base, check: breakEven(base) })), base.hand);
