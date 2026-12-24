/**
 * Reproducible numbers for
 * `content/system-design/core-technologies/amazon-s3.md`.
 *
 * Run: `node scripts/experiments/amazon-s3.ts`
 *
 * 1. Limits: the largest object the documented multipart limits allow, and how
 *    many list requests it takes to enumerate a bucket.
 * 2. Worked example: a 20 GiB recording sent over a 50 Mbit/s uplink — parts,
 *    requests, and the bytes and seconds one failure costs, by part size.
 * 3. Worked example: the bytes that bypass the application servers, and the
 *    storage that abandoned uploads leave behind.
 *
 * The limits are quoted from the Amazon S3 User Guide ("Amazon S3 multipart
 * upload limits") and the Amazon S3 FAQs; the workload figures are givens of
 * the exercise. Deterministic: arithmetic only.
 */
const MIB = 2 ** 20;
const GIB = 2 ** 30;
const TIB = 2 ** 40;

const LIMITS = {
  minPart: 5 * MIB,
  maxPart: 5 * GIB,
  maxParts: 10_000,
  singlePut: 5 * GIB,
  listPage: 1_000,
};

const GIVENS = {
  largest: 20 * GIB,
  typical: 2 * GIB,
  uplinkBitsPerSecond: 50e6,
  uploadsPerDay: 3_000,
  abandonedShare: 0.05,
  abandonedAt: 0.5,
  abortAfterDays: 7,
};

const bytesPerSecond = GIVENS.uplinkBitsPerSecond / 8;
const round = (value: number, digits = 1) => Number(value.toFixed(digits));
const size = (bytes: number) =>
  bytes >= TIB
    ? `${round(bytes / TIB, 2)} TiB`
    : bytes >= GIB
      ? `${round(bytes / GIB, 2)} GiB`
      : `${round(bytes / MIB, 2)} MiB`;
const duration = (seconds: number) =>
  seconds >= 60 ? `${round(seconds / 60)} min` : `${round(seconds)} s`;

console.log("Limits");
const largest = LIMITS.maxParts * LIMITS.maxPart;
console.log(
  `largest object: ${LIMITS.maxParts} parts x ${size(LIMITS.maxPart)} = ${largest / GIB} GiB = ${size(largest)}`,
);
const keys = 100_000_000;
console.log(
  `listing ${keys} keys at ${LIMITS.listPage} per page: ${keys / LIMITS.listPage} requests`,
);

console.log("\nOne failure while uploading the largest recording");
console.log(
  `object ${size(GIVENS.largest)}, uplink ${GIVENS.uplinkBitsPerSecond / 1e6} Mbit/s = ${bytesPerSecond / 1e6} MB/s`,
);
console.log(
  `single PUT allowed: ${GIVENS.largest <= LIMITS.singlePut} (limit ${size(LIMITS.singlePut)}); whole upload takes ${duration(GIVENS.largest / bytesPerSecond)}`,
);
console.log("part\tparts\trequests\tre-sent\ttime to re-send");
for (const part of [5 * MIB, 64 * MIB, GIB]) {
  const parts = Math.ceil(GIVENS.largest / part);
  const legal =
    part >= LIMITS.minPart &&
    part <= LIMITS.maxPart &&
    parts <= LIMITS.maxParts;
  console.log(
    `${size(part)}\t${parts}\t${parts + 2}\t${size(part)}\t${duration(part / bytesPerSecond)}${legal ? "" : "\tILLEGAL"}`,
  );
}
console.log(
  `typical ${size(GIVENS.typical)} recording: ${Math.ceil(GIVENS.typical / (64 * MIB))} parts of 64 MiB; a single PUT restart re-sends ${size(GIVENS.typical)} = ${duration(GIVENS.typical / bytesPerSecond)}`,
);
console.log(
  `largest object with 64 MiB parts: ${size(64 * MIB * LIMITS.maxParts)}`,
);
console.log(
  `smallest part that fits ${size(GIVENS.largest)} in ${LIMITS.maxParts} parts: ${size(GIVENS.largest / LIMITS.maxParts)} (below the ${size(LIMITS.minPart)} minimum, so the minimum decides)`,
);

console.log("\nBytes that bypass the application servers");
const daily = GIVENS.uploadsPerDay * GIVENS.typical;
console.log(
  `${GIVENS.uploadsPerDay} uploads x ${size(GIVENS.typical)} = ${daily / GIB} GiB a day = ${round((daily * 8) / 86_400 / 1e6, 0)} Mbit/s on average`,
);

console.log("\nAbandoned uploads");
const orphanedPerDay =
  GIVENS.uploadsPerDay *
  GIVENS.abandonedShare *
  GIVENS.abandonedAt *
  GIVENS.typical;
console.log(
  `${GIVENS.uploadsPerDay} x ${GIVENS.abandonedShare} x ${GIVENS.abandonedAt} x ${size(GIVENS.typical)} = ${orphanedPerDay / GIB} GiB of parts a day`,
);
console.log(
  `after 30 days with no rule: ${(orphanedPerDay * 30) / GIB} GiB; with an abort rule at ${GIVENS.abortAfterDays} days: at most ${(orphanedPerDay * GIVENS.abortAfterDays) / GIB} GiB`,
);
