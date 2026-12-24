/**
 * Worked-example arithmetic for the Data Lakes entry. Run:
 * `node scripts/experiments/data-lakes.ts`
 *
 * A model, not a measurement. The workload figures are givens of the exercise.
 * The object-store latency and throughput are the middle of the ranges in the
 * Delta Lake paper (VLDB 2020): 5–10 ms per read, 50–100 MB/s.
 */
import assert from "node:assert/strict";

const DAY_MB = 36_000;
const COMMITS_PER_DAY = 24 * 60;
const FILES_PER_COMMIT = 10;
const COLUMN_SHARE = 0.1;
const COLUMNS_READ = 3;
const ROW_GROUP_MB = 128;
const LATENCY_S = 0.0075;
const MB_PER_S = 75;
const READERS = 32;
const RETENTION_DAYS = 7;
const TABLE_DAYS = 30;

/** One footer read per file, then one read per column per row group. */
function scan(fileMb: number) {
  const files = Math.ceil(DAY_MB / fileMb);
  const requests =
    files * (1 + COLUMNS_READ * Math.ceil(fileMb / ROW_GROUP_MB));
  const waiting = requests * LATENCY_S;
  const moving = (DAY_MB * COLUMN_SHARE) / MB_PER_S;
  return { files, requests, seconds: (waiting + moving) / READERS, waiting };
}

const smallMb = DAY_MB / (COMMITS_PER_DAY * FILES_PER_COMMIT);
assert.equal(smallMb, 2.5);
for (const fileMb of [smallMb, 25, 125, 500]) {
  const r = scan(fileMb);
  console.log(
    `${fileMb} MB: ${r.files} files, ${r.requests} requests, ` +
      `${r.waiting.toFixed(1)} s waiting, ${r.seconds.toFixed(1)} s per query`,
  );
}

const oneHourSmall = 60 * FILES_PER_COMMIT;
const snapshots = (COMMITS_PER_DAY + 24) * RETENTION_DAYS;
const retainedGb = (DAY_MB * RETENTION_DAYS) / 1000;
const tableGb = (DAY_MB * TABLE_DAYS) / 1000;
const rewriteGb = (200 * 500) / 1000;
console.log(
  `small files waiting for the next compaction: up to ${oneHourSmall}`,
);
console.log(`snapshots retained: ${snapshots}`);
console.log(`replaced small files kept: ${retainedGb} GB beside ${tableGb} GB`);
console.log(`delete one user, 200 files of 500 MB: rewrite ${rewriteGb} GB`);

assert.equal(scan(smallMb).files, 14_400);
assert.ok(scan(500).seconds < scan(smallMb).seconds / 8);
