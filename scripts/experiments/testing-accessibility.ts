/**
 * Numbers for the Testing Accessibility entry: the WCAG 2.2 contrast ratio for
 * the colors it names, Deque's automated share with and without the removed
 * criterion 4.1.1, and the CI baseline comparison.
 *
 * Run: node scripts/experiments/testing-accessibility.ts
 */
import assert from "node:assert/strict";

const linear = (byte: number) => {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(at =>
    linear(Number.parseInt(hex.slice(at, at + 2), 16)),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const ratio = (a: string, b: string) => {
  const [low, high] = [luminance(a), luminance(b)].toSorted((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

console.log("gray #767676: channel", linear(0x76).toFixed(6));
console.log("gray #777777: channel", linear(0x77).toFixed(6));
for (const [text, back] of [
  ["#767676", "#ffffff"],
  ["#777777", "#ffffff"],
  ["#767676", "#000000"],
  ["#ffffff", "#2e8b57"],
  ["#000000", "#2e8b57"],
  ["#ffffff", "#267347"],
]) {
  console.log(text, "on", back, ratio(text, back).toFixed(3));
}

// Deque's Table 1: all issues, automated issues, and the 4.1.1 row.
const [total, auto] = [294_958, 169_242];
const [parsingTotal, parsingAuto] = [34_488, 31_137];
console.log("automated share", ((100 * auto) / total).toFixed(2));
console.log(
  "without 4.1.1",
  ((100 * (auto - parsingAuto)) / (total - parsingTotal)).toFixed(2),
);

// The baseline comparison shown in the entry.
const compare = (baseline: string[], found: string[]) => ({
  added: found.filter(key => !baseline.includes(key)),
  gone: baseline.filter(key => !found.includes(key)),
});
assert.deepEqual(compare(["a", "b"], ["b", "c"]), {
  added: ["c"],
  gone: ["a"],
});
