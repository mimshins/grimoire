/**
 * Arithmetic behind content/ai-engineering/building-with-models/llm-inference.md.
 * Run: node scripts/experiments/llm-inference.ts
 */
import assert from "node:assert/strict";

// Published Qwen3-8B config and model card.
const parameters = 8_190_735_360;
const layers = 36;
const kvHeads = 8;
const headDim = 128;
const bytes = 2; // bfloat16

const perToken = 2 * layers * kvHeads * headDim * bytes;
const gb = (n: number) => n / 1e9;
const weights = parameters * bytes;
console.log("KV bytes per token", perToken, "KiB", perToken / 1024);
console.log(
  "weights GB at 16, 8, 4 bits",
  [1, 0.5, 0.25].map(f => +gb(weights * f).toFixed(1)),
);
for (const tokens of [2_400, 32_000])
  console.log(`KV GB for ${tokens} tokens`, +gb(tokens * perToken).toFixed(2));

// Bandwidth-only upper bound on decode. 864 GB/s is a given of the exercise.
const bandwidth = 864e9;
for (const [batch, context] of [
  [1, 2_200],
  [50, 2_200],
]) {
  const seconds = (weights + batch * context * perToken) / bandwidth;
  console.log(
    `batch ${batch}: ${(seconds * 1000).toFixed(0)} ms a step, ${(batch / seconds).toFixed(0)} tokens/s`,
  );
}

// Sizing. Givens of the exercise.
const gpuMemory = 48e9;
const reserved = 0.1 * gpuMemory;
const full = 2_400 * perToken;
for (const factor of [1, 0.25])
  console.log(
    `full-length requests that fit, weights x${factor}:`,
    Math.floor((gpuMemory - reserved - weights * factor) / full),
  );
console.log(
  "32k requests that fit:",
  Math.floor((gpuMemory - reserved - weights) / (32_000 * perToken)),
);

const peak = 10; // requests a second
const perGpu = 3; // requests a second, from a load test
const output = 400;
const seconds = 0.5 + (output - 1) * 0.04; // the first token ends the 0.5 s
console.log("requests in flight per GPU", perGpu * seconds);
const gpus = Math.ceil(peak / perGpu) + 1;
const hourly = 2; // dollars per GPU hour
const perMillion = (load: number) =>
  (gpus * hourly) / ((peak * load * output * 3600) / 1e6);
console.log("GPUs", gpus);
for (const load of [1, 0.5, 0.3, 0.1])
  console.log(
    `average load ${load * 100}% of peak: $${perMillion(load).toFixed(2)} per million output tokens`,
  );

// Speculative decoding, Leviathan et al.: tokens per target pass over relative cost.
const speedup = (accept: number, draft: number, cost: number) =>
  (1 - accept ** (draft + 1)) / (1 - accept) / (draft * cost + 1);
for (const [accept, draft, cost] of [
  [0.8, 4, 0.05],
  [0.5, 4, 0.05],
  [0.2, 4, 0.05],
  [0.2, 4, 0.2],
])
  console.log(
    `acceptance ${accept}, ${draft} guesses, draft cost ${cost}: ${speedup(accept, draft, cost).toFixed(2)}x`,
  );

// The batching figure's default: 8 requests, 4 slots.
const lengths = [12, 3, 5, 2, 4, 6, 2, 3];
const first = Math.max(...lengths.slice(0, 4));
const staticEnd = first + Math.max(...lengths.slice(4));
const free = [0, 0, 0, 0];
const ends = lengths.map(n => {
  const slot = free.indexOf(Math.min(...free));
  return (free[slot] += n);
});
const work = lengths.reduce((a, b) => a + b, 0);
const staticMean = (4 * first + 4 * staticEnd) / 8;
const mean = ends.reduce((a, b) => a + b, 0) / 8;
console.log("static", {
  steps: staticEnd,
  idle: 4 * staticEnd - work,
  mean: staticMean,
});
console.log("continuous", {
  steps: Math.max(...ends),
  idle: 4 * Math.max(...ends) - work,
  mean,
});

assert.equal(perToken, 147_456);
assert.deepEqual([staticEnd, Math.max(...ends)], [18, 12]);
assert.equal(speedup(0, 4, 0), 1);
