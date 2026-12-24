/**
 * Arithmetic behind content/ai-engineering/agentic-coding/spec-driven-development.md
 * and its figure. The minutes are givens of the exercise, not measurements.
 * Run: node scripts/experiments/spec-driven-development.ts
 */
import assert from "node:assert/strict";

const SPEC = 5;
const PLAN = 15;
const TASK = 30;

const rework = (stage: "spec" | "plan" | "code", uses: number) =>
  SPEC + (stage === "spec" ? 0 : PLAN) + (stage === "code" ? TASK * uses : 0);

for (const uses of [1, 4, 6]) {
  for (const stage of ["spec", "plan", "code"] as const) {
    const minutes = rework(stage, uses);
    console.log(
      `${uses} tasks use it, found at ${stage}: ${minutes} min (${minutes / SPEC}×)`,
    );
  }
}

assert.equal(rework("spec", 4), 5);
assert.equal(rework("plan", 4), 20);
assert.equal(rework("code", 4), 140);
assert.equal(rework("code", 1), 50);
