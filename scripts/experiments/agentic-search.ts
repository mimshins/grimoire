// Token and time arithmetic behind content/ai-engineering/retrieval/agentic-search.md.
// Every constant is a given of the exercise. Run: node scripts/experiments/agentic-search.ts
import assert from "node:assert/strict";

const PREFIX = 2000; // instructions, tool definitions, question
const RESULT = 1500; // one search result set, or one file
const TOOL_CALL = 100; // output tokens that ask for a search
const ANSWER = 300;
const TTFT = 0.5; // seconds before a model call writes
const RATE = 100; // output tokens per second
const SEARCH = 0.3; // seconds per search

const modelTime = (tokens: number) => TTFT + tokens / RATE;
const oneShot = {
  input: PREFIX + RESULT,
  seconds: SEARCH + modelTime(ANSWER),
};

/** `searches` tool calls, then one call that answers. */
function agentic(searches: number, prefix = PREFIX) {
  const calls = Array.from(
    { length: searches + 1 },
    (_, i) => prefix + i * (RESULT + TOOL_CALL),
  );
  return {
    input: calls.reduce((a, b) => a + b, 0),
    largest: calls.at(-1)!,
    output: searches * TOOL_CALL + ANSWER,
    seconds: searches * (modelTime(TOOL_CALL) + SEARCH) + modelTime(ANSWER),
  };
}

const three = agentic(3);
console.log("one-shot", oneShot);
console.log("3 searches", three, "ratio", three.input / oneShot.input);
console.log("cached reads", three.input - three.largest, "new", three.largest);
for (const k of [1, 2, 3, 6, 10]) console.log(k, "searches", agentic(k).input);

// Just-in-time: 50 files of 2,000 tokens, or a 1,000-token list of their names.
const FILES = 50;
const FILE = 2000;
const upfront = PREFIX + FILES * FILE; // one call with everything loaded
const jit = [0, 1, 2, 3]
  .map(i => PREFIX + 1000 + i * (FILE + TOOL_CALL))
  .reduce((a, b) => a + b, 0);
console.log("upfront", upfront, "just-in-time", jit);

// A day of 10,000 questions, one in five multi-hop.
const all = 10_000;
const hard = 2000;
const day = {
  oneShot: all * oneShot.input,
  agentic: all * three.input,
  routed: (all - hard) * oneShot.input + hard * three.input,
  escalated: all * oneShot.input + hard * three.input,
};
console.log(day);
console.log("Gemini estimate ÷ one-shot", 250_000 / oneShot.input);

assert.equal(oneShot.input, 3500);
assert.equal(three.input, 17_600);
assert.equal(agentic(6).input, 47_600);
assert.equal(jit, 24_600);
assert.equal(upfront, 102_000);
