// Input cost of the next R requests after a session reaches 160,000 tokens, for
// four choices. Unit: the price of one uncached input token. Tokens that each new
// turn adds cost the same in every choice, so they are left out.
import assert from "node:assert/strict";

const READ = 0.1; // cache read
const WRITE = 1.25; // cache write
const OUTPUT = 5; // one generated token
const FIXED = 20_000; // system prompt and tools, never changed
const CONTEXT = 160_000;
const TOOL_RESULTS = 90_000;
const SUMMARY = 4_000;
const NOTE = 2_000;

/** One call to write the summary or note, reading the old context from cache. */
const writeText = (tokens: number) => CONTEXT * READ + tokens * OUTPUT;

/** A rewrite after the fixed part, then cache reads of the smaller context. */
const rewritten = (size: number, requests: number) =>
  FIXED * READ + (size - FIXED) * WRITE + (requests - 1) * size * READ;

const options = {
  "Keep all": (r: number) => r * CONTEXT * READ,
  "Clear tool results": (r: number) => rewritten(CONTEXT - TOOL_RESULTS, r),
  Summarize: (r: number) => writeText(SUMMARY) + rewritten(FIXED + SUMMARY, r),
  "Handoff note": (r: number) => writeText(NOTE) + rewritten(FIXED + NOTE, r),
};

const requests = [1, 4, 7, 10, 13, 16, 19];
console.log("requests", requests.join(", "));
for (const [name, cost] of Object.entries(options)) {
  const values = requests.map(r => Math.round(cost(r)) / 1000);
  const first = Array.from({ length: 100 }, (_, i) => i + 1).find(
    r => cost(r) < options["Keep all"](r),
  );
  console.log(
    `${name}: [${values.join(", ")}] thousand; R=1 ${Math.round(cost(1))}, R=5 ${Math.round(cost(5))}, R=20 ${Math.round(cost(20))}; beats keeping all from request ${first ?? "never"}`,
  );
}

assert.equal(Math.round(options["Clear tool results"](1)), 64_500);
assert.equal(Math.round(options.Summarize(1)), 43_000);
assert(options["Clear tool results"](6) > options["Keep all"](6));
assert(options["Clear tool results"](7) < options["Keep all"](7));

// Clearing again with the 0.05 cache read price of Claude Sonnet 5.6.
const LOW_READ = 0.05;
const clearLow = (r: number) =>
  FIXED * LOW_READ +
  (CONTEXT - TOOL_RESULTS - FIXED) * WRITE +
  (r - 1) * (CONTEXT - TOOL_RESULTS) * LOW_READ;
assert(clearLow(13) > 13 * CONTEXT * LOW_READ);
assert(clearLow(14) < 14 * CONTEXT * LOW_READ);

// Cold cache: the summary call pays the whole old context at the input price,
// and every first request writes its context again.
const coldSummaryCall = CONTEXT + SUMMARY * OUTPUT;
const coldKeep = CONTEXT * WRITE;
const coldClear = (CONTEXT - TOOL_RESULTS) * WRITE;
assert.equal(coldSummaryCall, 180_000);
assert.equal(coldKeep, 200_000);
assert.equal(coldClear, 87_500);
console.log(
  "cold: summary call",
  coldSummaryCall,
  "keep",
  coldKeep,
  "clear",
  coldClear,
);
