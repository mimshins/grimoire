/**
 * Input cost of an agent run, for the agent-loop entry. Call t sends a fixed
 * prefix plus what the t-1 earlier turns added. Costs are in units of one
 * ordinary input token. Run: node scripts/experiments/agent-loop.ts
 */
import assert from "node:assert/strict";

const PREFIX = 8000; // system prompt, tool definitions, task
const PER_TURN = 2000; // model output plus tool results added by one turn
const OUTPUT = 500; // the model's share of PER_TURN
const WRITE = 1.25; // cache write, times the input price
const READ = 0.1; // cache read, times the input price
// Claude Haiku 4.5, dollars per million tokens, December 2026.
const INPUT_PRICE = 1;
const OUTPUT_PRICE = 5;

function run(turns: number) {
  let plain = 0;
  let cached = 0;
  let stored = 0;
  for (let t = 1; t <= turns; t++) {
    const context = PREFIX + (t - 1) * PER_TURN;
    plain += context;
    cached += READ * stored + WRITE * (context - stored);
    stored = context;
  }
  const n = turns;
  assert.equal(plain, n * PREFIX + (PER_TURN * n * (n - 1)) / 2);
  const closed =
    WRITE * (PREFIX + (n - 1) * PER_TURN) +
    READ * ((n - 1) * PREFIX + (PER_TURN * (n - 1) * (n - 2)) / 2);
  assert.ok(Math.abs(cached - closed) < 1e-6);
  const dollars = (units: number) =>
    (units * INPUT_PRICE + n * OUTPUT * OUTPUT_PRICE) / 1e6;
  return {
    turns,
    plain,
    cached: Math.round(cached),
    plainUsd: dollars(plain).toFixed(3),
    cachedUsd: dollars(cached).toFixed(3),
  };
}

console.table([10, 20, 25, 30, 40].map(run));

const last = PREFIX + 24 * PER_TURN;
console.log("call 25 context", last);
console.log(
  "call 25 cached units",
  READ * (last - PER_TURN) + WRITE * PER_TURN,
);
console.log("call 25 after expiry units", WRITE * last);
