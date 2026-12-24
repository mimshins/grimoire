/**
 * Numbers for content/ai-engineering/agentic-coding/parallel-coding-agents.md.
 * A fluid model with givens, not a measurement: Amdahl's law for the agents,
 * and a fixed review time per change for one or more reviewers.
 * Run: node scripts/experiments/parallel-coding-agents.ts
 */
import assert from "node:assert/strict";

const speedup = (serial: number, agents: number) =>
  1 / (serial + (1 - serial) / agents);
const round = (value: number) => Number(value.toFixed(2));

console.log("Speedup by number of agents (1, 2, 4, 8, 16), and the limit");
for (const serial of [0.05, 0.2, 0.5]) {
  const row = [1, 2, 4, 8, 16].map(n => round(speedup(serial, n)));
  console.log(`serial ${serial * 100}%:`, row.join(", "), "limit", 1 / serial);
}

const CHANGES = 24;
const AGENT_HOURS = 0.5;
const SERIAL = 0.2;
const REVIEW_HOURS = 0.25;

console.log("\nWorked example: hours to write, review, and finish 24 changes");
for (const reviewers of [1, 2]) {
  for (const agents of [1, 2, 4, 8]) {
    const write = (CHANGES * AGENT_HOURS) / speedup(SERIAL, agents);
    const review = (CHANGES * REVIEW_HOURS) / reviewers;
    console.log(
      `reviewers ${reviewers}, agents ${agents}: write ${round(write)},`,
      `review ${round(review)}, finish about ${round(Math.max(write, review))}`,
    );
  }
}

// The default state of the interactive figure: 4 agents, 20% serial, 15 minutes.
const produced = speedup(SERIAL, 4) / AGENT_HOURS;
assert.equal(round(produced), 5);
assert.equal(round(8 * (produced - 1 / REVIEW_HOURS)), 8);
console.log("\nok");
