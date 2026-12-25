// Tallies the model behind the ui-test-verdicts figure, and the screenshot
// budget arithmetic. Run: node scripts/experiments/testing-user-interfaces.ts
import assert from "node:assert/strict";

// The figure module registers a custom element on import, which Node lacks.
Object.assign(globalThis, {
  CSSStyleSheet: class {
    replaceSync() {}
  },
  HTMLElement: Object,
  customElements: { define() {} },
});
// A static import would run before the stubs above exist.
const { CHANGES, TESTS, judge } =
  await import("../../site/assets/figures/ui-test-verdicts.ts");

const bugs = CHANGES.filter(c => c.bug);
const harmless = CHANGES.filter(c => !c.bug && c.id !== "none");

for (const test of TESTS) {
  const caught = bugs.filter(
    c => judge(test.passes(c.form), c.bug) === "caught",
  );
  const alarms = harmless.filter(
    c => judge(test.passes(c.form), c.bug) === "false alarm",
  );
  console.log(
    `${test.name}: catches ${caught.length}/${bugs.length} [${caught.map(c => c.id)}], false alarms ${alarms.length}/${harmless.length} [${alarms.map(c => c.id)}]`,
  );
}

console.log("\nPairs that catch every bug:");
for (const [i, a] of TESTS.entries()) {
  for (const b of TESTS.slice(i + 1)) {
    if (bugs.every(c => !a.passes(c.form) || !b.passes(c.form))) {
      const alarms = harmless.filter(
        c => !a.passes(c.form) || !b.passes(c.form),
      );
      console.log(`  ${a.name} + ${b.name}: ${alarms.length} false alarms`);
    }
  }
}

for (const test of TESTS) assert(test.passes(CHANGES[0]!.form), test.name);

const pixels = 1280 * 720;
console.log(`\n1280 x 720 = ${pixels} pixels, 1% = ${pixels / 100}`);
console.log(`16 x 16 icon = ${16 * 16} pixels`);
