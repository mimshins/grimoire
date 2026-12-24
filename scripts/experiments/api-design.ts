/**
 * Reproducible data for the worked example in
 * `content/system-design/core-concepts/api-design.md`.
 *
 * Run: `node scripts/experiments/api-design.ts`
 *
 * A client exports a list of 50,000 rows, newest first, 100 rows per page,
 * while the list changes between page fetches.
 *
 * 1. Drift: rows the export receives twice and rows it never receives, for an
 *    offset client and a cursor client, under four write patterns.
 * 2. Cost: index entries a scan in sort order walks to serve one page, and the
 *    whole export, for both clients on an unchanging list.
 *
 * A model, not a measurement: the list is an array kept in sort order, an
 * offset page walks every entry before it, and a cursor page starts at the
 * entry after the cursor. Each response says whether more rows follow, and the
 * client stops when none do; the entry read to learn that is not counted.
 * Deterministic: fixed sizes and a seeded generator.
 */
const ROWS = 50_000;
const LIMIT = 100;

function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function firstAtOrAbove(list: number[], id: number) {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < id) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The list holds ids in ascending order; the newest row is the last element,
 * so position `p` from the top is `list[list.length - 1 - p]`.
 */
function exportList(
  kind: "offset" | "cursor",
  { insertEvery, removeEvery }: Writes,
) {
  const list = Array.from({ length: ROWS }, (_, i) => i + 1);
  const initial = new Set(list);
  const random = generator(42);
  const deliveries = new Map<number, number>();
  let nextId = ROWS + 1;
  let offset = 0;
  let cursor = Infinity;
  let scanned = 0;
  const perPage: number[] = [];

  for (let step = 1; ; step++) {
    let page;
    let more;
    if (kind === "offset") {
      const end = list.length - offset;
      page = list
        .slice(Math.max(0, end - LIMIT), Math.max(0, end))
        .toReversed();
      perPage.push(Math.min(offset + LIMIT, list.length));
      offset += LIMIT;
      more = offset < list.length;
    } else {
      const end = firstAtOrAbove(list, cursor);
      page = list.slice(Math.max(0, end - LIMIT), end).toReversed();
      perPage.push(page.length);
      if (page.length > 0) cursor = page.at(-1)!;
      more = end - page.length > 0;
    }
    scanned += perPage.at(-1)!;
    for (const id of page) deliveries.set(id, (deliveries.get(id) ?? 0) + 1);
    if (!more) break;

    if (insertEvery && step % insertEvery === 0) list.push(nextId++);
    if (removeEvery && step % removeEvery === 0) {
      list.splice(Math.floor(random() * list.length), 1);
    }
  }

  const remaining = new Set(list);
  let twice = 0;
  for (const count of deliveries.values()) twice += count - 1;
  let never = 0;
  for (const id of initial) {
    if (remaining.has(id) && !deliveries.has(id)) never++;
  }
  return { pages: perPage.length, twice, never, scanned, perPage };
}

type Writes = { insertEvery?: number; removeEvery?: number };

const scenarios: [string, Writes][] = [
  ["no writes", {}],
  ["1 row arrives per page fetch", { insertEvery: 1 }],
  ["1 row leaves per page fetch", { removeEvery: 1 }],
  ["1 arrives and 1 leaves per page fetch", { insertEvery: 1, removeEvery: 1 }],
];

console.log(`Export of ${ROWS} rows, newest first, ${LIMIT} rows per page`);
console.log("\nDrift (twice = extra deliveries; never = rows present from");
console.log("start to end that the client did not receive)");
console.log("writes\tclient\tpages\ttwice\tnever");
for (const [name, writes] of scenarios) {
  for (const kind of ["offset", "cursor"] as const) {
    const { pages, twice, never } = exportList(kind, writes);
    console.log(`${name}\t${kind}\t${pages}\t${twice}\t${never}`);
  }
}

const quiet = {
  offset: exportList("offset", {}),
  cursor: exportList("cursor", {}),
};
console.log("\nIndex entries read to serve one page, no writes");
console.log("page\toffset\tcursor");
for (const page of [1, 100, 200, 300, 400, 500]) {
  console.log(
    `${page}\t${quiet.offset.perPage[page - 1]}\t${quiet.cursor.perPage[page - 1]}`,
  );
}
console.log("\nIndex entries read for the whole export, no writes");
console.log(`offset\t${quiet.offset.scanned}`);
console.log(`cursor\t${quiet.cursor.scanned}`);
console.log(
  `ratio\t${(quiet.offset.scanned / quiet.cursor.scanned).toFixed(1)}`,
);
