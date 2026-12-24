/**
 * Input tokens billed over a chat that resends its history on every request.
 * The sizes are givens of the worked example, not measurements.
 * Run: node scripts/experiments/context-windows.ts
 */
import assert from "node:assert/strict";

const FIXED = 8_000; // system prompt and tool definitions
const QUESTION = 200;
const PASSAGES = 2_000;
const ANSWER = 800;
const WINDOW = 128_000;
const TURNS = 30;

/** Input tokens of request `k` when each finished turn leaves `kept` tokens behind. */
const input = (k: number, kept: number) =>
  FIXED + QUESTION + PASSAGES + (k - 1) * kept;

const billed = (turns: number, kept: number) =>
  Array.from({ length: turns }, (_, i) => input(i + 1, kept)).reduce(
    (sum, tokens) => sum + tokens,
    0,
  );

const lastFit = (kept: number) => {
  let k = 1;
  while (input(k + 1, kept) + ANSWER <= WINDOW) k++;
  return k;
};

const designs = {
  "keep passages": QUESTION + PASSAGES + ANSWER,
  "drop old passages": QUESTION + ANSWER,
};

for (const [name, kept] of Object.entries(designs)) {
  const total = billed(TURNS, kept);
  const formula = TURNS * input(1, kept) + (kept * TURNS * (TURNS - 1)) / 2;
  assert.equal(total, formula);
  console.log(name);
  console.log(`  last turn that fits in ${WINDOW}: ${lastFit(kept)}`);
  console.log(`  input of request ${TURNS}: ${input(TURNS, kept)}`);
  console.log(`  billed over ${TURNS} turns: ${total}`);
  console.log(`  billed over ${2 * TURNS} turns: ${billed(2 * TURNS, kept)}`);
  console.log(
    `  cumulative at 5,10,..,${TURNS}: ${[5, 10, 15, 20, 25, 30]
      .map(n => billed(n, kept))
      .join(", ")}`,
  );
}

// 800 KB per token: the OPT-13B figure from the PagedAttention paper.
const perToken = 2 * 5120 * 40 * 2;
console.log(`KV cache per token: ${perToken} bytes`);
console.log(`KV cache for 1,000,000 tokens: ${(perToken * 1e6) / 1e9} GB`);
