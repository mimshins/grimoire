// Numbers for content/ai-engineering/agents/context-engineering.md.
// Run: node scripts/experiments/context-engineering.ts
// All sizes are givens of the exercise; caching is ignored.

type Mode = "always" | "demand" | "out";

// name, full size, index line kept while on demand, size once loaded, first turn that needs it
const ITEMS = [
  ["instructions", 3_000, 200, 3_000, 1],
  ["tools", 55_000, 500, 3_000, 2],
  ["notes", 4_000, 100, 4_000, 2],
  ["runbook", 8_000, 100, 8_000, 12],
  ["reference", 30_000, 200, 2_000, 6],
  ["logs", 10_000, 100, 0, Infinity],
] as const;

const WINDOW = 128_000;
const PER_TURN = 2_000;

function request(modes: Mode[], turn: number): number {
  return ITEMS.reduce(
    (sum, [, full, index, loaded, need], i) => {
      if (modes[i] === "always") return sum + full;
      if (modes[i] === "out") return sum;
      return sum + index + (turn >= need ? loaded : 0);
    },
    PER_TURN * (turn - 1),
  );
}

const designs: Record<string, Mode[]> = {
  "all always": ["always", "always", "always", "always", "always", "always"],
  "all on demand": ["demand", "demand", "demand", "demand", "demand", "demand"],
  chosen: ["always", "demand", "always", "demand", "demand", "out"],
};

const TURNS = 20;
for (const [name, modes] of Object.entries(designs)) {
  let total = 0;
  let failsAt = 0;
  for (let turn = 1; turn <= TURNS; turn++) {
    const size = request(modes, turn);
    if (size > WINDOW) {
      failsAt = turn;
      break;
    }
    total += size;
  }
  console.log(
    `${name}: turn 1 = ${request(modes, 1)}, turn ${TURNS} = ${request(modes, TURNS)}, ` +
      (failsAt ? `fails at turn ${failsAt}` : `total input = ${total}`),
  );
}

// Tool definitions alone, over TURNS requests: loaded upfront, or searched at turn 2.
const upfront = 55_000 * TURNS;
const searched = 500 * TURNS + 3_000 * (TURNS - 1);
console.log(`tools upfront = ${upfront}, tools searched = ${searched}`);
console.log(
  `per request: ${500 + 3_000} vs 55000, ${1 - 3_500 / 55_000} smaller`,
);
