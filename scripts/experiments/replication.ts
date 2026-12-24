/**
 * Reproducible numbers for
 * `content/system-design/core-concepts/replication.md`.
 *
 * Run: `node scripts/experiments/replication.ts`
 *
 * 1. Overlap: for N replicas, a write held by exactly W of them and a read that
 *    asks R of them. Every pair of (write set, read set) is enumerated; the
 *    share of pairs with no replica in common is the chance that a read which
 *    picks its replicas uniformly misses the write.
 * 2. Availability: the chance that fewer than K of N replicas are reachable,
 *    when each is reachable 99.9% of the time, independently — a given of the
 *    worked example, not a measurement.
 * 3. Worked example: the read load on each replica of a 3-replica quorum.
 *
 * Deterministic: exhaustive enumeration and closed-form arithmetic only.
 */
const UP = 0.999;
const MINUTES_PER_YEAR = 365 * 24 * 60;

const bits = (mask: number) => mask.toString(2).replaceAll("0", "").length;
const subsets = (n: number, size: number) =>
  Array.from({ length: 1 << n }, (_, mask) => mask).filter(
    mask => bits(mask) === size,
  );
const percent = (value: number) => (Math.round(value * 1000) / 10).toFixed(1);

function missShare(n: number, w: number, r: number) {
  const writes = subsets(n, w);
  const reads = subsets(n, r);
  let disjoint = 0;
  for (const write of writes) {
    for (const read of reads) if ((write & read) === 0) disjoint++;
  }
  return disjoint / (writes.length * reads.length);
}

console.log("Overlap of a W-replica write and an R-replica read");
console.log("N\tW\tR\tW+R>N\tmiss %\twrites survive\treads survive");
for (const n of [3, 5]) {
  for (let w = 1; w <= n; w++) {
    for (let r = 1; r <= n; r++) {
      const miss = missShare(n, w, r);
      if ((miss === 0) !== w + r > n)
        throw new Error(`rule broken at ${n} ${w} ${r}`);
      console.log(
        `${n}\t${w}\t${r}\t${w + r > n ? "yes" : "no"}\t${percent(miss)}\t${n - w} down\t\t${n - r} down`,
      );
    }
  }
}

const choose = (n: number, k: number): number =>
  k === 0 ? 1 : (choose(n, k - 1) * (n - k + 1)) / k;

function unavailable(n: number, k: number) {
  let share = 0;
  for (let up = 0; up < k; up++) {
    share += choose(n, up) * UP ** up * (1 - UP) ** (n - up);
  }
  return share;
}

const minutes = (share: number) => {
  const value = share * MINUTES_PER_YEAR;
  return value >= 100 ? String(Math.round(value)) : value.toPrecision(3);
};

console.log(
  `\nUnavailability when each replica is up ${UP * 100}% of the time`,
);
console.log("needs\t\tunavailable\tminutes per year");
for (const [k, n] of [
  [1, 1],
  [1, 3],
  [2, 3],
  [3, 3],
  [3, 5],
]) {
  const share = unavailable(n, k);
  console.log(`${k} of ${n}\t\t${share.toExponential(2)}\t${minutes(share)}`);
}

const READS = 20_000;
const R = 2;
console.log(
  `\nWorked example: ${READS} reads/s, each asking ${R} of 3 replicas`,
);
for (const live of [3, 2]) {
  console.log(
    `${live} replicas up\t${Math.round((READS * R) / live)} replica reads/s each`,
  );
}
