/**
 * Reproducible numbers for the worked example in
 * `content/system-design/core-technologies/postgresql.md`.
 *
 * Run: `node scripts/experiments/postgresql.ts`
 *
 * A model of one heavily updated table, stepped one second at a time for a day:
 * every update leaves one dead row version, autovacuum looks at the table once
 * per `autovacuum_naptime` and vacuums it when the dead versions exceed the
 * documented threshold, and a vacuum removes only the versions that died before
 * the oldest open transaction began. The file never shrinks: its size is the
 * most versions it ever had to hold.
 *
 * The model leaves out heap-only-tuple pruning, alignment padding, indexes, and
 * the time a vacuum takes, so the sizes are a worst case for the heap alone.
 * Defaults are those of PostgreSQL 18. Deterministic: no randomness.
 */
const ROWS = 1_000_000;
const UPDATES_PER_SECOND = 100;
const ROW_BYTES = 100;
const PAGE_BYTES = 8192;
const PAGE_HEADER = 24;
const TUPLE_HEADER = 23;
const LINE_POINTER = 4;
const NAPTIME = 60;
const BASE_THRESHOLD = 50;
const MAX_THRESHOLD = 100_000_000;
const DAY = 24 * 3600;

const perPage = Math.floor(
  (PAGE_BYTES - PAGE_HEADER) / (TUPLE_HEADER + ROW_BYTES + LINE_POINTER),
);
const pagesFor = (versions: number) => Math.ceil(versions / perPage);
const megabytes = (pages: number) => Math.round((pages * PAGE_BYTES) / 2 ** 20);
const threshold = (scale: number) =>
  Math.min(MAX_THRESHOLD, BASE_THRESHOLD + scale * ROWS);

type Options = {
  scale: number;
  /** Second at which the long transaction starts. */
  open?: number | null;
  close?: number | null;
};

function simulate({ scale, open = null, close = null }: Options) {
  let removable = 0;
  let held = 0;
  let peak = 0;
  let runs = 0;
  let emptyRuns = 0;
  let firstRun = null;
  for (let second = 1; second <= DAY; second++) {
    const isOpen = open !== null && second > open && second <= close!;
    if (isOpen) held += UPDATES_PER_SECOND;
    else removable += UPDATES_PER_SECOND;
    peak = Math.max(peak, removable + held);
    if (second === close) {
      removable += held;
      held = 0;
    }
    if (second % NAPTIME === 0 && removable + held > threshold(scale)) {
      runs++;
      firstRun ??= second;
      if (removable === 0) emptyRuns++;
      removable = 0;
    }
  }
  const pages = pagesFor(ROWS + peak);
  return { peak, pages, runs, emptyRuns, firstRun };
}

const packed = pagesFor(ROWS);
const hours = (h: number) => h * 3600;
const scenarios: [string, Options][] = [
  ["Default autovacuum (scale factor 0.2)", { scale: 0.2 }],
  ["Scale factor 0.01", { scale: 0.01 }],
  [
    "Scale factor 0.01, transaction open for six hours",
    { scale: 0.01, open: hours(9), close: hours(15) },
  ],
  [
    "Scale factor 0.01, idle transaction ended after five minutes",
    { scale: 0.01, open: hours(9), close: hours(9) + 300 },
  ],
];

console.log(`Row versions per page: ${perPage}`);
console.log(
  `Packed table: ${packed} pages, ${megabytes(packed)} MB (${ROWS} live rows)`,
);
for (const [name, options] of scenarios) {
  const result = simulate(options);
  console.log(`\n${name}`);
  console.log(`  vacuum threshold: ${threshold(options.scale)} dead versions`);
  console.log(`  first vacuum after: ${result.firstRun} s`);
  console.log(`  most dead versions at once: ${result.peak}`);
  console.log(
    `  table size: ${result.pages} pages, ${megabytes(result.pages)} MB, ${(result.pages / packed).toFixed(2)}x packed`,
  );
  console.log(
    `  vacuum runs in the day: ${result.runs}, of which removed nothing: ${result.emptyRuns}`,
  );
}
