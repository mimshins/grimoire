/**
 * Counts the refused connections during a database password rotation, for
 * content/system-design/security/secrets-management.md. All numbers are givens
 * of the worked example. Run: node scripts/experiments/secrets-management.ts
 */
import assert from "node:assert/strict";

const SERVERS = 6;
const RELOAD_EVERY = 60; // seconds
const NEW_CONNECTIONS_PER_SECOND = 2; // per server
const FIRST_RELOAD = 5; // server i reloads at 5 + 10i seconds after the change

/** Refused new connections when the old password stops working at `retireAt`. */
function refused(retireAt: number): number {
  let count = 0;
  for (let server = 0; server < SERVERS; server++) {
    const reloadsAt = FIRST_RELOAD + (server * RELOAD_EVERY) / SERVERS;
    for (let second = retireAt; second < reloadsAt; second++) {
      count += NEW_CONNECTIONS_PER_SECOND;
    }
  }
  return count;
}

const inPlace = refused(0);
const early = refused(30);
const safe = refused(RELOAD_EVERY);

console.log(`change in place:            ${inPlace} refused`);
console.log(`old retired after 30 s:     ${early} refused`);
console.log(`old retired after one reload interval: ${safe} refused`);

assert.equal(inPlace, 360);
assert.equal(early, 90);
assert.equal(safe, 0);
