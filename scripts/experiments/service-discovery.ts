/**
 * How many requests reach a dead instance before its callers stop using it.
 * Deterministic model behind content/system-design/distributed-coordination/
 * service-discovery.md and site/assets/figures/stale-discovery.ts.
 * Run: node scripts/experiments/service-discovery.ts
 */
import assert from "node:assert/strict";

type Setup = {
  callers: number;
  /** Requests per second that each caller sends to the dead instance. */
  rate: number;
  /** Seconds from the death until the registry drops the instance. */
  expiry: number;
  /** Seconds between a caller's refreshes. 0 means the registry pushes. */
  refresh: number;
};

/** Caller i refreshed at an evenly spread moment, so it learns that much later. */
const learnsAt = (s: Setup, i: number) =>
  s.expiry + (s.refresh * (i + 0.5)) / s.callers;

function attempts(s: Setup) {
  let total = 0;
  for (let i = 0; i < s.callers; i++) total += s.rate * learnsAt(s, i);
  return Math.round(total);
}

/**
 * Attempts before a caller ejects the instance: it needs `failures` failed
 * attempts, each known only after `timeout` seconds.
 */
function ejecting(s: Setup, failures: number, timeout: number) {
  const ejectedAt = (failures - 1) / s.rate + timeout;
  let sent = 0;
  while (sent / s.rate < ejectedAt) sent++;
  return sent * s.callers;
}

// Worked example: 50 callers, 1,000 requests per second, 5 instances.
const callers = 50;
const rate = 1000 / callers / 5;
const documented = { callers, rate, expiry: 90, refresh: 30 };
const fast = { callers, rate, expiry: 15, refresh: 0 };

const results = {
  documented: attempts(documented),
  // Eureka's open-source server expires a lease after about twice its duration.
  openSourceExpiry: attempts({ ...documented, expiry: 180 }),
  fast: attempts(fast),
  lastCaller: learnsAt(documented, callers - 1),
  ejecting: ejecting(documented, 3, 1),
  loadBefore: 1000 / 5,
  loadAfter: 1000 / 4,
};
console.log(results);

assert.equal(results.documented, 21000);
assert.equal(results.openSourceExpiry, 39000);
assert.equal(results.fast, 3000);
assert.equal(results.ejecting, 300);

// The figure's default: 10 callers, 2 requests per second each, 90 s, 30 s.
const figure = { callers: 10, rate: 2, expiry: 90, refresh: 30 };
console.log({ figureAttempts: attempts(figure), last: learnsAt(figure, 9) });
assert.equal(attempts(figure), 2100);
