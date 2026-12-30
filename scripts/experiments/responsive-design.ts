/**
 * Fluid type under browser zoom. At zoom z a window that is W px wide lays out
 * W / z CSS px, and one CSS px is drawn z times larger. So the apparent size of
 * fluid text is z * size(W / z). Run: node scripts/experiments/responsive-design.ts
 */
import assert from "node:assert/strict";

type Fluid = {
  slope: number;
  intercept: number;
  min: number;
  max: number;
};

/** A line through (narrow, min) and (wide, max), held between min and max. */
function fluid(min: number, max: number, narrow: number, wide: number): Fluid {
  const slope = (max - min) / (wide - narrow);
  return { slope, intercept: min - slope * narrow, min, max };
}
const size = (f: Fluid, width: number) =>
  Math.min(f.max, Math.max(f.min, f.intercept + f.slope * width));
const growth = (f: Fluid, width: number, zoom: number) =>
  (zoom * size(f, width / zoom)) / size(f, width);

const heading = fluid(24, 40, 320, 1200);
const steep = { slope: 0.04, intercept: 0, min: 16, max: 48 }; // clamp(1rem, 4vw, 3rem)

console.log(
  `heading: ${heading.intercept.toFixed(2)}px = ${(heading.intercept / 16).toFixed(3)}rem, ${(heading.slope * 100).toFixed(3)}vw`,
);
for (const [name, f] of [
  ["clamp(1.5rem, 1.136rem + 1.818vw, 2.5rem)", heading],
  ["clamp(1rem, 4vw, 3rem)", steep],
] as const) {
  console.log(`\n${name}, window 1200px`);
  for (const zoom of [1, 1.5, 2, 3, 4, 5]) {
    console.log(
      `  zoom ${zoom * 100}%: ${size(f, 1200 / zoom).toFixed(1)}px, grows ${growth(f, 1200, zoom).toFixed(2)}x`,
    );
  }
}
// Between the limits, zoom * size(W / zoom) = zoom * intercept + slope * W.
const doubled =
  (2 * size(heading, 1200) - heading.slope * 1200) / heading.intercept;
console.log(`\nheading reaches 2x at ${Math.round(doubled * 100)}% zoom`);

assert.equal(size(heading, 320), 24);
assert.equal(size(heading, 1200), 40);
assert.ok(Math.abs(growth(heading, 1200, doubled) - 2) < 1e-9);
assert.ok(growth(heading, 1200, 5) > 2);
assert.ok(growth(steep, 1200, 5) < 2);
