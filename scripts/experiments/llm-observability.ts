// Numbers for the LLM Observability entry. Every input is a given of the exercise.

// Price units per million tokens.
const PRICE = { input: 2, cached: 0.2, output: 10 };

// The three model calls of the traced run: [input, cached part of input, output].
const CALLS = [
  [2000, 1500, 120],
  [3500, 2000, 90],
  [11000, 3500, 300],
] as const;

const [input, cached, output] = [0, 1, 2].map(i =>
  CALLS.reduce((sum, call) => sum + call[i]!, 0),
) as [number, number, number];
const runCost =
  ((input - cached) * PRICE.input +
    cached * PRICE.cached +
    output * PRICE.output) /
  1e6;

const RUNS = 20_000;
const LOOP_SHARE = 0.02;
const LOOP_COST = 0.4;
const RESOLVED_SHARE = 0.8;
const day = RUNS * ((1 - LOOP_SHARE) * runCost + LOOP_SHARE * LOOP_COST);

const SAMPLE_SHARE = 0.02;
const BASE_FAIL = 0.05;
const sample = RUNS * SAMPLE_SHARE;
const standardError = Math.sqrt((BASE_FAIL * (1 - BASE_FAIL)) / sample);

console.log({
  input,
  cached,
  output,
  runCost,
  normalDay: RUNS * runCost,
  day,
  meanCost: day / RUNS,
  meanRise: day / RUNS / runCost - 1,
  loopShareOfSpend: (RUNS * LOOP_SHARE * LOOP_COST) / day,
  costPerResolved: day / (RUNS * RESOLVED_SHARE),
  sample,
  standardError,
  alertAbove: BASE_FAIL + 3 * standardError,
});
