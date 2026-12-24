/**
 * Reproducible numbers for
 * `content/system-design/data-and-storage/oltp-vs-olap.md`.
 *
 * Run: `node scripts/experiments/oltp-vs-olap.ts`
 *
 * 1. Figure: bytes each layout touches for four queries over an eight-row
 *    orders table, with and without column compression. The rules are the
 *    ones stated in the entry and coded in `site/assets/figures/row-column-reads.ts`.
 * 2. Worked example: bytes a daily-revenue query reads from a 50-million-row
 *    orders table, as rows, as plain columns, as encoded columns, and with
 *    min/max skipping over blocks of 8,192 rows.
 *
 * Deterministic: a seeded generator, no randomness from the environment.
 */

const VALUE = 8;
const ROWS_PER_PAGE = 4;

const table = {
  id: [1, 2, 3, 4, 5, 6, 7, 8],
  customer: [104, 221, 104, 318, 221, 405, 104, 512],
  status: ["new", "paid", "paid", "sent", "paid", "sent", "new", "paid"],
  amount: [1250, 899, 4300, 2075, 650, 1999, 3420, 1100],
  month: ["Sep", "Sep", "Sep", "Oct", "Oct", "Oct", "Nov", "Nov"],
};
const columns = Object.keys(table);
const rows = table.id.length;

const runs = (values: string[]) =>
  values.filter((value, i) => i === 0 || value !== values[i - 1]).length;
const distinct = (values: string[]) => new Set(values).size;
const bitsFor = (max: number) => Math.max(1, Math.ceil(Math.log2(max + 1)));

const plain = Object.fromEntries(columns.map(name => [name, rows * VALUE]));
const encoded = {
  id: rows * VALUE,
  customer: rows * VALUE,
  status: distinct(table.status) * VALUE + rows * 1,
  amount: (rows * Math.ceil(bitsFor(Math.max(...table.amount)) / 8)) | 0,
  month: runs(table.month) * (VALUE + 1),
};

const page = ROWS_PER_PAGE * columns.length * VALUE;
const pages = rows / ROWS_PER_PAGE;
const sum = (sizes: Record<string, number>, names: string[]) =>
  names.reduce((total, name) => total + sizes[name], 0);

/** Name, bytes as rows, columns read, and how many times each is touched. */
const queries: [string, number, string[], number?][] = [
  ["Fetch order 6 by id", 1 * page, columns],
  ["Sum every amount", pages * page, ["amount"]],
  ["Rewrite order 6", 2 * page, columns, 2],
  ["Average amount in October", pages * page, ["month", "amount"]],
];

console.log("Figure: bytes touched per query");
console.log(
  `row page ${page} B, ${pages} pages; column block ${rows * VALUE} B`,
);
console.log("encoded column blocks:", JSON.stringify(encoded));
console.log("query\trow\tcolumn\tcolumn (compressed)");
for (const [name, row, names, factor = 1] of queries) {
  console.log(
    `${name}\t${row}\t${factor * sum(plain, names)}\t${factor * sum(encoded, names)}`,
  );
}

const N = 50_000_000;
const DAYS = 1095;
const RECENT = 365;
const ROW_BYTES = 200;
const REGIONS = 12;
const MAX_CENTS = 999_999;
const BLOCK = 8192;

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(7);
const day = new Uint16Array(N);
for (let i = 0; i < N; i++) day[i] = Math.floor(random() * DAYS);
day.sort();

let dayRuns = 1;
for (let i = 1; i < N; i++) if (day[i] !== day[i - 1]) dayRuns++;

const dateBytes = { plain: 4 * N, encoded: dayRuns * (4 + 4) };
const regionBytes = {
  plain: 8 * N,
  encoded: REGIONS * 8 + Math.ceil((N * bitsFor(REGIONS - 1)) / 8),
};
const amountBytes = {
  plain: 8 * N,
  encoded: Math.ceil((N * bitsFor(MAX_CENTS)) / 8),
};

const cutoff = DAYS - RECENT;
let blocks = 0;
let kept = 0;
for (let start = 0; start < N; start += BLOCK) {
  const last = Math.min(N, start + BLOCK) - 1;
  blocks++;
  if (day[last] >= cutoff) kept++;
}
const share = kept / blocks;

const gb = (bytes: number) => (bytes / 1e9).toFixed(3);
const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
const rowScan = N * ROW_BYTES;
const plainColumns = dateBytes.plain + regionBytes.plain + amountBytes.plain;
const encodedColumns =
  dateBytes.encoded + regionBytes.encoded + amountBytes.encoded;
const skipped = encodedColumns * share;

console.log(
  "\nWorked example: daily revenue by region, last 365 of 1,095 days",
);
console.log(
  `day runs ${dayRuns}; region bits ${bitsFor(REGIONS - 1)}; amount bits ${bitsFor(MAX_CENTS)}`,
);
console.log(
  `date column: plain ${mb(dateBytes.plain)} MB, run-length ${(dateBytes.encoded / 1e3).toFixed(2)} KB`,
);
console.log(
  `region column: plain ${mb(regionBytes.plain)} MB, dictionary ${mb(regionBytes.encoded)} MB`,
);
console.log(
  `amount column: plain ${mb(amountBytes.plain)} MB, bit-packed ${mb(amountBytes.encoded)} MB`,
);
console.log(
  `blocks of ${BLOCK} rows: ${blocks}; overlapping the last ${RECENT} days: ${kept} (${(share * 100).toFixed(1)}%)`,
);
console.log(`row store, full scan:          ${gb(rowScan)} GB`);
console.log(`three plain columns:           ${gb(plainColumns)} GB`);
console.log(`three encoded columns:         ${gb(encodedColumns)} GB`);
console.log(`encoded, min/max skipping:     ${gb(skipped)} GB`);
console.log(
  `row scan / skipped columns:    ${(rowScan / skipped).toFixed(0)}x`,
);
