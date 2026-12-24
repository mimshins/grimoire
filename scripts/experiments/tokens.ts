/**
 * Byte-pair encoding on the toy corpus of content/ai-engineering/
 * model-foundations/tokens.md: the merges, the symbol count after each one, how
 * new words split, UTF-8 byte lengths, and the worked example's arithmetic.
 *
 * Run: node scripts/experiments/tokens.ts
 */
import assert from "node:assert/strict";

const CORPUS: [word: string, count: number][] = [
  ["sing", 5],
  ["ring", 4],
  ["rings", 2],
  ["king", 3],
  ["kind", 2],
];

type Pair = [string, string];

function merge(symbols: string[], [a, b]: Pair): string[] {
  const out: string[] = [];
  for (let i = 0; i < symbols.length; i++) {
    if (symbols[i] === a && symbols[i + 1] === b) {
      out.push(a + b);
      i++;
    } else out.push(symbols[i]);
  }
  return out;
}

/** Pair counts in first-seen order, so a stable sort breaks ties by it. */
function countPairs(words: string[][]) {
  const counts = new Map<string, { pair: Pair; count: number }>();
  words.forEach((symbols, w) => {
    for (let i = 0; i + 1 < symbols.length; i++) {
      const pair: Pair = [symbols[i], symbols[i + 1]];
      const key = pair.join(" ");
      const entry = counts.get(key) ?? { pair, count: 0 };
      entry.count += CORPUS[w][1];
      counts.set(key, entry);
    }
  });
  return [...counts.values()].toSorted((a, b) => b.count - a.count);
}

const total = (words: string[][]) =>
  words.reduce((sum, symbols, i) => sum + symbols.length * CORPUS[i][1], 0);

let words = CORPUS.map(([word]) => [...word]);
const merges: Pair[] = [];
console.log(`start: ${total(words)} symbols`);
for (let step = 1; step <= 6; step++) {
  const ranked = countPairs(words);
  const { pair, count } = ranked[0];
  merges.push(pair);
  words = words.map(symbols => merge(symbols, pair));
  const next = ranked
    .slice(1, 4)
    .map(entry => `${entry.pair.join("+")}=${entry.count}`);
  console.log(
    `merge ${step}: ${pair.join(" + ")} (${count}) -> ${total(words)} symbols; next ${next.join(" ")}`,
  );
}
console.log(words.map(symbols => symbols.join("|")).join("  "));

const encode = (word: string) => merges.reduce(merge, [...word]);
for (const word of ["sing", "kings", "wing", "bring", "kind", "sink"]) {
  console.log(`encode ${word}: ${encode(word).join(" | ")}`);
}

assert.deepEqual(
  merges.slice(0, 5).map(pair => pair.join("")),
  ["in", "ing", "ring", "sing", "king"],
);
assert.equal(encode("kings").join("|"), "king|s");

console.log("\nUTF-8 bytes per word");
for (const word of ["cat", "Katze", "кошка", "گربه", "बिल्ली", "猫"]) {
  console.log(
    `${word}: ${[...word].length} code points, ${new TextEncoder().encode(word).length} bytes`,
  );
}

// Worked example. Inputs: Zhan and others' JSON table (100 employee rows,
// o200k_base) and Petrov and others' GPT-4 premiums.
const PRETTY = 3342;
const COMPACT = 1742;
const BUDGET = 10_000;
console.log("\nworked example");
console.log(`compact saves ${((1 - COMPACT / PRETTY) * 100).toFixed(1)}%`);
console.log(
  `results that fit: pretty ${Math.floor(BUDGET / PRETTY)}, compact ${Math.floor(BUDGET / COMPACT)}`,
);
const newer = Math.round(COMPACT * 1.3);
console.log(
  `newer tokenizer (+30%): ${newer} per result, ${Math.floor(BUDGET / newer)} fit`,
);
console.log(`Arabic, 500 English tokens x 3.04 = ${Math.round(500 * 3.04)}`);
