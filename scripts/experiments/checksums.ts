/**
 * Reproducible data for `content/system-design/networking-and-security/checksums.md`
 * and its figure, `site/assets/figures/checksum-catch.ts`.
 *
 * Run: `node scripts/experiments/checksums.ts`
 *
 * 1. Test vectors: each algorithm is checked against published values —
 *    CRC-32 and CRC-32C against the CRC RevEng catalogue's check values
 *    (CRC-32/ISO-HDLC and CRC-32/ISCSI over "123456789") and RFC 3720 B.4,
 *    the Internet checksum against the worked example in RFC 1071 section 3,
 *    SHA-256 against the "abc" example of FIPS 180.
 * 2. The figure's block and its corruptions: which check catches each one.
 * 3. Worked example: undetected corruptions per year, and scrub bandwidth.
 *
 * Deterministic: fixed inputs, no randomness.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const table = (poly: number) =>
  Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? poly ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
const IEEE = table(0xedb88320);
const CASTAGNOLI = table(0x82f63b78);
const crc = (t: number[], bytes: Iterable<number>) => {
  let c = 0xffffffff;
  for (const b of bytes) c = t[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const crc32 = (bytes: Iterable<number>) => crc(IEEE, bytes);
const crc32c = (bytes: Iterable<number>) => crc(CASTAGNOLI, bytes);
const byteSum = (bytes: number[]) =>
  bytes.reduce((s, b) => (s + b) & 0xffff, 0);
function internet(bytes: number[]) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    sum += (bytes[i] << 8) | (bytes[i + 1] ?? 0);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  return ~sum & 0xffff;
}
const sha256 = (bytes: Iterable<number>) =>
  createHash("sha256").update(Uint8Array.from(bytes)).digest("hex");

const text = (s: string) => Buffer.from(s, "latin1");
const hex = (n: number, width: number) => n.toString(16).padStart(width, "0");

assert.equal(crc32(text("123456789")), 0xcbf43926);
assert.equal(crc32c(text("123456789")), 0xe3069283);
assert.equal(crc32c(new Uint8Array(32)), 0x8a9136aa);
assert.equal(crc32c(new Uint8Array(32).fill(0xff)), 0x62a8ab43);
assert.equal(crc32c(Uint8Array.from({ length: 32 }, (_, i) => i)), 0x46dd794e);
const rfc1071 = [0x00, 0x01, 0xf2, 0x03, 0xf4, 0xf5, 0xf6, 0xf7];
assert.equal(~internet(rfc1071) & 0xffff, 0xddf2);
assert.equal(
  sha256(text("abc")),
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
);
console.log("Test vectors: all pass\n");

const BLOCK = [
  0x47, 0x52, 0x4d, 0x31, 0x00, 0x01, 0x00, 0x20, 0x00, 0x00, 0x30, 0x39, 0xff,
  0xff, 0x00, 0x00, 0x00, 0x00, 0xc3, 0x50, 0x45, 0x55, 0x52, 0x00, 0x6f, 0x6b,
  0x21, 0x0a, 0x12, 0x34, 0xab, 0xcd,
];
const checks = {
  "byte sum": byteSum,
  internet,
  "crc-32": crc32,
  "sha-256": sha256,
};
const flip = (b: number[], at: number, bit: number) =>
  b.with(at, b[at] ^ (1 << bit));
const swap = (b: number[], i: number, j: number) =>
  b.with(i, b[j]).with(j, b[i]);
const CASES = {
  "flip 1 bit, byte 9 bit 3": (b: number[]) => flip(b, 9, 3),
  "flip 1 bit, byte 30 bit 0": (b: number[]) => flip(b, 30, 0),
  "flip 2 bits, bit 4 of bytes 10 and 23": (b: number[]) =>
    flip(flip(b, 10, 4), 23, 4),
  "flip 2 bits, bit 4 of bytes 10 and 18": (b: number[]) =>
    flip(flip(b, 10, 4), 18, 4),
  "swap bytes 0 and 1": (b: number[]) => swap(b, 0, 1),
  "swap bytes 2 and 26": (b: number[]) => swap(b, 2, 26),
  "zero bytes 12-15": (b: number[]) =>
    b.map((v, i) => (i >= 12 && i <= 15 ? 0 : v)),
  "zero bytes 24-27": (b: number[]) =>
    b.map((v, i) => (i >= 24 && i <= 27 ? 0 : v)),
};
console.log("Figure block, original values");
for (const [name, f] of Object.entries(checks)) {
  const v = f(BLOCK);
  console.log(
    `  ${name}\t${typeof v === "string" ? v.slice(0, 8) : hex(v, 8)}`,
  );
}
console.log("Figure cases (caught / MISSED)");
for (const [label, corrupt] of Object.entries(CASES)) {
  const after = corrupt(BLOCK);
  const verdicts = Object.entries(checks).map(
    ([name, f]) => `${name}: ${f(after) === f(BLOCK) ? "MISSED" : "caught"}`,
  );
  console.log(`  ${label}\t${verdicts.join(", ")}`);
}

const SEGMENTS_PER_DAY = 2_000_000;
const CORRUPT_ONE_IN = 100_000;
const perYear = (SEGMENTS_PER_DAY / CORRUPT_ONE_IN) * 365;
console.log("\nWorked example");
console.log(`corrupted segments per year\t${perYear}`);
for (const [label, bits] of [
  ["16-bit check, uniform data", 16],
  ["16-bit check, 1 in 2^10", 10],
  ["32-bit check", 32],
] as const) {
  const missed = perYear / 2 ** bits;
  console.log(`undetected per year, ${label}\t${missed.toPrecision(2)}`);
}
console.log(
  `years per undetected segment, 32-bit check\t${Math.round(2 ** 32 / perYear)}`,
);
const SEGMENT_MB = 4;
const RETENTION_DAYS = 90;
const REPLICAS = 3;
const NODES = 60;
const SCRUB_DAYS = 14;
const storedTB =
  (SEGMENTS_PER_DAY * SEGMENT_MB * RETENTION_DAYS * REPLICAS) / 1e6;
const fleetMBs = (storedTB * 1e6) / (SCRUB_DAYS * 86_400);
console.log(`stored, all replicas\t${storedTB} TB`);
console.log(`scrub read rate, fleet\t${fleetMBs.toFixed(0)} MB/s`);
console.log(`scrub read rate, per node\t${(fleetMBs / NODES).toFixed(1)} MB/s`);
