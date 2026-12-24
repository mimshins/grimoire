/**
 * Reproducible numbers for
 * `content/system-design/concurrency-and-transactions/concurrency-primitives.md`.
 *
 * Run: `node scripts/experiments/concurrency-primitives.ts`
 *
 * A tiny model checker: each thread is a list of steps on shared memory, and
 * the script walks every order in which a scheduler could run those steps.
 *
 * 1. Lost increment: two threads each add one to a shared counter twice, as a
 *    read followed by a write. Counts the schedules by final value.
 * 2. The fixed schedule of the entry's interactive figure (the threads take
 *    turns), with no protection, a mutex, and a compare-and-swap loop.
 * 3. Worked example: threads race for the last seat. Counts the schedules that
 *    sell it more than once for four versions of the reserve step.
 *
 * Deterministic: exhaustive enumeration, no randomness, no real threads.
 */

type Shared = {
  value: number;
  /** Id of the thread that holds the lock. */
  holder: number | null;
  failed: number;
  sold: number;
};

type Thread = { id: number; at: number; seen: number | null };

type State = { shared: Shared; threads: Thread[] };

type Step = (shared: Shared, me: Thread) => string | void;

/** A step takes the shared state and the thread's own state, and returns
 * "blocked" when it cannot run, or nothing after changing them in place. */
const increment: Record<string, Step[]> = {
  none: [
    (shared, me) => void (me.seen = shared.value),
    (shared, me) => void (shared.value = me.seen! + 1),
  ],
  mutex: [
    (shared, me): string | void => {
      if (shared.holder !== null) return "blocked";
      shared.holder = me.id;
    },
    (shared, me) => void (me.seen = shared.value),
    (shared, me) => void (shared.value = me.seen! + 1),
    shared => void (shared.holder = null),
  ],
  cas: [
    (shared, me) => void (me.seen = shared.value),
    (shared, me): string | void => {
      if (shared.value !== me.seen) {
        shared.failed++;
        return "retry";
      }
      shared.value = me.seen! + 1;
    },
  ],
};

const reserve: Record<string, Step[]> = {
  "check, then decrement": [
    (shared, me) => void (me.seen = shared.value),
    (shared, me): string | void => {
      if (me.seen! > 0) {
        shared.value = me.seen! - 1;
        shared.sold++;
      }
    },
  ],
  "atomic load, then atomic add": [
    (shared, me) => void (me.seen = shared.value),
    (shared, me): string | void => {
      if (me.seen! > 0) {
        shared.value -= 1;
        shared.sold++;
      }
    },
  ],
  "compare-and-swap loop": [
    (shared, me) => void (me.seen = shared.value),
    (shared, me): string | void => {
      if (me.seen === 0) return;
      if (shared.value !== me.seen) return "retry";
      shared.value = me.seen! - 1;
      shared.sold++;
    },
  ],
  mutex: [
    (shared, me): string | void => {
      if (shared.holder !== null) return "blocked";
      shared.holder = me.id;
    },
    (shared, me) => void (me.seen = shared.value),
    (shared, me): string | void => {
      if (me.seen! > 0) {
        shared.value = me.seen! - 1;
        shared.sold++;
      }
    },
    shared => void (shared.holder = null),
  ],
};

function start(threads: number, value: number): State {
  return {
    shared: { value, holder: null, failed: 0, sold: 0 },
    threads: Array.from({ length: threads }, (_, id) => ({
      id,
      at: 0,
      seen: null,
    })),
  };
}

/** Runs thread `id` for one step. Returns the next state, or null when the
 * thread has finished or is blocked on the lock. */
function advance(state: State, id: number, steps: Step[], rounds: number) {
  if (state.threads[id].at >= steps.length * rounds) return null;
  const next = structuredClone(state);
  const me = next.threads[id];
  const outcome = steps[me.at % steps.length](next.shared, me);
  if (outcome === "blocked") return null;
  me.at = outcome === "retry" ? me.at - 1 : me.at + 1;
  return next;
}

const finished = (state: State, steps: Step[], rounds: number) =>
  state.threads.every(thread => thread.at >= steps.length * rounds);

function everySchedule(
  state: State,
  steps: Step[],
  rounds: number,
  visit: (shared: Shared) => void,
) {
  if (finished(state, steps, rounds)) return visit(state.shared);
  for (const thread of state.threads) {
    const next = advance(state, thread.id, steps, rounds);
    if (next) everySchedule(next, steps, rounds, visit);
  }
}

function tally(values: number[]) {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].toSorted((a, b) => a[0] - b[0]);
}

console.log("1. Lost increment: schedules by final counter value");
for (const rounds of [2, 3]) {
  const finals: number[] = [];
  everySchedule(start(2, 0), increment.none, rounds, shared =>
    finals.push(shared.value),
  );
  console.log(
    `2 threads x ${rounds} increments, expected ${2 * rounds}: ${finals.length} schedules`,
  );
  for (const [value, count] of tally(finals)) {
    const share = ((count / finals.length) * 100).toFixed(1);
    console.log(`  final ${value}\t${count}\t${share}%`);
  }
}

console.log("\n2. The figure's schedule: threads A and B take turns");
console.log("protection\tsteps\tfinal\tfailed CAS\tblocked attempts");
for (const [name, steps] of Object.entries(increment)) {
  let state = start(2, 0);
  let turn = 0;
  let count = 0;
  let blocked = 0;
  const waiting = new Set<number>();
  while (!finished(state, steps, 2)) {
    const id = turn++ % 2;
    if (state.threads[id].at >= steps.length * 2 || waiting.has(id)) continue;
    const next = advance(state, id, steps, 2);
    if (next) {
      if (next.shared.holder === null) waiting.clear();
      state = next;
    } else {
      waiting.add(id);
      blocked++;
    }
    count++;
  }
  const { value, failed } = state.shared;
  console.log(`${name}\t${count}\t${value}\t${failed}\t${blocked}`);
}

console.log("\n3. Worked example: threads race for the last seat");
console.log("threads\tversion\tschedules\tsold twice or more\tfinal seats");
for (const threads of [2, 3]) {
  for (const [name, steps] of Object.entries(reserve)) {
    const ends: Shared[] = [];
    everySchedule(start(threads, 1), steps, 1, shared => ends.push(shared));
    const over = ends.filter(end => end.sold > 1).length;
    const seats = tally(ends.map(end => end.value))
      .map(([value]) => value)
      .join(", ");
    console.log(`${threads}\t${name}\t${ends.length}\t${over}\t${seats}`);
  }
}
