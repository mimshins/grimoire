/**
 * Reproducible numbers for
 * `content/system-design/core-concepts/database-indexing.md`.
 *
 * Run: `node scripts/experiments/database-indexing.ts`
 *
 * 1. Depth: pages read to find one key among N, for a tree with fan-out 2 and
 *    for one with fan-out 512 (an 8,192-byte page of 16-byte entries).
 * 2. Selectivity: table pages fetched through a secondary index as the share of
 *    matching rows grows, against a full scan. Page fetches are weighted with
 *    PostgreSQL's default planner constants: 1.0 sequential, 4.0 random.
 * 3. Worked example: a 1,000,000-row orders table. Index entries read and table
 *    rows fetched by each candidate index, for the largest seller and for the
 *    median one.
 *
 * Deterministic: a seeded generator, a fixed data set, no clock.
 */
const ROWS = 1_000_000;
const ROWS_PER_PAGE = 50;
const PAGES = ROWS / ROWS_PER_PAGE;
const FANOUT = Math.floor(8192 / 16);
const SEQ_PAGE_COST = 1;
const RANDOM_PAGE_COST = 4;
const SELLERS = 20_000;
const RETURNED_SHARE = 0.05;
const LIMIT = 20;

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

function levels(keys: number, fanout: number) {
  let depth = 0;
  for (let reach = 1; reach < keys; reach *= fanout) depth++;
  return depth;
}

const count = (value: number) => value.toLocaleString("en-US");

console.log("1. Pages read to find one key (levels of the tree)");
console.log(`keys\tfan-out 2\tfan-out ${FANOUT}`);
for (const keys of [1e3, 1e6, 1e9, 1e12]) {
  console.log(`${count(keys)}\t${levels(keys, 2)}\t${levels(keys, FANOUT)}`);
}

const random = generator(20261119);
const seller = new Int32Array(ROWS);
const returned = new Uint8Array(ROWS);
const draw = new Float64Array(ROWS);
for (let row = 0; row < ROWS; row++) {
  seller[row] = Math.floor(SELLERS * random() ** 2);
  returned[row] = random() < RETURNED_SHARE ? 1 : 0;
  draw[row] = random();
}

console.log(
  `\n2. Fetching a share of ${count(ROWS)} rows stored ${ROWS_PER_PAGE} to a page (${count(PAGES)} pages)`,
);
console.log(
  "share\trows\ttable pages via index\tindex cost\tscan cost\tcovering cost",
);
const scanCost = PAGES * SEQ_PAGE_COST;
for (const share of [0.0001, 0.001, 0.005, 0.01, 0.05, 0.1, 0.5]) {
  const pages = new Set();
  let rows = 0;
  for (let row = 0; row < ROWS; row++) {
    if (draw[row] >= share) continue;
    rows++;
    pages.add(Math.floor(row / ROWS_PER_PAGE));
  }
  const leaves = Math.ceil(rows / FANOUT) * SEQ_PAGE_COST;
  const descent = levels(ROWS, FANOUT) * RANDOM_PAGE_COST;
  const indexCost = descent + leaves + pages.size * RANDOM_PAGE_COST;
  console.log(
    `${share * 100}%\t${count(rows)}\t${count(pages.size)}\t${count(indexCost)}\t${count(scanCost)}\t${count(descent + leaves)}`,
  );
}

const orders = Array.from({ length: SELLERS }, (): number[] => []);
for (let row = 0; row < ROWS; row++) orders[seller[row]].push(row);
const active = orders
  .map((rows, id) => ({ id, rows }))
  .filter(entry => entry.rows.length > 0)
  .toSorted((a, b) => a.rows.length - b.rows.length);
const totalReturned = returned.reduce((sum, flag) => sum + flag, 0);
const returnedPages = new Set();
for (let row = 0; row < ROWS; row++) {
  if (returned[row]) returnedPages.add(Math.floor(row / ROWS_PER_PAGE));
}

console.log(
  `\n3. Worked example: ${count(ROWS)} orders, ${count(active.length)} sellers with at least one order`,
);
console.log(
  `returned orders: ${count(totalReturned)} (${((totalReturned / ROWS) * 100).toFixed(1)}%), on ${count(returnedPages.size)} of ${count(PAGES)} table pages (${((returnedPages.size / PAGES) * 100).toFixed(1)}%)`,
);

function plans(rows: number[]) {
  const matches = rows.filter(row => returned[row]).length;
  let walked = 0;
  let found = 0;
  for (let i = rows.length - 1; i >= 0 && found < LIMIT; i--) {
    walked++;
    if (returned[rows[i]]) found++;
  }
  const wanted = Math.min(LIMIT, matches);
  return {
    matches,
    queryA: [
      ["no index (full scan)", ROWS, ROWS],
      ["(status)", totalReturned, totalReturned],
      ["(seller_id)", rows.length, rows.length],
      ["(seller_id, created_at)", walked, walked],
      ["(seller_id, created_at, status)", walked, wanted],
      ["(seller_id, status, created_at)", wanted, wanted],
      ["(seller_id, status, created_at) INCLUDE (id, total_cents)", wanted, 0],
    ] as [string, number, number][],
    queryB: [
      ["(seller_id, created_at)", Math.min(LIMIT, rows.length)],
      ["(seller_id, status, created_at)", rows.length],
    ] as [string, number][],
  };
}

for (const [label, entry] of [
  ["largest seller", active.at(-1)!],
  ["median seller", active[active.length >> 1]],
] as const) {
  const plan = plans(entry.rows);
  console.log(
    `\n${label}: ${count(entry.rows.length)} orders, ${count(plan.matches)} returned`,
  );
  console.log(
    `query A (latest ${LIMIT} returned orders)\tentries read\trows fetched`,
  );
  for (const [index, entries, fetched] of plan.queryA) {
    console.log(`${index}\t${count(entries)}\t${count(fetched)}`);
  }
  console.log(`query B (latest ${LIMIT} orders, any status)\tentries read`);
  for (const [index, entries] of plan.queryB) {
    console.log(`${index}\t${count(entries)}`);
  }
}
