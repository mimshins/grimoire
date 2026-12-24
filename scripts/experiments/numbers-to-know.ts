/**
 * Reproducible arithmetic for
 * `content/system-design/core-concepts/numbers-to-know.md`.
 *
 * Run: `node scripts/experiments/numbers-to-know.ts`
 *
 * 1. The latency ladder: each quoted time as a multiple of a main-memory
 *    reference, and rescaled so that a memory reference takes one second.
 * 2. Time conversions: seconds per day and year, and requests per second from
 *    a daily volume. Data sizes: binary units against their decimal twins.
 * 3. Error compounding: how far the product of several inputs lands from the
 *    truth when each input is off by a factor of up to 2 in either direction.
 * 4. The worked example: a voice-message service sized from six givens.
 *
 * The inputs of 1 are quoted from the sources cited in the entry; everything
 * else is derived here. Deterministic: the simulation uses a seeded generator.
 */
const NS = 1;
const US = 1_000;
const MS = 1_000_000;

const LADDER: [string, number][] = [
  ["L1 cache reference", 0.5 * NS],
  ["Branch mispredict", 5 * NS],
  ["L2 cache reference", 7 * NS],
  ["Mutex lock/unlock", 25 * NS],
  ["Main memory reference", 100 * NS],
  ["Compress 1K bytes with Zippy", 3 * US],
  ["Send 2K bytes over 1 Gbps network", 20 * US],
  ["Read 1 MB sequentially from memory", 250 * US],
  ["Round trip within same datacenter", 500 * US],
  ["Disk seek", 10 * MS],
  ["Read 1 MB sequentially from disk", 20 * MS],
  ["Send packet CA->Netherlands->CA", 150 * MS],
];
const MEMORY = 100 * NS;

function duration(seconds: number) {
  if (seconds < 1) return `${Number((seconds * 1000).toPrecision(3))} ms`;
  if (seconds < 60) return `${Number(seconds.toPrecision(3))} s`;
  if (seconds < 3600) return `${Number((seconds / 60).toPrecision(3))} min`;
  if (seconds < 86_400) return `${Number((seconds / 3600).toPrecision(3))} h`;
  return `${Number((seconds / 86_400).toPrecision(3))} days`;
}

console.log("1. Latency ladder, relative to a main-memory reference");
console.log("operation\tns\tx memory\tif memory took 1 s");
for (const [name, ns] of LADDER) {
  const ratio = ns / MEMORY;
  console.log(`${name}\t${ns}\t${ratio}\t${duration(ratio)}`);
}

const time = Object.fromEntries(LADDER);
const ratios: [string, number][] = [
  ["memory reference / L1 reference", MEMORY / time["L1 cache reference"]],
  [
    "datacenter round trip / memory reference",
    time["Round trip within same datacenter"] / MEMORY,
  ],
  [
    "disk seek / datacenter round trip",
    time["Disk seek"] / time["Round trip within same datacenter"],
  ],
  [
    "cross-continent / datacenter round trip",
    time["Send packet CA->Netherlands->CA"] /
      time["Round trip within same datacenter"],
  ],
  [
    "cross-continent round trip / disk seek",
    time["Send packet CA->Netherlands->CA"] / time["Disk seek"],
  ],
  [
    "1 MB from disk / 1 MB from memory",
    time["Read 1 MB sequentially from disk"] /
      time["Read 1 MB sequentially from memory"],
  ],
];
console.log("\nRatios between rungs");
for (const [name, value] of ratios) console.log(`${name}\t${value}x`);

console.log("\nRates implied by the ladder");
console.log(
  `memory, sequential\t${1e9 / time["Read 1 MB sequentially from memory"]} MB/s`,
);
console.log(
  `disk, sequential\t${1e9 / time["Read 1 MB sequentially from disk"]} MB/s`,
);
console.log(`disk, random\t${1e9 / time["Disk seek"]} seeks/s`);
console.log(
  `serial round trips in one second, same datacenter\t${1e9 / time["Round trip within same datacenter"]}`,
);
console.log(
  `serial round trips in one second, cross-continent\t${(1e9 / time["Send packet CA->Netherlands->CA"]).toFixed(1)}`,
);

const DAY = 24 * 60 * 60;
const YEAR = 365 * DAY;
console.log("\n2. Time conversions");
console.log(`seconds per day\t${DAY}`);
console.log(`seconds per 365-day year\t${YEAR}`);
console.log(`1 million per day\t${(1e6 / DAY).toFixed(2)} per second`);
console.log(`1 billion per day\t${(1e9 / DAY).toFixed(0)} per second`);
console.log(
  `rounding a day to 100,000 s understates rates by\t${((1 - DAY / 1e5) * 100).toFixed(1)}%`,
);
console.log(`1 per second\t${DAY} per day, ${YEAR} per year`);
console.log("\nData sizes: binary and decimal units");
console.log("power\tbytes\tdecimal twin\tbinary is larger by");
for (const [power, binary, decimal] of [
  [10, "KiB", "kB"],
  [20, "MiB", "MB"],
  [30, "GiB", "GB"],
  [40, "TiB", "TB"],
  [50, "PiB", "PB"],
] as const) {
  const bytes = 2 ** power;
  const twin = 10 ** ((power / 10) * 3);
  console.log(
    `2^${power} (${binary})\t${bytes}\t10^${(power / 10) * 3} (${decimal})\t${((bytes / twin - 1) * 100).toFixed(1)}%`,
  );
}
console.log(`2^32\t${2 ** 32}`);
console.log(`2^64\t${(2 ** 64).toExponential(2)}`);

