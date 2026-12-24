/**
 * Reproducible numbers for the worked example in
 * `content/system-design/data-and-storage/n-plus-one.md`.
 *
 * Run: `node scripts/experiments/n-plus-one.ts`
 *
 * The model is the one the entry states: queries run one after another, and
 * each costs one network round trip and nothing else. Real queries also spend
 * time executing, so these are lower bounds on database time per request.
 *
 * Deterministic: no randomness, no measurement.
 */

/** Queries each strategy runs for one request. */
const strategies: Record<string, (orders: number, items: number) => number> = {
  "Lazy loading (N+1 twice)": (orders, items) => 1 + orders + orders * items,
  "One join across all three tables": () => 1,
  "Preload: orders, then two IN queries": () => 3,
};

function report(
  label: string,
  orders: number,
  items: number,
  latencies: number[],
) {
  console.log(`\n${label}: ${orders} orders, ${items} line items each`);
  for (const [name, count] of Object.entries(strategies)) {
    const queries = count(orders, items);
    const times = latencies
      .map(ms => `${Number((queries * ms).toFixed(1))} ms at ${ms} ms`)
      .join(", ");
    console.log(`  ${name}: ${queries} queries — ${times}`);
  }
}

report("Development", 5, 1, [0.2]);
report("Production page", 50, 4, [1, 5]);

const joinedRows = 50 * 4;
console.log(`\nRows returned by the join: ${joinedRows} (one per line item)`);
console.log(
  `LIMIT 50 on joined rows: ${Math.floor(50 / 4)} whole orders, plus ${50 % 4} rows of the next`,
);
