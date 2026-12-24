// Toy incident model for content/software-engineering/working-in-a-team/incident-response.md.
// Every duration and share is a given of the exercise. The figure
// site/assets/figures/incident-timeline.ts uses the same numbers.
import assert from "node:assert/strict";

const PAGE = 5; // minutes of failure before anyone acts
const BROKEN = 0.4; // share of requests failing
const SHED = 0.1; // share refused while shedding load during the surge
const SURGE_END = 60;
const DIAGNOSE = 15;
const ROLLBACK = 10;

// Minutes needed by the action that stops each cause.
const causes = {
  release: ROLLBACK,
  flag: 2,
  region: 8, // fail over
  data: 30, // write a fix
  surge: 5, // shed load
};
type Cause = keyof typeof causes;

/** Harm in full-outage minutes: share of requests failing × minutes. */
function harm(cause: Cause, rollbackFirst: boolean) {
  let stop = PAGE + (rollbackFirst ? ROLLBACK : 0);
  if (!(rollbackFirst && cause === "release")) stop += DIAGNOSE + causes[cause];
  const after = cause === "surge" ? SHED * (SURGE_END - stop) : 0;
  return Number((BROKEN * stop + after).toFixed(1));
}

console.log("cause     diagnose first  roll back first");
for (const cause of Object.keys(causes) as Cause[]) {
  console.log(
    cause.padEnd(10) +
      String(harm(cause, false)).padEnd(16) +
      harm(cause, true),
  );
}
const flagFirst = BROKEN * (PAGE + causes.flag);
console.log("flag cause, flag off first:", flagFirst.toFixed(1));

// Break-even chance that the release is the cause.
const breakEven = ROLLBACK / (ROLLBACK + DIAGNOSE);
console.log("roll back first pays off when p >", breakEven);
assert.equal(harm("release", false) - harm("release", true), BROKEN * DIAGNOSE);
assert.equal(harm("flag", true) - harm("flag", false), BROKEN * ROLLBACK);
