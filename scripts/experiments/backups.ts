// Restore time for the givens of the Backups entry's worked example.
// Run: node scripts/experiments/backups.ts
import assert from "node:assert/strict";

const FULL_GB = 2000;
const INCREMENTAL_GB = 60; // one per day, Monday to Saturday
const LOG_GB_PER_HOUR = 8;
const COPY_GB_PER_S = 0.4; // backup store to new disk, slowest link
const REPLAY_GB_PER_S = 0.05; // log fetched and applied
const FIXED_HOURS = 0.5; // provision, start, check
const LOG_LAG_MINUTES = 1;

const copyHours = (gb: number, rate: number) => gb / rate / 3600;

/** `hour` counts from the weekly full backup, Sunday 00:00. */
function restore(hour: number, incrementals: boolean, log: boolean) {
  const count = incrementals ? Math.floor(hour / 24) : 0;
  const base = count * 24;
  const full = copyHours(FULL_GB, COPY_GB_PER_S);
  const increments = copyHours(count * INCREMENTAL_GB, COPY_GB_PER_S);
  const replay = log
    ? copyHours((hour - base) * LOG_GB_PER_HOUR, REPLAY_GB_PER_S)
    : 0;
  return {
    lostHours: log ? LOG_LAG_MINUTES / 60 : hour - base,
    full,
    increments,
    replay,
    total: FIXED_HOURS + full + increments + replay,
  };
}

console.log("Copy time for 2 TB and 20 TB (hours)");
for (const [name, rate] of [
  ["1 Gbit/s network", 0.125],
  ["500 MB/s disk", 0.5],
  ["10 Gbit/s network", 1.25],
] as const) {
  console.log(
    `  ${name}: ${copyHours(2000, rate).toFixed(2)}  ${copyHours(20000, rate).toFixed(1)}`,
  );
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
console.log("\nRestore hours, accident at 23:00: log only | + incrementals");
for (const [day, name] of DAYS.entries()) {
  const hour = day * 24 + 23;
  console.log(
    `  ${name}: ${restore(hour, false, true).total.toFixed(1)} | ${restore(hour, true, true).total.toFixed(1)}`,
  );
}

const worst = 6 * 24 + 23;
for (const [name, incrementals, log] of [
  ["full only", false, false],
  ["full + incrementals", true, false],
  ["full + log", false, true],
  ["full + incrementals + log", true, true],
] as const) {
  const r = restore(worst, incrementals, log);
  console.log(
    `\n${name}, Saturday 23:00: lost ${r.lostHours.toFixed(2)} h; full ${r.full.toFixed(2)}, ` +
      `incrementals ${r.increments.toFixed(2)}, replay ${r.replay.toFixed(2)}, total ${r.total.toFixed(2)} h`,
  );
}

assert.equal(restore(worst, false, false).lostHours, 167);
assert.ok(restore(worst, false, true).total > 4);
for (let hour = 0; hour <= worst; hour++) {
  assert.ok(restore(hour, true, true).total < 4);
}
