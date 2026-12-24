// What an instruction file costs in input tokens over one session.
// Givens of the exercise, not measurements. Run: node scripts/experiments/repository-instructions.ts
import { strict as assert } from "node:assert";

const CALLS = 40; // model calls in one session
const TOKENS_PER_LINE = 12;
const WRITE = 1.25; // first call writes the cache, x normal input price
const READ = 0.1; // later calls read it
const PROMPT = 30_000; // prompt size of one extra call

const uncached = (tokens: number) => tokens * CALLS;
const cached = (tokens: number) =>
  Math.round(tokens * (WRITE + (CALLS - 1) * READ) * 10) / 10;

for (const [name, lines] of [
  ["one line", 1],
  ["generated file", 150],
  ["trimmed file", 30],
] as const) {
  const tokens = lines * TOKENS_PER_LINE;
  console.log(name, {
    lines,
    tokens,
    uncached: uncached(tokens),
    cached: cached(tokens),
  });
}

const avoided = PROMPT * READ;
const breakEven = avoided / cached(TOKENS_PER_LINE);
console.log(
  "one avoided call",
  avoided,
  "sessions per line",
  breakEven.toFixed(1),
);

assert.equal(cached(12), 61.8);
assert.equal(cached(1800), 9270);
assert.equal(cached(360), 1854);
