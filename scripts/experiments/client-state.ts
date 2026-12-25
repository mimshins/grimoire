// Which screens can the boolean loader and the state-machine loader reach?
// Explores every event order breadth-first. Run: node scripts/experiments/client-state.ts
import assert from "node:assert/strict";

type Flags = [loading: boolean, data: boolean, error: boolean];
type State = "idle" | "loading" | "success" | "failure";
type EventName = "load" | "data" | "error" | "cancel";

const EVENTS: EventName[] = ["load", "data", "error", "cancel"];

const booleans: Record<EventName, (f: Flags) => Flags> = {
  load: ([, d, e]) => [true, d, e],
  data: ([, , e]) => [false, true, e],
  error: ([, d]) => [false, d, true],
  cancel: ([, d, e]) => [false, d, e],
};

const machine: Record<State, Partial<Record<EventName, State>>> = {
  idle: { load: "loading" },
  loading: { data: "success", error: "failure", cancel: "idle" },
  success: { load: "loading" },
  failure: { load: "loading" },
};

/** Every reachable state, with a shortest event sequence that reaches it. */
function reach<S>(start: S, step: (state: S, event: EventName) => S) {
  const paths = new Map<string, EventName[]>([[String(start), []]]);
  const queue: S[] = [start];
  for (const state of queue) {
    for (const event of EVENTS) {
      const next = step(state, event);
      if (paths.has(String(next))) continue;
      paths.set(String(next), [...paths.get(String(state))!, event]);
      queue.push(next);
    }
  }
  return paths;
}

const fromBooleans = reach<Flags>([false, false, false], (f, e) =>
  booleans[e](f),
);
const fromMachine = reach<State>("idle", (s, e) => machine[s][e] ?? s);
const bad = [...fromBooleans].filter(([k]) => k.split("true").length > 2);

console.log(
  `booleans: ${fromBooleans.size} of ${2 ** 3} combinations reachable`,
);
for (const [flags, path] of bad)
  console.log(`  impossible ${flags}: ${path.join(", ")}`);
console.log(`machine: ${fromMachine.size} states reachable`);

assert.equal(fromBooleans.size, 8);
assert.equal(bad.length, 4);
assert.equal(fromMachine.size, 4);
