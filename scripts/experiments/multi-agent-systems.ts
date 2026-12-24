/**
 * The toy cost model behind the Subagents entry and `<gr-agent-team>`. All
 * costs are givens of the exercise. Run: node scripts/experiments/multi-agent-systems.ts
 */
import assert from "node:assert/strict";

const PARTS = 6;
const PART = { min: 4, k: 20 };
const chain = [1, 2, 3, 4, 5].map(a => [a, a + 1]);
const links = {
  none: [],
  "two pairs": [
    [2, 3],
    [4, 5],
  ],
  chain,
};

function team(pairs: number[][], workers: number) {
  const each = PARTS / workers;
  const owner = (part: number) => Math.floor((part - 1) / each);
  // A part is redone if built apart from the one it copies, or if that one is redone.
  const redone: number[] = [];
  for (const [a, b] of pairs)
    if (owner(a) !== owner(b) || redone.includes(a)) redone.push(b);
  const conflicts = redone.length;
  return {
    conflicts,
    // 1 min plan, parallel work, 1 min merge, then the redos one at a time.
    min: 1 + each * PART.min + 1 + conflicts * PART.min,
    // 4k plan, 8k brief and 3k report per worker.
    k: 4 + workers * (8 + 3) + PARTS * PART.k + conflicts * PART.k,
  };
}

const alone = { min: PARTS * PART.min, k: PARTS * PART.k };
console.log("one agent", alone);
for (const [name, pairs] of Object.entries(links)) {
  for (const workers of [2, 3, 6]) {
    const t = team(pairs, workers);
    console.log(name, `${workers} workers`, t, (t.k / alone.k).toFixed(2));
  }
}

// Worked example: settle the shared choice first (one extra part), then fan out.
const settled = team(links.none, 6);
const planned = { min: settled.min + PART.min, k: settled.k + PART.k };
console.log("settle first, 6 workers", planned);

assert.deepEqual(team(chain, 6), { conflicts: 5, min: 26, k: 290 });
// A redo ripples down the chain: P3 to P6, not just the two split pairs.
assert.equal(team(chain, 3).conflicts, 4);
assert.deepEqual(planned, { min: 10, k: 210 });
