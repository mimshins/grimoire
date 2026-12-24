// Sizes for the worked example in the ClickHouse entry, and a check of the
// granule-skipping rule used by site/assets/figures/sort-key-granules.ts.
// Run: node scripts/experiments/clickhouse.ts
import assert from "node:assert/strict";

// Givens of the exercise.
const servers = 500; // application processes, each sending one insert a second
const rowsPerInsert = 10;
const tenants = 1000;
const days = 30;
const keyBytes = 4 + 4; // UInt32 tenant id + DateTime
const granule = 8192; // default index_granularity

const rowsPerSecond = servers * rowsPerInsert;
const rowsPerDay = rowsPerSecond * 86_400;
const tenantDayRows = rowsPerDay / tenants;
const marks = Math.ceil((rowsPerDay * days) / granule);
console.log({
  rowsPerSecond,
  rowsPerDay,
  rowsKept: rowsPerDay * days,
  indexMegabytes: ((marks * keyBytes) / 1e6).toFixed(1),
  granulesTenantFirst: Math.ceil(tenantDayRows / granule),
  granulesTimeFirst: Math.ceil(rowsPerDay / granule),
  rollupRowsPerDay: tenants * 1440,
  rollupRatio: rowsPerDay / (tenants * 1440),
});

// The figure's table: 4 tenants x 8 days x 4 rows, in granules of 8.
const rows = Array.from({ length: 128 }, (_, n) => {
  const tenant = Math.floor(n / 32);
  const day = (Math.floor(n / 4) % 8) + 1;
  const status = (tenant * 7 + day * 3 + (n % 4) * 5) % 11 === 0 ? 0 : 1;
  return { tenant, day, status, id: (n * 53) % 128 };
});
type Row = (typeof rows)[number];
type Column = keyof Row;

const compare = (a: number[], b: number[]) => {
  const i = a.findIndex((value, at) => value !== b[at]);
  return i < 0 ? 0 : a[i] - b[i];
};

function granulesRead(key: Column[], where: Partial<Row>) {
  const of = (row: Row) => key.map(column => row[column]);
  const sorted = rows.toSorted((a, b) => compare(of(a), of(b)));
  const wanted = key.reduce<number[][]>(
    (tuples, column) =>
      tuples.flatMap(tuple =>
        (column in where
          ? [where[column]!]
          : [...new Set(rows.map(row => row[column]))]
        ).map(value => [...tuple, value]),
      ),
    [[]],
  );
  let read = 0;
  for (let at = 0; at < sorted.length; at += 8) {
    const low = of(sorted[at]);
    const high = of(sorted[at + 8] ?? sorted.at(-1)!);
    const possible = wanted.some(
      tuple => compare(tuple, low) >= 0 && compare(tuple, high) <= 0,
    );
    if (possible) read++;
    // A skipped granule must never hold a matching row.
    else
      assert.ok(
        !sorted
          .slice(at, at + 8)
          .some(row =>
            Object.entries(where).every(([c, v]) => row[c as Column] === v),
          ),
      );
  }
  return read;
}

const keys: Column[][] = [
  ["tenant", "day"],
  ["day", "tenant"],
  ["status", "tenant", "day"],
  ["id", "tenant", "day"],
];
const filters: Partial<Row>[] = [
  { tenant: 1 },
  { day: 3 },
  { tenant: 1, day: 3 },
  { status: 0 },
];
for (const key of keys) {
  console.log(
    key.join(","),
    filters.map(where => granulesRead(key, where)),
  );
}
