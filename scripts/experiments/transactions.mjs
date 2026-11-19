/**
 * Reproducible data for the worked example in
 * `content/system-design/core-concepts/transactions.md`.
 *
 * Run: `node scripts/experiments/transactions.mjs`
 *
 * A small model of a multiversion database engine runs two transactions in
 * every order their statements can take turns, and counts how each ordering
 * ends: a broken rule, an abort, or a correct result.
 *
 * The engine follows the rules the entry describes:
 * - a write or a locking read locks its row until the transaction ends, and a
 *   second transaction that wants the row waits;
 * - read committed: every statement reads the latest committed data;
 * - snapshot: reads come from a snapshot taken at the first statement, and a
 *   write to a row that another transaction changed since then aborts;
 * - serializable: snapshot, plus an abort at commit when the transaction and a
 *   concurrent, already committed one each read something the other wrote;
 * - a lock request that closes a cycle of waiting is a deadlock, and the
 *   requester is aborted.
 *
 * An ordering is a sequence of turns. A transaction that is waiting for a lock
 * skips its turns; whatever is left runs after the sequence ends.
 *
 * Deterministic: exhaustive enumeration, no randomness.
 */
const LEVELS = ["read committed", "snapshot", "serializable"];

function createEngine(level, rows) {
  const committed = new Map(Object.entries(rows));
  const history = [];
  const snapshots = level !== "read committed";
  const txs = [];
  const live = tx => tx.state === "active" || tx.state === "waiting";

  const visible = (tx, key) =>
    tx.writes.has(key)
      ? tx.writes.get(key)
      : (tx.snapshot ?? committed).get(key);

  function end(tx, state) {
    tx.state = state;
    tx.locks.clear();
    for (const waiter of txs.filter(other => other.waitsFor === tx)) {
      waiter.waitsFor = null;
      waiter.state = "active";
      step(waiter);
    }
  }

  function acquire(tx, key) {
    const holder = txs.find(
      other => other !== tx && live(other) && other.locks.has(key),
    );
    if (holder?.waitsFor === tx) {
      tx.deadlocked = true;
      end(tx, "aborted");
      return false;
    }
    if (holder) {
      Object.assign(tx, { state: "waiting", waitsFor: holder, waited: true });
      return false;
    }
    const changed = history
      .slice(tx.mark)
      .some(commit => commit.writes.includes(key));
    if (snapshots && changed) {
      end(tx, "aborted");
      return false;
    }
    tx.locks.add(key);
    return true;
  }

  function step(tx) {
    const op = tx.program[tx.next];
    if (snapshots) tx.snapshot ??= new Map(committed);
    tx.mark ??= history.length;
    const key = typeof op.key === "function" ? op.key(tx) : op.key;

    if (op.do === "read") {
      tx.reads.push(key);
      tx.seen[key] = visible(tx, key);
    } else if (op.do === "count") {
      const source = tx.snapshot ?? committed;
      const keys = new Set([...source.keys(), ...tx.writes.keys()]);
      tx.reads.push(op.prefix);
      tx.seen.count = [...keys].filter(
        each => each.startsWith(op.prefix) && visible(tx, each) !== undefined,
      ).length;
    } else if (op.do === "lock") {
      if (!acquire(tx, key)) return;
      tx.reads.push(key);
      tx.seen[key] = visible(tx, key);
    } else if (op.do === "write") {
      const current = () => visible(tx, key);
      if (op.when && !op.when(tx, current())) {
        tx.refused = true;
      } else {
        if (!acquire(tx, key)) return;
        if (op.when && !op.when(tx, current())) {
          tx.refused = true;
        } else {
          tx.writes.set(key, op.value(tx, current()));
          tx.wrote = true;
        }
      }
    } else {
      const writes = [...tx.writes.keys()];
      const covers = (reads, keys) =>
        keys.some(each => reads.some(read => each.startsWith(read)));
      const dangerous = history
        .slice(tx.mark)
        .some(
          commit =>
            covers(tx.reads, commit.writes) && covers(commit.reads, writes),
        );
      if (level === "serializable" && dangerous) return end(tx, "aborted");
      for (const [each, value] of tx.writes) committed.set(each, value);
      history.push({ writes, reads: tx.reads });
      tx.next++;
      return end(tx, "committed");
    }
    tx.next++;
  }

  function begin(program) {
    const tx = {
      id: txs.length + 1,
      program,
      next: 0,
      state: "active",
      writes: new Map(),
      locks: new Set(),
      reads: [],
      seen: {},
    };
    txs.push(tx);
    return tx;
  }

  return { begin, step, committed, txs };
}

