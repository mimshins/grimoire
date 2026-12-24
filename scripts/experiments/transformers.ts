/**
 * Arithmetic behind content/ai-engineering/model-foundations/transformers.md.
 * Run: node scripts/experiments/transformers.ts
 */
import assert from "node:assert/strict";

type Vec = number[];

const dot = (a: Vec, b: Vec) => a.reduce((sum, x, i) => sum + x * b[i]!, 0);

function softmax(scores: Vec) {
  const exps = scores.map(Math.exp);
  const total = exps.reduce((a, b) => a + b, 0);
  return exps.map(e => e / total);
}

// Tiny attention: the query of "it" over "cat", "sat", "it".
const query = [2, 0];
const keys = [
  [2, 0],
  [0, 2],
  [1, 1],
];
const values = [
  [10, 0],
  [0, 10],
  [2, 2],
];
const dots = keys.map(k => dot(query, k));
const scaled = dots.map(d => d / Math.sqrt(query.length));
const weights = softmax(scaled);
const output = [0, 1].map(d =>
  values.reduce((sum, v, i) => sum + weights[i]! * v[d]!, 0),
);
console.log("dot products", dots);
console.log(
  "scaled",
  scaled.map(x => x.toFixed(2)),
);
console.log(
  "weights",
  weights.map(x => x.toFixed(3)),
);
console.log(
  "output",
  output.map(x => x.toFixed(2)),
);

// Rotary idea on one pair of numbers: turning both vectors by their position
// leaves a dot product that depends only on the distance between them.
const turn = ([x, y]: Vec, position: number) => {
  const a = (position * Math.PI) / 6; // 30 degrees per position
  return [
    x! * Math.cos(a) - y! * Math.sin(a),
    x! * Math.sin(a) + y! * Math.cos(a),
  ];
};
const at = (m: number, n: number) => dot(turn([1, 0], m), turn([1, 0], n));
console.log("rotary, positions 5 and 3", at(5, 3).toFixed(3));
console.log("rotary, positions 105 and 103", at(105, 103).toFixed(3));
console.log("rotary, positions 9 and 3", at(9, 3).toFixed(3));
assert.ok(Math.abs(at(5, 3) - at(105, 103)) < 1e-9);

// Parameters per layer at the original paper's sizes (d=512, hidden=2048),
// without biases: two feed-forward tables against four attention tables.
console.log("feed-forward / attention", (2 * 512 * 2048) / (4 * 512 * 512));

// Causal attention scores per head per layer: n(n+1)/2.
const pairs = (n: number) => (n * (n + 1)) / 2;
assert.equal(pairs(3), 6);
for (const n of [4_000, 8_000, 16_000, 32_000]) {
  console.log(`n=${n}: ${(pairs(n) / 1e6).toFixed(1)} million scores`);
}
console.log("32k / 4k", (pairs(32_000) / pairs(4_000)).toFixed(1));

// Mixtral 8x7B shape (Mixtral paper, Table 1), with 16-bit numbers as a given.
const layers = 32;
const headDim = 128;
const queryHeads = 32;
const kvHeads = 8;
const bytes = 2;
const perToken = (heads: number) => layers * heads * headDim * 2 * bytes;
console.log(
  "scores, whole model, 32k prompt, billions",
  ((pairs(32_000) * queryHeads * layers) / 1e9).toFixed(0),
);
for (const [name, heads] of [
  ["8 key-value heads", kvHeads],
  ["32 key-value heads", queryHeads],
] as const) {
  console.log(
    `${name}: ${perToken(heads) / 1024} KiB per token,`,
    `${((perToken(heads) * 32_000) / 1e9).toFixed(1)} GB for 32k tokens`,
  );
}
console.log("weights held, GB", (47e9 * bytes) / 1e9);
console.log("weights used per token, GB", (13e9 * bytes) / 1e9);
