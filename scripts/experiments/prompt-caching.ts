// Input cost of prompt caching, in units of "one input token at the normal price".
// Run: node scripts/experiments/prompt-caching.ts

const READ = 0.1;

// Reads after one write at which caching becomes cheaper than not caching.
const readsNeeded = (write: number, read: number): number =>
  Math.floor((write - 1) / (1 - read)) + 1;

// Share of requests that must hit, when every miss pays a write.
const hitRateNeeded = (write: number, read: number): number =>
  (write - 1) / (write - read);

console.log("break-even (read = 0.1)");
for (const write of [1.25, 2, 2.5]) {
  console.log(
    `  write ${write}x: ${readsNeeded(write, READ)} read(s), hit rate ${(100 * hitRateNeeded(write, READ)).toFixed(1)}%`,
  );
}

// A conversation: a fixed start, then each turn appends the same number of tokens.
const START = 10_000;
const PER_TURN = 2_000;
const WRITE = 1.25;

function uncached(turns: number): number {
  let total = 0;
  for (let t = 1; t <= turns; t++) total += START + t * PER_TURN;
  return total;
}

// Every turn after the first reads the previous prompt and writes the new part.
function cached(turns: number): number {
  let total = WRITE * (START + PER_TURN);
  for (let t = 2; t <= turns; t++) {
    total += READ * (START + (t - 1) * PER_TURN) + WRITE * PER_TURN;
  }
  return total;
}

console.log(
  "conversation: turns, no cache, cached, rewritten every turn (thousands)",
);
for (const turns of [10, 20, 30, 40, 50]) {
  const k = (n: number) => Math.round(n / 100) / 10;
  console.log(
    `  ${turns}: ${k(uncached(turns))}, ${k(cached(turns))}, ${k(WRITE * uncached(turns))}`,
  );
}
// One full rewrite at turn 25 costs a write where a read was expected.
console.log(
  `  extra for one miss at turn 25: ${(WRITE - READ) * (START + 24 * PER_TURN)}`,
);

// Worked example: a shared prefix, then a question that is never cached.
const PREFIX = 30_000;
const QUESTION = 500;

// gap: minutes between requests. A read restarts the lifetime.
function day(
  requests: number,
  gap: number,
  lifetime: number,
  write: number,
): number {
  const miss = PREFIX * write + QUESTION;
  const hit = PREFIX * READ + QUESTION;
  return gap <= lifetime ? miss + (requests - 1) * hit : requests * miss;
}

console.log("worked example (token units)");
for (const [name, requests, gap] of [
  ["quiet", 48, 10],
  ["busy", 480, 1],
] as const) {
  const none = requests * (PREFIX + QUESTION);
  console.log(
    `  ${name}: none ${none}, 5m ${day(requests, gap, 5, 1.25)}, 1h ${day(requests, gap, 60, 2)}`,
  );
}
console.log(
  `  busy, clock at the top, 1h writes: ${480 * (PREFIX * 2 + QUESTION)}`,
);