function orderings(first, second) {
  if (first === 0 && second === 0) return [[]];
  const rest = [];
  if (first > 0) {
    rest.push(...orderings(first - 1, second).map(tail => [0, ...tail]));
  }
  if (second > 0) {
    rest.push(...orderings(first, second - 1).map(tail => [1, ...tail]));
  }
  return rest;
}

function run(level, rows, programs, turns) {
  const engine = createEngine(level, rows);
  const txs = programs.map(program => engine.begin(program));
  for (const turn of turns) {
    if (txs[turn].state === "active") engine.step(txs[turn]);
  }
  let active = txs.find(tx => tx.state === "active");
  while (active) {
    engine.step(active);
    active = txs.find(tx => tx.state === "active");
  }
  return engine;
}

function tally(level, rows, programs, broken) {
  const all = orderings(programs[0].length, programs[1].length);
  const result = { orderings: all.length, broken: 0, aborted: 0, correct: 0 };
  let waited = 0;
  let deadlocked = 0;
  for (const turns of all) {
    const engine = run(level, rows, programs, turns);
    if (engine.txs.some(tx => tx.waited)) waited++;
    if (engine.txs.some(tx => tx.deadlocked)) deadlocked++;
    if (broken(engine)) result.broken++;
    else if (engine.txs.some(tx => tx.state === "aborted")) result.aborted++;
    else result.correct++;
  }
  return { ...result, waited, deadlocked };
}

function report(title, rows, broken, cases) {
  console.log(`\n${title}`);
  console.log("orderings\tbroken\taborted\tcorrect\twaited\tcase");
  for (const [name, level, programs] of cases) {
    const t = tally(level, rows, programs, broken);
    console.log(
      `${t.orderings}\t\t${t.broken}\t${t.aborted}\t${t.correct}\t${t.waited}\t${name}`,
    );
  }
}

const commit = { do: "commit" };

const takeSeat = {
  do: "write",
  key: "seats",
  when: tx => tx.seen.seats > 0,
  value: tx => tx.seen.seats - 1,
};
const readThenWrite = [{ do: "read", key: "seats" }, takeSeat, commit];
const lockThenWrite = [{ do: "lock", key: "seats" }, takeSeat, commit];
const conditionalUpdate = [
  {
    do: "write",
    key: "seats",
    when: (tx, current) => current > 0,
    value: (tx, current) => current - 1,
  },
  commit,
];
const oversold = engine =>
  engine.txs.filter(tx => tx.state === "committed" && tx.wrote).length > 1;

report(
  "Rule 1 — one seat left, two buyers. Broken: both buyers get the seat.",
  { seats: 1 },
  oversold,
  [
    ...LEVELS.map(level => [
      `read, then write — ${level}`,
      level,
      [readThenWrite, readThenWrite],
    ]),
    [
      "SELECT ... FOR UPDATE, then write — read committed",
      "read committed",
      [lockThenWrite, lockThenWrite],
    ],
    [
      "one UPDATE ... WHERE seats > 0 — read committed",
      "read committed",
      [conditionalUpdate, conditionalUpdate],
    ],
  ],
);

const LIMIT = 4;
const countSeats = { do: "count", prefix: "seat:" };
const addSeat = {
  do: "write",
  key: tx => `seat:new-${tx.id}`,
  when: tx => tx.seen.count < LIMIT,
  value: () => 1,
};
const countThenInsert = [countSeats, addSeat, commit];
const lockCustomerFirst = [
  { do: "lock", key: "customer" },
  countSeats,
  addSeat,
  commit,
];
const overLimit = engine =>
  [...engine.committed.keys()].filter(key => key.startsWith("seat:")).length >
  LIMIT;

report(
  `Rule 2 — a customer holds 3 seats, the limit is ${LIMIT}, two orders for one more. Broken: the customer ends with 5.`,
  { customer: 1, "seat:1": 1, "seat:2": 1, "seat:3": 1 },
  overLimit,
  [
    ...LEVELS.map(level => [
      `count, then insert — ${level}`,
      level,
      [countThenInsert, countThenInsert],
    ]),
    [
      "lock the customer row, count, insert — read committed",
      "read committed",
      [lockCustomerFirst, lockCustomerFirst],
    ],
  ],
);

const move = (from, to) => [
  { do: "write", key: from, value: (tx, current) => current - 1 },
  { do: "write", key: to, value: (tx, current) => current + 1 },
  commit,
];

console.log("\nDeadlocks — two exchanges between event A and event B");
console.log("orderings\tdeadlocked\tcase");
for (const [name, programs] of [
  [
    "opposite lock order (A then B, B then A)",
    [move("A", "B"), move("B", "A")],
  ],
  ["same lock order (both A then B)", [move("A", "B"), move("A", "B")]],
]) {
  const t = tally("read committed", { A: 10, B: 10 }, programs, () => false);
  console.log(`${t.orderings}\t\t${t.deadlocked}\t\t${name}`);
}