/** Mulberry32: a small seeded generator, so every run prints the same table. */
function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RUNS = 200_000;
const random = generator(2026);
console.log(
  "\n3. Error factor of a product when each input is off by up to 2x either way",
);
console.log(
  "(each input's error is 2^u, u uniform in [-1, 1], independent; 200,000 runs)",
);
console.log("inputs\tmedian\t90th percentile\tworst case");
for (let inputs = 1; inputs <= 6; inputs++) {
  const factors = new Float64Array(RUNS);
  for (let run = 0; run < RUNS; run++) {
    let exponent = 0;
    for (let i = 0; i < inputs; i++) exponent += random() * 2 - 1;
    factors[run] = 2 ** Math.abs(exponent);
  }
  factors.sort();
  const at = (share: number) => factors[Math.floor(share * RUNS)].toFixed(1);
  console.log(`${inputs}\t${at(0.5)}\t${at(0.9)}\t${2 ** inputs}`);
}

console.log("\n4. Worked example: a voice-message service");
const given = {
  users: 10_000_000,
  messagesPerUser: 5,
  bytesPerMessage: 200_000,
  peakFactor: 3,
  years: 2,
  copies: 3,
  metadataBytes: 1_000,
  playsPerMessage: 4,
};
const messages = given.users * given.messagesPerUser;
const writes = messages / DAY;
const audioPerDay = messages * given.bytesPerMessage;
const audioPerYear = audioPerDay * 365;
const stored = audioPerYear * given.years * given.copies;
const bandwidth = (audioPerDay * 8) / DAY;
const metadataPerDay = messages * given.metadataBytes;
const metadataPerYear = metadataPerDay * 365;
const relationLimit = 4_294_967_295 * 8192;
const volume = 64 * 2 ** 40;
const plays = writes * given.playsPerMessage;

const fixed = (value: number, digits = 1) => value.toFixed(digits);
console.log(`messages per day\t${messages}`);
console.log(`average uploads\t${fixed(writes)} per second`);
console.log(
  `mental shortcut (day = 100,000 s)\t${messages / 1e5} per second (${fixed((1 - messages / 1e5 / writes) * 100)}% low)`,
);
console.log(`peak uploads\t${fixed(writes * given.peakFactor, 0)} per second`);
console.log(`audio per day\t${audioPerDay / 1e12} TB`);
console.log(`audio per year\t${fixed(audioPerYear / 1e15, 2)} PB`);
console.log(
  `stored after ${given.years} years, ${given.copies} copies\t${fixed(stored / 1e15)} PB`,
);
console.log(`average upload bandwidth\t${fixed(bandwidth / 1e6, 0)} Mbps`);
console.log(
  `peak upload bandwidth\t${fixed((bandwidth * given.peakFactor) / 1e9, 2)} Gbps`,
);
console.log(
  `cross-check, rate x size\t${fixed((writes * given.bytesPerMessage) / 1e6)} MB/s = ${fixed((writes * given.bytesPerMessage * 8) / 1e6, 0)} Mbps`,
);
console.log(
  `average and peak plays\t${fixed(plays, 0)} and ${fixed(plays * given.peakFactor, 0)} per second`,
);
console.log(
  `peak playback bandwidth\t${fixed((bandwidth * given.playsPerMessage * given.peakFactor) / 1e9, 1)} Gbps`,
);
console.log(
  `one 64 TiB volume\t${fixed(volume / 1e12)} TB, full in ${fixed(volume / audioPerDay)} days of audio`,
);
console.log(`metadata per day\t${metadataPerDay / 1e9} GB`);
console.log(`metadata per year\t${fixed(metadataPerYear / 1e12, 2)} TB`);
console.log(
  `PostgreSQL relation limit\t${fixed(relationLimit / 1e12)} TB (${fixed(relationLimit / 2 ** 40, 0)} TiB), reached in ${fixed(relationLimit / metadataPerYear)} years`,
);
console.log(
  `if messages are 2x larger\t${(audioPerDay * 2) / 1e12} TB per day, ${fixed((bandwidth * 2 * given.peakFactor) / 1e9, 2)} Gbps at peak, volume full in ${fixed(volume / (audioPerDay * 2))} days`,
);
