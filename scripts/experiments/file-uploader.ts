// Numbers for content/frontend-engineering/interview-problems/file-uploader.md.
// Model (a given of the exercise): connection drops arrive at random, on
// average one every DROP seconds, and one drop kills every request in flight.
import assert from "node:assert/strict";

const FILE = 5e9; // bytes
const RATE = 1e6; // bytes a second (8 Mbit/s)
const DROP = 600; // seconds
const MIB = 1024 ** 2;
const STREAMS = 4;

const chance = (seconds: number) => Math.exp(-seconds / DROP);
// Expected time until one unbroken stretch of `seconds` fits between drops.
const expected = (seconds: number) => (Math.exp(seconds / DROP) - 1) * DROP;

for (const size of [FILE, 1e8]) {
  const t = size / RATE;
  console.log(
    `whole ${size / 1e6} MB: ${t} s, succeeds ${(chance(t) * 100).toPrecision(3)}% (1 in ${(1 / chance(t)).toFixed(0)}),`,
    `expected ${expected(t).toFixed(0)} s = ${(expected(t) / 86400).toFixed(1)} days, ${((expected(t) * RATE) / 1e9).toFixed(1)} GB sent`,
  );
}

for (const mib of [5, 8, 16, 32, 64, 128, 256]) {
  const t = (mib * MIB * STREAMS) / RATE; // the streams share the uplink
  const factor = expected(t) / t;
  console.log(
    `${mib} MiB: ${Math.ceil(FILE / (mib * MIB))} parts, ${t.toFixed(0)} s a part, chance ${(chance(t) * 100).toFixed(0)}%,`,
    `total ${(((FILE / RATE) * factor) / 60).toFixed(0)} min (+${((factor - 1) * 100).toFixed(1)}%)`,
  );
}

console.log(`drops during 5 GB: ${(FILE / RATE / DROP).toFixed(1)}`);
console.log(`in flight lost per drop: ${(STREAMS * 8) / 2} MiB`);
console.log(`10,000-part floor: ${(FILE / 10_000 / MIB).toFixed(2)} MiB`);
console.log(`hash buffers: ${STREAMS * 8} MiB`);

const perDay = 1000 * 500e6;
console.log(
  `through your servers: ${perDay / 1e9} GB a day, ${((perDay * 8) / 86400 / 1e6).toFixed(0)} Mbit/s average`,
);
const orphaned = 1000 * 0.05 * 250e6;
console.log(
  `orphaned: ${orphaned / 1e9} GB a day, ${(orphaned * 7) / 1e9} GB with a 7-day rule, ${(orphaned * 365) / 1e12} TB a year without`,
);
console.log(
  `decoded 6000x4000 photo: ${(6000 * 4000 * 4) / 1e6} MB, 100 of them ${(6000 * 4000 * 400) / 1e9} GB`,
);

assert(Math.ceil(FILE / (8 * MIB)) <= 10_000);
