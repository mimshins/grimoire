/**
 * Download cost of precaching for the worked example in the Offline-First entry.
 * Every size and count is a given of the exercise, not a measurement.
 * Run: node scripts/experiments/offline-first.ts
 */
import assert from "node:assert/strict";

/** Compressed size in KB, and whether a normal release changes the file. */
const shell: [file: string, kb: number, changes: boolean][] = [
  ["index.html", 4, true],
  ["app.js", 140, true],
  ["vendor.js", 210, false],
  ["app.css", 30, false],
  ["font.woff2", 60, false],
  ["icons.svg", 20, false],
  ["form-templates.json", 80, false],
];
const photos = { count: 40, kb: 500 };
const inspectors = 400;
const releasesPerMonth = 6;

const sum = (files: typeof shell) =>
  files.reduce((total, [, kb]) => total + kb, 0);
const everything = sum(shell);
const changed = sum(shell.filter(([, , changes]) => changes));
const monthlyMB = (kb: number) => (kb * inspectors * releasesPerMonth) / 1000;

assert.equal(everything, 544);
assert.equal(changed, 144);

console.log(`first install: ${everything} KB`);
console.log(`update, refetching everything: ${everything} KB`);
console.log(`update, changed files only: ${changed} KB`);
console.log(`per month, everything: ${monthlyMB(everything)} MB`);
console.log(`per month, changed only: ${monthlyMB(changed)} MB`);
console.log(
  `reference photos, if precached: ${(photos.count * photos.kb) / 1000} MB per device`,
);
