// Predicted pretraining loss for splits of one compute budget between model size
// and training tokens. The law is the Epoch AI refit of Hoffmann et al.'s third
// method (arXiv 2404.10102, equation 3). Compute is C = 6 * N * D.
// Run: node scripts/experiments/model-training.ts

const loss = (n: number, d: number): number =>
  1.8172 + 482.01 * n ** -0.3478 + 2085.43 * d ** -0.3658;

const budget = 5.8e23;
const at = (n: number) => ({
  n,
  d: budget / (6 * n),
  l: loss(n, budget / (6 * n)),
});
const show = ({ n, d, l }: ReturnType<typeof at>): string =>
  `${(n / 1e9).toFixed(0).padStart(5)}B params ${(d / 1e12).toFixed(2).padStart(6)}T tokens  loss ${l.toFixed(3)}`;

console.log(`budget ${budget} FLOPs`);
for (const n of [10, 20, 40, 70, 140, 280, 500]) console.log(show(at(n * 1e9)));

let best = at(1e9);
for (let n = 1e9; n <= 1e12; n += 1e9) if (at(n).l < best.l) best = at(n);
console.log(`lowest: ${show(best)}`);

// The two splits the entry quotes must rank the way the text says they do.
if (!(at(70e9).l < at(280e9).l)) throw new Error("70B should beat 280B");

for (const b of [1e22, 1e25]) {
  let low = { n: 0, l: Infinity };
  for (let n = 1e9; n <= 1e12; n += 1e9) {
    const l = loss(n, b / (6 * n));
    if (l < low.l) low = { n, l };
  }
  console.log(`budget ${b}: lowest near ${low.n / 1e9}B params`);
}

console.log(
  `Tulu 3 8B GPU-hours: SFT ${32 * 6}, DPO ${8 * 10}, RLVR ${8 * 65}`,
);
console.log(
  `InstructGPT: GPT-3 pretraining / (SFT + PPO) = ${(3640 / (4.9 + 60)).toFixed(0)}`,
);
