/**
 * Reproducible numbers for
 * `content/system-design/data-and-storage/probabilistic-data-structures.md`.
 *
 * Run: `node scripts/experiments/probabilistic-data-structures.ts`
 *
 * 1. Overload: a Bloom filter sized for n keys at 1% receives 1n to 10n keys;
 *    the measured false-positive rate against the formula (1 - e^(-kn/m))^k.
 * 2. Correlated hashes: the same filter when its k probes are k neighboring
 *    bits from one hash instead of k independent positions.
 * 3. HyperLogLog: relative standard error against register count, measured
 *    over many independent streams, next to 1.04 / sqrt(m).
 * 4. Intersection: |A and B| from two HyperLogLogs by inclusion-exclusion,
 *    when the overlap is small next to the sets.
 * 5. Worked example: a filter of 50 million known-bad URLs at 1%, and what
 *    happens to it as the list grows.
 *
 * Deterministic: seeded integer hashes, fixed inputs, no randomness.
 */
const fmix = (h: number) => {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};
const hash = (x: number, seed: number) =>
  fmix(fmix(x) ^ fmix(seed * 0x9e3779b9 + 1));

const bitsPerKey = (p: number) => -Math.log(p) / Math.LN2 ** 2;
const formula = (k: number, n: number, m: number) =>
  (1 - Math.exp((-k * n) / m)) ** k;
const pct = (x: number, digits = 1) => Number((x * 100).toFixed(digits));

/** The bit positions of a key. */
type Probes = (x: number, k: number, m: number) => number[];

function bloom(m: number, k: number, probes: Probes) {
  const bits = new Uint8Array(m);
  return {
    add: (x: number) => probes(x, k, m).forEach(i => (bits[i] = 1)),
    has: (x: number) => probes(x, k, m).every(i => bits[i] === 1),
  };
}
const independent = (x: number, k: number, m: number) =>
  Array.from({ length: k }, (_, i) => hash(x, i + 1) % m);
const neighbors = (x: number, k: number, m: number) => {
  const start = hash(x, 1) % m;
  return Array.from({ length: k }, (_, i) => (start + i) % m);
};

function falsePositiveRate(
  filter: { has: (x: number) => boolean },
  queries = 200_000,
) {
  let hits = 0;
  for (let q = 0; q < queries; q++) if (filter.has(2_000_000_000 + q)) hits++;
  return hits / queries;
}

// 1. Overload.
const N = 100_000;
const M = Math.ceil(N * bitsPerKey(0.01));
const K = Math.round((M / N) * Math.LN2);
console.log(
  `Filter: n=${N}, m=${M} bits (${(M / N).toFixed(2)} bits/key), k=${K}`,
);
console.log("Load  measured%  formula%");
for (const load of [1, 2, 3, 5, 10]) {
  const filter = bloom(M, K, independent);
  for (let x = 0; x < load * N; x++) filter.add(x);
  const measured = falsePositiveRate(filter);
  console.log(
    `${load}x    ${pct(measured, 2)}       ${pct(formula(K, load * N, M), 2)}`,
  );
}

// 2. Correlated hashes.
for (const [name, probes] of [
  ["independent", independent],
  ["neighboring", neighbors],
] as const) {
  const filter = bloom(M, K, probes);
  for (let x = 0; x < N; x++) filter.add(x);
  console.log(`${name} probes at 1x: ${pct(falsePositiveRate(filter), 2)}%`);
}

// 3. HyperLogLog error against register count.
function hll(p: number) {
  const m = 2 ** p;
  const registers = new Uint8Array(m);
  const alpha =
    m === 16
      ? 0.673
      : m === 32
        ? 0.697
        : m === 64
          ? 0.709
          : 0.7213 / (1 + 1.079 / m);
  return {
    registers,
    add(h: number) {
      const index = h >>> (32 - p);
      const rest = (h << p) >>> 0;
      const rank = Math.min(Math.clz32(rest) + 1, 32 - p + 1);
      if (rank > registers[index]) registers[index] = rank;
    },
    estimate() {
      let sum = 0;
      let zeros = 0;
      for (const r of registers) {
        sum += 2 ** -r;
        if (r === 0) zeros++;
      }
      const raw = (alpha * m * m) / sum;
      return raw <= 2.5 * m && zeros > 0 ? m * Math.log(m / zeros) : raw;
    },
  };
}
type Sketch = { registers: Uint8Array };

const merge = (a: Sketch, b: Sketch) => {
  const out = hll(Math.log2(a.registers.length));
  out.registers.forEach((_, i) => {
    out.registers[i] = Math.max(a.registers[i], b.registers[i]);
  });
  return out;
};

const CARDINALITY = 100_000;
const TRIALS = 100;
console.log("Registers  measured%  1.04/sqrt(m)%");
for (const p of [4, 6, 8, 10, 12, 14]) {
  let squares = 0;
  for (let t = 0; t < TRIALS; t++) {
    const sketch = hll(p);
    for (let i = 0; i < CARDINALITY; i++) sketch.add(hash(i, 1000 + t));
    squares += ((sketch.estimate() - CARDINALITY) / CARDINALITY) ** 2;
  }
  const m = 2 ** p;
  console.log(
    `${m}  ${pct(Math.sqrt(squares / TRIALS), 2)}  ${pct(1.04 / Math.sqrt(m), 2)}`,
  );
}

// 4. Intersection by inclusion-exclusion, 16,384 registers.
const SET = 1_000_000;
const OVERLAP = 10_000;
let unionSquares = 0;
let overlapSquares = 0;
const RUNS = 30;
for (let t = 0; t < RUNS; t++) {
  const a = hll(14);
  const b = hll(14);
  for (let i = 0; i < SET; i++) a.add(hash(i, 5000 + t));
  for (let i = SET - OVERLAP; i < 2 * SET - OVERLAP; i++)
    b.add(hash(i, 5000 + t));
  const union = merge(a, b).estimate();
  const both = a.estimate() + b.estimate() - union;
  unionSquares += ((union - (2 * SET - OVERLAP)) / (2 * SET - OVERLAP)) ** 2;
  overlapSquares += ((both - OVERLAP) / OVERLAP) ** 2;
}
console.log(
  `Union of two ${SET} sets (merged by max): error ${pct(Math.sqrt(unionSquares / RUNS), 2)}%`,
);
console.log(
  `Overlap of ${OVERLAP} by inclusion-exclusion: error ${pct(Math.sqrt(overlapSquares / RUNS), 0)}%`,
);

// 5. Worked example.
const BAD = 50_000_000;
const exampleM = Math.ceil(BAD * bitsPerKey(0.01));
const exampleK = Math.round((exampleM / BAD) * Math.LN2);
console.log(
  `Example: m=${exampleM} bits = ${(exampleM / 8 / 2 ** 20).toFixed(1)} MiB, k=${exampleK}, FPR=${pct(formula(exampleK, BAD, exampleM), 2)}%`,
);
for (const months of [6, 12, 24]) {
  const n = BAD + months * 3_000_000;
  console.log(
    `  after ${months} months: n=${n}, FPR=${pct(formula(exampleK, n, exampleM), 1)}%`,
  );
}
const grownM = Math.ceil(122_000_000 * bitsPerKey(0.01));
console.log(
  `  sized for 122M: m=${grownM} bits = ${(grownM / 8 / 2 ** 20).toFixed(1)} MiB, FPR at 50M=${pct(formula(exampleK, BAD, grownM), 3)}%`,
);
