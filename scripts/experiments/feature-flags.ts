/**
 * Reproducible numbers for
 * `content/software-engineering/delivery/feature-flags.md`.
 *
 * Run: `node scripts/experiments/feature-flags.ts`
 *
 * 1. Buckets: which users two flags select at the same percentage, when the
 *    hash takes the flag key and when it takes the user ID alone.
 * 2. The same for the 100 users of the `flag-buckets` figure (MurmurHash3).
 * 3. Sample size per variant for an A/B test, n = 16σ²/Δ².
 * 4. Peeking: how often an A/A test (no real difference) reports a significant
 *    difference when somebody checks it several times.
 *
 * Deterministic: the only randomness is a seeded generator.
 */
import { createHash } from "node:crypto";

function bucket(flagKey: string, userId: string) {
  const input = flagKey ? `${flagKey}.${userId}` : userId;
  return createHash("sha256").update(input).digest().readUInt32BE(0) % 10_000;
}

const USERS = 100_000;
for (const percent of [5, 10]) {
  for (const keyed of [true, false]) {
    let a = 0;
    let b = 0;
    let both = 0;
    for (let i = 0; i < USERS; i++) {
      const inA =
        bucket(keyed ? "new-checkout" : "", `user-${i}`) < percent * 100;
      const inB =
        bucket(keyed ? "new-search" : "", `user-${i}`) < percent * 100;
      a += Number(inA);
      b += Number(inB);
      both += Number(inA && inB);
    }
    console.log(
      `${percent}% ${keyed ? "flag key + user" : "user only"}: A=${a} B=${b} both=${both}`,
    );
  }
}

function murmur3(text: string) {
  let h = 0;
  const mix = (k: number) => {
    k = Math.imul(k, 0xcc9e2d51);
    return Math.imul((k << 15) | (k >>> 17), 0x1b873593);
  };
  let i = 0;
  for (; i + 4 <= text.length; i += 4) {
    h ^= mix(
      text.charCodeAt(i) |
        (text.charCodeAt(i + 1) << 8) |
        (text.charCodeAt(i + 2) << 16) |
        (text.charCodeAt(i + 3) << 24),
    );
    h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
  }
  let tail = 0;
  for (let j = text.length - 1; j >= i; j--) {
    tail = (tail << 8) | text.charCodeAt(j);
  }
  h ^= mix(tail) ^ text.length;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
// Published MurmurHash3 x86 32-bit value, seed 0.
console.assert(murmur3("hello") === 0x248bfa47, "murmur3 is wrong");

for (const percent of [20]) {
  const on = (key: string) =>
    Array.from(
      { length: 100 },
      (_, i) => murmur3(key ? `${key}:user-${i}` : `user-${i}`) % 100 < percent,
    );
  const [a, b] = [on("new-checkout"), on("new-search")];
  const count = (list: boolean[]) => list.filter(Boolean).length;
  console.log(
    `figure ${percent}%: A=${count(a)} B=${count(b)} both=${count(a.map((v, i) => v && b[i]))} unkeyed=${count(on(""))}`,
  );
}

const BASE = 0.05;
const DELTA = BASE * 0.1;
const perVariant = (16 * BASE * (1 - BASE)) / DELTA ** 2;
console.log(`sample size per variant: ${Math.round(perVariant)}`);

// mulberry32, then Box-Muller: a seeded normal generator.
let seed = 1;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const normal = () =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

/**
 * Both arms convert at BASE. Each day adds the same number of users to each.
 * A day's conversions are drawn from the normal approximation of the binomial.
 */
const DAYS = 20;
const PER_DAY = 2_000;
const RUNS = 40_000;
const LOOKS = [1, 2, 4, 5, 10, 20];
const hits = LOOKS.map(() => 0);
const mean = PER_DAY * BASE;
const spread = Math.sqrt(PER_DAY * BASE * (1 - BASE));
for (let run = 0; run < RUNS; run++) {
  let a = 0;
  let b = 0;
  const significant: boolean[] = [];
  for (let day = 1; day <= DAYS; day++) {
    a += mean + spread * normal();
    b += mean + spread * normal();
    const n = day * PER_DAY;
    const pooled = (a + b) / (2 * n);
    const error = Math.sqrt((2 * pooled * (1 - pooled)) / n);
    significant[day] = Math.abs(a - b) / n / error > 1.96;
  }
  LOOKS.forEach((looks, i) => {
    const step = DAYS / looks;
    if (significant.some((hit, day) => hit && day % step === 0)) hits[i]++;
  });
}
console.log(
  LOOKS.map(
    (looks, i) => `${looks}: ${((100 * hits[i]) / RUNS).toFixed(1)}%`,
  ).join(", "),
);
