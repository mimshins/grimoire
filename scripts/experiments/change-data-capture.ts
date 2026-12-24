/**
 * Reproducible numbers for the worked example in
 * `content/system-design/data-and-storage/change-data-capture.md`.
 *
 * Run: `node scripts/experiments/change-data-capture.ts`
 *
 * A replication slot whose consumer has stalled retains every WAL byte the
 * database writes. Given the exercise's WAL rate, it prints how much WAL piles
 * up per hour and how long a stall takes to reach the alert threshold, the
 * max_slot_wal_keep_size cap, and the free space on the WAL volume.
 *
 * The inputs are givens of the exercise, not measurements. Decimal units:
 * 1 GB = 1,000 MB.
 */
const WAL_MB_PER_SECOND = 5;
const THRESHOLDS_GB: [string, number][] = [
  ["Alert at 20 GB retained", 20],
  ["Slot cap of 100 GB", 100],
  ["250 GB volume full", 250],
];

const gbPerHour = (WAL_MB_PER_SECOND * 3600) / 1000;
console.log(`WAL retained per hour of stall: ${gbPerHour} GB`);

for (const [label, gb] of THRESHOLDS_GB) {
  const hours = gb / gbPerHour;
  const minutes = Math.round(hours * 60);
  console.log(`${label}: ${hours.toFixed(1)} h (${minutes} min)`);
}
