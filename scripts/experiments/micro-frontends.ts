/**
 * Bytes downloaded and teams tied to one release, for three ways to split a
 * frontend. Every size is a given of the worked example in
 * content/frontend-engineering/rendering-and-architecture/micro-frontends.md.
 *
 * Run: node scripts/experiments/micro-frontends.ts
 */
import assert from "node:assert/strict";

const FRAMEWORK = 45; // kB compressed, one copy
const PART = 30; // kB compressed, one team's own code

type Split = "one app" | "page per team" | "parts of one page";

function cost(split: Split, teams: number, shared: boolean) {
  const copies = (parts: number) =>
    parts * PART + (shared || split === "one app" ? 1 : parts) * FRAMEWORK;
  const firstScreen = copies(split === "parts of one page" ? teams : 1);
  // With a page per team and no sharing, every page brings its own copy.
  const everyPart = copies(teams);
  return {
    firstScreen,
    everyPart,
    teamsPerFeatureRelease: split === "one app" ? teams : 1,
    teamsPerFrameworkMajor: split === "one app" || shared ? teams : 1,
  };
}

// The product page of the worked example: three teams, a budget of 170 kB.
assert.equal(cost("parts of one page", 3, false).firstScreen, 225);
assert.equal(cost("parts of one page", 3, true).firstScreen, 135);
assert.equal(cost("one app", 3, true).firstScreen, 75);
assert.equal(cost("page per team", 6, false).everyPart, 450);
assert.equal(cost("page per team", 6, true).everyPart, 225);

// The worked example's table. One build of the product page sends the same code
// as run-time parts with a shared copy, and releases it all together.
const runTime = cost("parts of one page", 3, false);
const sharedCopy = cost("parts of one page", 3, true);
console.log("\nproduct page");
console.table({
  "one build": { ...sharedCopy, teamsPerFeatureRelease: 3 },
  "run time, own copies": runTime,
  "run time, shared copy": sharedCopy,
});

for (const teams of [3, 6]) {
  console.log(`\n${teams} teams`);
  console.table(
    (["one app", "page per team", "parts of one page"] as const).flatMap(
      split =>
        (split === "one app" ? [true] : [false, true]).map(shared => ({
          split,
          shared,
          ...cost(split, teams, shared),
        })),
    ),
  );
}
