// Numbers for content/frontend-engineering/frontend-in-practice/design-systems.md.
// Run: node scripts/experiments/design-systems.ts

/** WCAG 2.2 relative luminance of an sRGB hex color. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].toSorted((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

const white = "#ffffff";
const gray900 = "#111827";
const blue300 = "#93c5fd";
const blue600 = "#2563eb";

console.log("Worked example pairs (needs 4.5:1)");
for (const [name, fg, bg] of [
  ["light: blue-600 link on white", blue600, white],
  ["light: white label on blue-600 button", white, blue600],
  ["dark, not remapped: blue-600 link on gray-900", blue600, gray900],
  ["dark: blue-300 link on gray-900", blue300, gray900],
  ["dark: white label left on blue-300 button", white, blue300],
  ["dark: gray-900 label on blue-300 button", gray900, blue300],
]) {
  // Truncated, like the figure, so a ratio never rounds up to a minimum.
  const shown = Math.floor(contrast(fg, bg) * 100) / 100;
  console.log(`  ${name}: ${shown.toFixed(2)}`);
}

// Sparkbox, per-developer hours as published: [from scratch, with Carbon].
const sparkbox = [
  [4.2, 1.1],
  [5.1, 2.5],
  [5.1, 3.7],
  [4.5, 2.7],
  [4.1, 2.5],
  [2.8, 1.3],
  [2.7, 1.5],
  [2.2, 1],
];
const median = (values: number[]) => {
  const s = values.toSorted((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};
const mean = (values: number[]) =>
  values.reduce((sum, v) => sum + v, 0) / values.length;
const saved = (f: (v: number[]) => number) => {
  const before = f(sparkbox.map(row => row[0]));
  const after = f(sparkbox.map(row => row[1]));
  return `${before.toFixed(2)} h to ${after.toFixed(2)} h, ${(100 * (1 - after / before)).toFixed(0)}% less`;
};
console.log(`Sparkbox mean: ${saved(mean)}`);
console.log(`Sparkbox median: ${saved(median)}`);

// Silva et al. 2026, Table 1, mean minutes: [manual, design system only].
console.log("Silva et al.: design system only against manual");
for (const [stack, manual, system] of [
  ["Angular", 536.15, 216.75],
  ["iOS", 593, 374],
  ["Android", 387.75, 213.25],
] as const) {
  console.log(`  ${stack}: ${(100 * (1 - system / manual)).toFixed(0)}% less`);
}
