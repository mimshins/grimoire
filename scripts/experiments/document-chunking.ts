// Chunk arithmetic for content/ai-engineering/retrieval/document-chunking.md.
// Every input is a given of the worked example. Run: node <this file>
import assert from "node:assert/strict";

const DOCS = 2000;
const DOC_TOKENS = 5000;
const ANSWER_TOKENS = 80;
const VECTOR_BYTES = 1024 * 4;
const TOP_K = 5;
const CONTEXT_TOKENS = 80;

/** Start and end of each fixed-size chunk; the last one stops at the end. */
function cut(length: number, size: number, overlap: number) {
  const spans: [number, number][] = [];
  for (let start = 0; ; start += size - overlap) {
    spans.push([start, Math.min(start + size, length)]);
    if (start + size >= length) return spans;
  }
}

/** Share of answer positions, away from the ends, that one chunk holds whole. */
const wholeShare = (size: number, overlap: number, answer: number) =>
  Math.min(1, (size - answer + 1) / (size - overlap));

// The formula must agree with counting every position in a long document.
for (const [size, overlap] of [
  [800, 400],
  [400, 0],
  [200, 0],
  [200, 80],
]) {
  const step = size - overlap;
  const spans = cut(step * 100 + size, size, overlap);
  let whole = 0;
  for (let at = step * 10; at < step * 90; at++)
    if (spans.some(([a, b]) => a <= at && at + ANSWER_TOKENS <= b)) whole++;
  assert.equal(whole / (step * 80), wholeShare(size, overlap, ANSWER_TOKENS));
}

console.log(
  "size/overlap  chunks/doc  chunks  tokens embedded/doc  vectors MB  top-5 tokens  whole",
);
for (const [size, overlap] of [
  [800, 400],
  [400, 0],
  [200, 0],
  [200, 80],
]) {
  const spans = cut(DOC_TOKENS, size, overlap);
  const embedded = spans.reduce((sum, [a, b]) => sum + b - a, 0);
  console.log(
    `${size}/${overlap}`.padEnd(14),
    spans.length,
    spans.length * DOCS,
    embedded,
    ((spans.length * DOCS * VECTOR_BYTES) / 1e6).toFixed(1),
    TOP_K * size,
    `${(wholeShare(size, overlap, ANSWER_TOKENS) * 100).toFixed(1)}%`,
  );
}
console.log(
  "answer whole inside an 800-token parent:",
  `${(wholeShare(800, 0, ANSWER_TOKENS) * 100).toFixed(1)}%`,
);

// Contextual retrieval over 400-token chunks, without prompt caching.
const chunks = cut(DOC_TOKENS, 400, 0).length;
console.log("context calls", chunks * DOCS);
// Each call reads the document and one chunk. One document's chunks add up to
// the document again, because the last chunk is shorter than 400.
console.log("context input tokens", (chunks + 1) * DOC_TOKENS * DOCS);
console.log("context output tokens", chunks * CONTEXT_TOKENS * DOCS);
console.log("embedded tokens/doc", DOC_TOKENS + chunks * CONTEXT_TOKENS);

// Insert 10 tokens at the start of one document and count chunks with new text.
const doc = Array.from({ length: DOC_TOKENS }, (_, i) => `t${i}`);
const added = Array.from({ length: 10 }, (_, i) => `new${i}`);
const texts = (tokens: string[]) =>
  cut(tokens.length, 400, 0).map(([a, b]) => tokens.slice(a, b).join(" "));
const changed = (before: string[], after: string[]) => {
  const known = new Set(before);
  return after.filter(text => !known.has(text)).length;
};
const before = texts(doc);
const after = texts([...added, ...doc]);
console.log("fixed size: changed", changed(before, after), "of", after.length);

const sections = Array.from({ length: 10 }, (_, i) =>
  doc.slice(i * 500, (i + 1) * 500),
);
const edited = sections.map((s, i) => (i === 0 ? [...added, ...s] : s));
const bySection = edited.flatMap(texts);
console.log(
  "by section: changed",
  changed(sections.flatMap(texts), bySection),
  "of",
  bySection.length,
);
