import assert from "node:assert/strict";
/**
 * Reproducible numbers for
 * `content/system-design/interview-problems/file-sync.md`.
 *
 * Run: `node scripts/experiments/file-sync.ts`
 *
 * How many bytes must be uploaded after a small edit to a large file, with
 * fixed-size blocks and with content-defined chunks. Scaled down: a 64 MiB file
 * and 64 KiB blocks stand for a 4 GiB file and 4 MiB blocks, so read the
 * results in blocks, not in bytes.
 *
 * Content-defined chunking: a gear rolling hash (as in FastCDC), a boundary
 * where the hash falls under a threshold, at least 1/4 and at most 4 times the
 * target size. Deterministic: seeded generator, no other randomness.
 */
import { createHash } from "node:crypto";

const SIZE = 64 * 1024 * 1024;
const TARGET = 64 * 1024;
const MIN = TARGET / 4;
const MAX = TARGET * 4;
const TRIALS = 40;

let state = 0x9e3779b9;
const random = () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state >>> 0;
};

const gear = Uint32Array.from({ length: 256 }, random);
const file = Buffer.from(Uint32Array.from({ length: SIZE / 4 }, random).buffer);

/** Finds the end offset of every chunk. */
type Cut = (data: Buffer) => number[];

function fixed(data: Buffer) {
  const ends = [];
  for (let end = TARGET; end < data.length; end += TARGET) ends.push(end);
  return [...ends, data.length];
}

function contentDefined(data: Buffer) {
  const threshold = 2 ** 32 / (TARGET - MIN);
  const ends = [];
  let start = 0;
  let hash = 0;
  for (let i = 0; i < data.length; i++) {
    hash = ((hash << 1) + gear[data[i]]) >>> 0;
    const length = i + 1 - start;
    if ((length >= MIN && hash < threshold) || length >= MAX) {
      ends.push(i + 1);
      start = i + 1;
      hash = 0;
    }
  }
  if (start < data.length) ends.push(data.length);
  return ends;
}

function chunks(data: Buffer, cut: Cut) {
  let start = 0;
  return cut(data).map(end => {
    const bytes = data.subarray(start, end);
    start = end;
    return {
      id: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
    };
  });
}

/** Chunks of `after` that the server does not already hold. */
function upload(known: Set<string>, after: Buffer, cut: Cut) {
  const missing = chunks(after, cut).filter(chunk => !known.has(chunk.id));
  return {
    count: missing.length,
    bytes: missing.reduce((sum, chunk) => sum + chunk.size, 0),
  };
}

const fresh = (length: number) =>
  Buffer.from(Array.from({ length }, () => random() & 255));
const insert = (at: number, bytes: Buffer) =>
  Buffer.concat([file.subarray(0, at), bytes, file.subarray(at)]);
const overwrite = (at: number, bytes: Buffer) => {
  const copy = Buffer.from(file);
  bytes.copy(copy, at);
  return copy;
};
const anywhere = () => random() % (SIZE - 1024);

const edits: [string, () => Buffer, number][] = [
  [
    "overwrite 1 KiB in place",
    () => overwrite(anywhere(), fresh(1024)),
    TRIALS,
  ],
  ["append 1 KiB", () => insert(SIZE, fresh(1024)), 1],
  ["insert 1 byte at the start", () => insert(0, fresh(1)), 1],
  ["insert 1 byte anywhere", () => insert(anywhere(), fresh(1)), TRIALS],
];

for (const [name, cut] of [
  ["fixed", fixed],
  ["content-defined", contentDefined],
] as const) {
  const before = chunks(file, cut);
  const known = new Set(before.map(chunk => chunk.id));
  console.log(
    `\n${name}: ${before.length} chunks, mean ${(SIZE / before.length / 1024).toFixed(1)} KiB`,
  );
  assert.equal(upload(known, file, cut).count, 0);
  for (const [label, edit, trials] of edits) {
    let count = 0;
    let bytes = 0;
    for (let i = 0; i < trials; i++) {
      const result = upload(known, edit(), cut);
      count += result.count;
      bytes += result.bytes;
    }
    console.log(
      `  ${label}: ${(count / trials).toFixed(2)} chunks, ${(bytes / trials / TARGET).toFixed(2)} target sizes to upload`,
    );
  }
}
