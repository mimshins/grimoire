/**
 * Reproducible numbers for
 * `content/system-design/operations/distributed-tracing.md`.
 *
 * Run: `node scripts/experiments/distributed-tracing.ts`
 *
 * 1. Worked example: span volume and daily storage for a shop's backend under
 *    three policies — keep every trace, head sampling at 20%, and tail
 *    sampling that keeps every slow or failed trace plus 10% of the rest —
 *    and the spans a tail sampler holds in memory while it waits.
 * 2. Figure: which of the 50 traces in `site/assets/figures/trace-waterfall.ts`
 *    each policy keeps, and the chance that head sampling at 10% misses all
 *    three slow traces.
 *
 * Deterministic: arithmetic on the givens and the figure's fixed hash.
 */
const GIVEN = {
  requestsPerSecond: 1000,
  spansPerRequest: 12,
  bytesPerSpan: 400,
  slowShare: 0.002,
  errorShare: 0.001,
  headRate: 0.2,
  tailBaseline: 0.1,
  decisionWaitSeconds: 30,
  retentionDays: 7,
};

const DAY = 86_400;
const GB = 1e9;
const round = (value: number, digits = 1) => Number(value.toFixed(digits));

const spansPerSecond = GIVEN.requestsPerSecond * GIVEN.spansPerRequest;
const bytesPerSecond = spansPerSecond * GIVEN.bytesPerSpan;
const allPerDay = (bytesPerSecond * DAY) / GB;
const requestsPerDay = GIVEN.requestsPerSecond * DAY;
const flagged = GIVEN.slowShare + GIVEN.errorShare;
const tailShare = flagged + GIVEN.tailBaseline * (1 - flagged);

console.log("Worked example");
console.log(`  spans per second:          ${spansPerSecond}`);
console.log(`  MB per second (all):       ${round(bytesPerSecond / 1e6, 2)}`);
console.log(`  GB per day, keep all:      ${round(allPerDay)}`);
console.log(
  `  TB kept for ${GIVEN.retentionDays} days:       ${round((allPerDay * GIVEN.retentionDays) / 1000, 2)}`,
);
console.log(
  `  GB per day, head 20%:      ${round(allPerDay * GIVEN.headRate)}`,
);
console.log(`  tail share kept:           ${round(tailShare * 100, 2)}%`);
console.log(`  GB per day, tail:          ${round(allPerDay * tailShare)}`);
console.log(`  requests per day:          ${requestsPerDay}`);
console.log(
  `  slow requests per day:     ${round(requestsPerDay * GIVEN.slowShare, 0)}`,
);
console.log(
  `  slow kept by head 20%:     ${round(requestsPerDay * GIVEN.slowShare * GIVEN.headRate, 0)}`,
);
const buffered = spansPerSecond * GIVEN.decisionWaitSeconds;
console.log(`  spans buffered by tail:    ${buffered}`);
console.log(
  `  MB buffered (serialized):  ${round((buffered * GIVEN.bytesPerSpan) / 1e6, 0)}`,
);

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

const slow = new Set([9, 27, 38]);
const headKept = Array.from({ length: 50 }, (_, i) => i).filter(
  i => hash(`trace-${i}`) < 0.1 * 2 ** 32,
);
console.log("Figure");
console.log(`  head 10% keeps traces:     ${headKept.join(", ")}`);
console.log(
  `  slow traces among them:    ${headKept.filter(i => slow.has(i)).length}`,
);
console.log(`  P(head 10% misses 3 slow): ${round(0.9 ** 3, 3)}`);
