/**
 * Reproducible numbers for
 * `content/system-design/concurrency-and-transactions/atomic-operations.md`.
 *
 * Run: `node scripts/experiments/atomic-operations.ts`
 *
 * 1. Every schedule: three clients each try to take one unit of a stock of 2,
 *    by read-then-write, by an atomic conditional decrement, and by
 *    compare-and-set with retry. Every interleaving of their steps is walked
 *    and judged: was more sold than existed, and does the counter match?
 * 2. The schedule the entry's figure steps through, for each method.
 * 3. Worked example: 500 buyers arrive together for 100 units. Requests sent by
 *    each method when every buyer acts in the same round and retries at once.
 * 4. Worked example: a PN-Counter on three replicas, merged pairwise, beside
 *    two merges that do not converge and a stock kept as a PN-Counter.
 *
 * Deterministic: exhaustive enumeration and fixed inputs, no randomness.
 */
const METHODS = [
  "read-then-write",
  "atomic decrement",
  "compare-and-set",
] as const;

type Method = (typeof METHODS)[number];
type Client = { done?: boolean; read?: number; seen?: number };

type Store = {
  stock: number;
  version: number;
  sold: number;
  writes: number;
  refused: number;
};

const start = (stock: number): Store => ({
  stock,
  version: 1,
  sold: 0,
  writes: 0,
  refused: 0,
});

/** One step of one client. Returns false once the client has nothing to do. */
function step(method: Method, store: Store, client: Client) {
  if (client.done) return false;
  if (method === "atomic decrement") {
    store.writes++;
    if (store.stock > 0) {
      store.stock--;
      store.sold++;
    } else store.refused++;
    client.done = true;
  } else if (client.read === undefined) {
    client.read = store.stock;
    client.seen = store.version;
    if (client.read === 0) client.done = true;
  } else if (method === "read-then-write") {
    store.writes++;
    store.stock = client.read - 1;
    store.sold++;
    client.done = true;
  } else {
    store.writes++;
    if (store.version === client.seen) {
      store.stock = client.read - 1;
      store.version++;
      store.sold++;
      client.done = true;
    } else {
      store.refused++;
      client.read = undefined;
    }
  }
  return true;
}

/** Walks every interleaving of `clients` clients and collects the outcomes. */
function everySchedule(method: Method, stock: number, clients: number) {
  const tally = {
    schedules: 0,
    oversold: 0,
    wrongCount: 0,
    writes: [] as number[],
  };
  const walk = (store: Store, states: Client[]) => {
    let moved = false;
    for (let i = 0; i < clients; i++) {
      const nextStore = { ...store };
      const nextStates = states.map(state => ({ ...state }));
      if (!step(method, nextStore, nextStates[i])) continue;
      moved = true;
      walk(nextStore, nextStates);
    }
    if (moved) return;
    tally.schedules++;
    if (store.sold > stock) tally.oversold++;
    if (store.stock !== stock - store.sold) tally.wrongCount++;
    tally.writes.push(store.writes);
  };
  walk(
    start(stock),
    Array.from({ length: clients }, (): Client => ({})),
  );
  return tally;
}

console.log("Every schedule: 3 clients, stock 2, one unit each");
console.log("method\tschedules\toversold\tcounter wrong\twrites (min-max)");
for (const method of METHODS) {
  const t = everySchedule(method, 2, 3);
  console.log(
    `${method}\t${t.schedules}\t${t.oversold}\t${t.wrongCount}\t${Math.min(...t.writes)}-${Math.max(...t.writes)}`,
  );
}

/** The figure's schedule: everyone who can act does so, in turn, each round. */
function rounds(method: Method, stock: number, clients: number) {
  const store = start(stock);
  const states = Array.from({ length: clients }, (): Client => ({}));
  let steps = 0;
  let reads = 0;
  let active = true;
  while (active) {
    active = false;
    for (const client of states) {
      const reading =
        method !== "atomic decrement" && client.read === undefined;
      if (!step(method, store, client)) continue;
      active = true;
      steps++;
      if (reading) reads++;
    }
  }
  return { ...store, steps, reads };
}

console.log("\nThe figure's schedule: 3 clients, stock 2");
console.log("method\tsteps\tsold\tcounter\trefused writes");
for (const method of METHODS) {
  const r = rounds(method, 2, 3);
  console.log(`${method}\t${r.steps}\t${r.sold}\t${r.stock}\t${r.refused}`);
}

console.log(
  "\nWorked example: 500 buyers, 100 units, everyone acts each round",
);
console.log("method\treads\twrites\trefused\tsold\tcounter");
for (const method of METHODS) {
  const r = rounds(method, 100, 500);
  console.log(
    `${method}\t${r.reads}\t${r.writes}\t${r.refused}\t${r.sold}\t${r.stock}`,
  );
}

const REPLICAS = ["eu", "us", "ap"];
type Counter = { p: number[]; n: number[] };
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const value = (c: Counter) => sum(c.p) - sum(c.n);
const merge = (a: Counter, b: Counter) => ({
  p: a.p.map((x, i) => Math.max(x, b.p[i])),
  n: a.n.map((x, i) => Math.max(x, b.n[i])),
});
const show = (c: Counter) => `P=[${c.p}] N=[${c.n}] value ${value(c)}`;

console.log("\nWorked example: a PN-Counter of likes on three replicas");
const local = [
  { p: [4, 0, 0], n: [0, 0, 0] },
  { p: [0, 3, 0], n: [0, 1, 0] },
  { p: [0, 0, 2], n: [0, 0, 0] },
];
local.forEach((c, i) => console.log(`${REPLICAS[i]} alone\t${show(c)}`));
const replicas = [...local];
console.log(`values before any exchange\t${replicas.map(value)}`);
for (const [a, b] of [
  [0, 1],
  [1, 2],
  [2, 0],
]) {
  replicas[a] = replicas[b] = merge(replicas[a], replicas[b]);
  console.log(
    `values after ${REPLICAS[a]} and ${REPLICAS[b]} exchange state\t${replicas.map(value)}`,
  );
}
const all = replicas[0];
console.log(`every replica now holds\t${show(all)}`);
console.log(`the same state delivered again\t${show(merge(all, local[1]))}`);
console.log(
  `merged in the other order\t${show(merge(merge(local[2], local[1]), local[0]))}`,
);
const likes = sum(local.map(c => sum(c.p)));
const unlikes = sum(local.map(c => sum(c.n)));
console.log(
  `likes ${likes}, unlikes ${unlikes}, true count ${likes - unlikes}`,
);
const plain = local.map(value);
console.log(`one integer per replica: [${plain}]`);
console.log(`merge by max\t${Math.max(...plain)}`);
console.log(
  `merge by sum, eu's state delivered twice\t${sum(plain) + plain[0]}`,
);

console.log("\nStock of 1 as a PN-Counter on two replicas");
const seeded = { p: [1, 0], n: [0, 0] };
const left = { p: [1, 0], n: [1, 0] };
const right = { p: [1, 0], n: [0, 1] };
console.log(
  `each replica sees ${value(seeded)}, sells one, then sees ${value(left)} and ${value(right)}`,
);
console.log(`after the merge\t${show(merge(left, right))}`);
