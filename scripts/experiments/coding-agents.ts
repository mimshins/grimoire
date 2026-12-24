/**
 * Arithmetic behind content/ai-engineering/agentic-coding/coding-agents.md and
 * site/assets/figures/agent-bugfix.ts. All token sizes are givens of the
 * exercise. Run: node scripts/experiments/coding-agents.ts
 */
import assert from "node:assert/strict";

/** Instructions, tool definitions, and the request. */
const START = 4_000;

/** [step, tokens with ranged reads, tokens with whole files, needs a test runner] */
const STEPS: [string, number, number, boolean][] = [
  ["search", 300, 300, false],
  ["read pricing.ts", 900, 6_000, false],
  ["read pricing.test.ts", 700, 4_000, false],
  ["write a failing test", 400, 400, true],
  ["run tests", 600, 600, true],
  ["edit pricing.ts", 300, 300, false],
  ["run tests", 800, 800, true],
  ["read refund.ts", 500, 3_000, true],
  ["edit refund.ts", 300, 300, true],
  ["run tests", 200, 200, true],
  ["report", 200, 200, false],
];

/** One model call per step, and each call resends everything before it. */
function run(whole: boolean, canRun: boolean) {
  let context = START;
  let sent = 0;
  let calls = 0;
  for (const [, ranged, full, needsRun] of STEPS) {
    if (needsRun && !canRun) continue;
    sent += context;
    context += whole ? full : ranged;
    calls++;
  }
  return { calls, context, sent };
}

for (const canRun of [true, false]) {
  for (const whole of [false, true]) {
    console.log({ canRun, whole, ...run(whole, canRun) });
  }
}

assert.equal(run(false, true).context, 9_200);
assert.equal(run(true, true).context, 20_100);
