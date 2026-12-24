/**
 * Reproducible numbers for `content/system-design/operations/observability.md`
 * and its figure, `site/assets/figures/label-cardinality.ts`, which uses the
 * same label sizes and the same per-series cost.
 *
 * Run: `node scripts/experiments/observability.ts`
 *
 * Per-series cost: Grafana Mimir's capacity guide budgets 2.5 GB of ingester
 * memory per 300,000 in-memory series and keeps 3 copies of each series by
 * default, so one active series costs 3 × 2.5e9 / 300,000 = 25,000 bytes.
 *
 * 1. The figure: series for each label set (the product of label sizes, an
 *    upper bound), their memory, and events per day against requests/second.
 * 2. Worked example: a checkout API's latency histogram, before and after
 *    adding user_id; the same question answered by sampled wide events.
 *
 * Deterministic: arithmetic only.
 */
const BYTES_PER_SERIES = (3 * 2.5e9) / 300_000;
const LABELS = {
  method: 5,
  status: 6,
  region: 4,
  endpoint: 40,
  user_id: 100_000,
};
const EVENT_BYTES = 1000;
const DAY = 86_400;

type Label = keyof typeof LABELS;
const product = (names: Label[]) =>
  names.reduce((n, name) => n * LABELS[name], 1);
const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];
function size(bytes: number) {
  let i = 0;
  while (bytes >= 1000 && i < UNITS.length - 1) {
    bytes /= 1000;
    i++;
  }
  return `${Number(bytes.toPrecision(3)).toLocaleString("en-US")} ${UNITS[i]}`;
}
const n = (value: number) => value.toLocaleString("en-US");

console.log(`Bytes per active series: ${n(BYTES_PER_SERIES)}`);

console.log("\n1. Figure: series and memory per label set");
for (const set of [
  [],
  ["method", "status"],
  ["method", "status", "region"],
  ["method", "status", "region", "endpoint"],
  ["method", "status", "region", "endpoint", "user_id"],
] as Label[][]) {
  const series = product(set);
  console.log(
    `  ${(set.join(" × ") || "no labels").padEnd(42)} ${n(series).padStart(12)} series  ${size(series * BYTES_PER_SERIES)}`,
  );
}
for (const rps of [100, 1_000, 10_000, 100_000]) {
  console.log(
    `  ${n(rps)} req/s: ${n(rps * DAY)} events/day, ${size(rps * DAY * EVENT_BYTES)}/day`,
  );
}

console.log("\n2. Worked example");
const PODS = 30;
const BUCKETS = 10;
const PER_SET = BUCKETS + 2;
const sets = product(["method", "status", "endpoint"]);
const perPod = sets * PER_SET;
const total = perPod * PODS;
console.log(
  `  label sets per pod: ${n(sets)}; series per label set: ${PER_SET}`,
);
console.log(
  `  series per pod: ${n(perPod)}; across ${PODS} pods: ${n(total)}; memory ${size(total * BYTES_PER_SERIES)}`,
);
const withUser = total * LABELS.user_id;
console.log(
  `  with user_id (upper bound): ${n(withUser)} series; memory ${size(withUser * BYTES_PER_SERIES)}`,
);

const RPS = 2_000;
const KEEP_ALL = 0.005;
const SAMPLE = 1 / 20;
const events = RPS * DAY;
const kept = events * KEEP_ALL + events * (1 - KEEP_ALL) * SAMPLE;
console.log(
  `  events/day at ${n(RPS)} req/s: ${n(events)} (${size(events * EVENT_BYTES)})`,
);
console.log(
  `  kept after sampling: ${n(Math.round(kept))} (${size(kept * EVENT_BYTES)}), of which errors/slow: ${n(events * KEEP_ALL)}`,
);
