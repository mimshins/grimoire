/**
 * The arithmetic behind the Images and Fonts entry: decoded memory, the srcset
 * choice, and the metric overrides for a fallback font. Every input is a given
 * of the exercise. Run: node scripts/experiments/images-and-fonts.ts
 */
import assert from "node:assert/strict";

const WIDTHS = [400, 800, 1200, 1600, 2400, 4000];
const BYTES_PER_PIXEL_FILE = 0.2; // toy: real files do not scale this evenly
const CARDS = 12;

const fileBytes = (w: number) => w * w * 0.75 * BYTES_PER_PIXEL_FILE;
const decodedBytes = (w: number) => w * w * 0.75 * 4;

/** HTML: the first density at or above the screen's, else the densest. */
const pick = (sizes: number, dpr: number) =>
  WIDTHS.find(w => w / sizes >= dpr) ?? WIDTHS.at(-1)!;

const mb = (bytes: number) => (bytes / 1e6).toFixed(2);

console.log("width  file MB  decoded MB");
for (const w of WIDTHS) console.log(w, mb(fileBytes(w)), mb(decodedBytes(w)));

console.log(
  `\n${CARDS} originals: file ${mb(CARDS * fileBytes(4000))} MB, decoded ${mb(CARDS * decodedBytes(4000))} MB`,
);
for (const [name, viewport, dpr] of [
  ["phone", 390, 3],
  ["laptop 2x", 1440, 2],
  ["laptop 1x", 1440, 1],
] as const) {
  const sizes = viewport <= 600 ? viewport - 32 : 280;
  const w = pick(sizes, dpr);
  console.log(
    `${name}: sizes ${sizes}px, densities ${WIDTHS.map(x => (x / sizes).toFixed(2)).join(" ")} -> ${w}w, file ${mb(CARDS * fileBytes(w))} MB, decoded ${mb(CARDS * decodedBytes(w))} MB`,
  );
}

// Fallback font: metrics per 1000 units of the em, average advance in em.
const web = { ascent: 950, descent: 250, advance: 0.52 };
const fallbackAdvance = 0.48;
const sizeAdjust = web.advance / fallbackAdvance;
const ascent = web.ascent / 1000 / sizeAdjust;
const descent = web.descent / 1000 / sizeAdjust;
const percent = (x: number) => `${(x * 100).toFixed(2)}%`;
console.log(
  `\nsize-adjust ${percent(sizeAdjust)}, ascent-override ${percent(ascent)}, descent-override ${percent(descent)}`,
);
const lines = (advance: number) => Math.ceil((600 * 16 * advance) / 358);
console.log(
  `600 characters, 358px, 16px: web ${lines(web.advance)} lines, plain fallback ${lines(fallbackAdvance)} lines`,
);

assert.equal(pick(1200, 2), 2400);
assert.equal(pick(400, 2), 800);
assert.equal(pick(2000, 3), 4000);
assert.ok(Math.abs((ascent + descent) * sizeAdjust - 1.2) < 1e-9);
