/**
 * Arithmetic behind "Design a Video Streaming Service": storage per ladder,
 * transcoding cores, peak egress, origin traffic, delivery list price, and the
 * time to start playing on the slowest connection.
 * Run: node scripts/experiments/video-streaming.ts
 */
import { gzipSync } from "node:zlib";

const uploads = 100_000; // a day
const seconds = 600; // average video
const hours = (uploads * seconds) / 3600;
const source = 8; // Mbit/s
const audio = 0.128; // Mbit/s

// [width, height, kbit/s], Apple's H.264 starting rates
const ladder = [
  [416, 234, 145],
  [640, 360, 365],
  [768, 432, 730],
  [960, 540, 2000],
  [1280, 720, 3000],
  [1920, 1080, 6000],
];
const eager = ladder.filter(([, h]) => h === 234 || h === 360 || h === 720);

const gbPerHour = (mbit: number) => (mbit * 3600) / 8000;
const videoMbit = (rungs: number[][]) =>
  rungs.reduce((s, r) => s + r[2], 0) / 1000;
const perHour = (rungs: number[][]) => gbPerHour(videoMbit(rungs) + audio);
const tbPerDay = (gb: number) => (hours * gb) / 1000;

const original = tbPerDay(gbPerHour(source));
const full = tbPerDay(perHour(ladder));
const first = tbPerDay(perHour(eager));
const popular = 0.1;
const tiered = first + popular * (full - first);
console.log("hours uploaded a day", hours.toFixed(0));
console.log(
  "GB per hour: original",
  gbPerHour(source),
  "full",
  perHour(ladder),
  "eager",
  perHour(eager),
);
console.log(
  "TB a day: original",
  original,
  "full",
  full,
  "eager",
  first,
  "tiered",
  tiered,
);
console.log(
  "TB a day stored: s1",
  original,
  "s2",
  original + full,
  "s3",
  original + tiered,
);

// VCU paper, Table 1: a dual-socket Skylake server, about 100 logical cores,
// encodes 714 Mpixel/s of H.264. 30 frames a second assumed.
const perCore = 714 / 100;
const mpix = (rungs: number[][]) =>
  (rungs.reduce((s, [w, h]) => s + w * h, 0) * 30) / 1e6;
const coreS = (rungs: number[][]) => mpix(rungs) / perCore;
const s3CoreS = coreS(eager) + popular * (coreS(ladder) - coreS(eager));
for (const [name, c] of [
  ["full", coreS(ladder)],
  ["eager", coreS(eager)],
  ["s3 total", s3CoreS],
] as const) {
  const avg = (uploads * seconds * c) / 86_400;
  console.log(
    name,
    "core-s per video second",
    c.toFixed(2),
    "avg cores",
    avg.toFixed(0),
    "peak",
    (3 * avg).toFixed(0),
  );
}
for (const minutes of [10, 60]) {
  console.log(
    minutes,
    "min video, one 16-core worker, full ladder:",
    ((minutes * coreS(ladder)) / 16).toFixed(1),
    "min",
  );
}
console.log(
  "one 1-minute chunk, eager rungs, 16 cores:",
  ((60 * coreS(eager)) / 16).toFixed(0),
  "s",
);

const watchHours = 5_000_000; // a day
const peakViewers = (3 * watchHours) / 24;
// CloudFront list price, United States, USD per GB, [GB in tier, price]
const tiers = [
  [10e3, 0.085],
  [40e3, 0.08],
  [100e3, 0.06],
  [350e3, 0.04],
  [524e3, 0.03],
  [4e6, 0.025],
  [Infinity, 0.02],
];
const price = (gb: number) => {
  let cost = 0;
  for (const [size, usd] of tiers) {
    cost += Math.min(gb, size) * usd;
    gb -= Math.min(gb, size);
  }
  return cost;
};
for (const [name, mbit] of [
  ["adaptive, 3 Mbit/s", 3],
  ["single file, 8 Mbit/s", 8],
] as const) {
  const gbMonth = watchHours * gbPerHour(mbit) * 30;
  console.log(
    name,
    "peak Tbit/s",
    (peakViewers * mbit) / 1e6,
    "PB/day",
    gbMonth / 30e6,
    "PB/month",
    gbMonth / 1e6,
    "USD/month",
    price(gbMonth).toFixed(0),
  );
}
for (const hit of [0.9, 0.95, 0.99]) {
  console.log(
    "hit",
    hit,
    "origin Gbit/s",
    (peakViewers * 3 * (1 - hit)) / 1000,
  );
}
console.log("video segment requests a second", peakViewers / 6);

// Starting at 0.5 Mbit/s: six 2-second segments, then 6-second ones.
const link = 0.5; // Mbit/s
const lowest = ladder[0][2] / 1000 + audio;
const arrive = (length: number, rate = lowest) => (length * rate) / link;
console.log("6 s segment arrives in", arrive(6).toFixed(2), "s");
console.log("2 s segment arrives in", arrive(2).toFixed(2), "s");
console.log(
  "2 s segment at 360p arrives in",
  arrive(2, ladder[1][2] / 1000 + audio).toFixed(2),
  "s",
);
const playlist = (minutes: number) =>
  [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:6",
    '#EXT-X-MAP:URI="v234/init.mp4"',
    ...[...Array(6).fill(2), ...Array(minutes * 10 - 2).fill(6)].flatMap(
      (length, i) => [`#EXTINF:${length}.000,`, `v234/${i}.m4s`],
    ),
    "#EXT-X-ENDLIST",
  ].join("\n");
for (const minutes of [10, 60]) {
  console.log(
    minutes,
    "min rung playlist, gzip bytes",
    gzipSync(playlist(minutes)).length,
  );
}
const overhead = (6 * 8) / 1000 / link; // 6 kB of playlists and headers
const left = 2 - arrive(2) - overhead;
console.log("playlists and headers", overhead.toFixed(2), "s, left", left);
console.log("per round trip: open", left / 4, "new connections", left / 8);
for (const short of [1, 3, 6]) {
  const buffer = 2 * short - (short - 1) * (arrive(2) + 0.2);
  console.log(
    short,
    "short segments: saved up",
    buffer.toFixed(2),
    "s, needed",
    (arrive(6) + 0.2).toFixed(2),
  );
}

// S3 Standard, over 500 TB: USD 0.021 per GB a month
for (const [name, tb] of [
  ["s1", original],
  ["s2", original + full],
  ["s3", original + tiered],
] as const) {
  console.log(
    name,
    "one month of uploads, USD a month to keep",
    (tb * 30 * 1000 * 0.021).toFixed(0),
    "PB a year",
    (tb * 365) / 1000,
  );
}
