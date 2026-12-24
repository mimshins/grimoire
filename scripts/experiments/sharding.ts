/**
 * Reproducible data for the worked example in
 * `content/system-design/core-concepts/sharding.md`.
 *
 * Run: `node scripts/experiments/sharding.ts`
 *
 * A multi-tenant orders table: 2,000 tenants whose sizes follow a Zipf
 * distribution with exponent 1 (tenant k holds a share proportional to 1/k),
 * 200,000,000 orders, 16 shards. Four layouts are measured for balance (the
 * largest shard against an even share) and for fan-out (the shards a query for
 * one tenant's orders must touch):
 *
 * 1. hash of the order id;
 * 2. hash of the tenant id;
 * 3. a directory that places tenants by size, largest first, each on the
 *    emptiest shard;
 * 4. the same directory after the largest tenant is split over two shards of
 *    its own by a compound key (tenant id, hash of the order id).
 *
 * Deterministic: SHA-256 for tenant ids, a 32-bit integer mix (the MurmurHash3
 * finalizer) for order ids, no randomness. Takes several seconds.
 */
import { createHash } from "node:crypto";

const TENANTS = 2_000;
const ORDERS = 200_000_000;
const SHARDS = 16;
const TOTAL_GB = 2_000;

const harmonic = Array.from({ length: TENANTS }, (_, i) => 1 / (i + 1)).reduce(
  (sum, value) => sum + value,
  0,
);
const sizes = Array.from({ length: TENANTS }, (_, i) =>
  Math.round(ORDERS / ((i + 1) * harmonic)),
);
const total = sizes.reduce((sum, value) => sum + value, 0);
const even = total / SHARDS;

const tenantShard = (tenant: number) =>
  createHash("sha256").update(`tenant-${tenant}`).digest().readUInt32BE(0) %
  SHARDS;

function mix(value: number) {
  let h = value | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const percent = (count: number) => ((count / total) * 100).toFixed(1);
const gigabytes = (count: number) => Math.round((count / total) * TOTAL_GB);
const report = (name: string, load: number[], fanout: string) => {
  const largest = Math.max(...load);
  console.log(
    `${name}\tlargest shard ${percent(largest)}% (${gigabytes(largest)} GB), ${(largest / even).toFixed(2)}x an even share; smallest ${percent(Math.min(...load))}%; ${fanout}`,
  );
};

console.log(
  `Tenants ${TENANTS}, orders ${total}, shards ${SHARDS}, even share ${percent(even)}% (${gigabytes(even)} GB)`,
);
console.log(
  `largest tenant ${percent(sizes[0])}% (${gigabytes(sizes[0])} GB); second ${percent(sizes[1])}%; top 10 together ${percent(sizes.slice(0, 10).reduce((a, b) => a + b, 0))}%; median tenant ${sizes[TENANTS / 2]} orders; smallest ${sizes.at(-1)} orders\n`,
);

const byOrder = new Array<number>(SHARDS).fill(0);
const touched: number[] = [];
let order = 0;
for (const size of sizes) {
  const seen = new Uint8Array(SHARDS);
  for (let i = 0; i < size; i++) {
    const shard = mix(order++) % SHARDS;
    byOrder[shard]++;
    seen[shard] = 1;
  }
  touched.push(seen.reduce((sum, flag) => sum + flag, 0));
}
report(
  "1. hash(order id)",
  byOrder,
  `one tenant's orders are on ${Math.min(...touched)} to ${Math.max(...touched)} shards`,
);

const byTenant = new Array<number>(SHARDS).fill(0);
sizes.forEach((size, tenant) => (byTenant[tenantShard(tenant)] += size));
report("2. hash(tenant id)", byTenant, "one tenant's orders are on 1 shard");
console.log(
  `   shards, largest first (%): ${byTenant
    .toSorted((a, b) => b - a)
    .map(percent)
    .join(" ")}`,
);

function place(tenants: number[], shards: number) {
  const load = new Array<number>(shards).fill(0);
  for (const size of tenants) load[load.indexOf(Math.min(...load))] += size;
  return load;
}

report(
  "3. directory by size",
  place(sizes, SHARDS),
  "one tenant's orders are on 1 shard",
);

const half = sizes[0] / 2;
report(
  "4. directory, largest tenant split in two",
  [half, half, ...place(sizes.slice(1), SHARDS - 2)],
  `the largest tenant's orders are on 2 shards of ${gigabytes(half)} GB each, every other tenant's on 1`,
);
