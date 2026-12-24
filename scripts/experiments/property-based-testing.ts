/**
 * How fast random inputs find the comma-list round-trip bug, by the number of
 * symbols the generator draws from, and what shrinking leaves behind.
 * Run: node scripts/experiments/property-based-testing.ts
 */
type Fields = string[];

const encode = (fields: Fields) =>
  fields.map(field => field.replaceAll(",", "\\,")).join(",");

function decode(line: string): Fields {
  const fields = [""];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\" && line[i + 1] === ",")
      fields[fields.length - 1] += line[++i];
    else if (line[i] === ",") fields.push("");
    else fields[fields.length - 1] += line[i];
  }
  return fields;
}

const fails = (fields: Fields) =>
  JSON.stringify(decode(encode(fields))) !== JSON.stringify(fields);

/** mulberry32, the same generator as the figure. */
function random(seed: number) {
  let state = seed >>> 0;
  return (below: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}

/** A comma, a backslash, and `size - 2` other printable ASCII characters. */
function alphabet(size: number) {
  const printable = Array.from({ length: 95 }, (_, i) =>
    String.fromCharCode(32 + i),
  );
  const others = "abcdefgh".split("");
  for (const c of printable)
    if (!others.includes(c) && c !== "," && c !== "\\") others.push(c);
  return [...others.slice(0, size - 2), ",", "\\"];
}

/** One to five fields of zero to six symbols. */
const generate = (next: (below: number) => number, symbols: string[]): Fields =>
  Array.from({ length: 1 + next(5) }, () =>
    Array.from({ length: next(7) }, () => symbols[next(symbols.length)]).join(
      "",
    ),
  );

/** Every input one deletion smaller, whole fields first. */
function smaller(fields: Fields): Fields[] {
  const out: Fields[] = [];
  if (fields.length > 1)
    fields.forEach((_, i) => out.push(fields.toSpliced(i, 1)));
  fields.forEach((field, i) => {
    for (let j = 0; j < field.length; j++)
      out.push(fields.with(i, field.slice(0, j) + field.slice(j + 1)));
  });
  return out;
}

const SEEDS = 20_000;
for (const size of [4, 10, 30, 95]) {
  const symbols = alphabet(size);
  let cases = 0;
  const minimal = new Set<string>();
  for (let seed = 1; seed <= SEEDS; seed++) {
    const next = random(seed);
    let input = generate(next, symbols);
    cases++;
    while (!fails(input)) {
      input = generate(next, symbols);
      cases++;
    }
    for (let found: Fields | undefined; (found = smaller(input).find(fails));)
      input = found;
    minimal.add(JSON.stringify(input));
  }
  // Exact rate: some field other than the last ends in a backslash.
  const q = (6 / 7) * (1 / size);
  const p = [1, 2, 3, 4, 5].reduce(
    (sum, n) => sum + (1 - (1 - q) ** (n - 1)) / 5,
    0,
  );
  console.log(
    `${size} symbols: mean cases to fail ${(cases / SEEDS).toFixed(1)} (exact ${(1 / p).toFixed(1)}), minimal inputs ${[...minimal].join(" ")}`,
  );
}

// Seeds for the figure's default.
for (let seed = 1; seed <= 12; seed++) {
  const next = random(seed);
  let input = generate(next, alphabet(10));
  let tries = 1;
  while (!fails(input)) {
    input = generate(next, alphabet(10));
    tries++;
  }
  let steps = 0;
  const first = JSON.stringify(input);
  for (
    let found: Fields | undefined;
    (found = smaller(input).find(fails));
    steps++
  )
    input = found;
  console.log(
    `seed ${seed}: fails at case ${tries}, ${steps} shrink steps, from ${first}`,
  );
}

// The empty list is a second hole, which `minLength: 1` hides.
console.log(
  "empty list round-trips:",
  !fails([]),
  JSON.stringify(decode(encode([]))),
);
