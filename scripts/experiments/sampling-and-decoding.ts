/**
 * Numbers for content/ai-engineering/model-foundations/sampling-and-decoding.md.
 * A toy six-token distribution (a given, not a model's output), reshaped by
 * temperature, top-k, top-p, and min-p. Deterministic, no dependencies:
 *   node scripts/experiments/sampling-and-decoding.ts
 */
const TOKENS = ["sunny", "cloudy", "rainy", "warm", "cold", "purple"];
const LOGITS = [4, 3, 2.5, 2, 1, -1];

const normalize = (w: number[]) => {
  const total = w.reduce((a, b) => a + b, 0);
  return w.map(x => x / total);
};
const softmax = (logits: number[], t: number) =>
  normalize(logits.map(z => Math.exp(z / t)));

// Each filter takes probabilities sorted from high to low and renormalizes.
const topK = (p: number[], k: number) =>
  normalize(p.map((x, i) => (i < k ? x : 0)));
const topP = (p: number[], limit: number) => {
  let before = 0;
  return normalize(
    p.map(x => {
      const kept = before < limit;
      before += x;
      return kept ? x : 0;
    }),
  );
};
const minP = (p: number[], ratio: number) =>
  normalize(p.map(x => (x >= ratio * p[0] ? x : 0)));

const show = (name: string, p: number[]) =>
  console.log(
    name.padEnd(22),
    p.map((x, i) => `${TOKENS[i]} ${(x * 100).toFixed(1)}`).join("  "),
  );

for (const t of [0.5, 1, 2]) show(`T=${t}`, softmax(LOGITS, t));
const base = softmax(LOGITS, 1);
show("T=1 top-k=3", topK(base, 3));
show("T=1 top-p=0.9", topP(base, 0.9));
show("T=1 min-p=0.2", minP(base, 0.2));
show("T=0.5 top-p=0.9", topP(softmax(LOGITS, 0.5), 0.9));
show("T=2 top-p=0.9", topP(softmax(LOGITS, 2), 0.9));
show("T=2 min-p=0.2", minP(softmax(LOGITS, 2), 0.2));
console.log("logprobs at T=1", base.map(x => Math.log(x).toFixed(2)).join(" "));

console.log("\nfive independent draws");
for (const t of [0.5, 1, 2]) {
  const p = softmax(LOGITS, t);
  const distinct = p.reduce((a, x) => a + 1 - (1 - x) ** 5, 0);
  const same = p.reduce((a, x) => a + x ** 5, 0);
  console.log(
    `T=${t}: expected distinct ${distinct.toFixed(2)}, all five equal ${(same * 100).toFixed(1)}%`,
  );
}
const purple2 = softmax(LOGITS, 2)[5];
console.log(
  `purple at least once in 100 tokens at T=2: ${((1 - (1 - purple2) ** 100) * 100).toFixed(0)}%`,
);

console.log("\nfloating point:", 0.1 + 0.2 + 0.3, "vs", 0.1 + (0.2 + 0.3));
