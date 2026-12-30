import assert from "node:assert/strict";
/**
 * Reproducible numbers for
 * `content/system-design/interview-problems/file-sync.md`.
 *
 * Run: `node scripts/experiments/file-sync.ts`
 *
 * How many bytes must be uploaded after a small edit to a large file, with
 * fixed-size blocks and with content-defined chunks. Scaled down 64 times: a
 * 16 MiB file, 64 KiB blocks, and a 64-byte overwrite stand for a 1 GiB file,
 * 4 MiB blocks, and a 4 KiB overwrite. So read the results in blocks, not in
 * bytes. Each trial starts the file at another offset of the random data.
 *
 * Content-defined chunking: a gear rolling hash (as in FastCDC), a boundary
 * where the hash falls under a threshold, at least 1/4 and at most 4 times the
 * target size. Deterministic: seeded generator, no other randomness.
 */
import { createHash } from "node:crypto";

const SIZE = 16 * 1024 * 1024;
const TARGET = 64 * 1024;
const MIN = TARGET / 4;
const MAX = TARGET * 4;
const TRIALS = 200;
const OVERWRITE = 64;

let state = 0x9e3779b9;
const random = () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state >>> 0;
};

const gear = Uint32Array.from({ length: 256 }, random);
const source = Buffer.from(
  Uint32Array.from({ length: SIZE / 4 }, random).buffer,
);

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
const insert = (file: Buffer, at: number, bytes: Buffer) =>
  Buffer.concat([file.subarray(0, at), bytes, file.subarray(at)]);
const overwrite = (file: Buffer, at: number, bytes: Buffer) => {
  const copy = Buffer.from(file);
  bytes.copy(copy, at);
  return copy;
};
const anywhere = () => random() % (SIZE - OVERWRITE);

const edits: [string, (file: Buffer) => Buffer][] = [
  [
    `overwrite ${OVERWRITE} bytes in place`,
    file => overwrite(file, anywhere(), fresh(OVERWRITE)),
  ],
  [`append ${OVERWRITE} bytes`, file => insert(file, SIZE, fresh(OVERWRITE))],
  ["insert 1 byte at the start", file => insert(file, 0, fresh(1))],
  ["insert 1 byte anywhere", file => insert(file, anywhere(), fresh(1))],
];

for (const [name, cut] of [
  ["fixed", fixed],
  ["content-defined", contentDefined],
] as const) {
  let pieces = 0;
  const totals = edits.map(() => ({ count: 0, bytes: 0 }));
  for (let i = 0; i < TRIALS; i++) {
    const from = random() % SIZE;
    const file = Buffer.concat([
      source.subarray(from),
      source.subarray(0, from),
    ]);
    const before = chunks(file, cut);
    const known = new Set(before.map(chunk => chunk.id));
    pieces += before.length;
    if (i === 0) assert.equal(upload(known, file, cut).count, 0);
    for (const [index, [, edit]] of edits.entries()) {
      const result = upload(known, edit(file), cut);
      totals[index].count += result.count;
      totals[index].bytes += result.bytes;
    }
  }
  console.log(
    `\n${name}: ${(pieces / TRIALS).toFixed(0)} chunks, mean ${((SIZE * TRIALS) / pieces / 1024).toFixed(1)} KiB`,
  );
  for (const [index, [label]] of edits.entries()) {
    const { count, bytes } = totals[index];
    console.log(
      `  ${label}: ${(count / TRIALS).toFixed(2)} chunks, ${(bytes / TRIALS / TARGET).toFixed(2)} target sizes to upload`,
    );
  }
}
