/**
 * Image token counts for content/ai-engineering/model-foundations/multimodal-models.md,
 * from the sizing rules Anthropic and OpenAI publish (December 2026). The
 * interactive figure `image-tokens` uses the same rules.
 *
 * Run: node scripts/experiments/multimodal-models.ts
 */
import { strict as assert } from "node:assert";

type Sized = { width: number; height: number; tokens: number };

const roundHalfEven = (x: number) =>
  x % 1 === 0.5 ? 2 * Math.round(x / 2) : Math.round(x);

/** Anthropic: 28px patches, limits on the long edge and on the token count. */
function claude(w: number, h: number, edge: number, max: number): Sized {
  const count = (a: number, b: number) => Math.ceil(a / 28) * Math.ceil(b / 28);
  const fits = (a: number, b: number) =>
    Math.ceil(a / 28) * 28 <= edge &&
    Math.ceil(b / 28) * 28 <= edge &&
    count(a, b) <= max;
  if (fits(w, h)) return { width: w, height: h, tokens: count(w, h) };
  const long = Math.max(w, h);
  const ratio = long / Math.min(w, h);
  const short = (side: number) => Math.max(roundHalfEven(side / ratio), 1);
  let lo = 1;
  let hi = long;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (fits(mid, short(mid))) lo = mid;
    else hi = mid;
  }
  const [width, height] = w >= h ? [lo, short(lo)] : [short(lo), lo];
  return { width, height, tokens: count(width, height) };
}

/** OpenAI patch rule: 32px patches, a patch budget, then a 1.2 multiplier. */
function openaiPatch(w: number, h: number, budget: number): Sized {
  if (Math.ceil(w / 32) * Math.ceil(h / 32) > budget) {
    const s = Math.sqrt((32 * 32 * budget) / (w * h));
    const x = (w * s) / 32;
    const y = (h * s) / 32;
    const k = s * Math.min(Math.floor(x) / x, Math.floor(y) / y);
    w = Math.floor(w * k);
    h = Math.floor(h * k);
  }
  const patches = Math.ceil(w / 32) * Math.ceil(h / 32);
  return { width: w, height: h, tokens: Math.ceil((patches * 6) / 5) };
}

/** OpenAI low detail on patch models: fit inside 512x512. */
function openaiLow(w: number, h: number): Sized {
  const fit = Math.min(1, 512 / Math.max(w, h));
  return openaiPatch(Math.floor(w * fit), Math.floor(h * fit), Infinity);
}

// The vendors' own published examples.
assert.deepEqual(claude(1920, 1080, 1568, 1568), {
  width: 1456,
  height: 819,
  tokens: 1560,
});
assert.deepEqual(claude(3840, 2160, 2576, 4784), {
  width: 2576,
  height: 1449,
  tokens: 4784,
});
assert.equal(claude(1000, 1000, 1568, 1568).tokens, 1296);
assert.equal(claude(2000, 1500, 1568, 1568).tokens, 1564);
assert.equal(openaiPatch(1024, 1024, 2500).tokens, 1229);
assert.equal(openaiPatch(2048, 2048, 2500).tokens, 3000);
assert.equal(openaiPatch(4096, 512, 2500).tokens, 2458);

const TEXT = 12;
const rules: [string, (w: number, h: number) => Sized][] = [
  ["Claude high-resolution", (w, h) => claude(w, h, 2576, 4784)],
  ["Claude standard", (w, h) => claude(w, h, 1568, 1568)],
  ["gpt-6-astra high", (w, h) => openaiPatch(w, h, 2500)],
  ["gpt-6-astra low", openaiLow],
];
for (const [label, [w, h]] of Object.entries({
  screenshot: [1920, 1080],
  crop: [800, 300],
})) {
  console.log(`${label} ${w}x${h}, ${TEXT}px text`);
  for (const [name, rule] of rules) {
    const r = rule(w, h);
    const text = ((TEXT * r.width) / w).toFixed(1);
    console.log(
      `  ${name}: ${r.width}x${r.height}, ${r.tokens} tokens, text ${text}px`,
    );
  }
}

// gpt-6-astra at its default detail keeps a 4K screen's size: no patch budget.
console.log(
  `4K at default detail: ${openaiPatch(3840, 2160, Infinity).tokens}`,
);

// Audio against transcript for one minute. Google's pages give 25 and 32 audio
// tokens a second. 200 transcript tokens a minute is a given of the exercise.
for (const rate of [25, 32]) {
  const audio = rate * 60;
  console.log(
    `one minute at ${rate}/s: ${audio} audio tokens, ${(audio / 200).toFixed(1)}x the transcript`,
  );
}
