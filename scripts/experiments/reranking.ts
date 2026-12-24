// Arithmetic behind content/ai-engineering/retrieval/reranking.md.
// Run: node scripts/experiments/reranking.ts

// Cross-encoder over a whole collection, from ColBERT (2020), Table 1:
// BERT-base takes 10,700 ms to re-rank 1,000 passages on one Tesla V100.
const msPerPair = 10_700 / 1000;
const collection = 8_800_000;
const hours = (msPerPair * collection) / 1000 / 3600;
console.log(
  `per pair ${msPerPair} ms, whole collection ${hours.toFixed(1)} h per query`,
);

// Ranking measures on one list of five. Grades 0-3, in ranked order.
const before = [0, 1, 0, 3, 2];
const after = [3, 1, 0, 2, 0];
const rr = (grades: number[]) => {
  const first = grades.findIndex(grade => grade > 0);
  return first < 0 ? 0 : 1 / (first + 1);
};
const dcg = (grades: number[]) =>
  grades.reduce((sum, grade, i) => sum + grade / Math.log2(i + 2), 0);
const ideal = dcg(before.toSorted((a, b) => b - a));
for (const [name, list] of Object.entries({ before, after })) {
  console.log(
    `${name}: RR ${rr(list)}, DCG ${dcg(list).toFixed(2)}, nDCG ${(dcg(list) / ideal).toFixed(2)}`,
  );
}
console.log(`ideal DCG ${ideal.toFixed(2)}`);

// Model calls to rank 100 candidates with a language model.
const n = 100;
const window = 20;
const step = 10;
console.log(
  `pointwise ${n}, listwise windows ${(n - window) / step + 1}, all pairs ${n * (n - 1)}`,
);

// Worked example. Token price: Voyage AI rerank-3, December 2026.
const dollarsPerMillion = 0.05;
const queryTokens = 20;
const chunkTokens = 400;
const queriesPerDay = 100_000;
for (const candidates of [20, 50, 200]) {
  const tokens = candidates * (queryTokens + chunkTokens);
  const perQuery = (tokens * dollarsPerMillion) / 1_000_000;
  console.log(
    `N=${candidates}: ${tokens} tokens, $${perQuery.toFixed(5)} per query, $${Math.round(perQuery * queriesPerDay)} per day`,
  );
}
