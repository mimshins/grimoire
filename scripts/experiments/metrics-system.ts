/**
 * Numbers for content/system-design/interview-problems/metrics-system.md.
 * The traffic and size inputs are givens of the exercise. The compression
 * sizes come from the Gorilla encoding rules applied to synthetic series.
 * Run: node scripts/experiments/metrics-system.ts
 */
const DAY = 86_400;
const SERVERS = 20_000;
const SERIES_PER_SERVER = 1_000;
const INTERVAL = 15;
const TEAMS = 100;
const BYTES_PER_SAMPLE = 2;
const BYTES_PER_SERIES_IN_MEMORY = 8_000;
const COPIES = 3;

const series = SERVERS * SERIES_PER_SERVER;
const perSecond = series / INTERVAL;
const perDay = perSecond * DAY;
console.log("series", series, "samples/s", Math.round(perSecond));
console.log("samples/day", perDay);
console.log("uncompressed TB/day", (perDay * 16) / 1e12);
console.log("compressed GB/day", (perDay * BYTES_PER_SAMPLE) / 1e9);
console.log("memory GB per copy", (series * BYTES_PER_SERIES_IN_MEMORY) / 1e9);

const teamSeries = series / TEAMS;
console.log(
  "per team: series",
  teamSeries,
  "samples/s",
  Math.round(perSecond / TEAMS),
  "memory GB",
  (teamSeries * BYTES_PER_SERIES_IN_MEMORY) / 1e9,
  "15 days GB",
  ((perDay / TEAMS) * 15 * BYTES_PER_SAMPLE) / 1e9,
  "395 days GB",
  ((perDay / TEAMS) * 395 * BYTES_PER_SAMPLE) / 1e9,
);

// Retention: raw 30 days, 5-minute 90 days, 1-hour 395 days. A rolled-up
// point keeps five numbers (count, sum, min, max, and last value or, for a
// counter, its restart-corrected rise).
const rolled = (step: number, days: number) =>
  series * (DAY / step) * days * 5 * BYTES_PER_SAMPLE;
const raw = perDay * 30 * BYTES_PER_SAMPLE;
const five = rolled(300, 90);
const hour = rolled(3600, 395);
console.log(
  "TB per copy: raw",
  raw / 1e12,
  "5m",
  five / 1e12,
  "1h",
  hour / 1e12,
);
console.log("TB per copy total", (raw + five + hour) / 1e12);
console.log("TB, 3 copies", ((raw + five + hour) * COPIES) / 1e12);
console.log(
  "TB, raw for 395 days, 1 copy",
  (perDay * 395 * BYTES_PER_SAMPLE) / 1e12,
);

// One graph: 200 series over 395 days.
console.log("graph points raw", 200 * 395 * (DAY / INTERVAL));
console.log("graph points 1h", 200 * 395 * 24);

// A request_id label on a service that handles 1,000 requests a second.
const perHour = 1_000 * 3600;
console.log("request_id new series per hour", perHour);
console.log(
  "in 2 hours",
  2 * perHour,
  "share of fleet",
  (2 * perHour) / series,
  "memory GB per copy",
  (2 * perHour * BYTES_PER_SERIES_IN_MEMORY) / 1e9,
);

// Worst case from fault to page, in seconds.
const budget = {
  sample: 15,
  ruleOffset: 30,
  evaluation: 15,
  for: 60,
  groupWait: 30,
};
console.log(
  "alert delay s",
  Object.values(budget).reduce((a, b) => a + b, 0),
);

// Gorilla encoding (Pelkonen et al., section 4.1), one 2-hour block of one series.
const view = new DataView(new ArrayBuffer(8));
const bitsOf = (value: number) => {
  view.setFloat64(0, value);
  return view.getBigUint64(0);
};
const leadingZeros = (x: bigint) => 64 - x.toString(2).length;
const trailingZeros = (x: bigint) => {
  const text = x.toString(2);
  return text.length - text.lastIndexOf("1") - 1;
};

function blockBits(times: number[], values: number[]) {
  // 64-bit header, 14-bit first delta, 64-bit first value.
  let bits = 64 + 14 + 64;
  let delta = times[0] % 7200;
  let previous = bitsOf(values[0]);
  let window: [number, number] | undefined;
  for (let i = 1; i < times.length; i++) {
    const next = times[i] - times[i - 1];
    const d = next - delta;
    delta = next;
    if (d === 0) bits += 1;
    else if (d >= -63 && d <= 64) bits += 2 + 7;
    else if (d >= -255 && d <= 256) bits += 3 + 9;
    else if (d >= -2047 && d <= 2048) bits += 4 + 12;
    else bits += 4 + 32;

    const current = bitsOf(values[i]);
    const xor = current ^ previous;
    previous = current;
    if (xor === 0n) {
      bits += 1;
      continue;
    }
    const lead = Math.min(31, leadingZeros(xor));
    const trail = trailingZeros(xor);
    if (window && lead >= window[0] && trail >= window[1]) {
      bits += 2 + (64 - window[0] - window[1]);
    } else {
      window = [lead, trail];
      bits += 2 + 5 + 6 + (64 - lead - trail);
    }
  }
  return bits;
}

let seed = 1;
const random = () => {
  seed = (seed * 48_271) % 2_147_483_647;
  return seed / 2_147_483_647;
};

const N = 7200 / INTERVAL;
const steady = Array.from({ length: N }, (_, i) => 60 + i * INTERVAL);
const jittery = steady.map(t => t + (random() < 0.1 ? 1 : 0));
let total = 0;
const shapes: [string, () => number[]][] = [
  ["never changes (is the server up)", () => steady.map(() => 1)],
  ["counter, same step each time", () => steady.map((_, i) => i * 150)],
  [
    "counter, uneven steps",
    () => steady.map(() => (total += Math.floor(random() * 300))),
  ],
  ["percentage with decimals", () => steady.map(() => 40 + random() * 5)],
];
for (const [name, make] of shapes) {
  const values = make();
  for (const [kind, times] of [
    ["on time", steady],
    ["1 in 10 a second late", jittery],
  ] as const) {
    const bytes = blockBits(times, values) / 8 / N;
    console.log(name, "|", kind, "| bytes/sample", bytes.toFixed(2));
  }
}
