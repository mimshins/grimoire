/**
 * Reproducible numbers for
 * `content/system-design/core-technologies/dynamodb.md`.
 *
 * Run: `node scripts/experiments/dynamodb.ts`
 *
 * Applies DynamoDB's documented capacity rules — a read unit covers 4 KB read
 * with strong consistency (half a unit when eventually consistent), a write
 * unit covers 1 KB written, a Query or Scan is charged on the summed size of
 * the items it reads, rounded up to 4 KB, and returns at most 1 MB a call — to:
 *
 * 1. The ten-item table of the `dynamodb-access-patterns` figure.
 * 2. The cost of one item at the 400 KB size limit.
 * 3. The worked example: an orders table, its read and write load at peak,
 *    and three ways to answer "which orders are late?".
 *
 * Deterministic: arithmetic only. Sizes use binary units, as DynamoDB does.
 */
const READ_KB = 4;
const WRITE_KB = 1;
const PAGE_KB = 1024;

const readUnits = (kb: number, strong = false) =>
  Math.ceil(kb / READ_KB) * (strong ? 1 : 0.5);
const writeUnits = (kb: number) => Math.ceil(kb / WRITE_KB);
const pages = (kb: number) => Math.ceil(kb / PAGE_KB);
const n = (value: number) => value.toLocaleString("en-US");

console.log("1. Figure: ten orders of 2 KB each; three are late");
const ITEM_KB = 2;
const patterns: [string, number, number][] = [
  ["GetItem, one order", 1, 1],
  ["Query on the table, one customer's 4 orders", 4, 4],
  ["Scan with a filter on status", 10, 3],
  ["Query on the status index", 3, 3],
];
console.log("operation\tread\treturned\tKB\teventual\tstrong");
for (const [name, read, returned] of patterns) {
  const kb = read * ITEM_KB;
  console.log(
    `${name}\t${read}\t${returned}\t${kb}\t${readUnits(kb)}\t${readUnits(kb, true)}`,
  );
}

console.log("\n2. One item at the 400 KB limit");
console.log(`strongly consistent read\t${readUnits(400, true)} read units`);
console.log(`write\t${writeUnits(400)} write units`);

console.log("\n3. Worked example");
const ORDERS = 50_000_000;
const LATE = 5_000;
const KEYS_ONLY_KB = 0.2;
const tableKb = ORDERS * ITEM_KB;
const tableGb = tableKb / 1024 / 1024;
console.log(`table size\t${tableGb.toFixed(1)} GB`);
console.log(
  `partitions needed for size (10 GB each)\t${Math.ceil(tableGb / 10)}`,
);

const GETS = 3_000;
const LISTS = 500;
const PAGE_ITEMS = 20;
const getCost = readUnits(ITEM_KB);
const listCost = readUnits(PAGE_ITEMS * ITEM_KB);
console.log(`GetItem, eventually consistent\t${getCost} read units`);
console.log(`Query, newest ${PAGE_ITEMS}\t${listCost} read units`);
console.log(
  `peak reads\t${n(GETS * getCost)} + ${n(LISTS * listCost)} = ${n(GETS * getCost + LISTS * listCost)} read units/s`,
);

const NEW = 1_200;
const SHIPPED = 1_200;
const MARKED = 12;
const CLEARED = 12;
const itemWrite = writeUnits(ITEM_KB);
const table = (NEW + SHIPPED + MARKED + CLEARED) * itemWrite;
const statusIndex = (entryKb: number) =>
  (NEW + 2 * (SHIPPED + MARKED + CLEARED)) * writeUnits(entryKb);
const sparseIndex = (MARKED + CLEARED) * writeUnits(KEYS_ONLY_KB);
console.log(`write units per item write\t${itemWrite}`);
console.log(
  `partitions needed for writes (1,000 each)\t${Math.ceil(table / 1000)}`,
);
console.log("\nwrite units per second at peak");
console.log(`table alone\t${n(table)}`);
console.log(
  `index on status, all attributes\t${n(table + statusIndex(ITEM_KB))} (index ${n(statusIndex(ITEM_KB))})`,
);
console.log(
  `index on status, keys only\t${n(table + statusIndex(KEYS_ONLY_KB))} (index ${n(statusIndex(KEYS_ONLY_KB))})`,
);
console.log(
  `sparse index on late, keys only\t${n(table + sparseIndex)} (index ${n(sparseIndex)})`,
);
console.log(
  `writes per second under the index key "open"\t${n(NEW)} puts + ${n(SHIPPED + MARKED)} deletes`,
);

console.log("\nanswering 'which orders are late?' (eventually consistent)");
console.log("design\titems read\tread units\tcalls");
const answers: [string, number, number][] = [
  ["Scan of the table", ORDERS, tableKb],
  ["Query, index on status, all attributes", LATE, LATE * ITEM_KB],
  ["Query, sparse index, keys only", LATE, LATE * KEYS_ONLY_KB],
];
for (const [name, items, kb] of answers) {
  console.log(`${name}\t${n(items)}\t${n(readUnits(kb))}\t${n(pages(kb))}`);
}
