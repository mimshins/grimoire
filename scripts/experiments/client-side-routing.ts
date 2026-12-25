/**
 * Cost of four route-prefetch triggers for one list page. Every input is a
 * given of the worked example in content/.../client-side-routing.md.
 */
import assert from "node:assert/strict";

const VIEWS_PER_DAY = 100_000;
const ROUTE_KB = 40;
const OPENS_PER_VIEW = 0.5;
const FETCHES_PER_VIEW = {
  "no prefetch": OPENS_PER_VIEW,
  "on press": 0.6,
  "on hover": 2,
  "in view": 12,
};

const rows = Object.entries(FETCHES_PER_VIEW).map(([trigger, fetches]) => ({
  trigger,
  requestsPerDay: Math.round(fetches * VIEWS_PER_DAY),
  kbPerView: Math.round(fetches * ROUTE_KB),
  unusedPercent: Math.round((1 - OPENS_PER_VIEW / fetches) * 100),
}));

console.table(rows);
assert.deepEqual(
  rows.map(row => row.kbPerView),
  [20, 24, 80, 480],
);
