// Cost of one question: send the whole corpus, or retrieve passages.
// All sizes and prices are givens of the worked example in the entry.
import assert from "node:assert/strict";

const CORPUS = 600_000;
const INSTRUCTIONS = 1_000;
const QUESTION = 200;
const PASSAGE = 500;
const K = 10;
const INPUT = 2; // dollars per million input tokens
const CACHED = 0.2; // dollars per million cached input tokens
const PER_DAY = 10_000;

const dollars = (fresh: number, cached = 0) =>
  (fresh * INPUT + cached * CACHED) / 1_000_000;

const rows: [string, number, number][] = [
  [
    "whole corpus",
    INSTRUCTIONS + CORPUS + QUESTION,
    dollars(INSTRUCTIONS + CORPUS + QUESTION),
  ],
  [
    "whole corpus, cached",
    INSTRUCTIONS + CORPUS + QUESTION,
    dollars(QUESTION, INSTRUCTIONS + CORPUS),
  ],
  [
    `retrieve ${K} passages`,
    INSTRUCTIONS + K * PASSAGE + QUESTION,
    dollars(INSTRUCTIONS + K * PASSAGE + QUESTION),
  ],
];
for (const [name, tokens, cost] of rows)
  console.log(
    `${name}: ${tokens} tokens, $${cost.toFixed(4)} per question, $${Math.round(cost * PER_DAY)} per day`,
  );

// Corpus size at which a fully cached corpus costs the same as retrieval.
const retrieval = dollars(INSTRUCTIONS + K * PASSAGE + QUESTION);
const even = (retrieval * 1_000_000 - QUESTION * INPUT) / CACHED - INSTRUCTIONS;
console.log(`break-even corpus: ${Math.round(even)} tokens`);
assert.ok(Math.abs(dollars(QUESTION, INSTRUCTIONS + even) - retrieval) < 1e-12);
