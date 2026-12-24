// Arithmetic behind content/ai-engineering/building-with-models/model-selection-and-routing.md.
// Run: node scripts/experiments/model-selection-and-routing.ts
// Every input is a given of the worked example, in made-up cost units.
import assert from "node:assert/strict";

const SMALL = 1; // cost of one small-model call
const LARGE = 10; // cost of one large-model call
const CHECK = 0.5; // cost of one check

type Cascade = {
  small: number; // share of tasks the small model gets right
  catches: number; // share of bad answers the check rejects
  rejects: number; // share of good answers the check rejects by mistake
  large: number; // share of the tasks reaching the large model that it gets right
};

function cascade({ small, catches, rejects, large }: Cascade) {
  const escalated = small * rejects + (1 - small) * catches;
  const correct = small * (1 - rejects) + escalated * large;
  return {
    escalated,
    cost: SMALL + CHECK + escalated * LARGE,
    correct,
  };
}

const designs = {
  "large only": { escalated: 1, cost: LARGE, correct: 0.9 },
  "good check": cascade({
    small: 0.7,
    catches: 0.8,
    rejects: 0.1,
    large: 0.9,
  }),
  "weak check": cascade({
    small: 0.7,
    catches: 0.4,
    rejects: 0.1,
    large: 0.9,
  }),
  "good check, hard escalations": cascade({
    small: 0.7,
    catches: 0.8,
    rejects: 0.1,
    large: 0.7,
  }),
};

const total = (name: keyof typeof designs, failure: number) =>
  designs[name].cost + (1 - designs[name].correct) * failure;

for (const [name, d] of Object.entries(designs)) {
  console.log(
    `${name}: escalated ${(d.escalated * 100).toFixed(1)}%, correct ${(d.correct * 100).toFixed(1)}%, ` +
      `cost ${d.cost.toFixed(2)}, per success ${(d.cost / d.correct).toFixed(2)}`,
  );
}

for (const failure of [0, 25, 50, 75, 100]) {
  console.log(
    `failure cost ${failure}:`,
    (Object.keys(designs) as (keyof typeof designs)[])
      .map(name => `${name} ${total(name, failure).toFixed(2)}`)
      .join(" | "),
  );
}

// Failure cost at which a less accurate cascade stops beating the large model alone.
for (const name of ["weak check", "good check, hard escalations"] as const) {
  const d = designs[name];
  console.log(
    `${name} break-even failure cost:`,
    ((LARGE - d.cost) / (0.9 - d.correct)).toFixed(1),
  );
}
console.log(
  "cheaper than large while escalated share is below",
  1 - (SMALL + CHECK) / LARGE,
);

// Latency: small 1 s, check 0.3 s, large 4 s.
console.log(
  "mean latency",
  (1.3 + designs["good check"].escalated * 4).toFixed(2),
  "s, escalated request",
  (1.3 + 4).toFixed(1),
  "s",
);

// Self-hosting: a server at 4 units an hour that writes 1,000 tokens a second.
const perHour = (1000 * 3600) / 1e6; // million tokens at full load
for (const load of [1, 0.5, 0.1]) {
  console.log(
    `load ${load * 100}%: ${(4 / (perHour * load)).toFixed(2)} units per million tokens`,
  );
}
console.log(
  "break-even load against an API at 3 units per million:",
  `${((4 / (perHour * 3)) * 100).toFixed(0)}%`,
);

assert.equal(designs["good check"].cost.toFixed(2), "4.60");
assert.equal(designs["good check"].correct.toFixed(3), "0.909");
assert(total("weak check", 50) < total("large only", 50));
assert(total("good check, hard escalations", 50) < total("large only", 50));
assert(total("weak check", 100) > total("large only", 100));
