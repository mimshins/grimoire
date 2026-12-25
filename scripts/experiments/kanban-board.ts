// Checks the numbers in "Design a Kanban Board". Run: node scripts/experiments/kanban-board.ts
import assert from "node:assert/strict";

// Digits in character-code order, so plain string comparison sorts keys.
const D = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function between(a = "", b?: string): string {
  if (b !== undefined && a >= b) throw new Error("no room");
  let out = "";
  for (let i = 0; ; i++) {
    const lo = D.indexOf(a[i] ?? "0");
    const hi = b === undefined ? D.length : D.indexOf(b[i] ?? "0");
    if (hi - lo > 1) return out + D[(lo + hi) >> 1];
    out += D[lo];
    if (hi > lo) b = undefined; // now below b, so only a limits the rest
  }
}

const A = between();
const B = between(A);
const C = between(B);
console.log("worked example", {
  A,
  B,
  C,
  "C moved between A and B": between(A, B),
});
assert.deepEqual([A, B, C, between(A, B)], ["V", "k", "s", "c"]);

// Random inserts keep the order and never end a key with the smallest digit.
const keys: string[] = [];
let seed = 7;
for (let n = 0; n < 5000; n++) {
  seed = (seed * 48271) % 2147483647;
  const i = seed % (keys.length + 1);
  const k = between(keys[i - 1], keys[i]);
  assert(!k.endsWith("0"));
  keys.splice(i, 0, k);
}
assert(keys.every((k, i) => i === 0 || keys[i - 1]! < k));

const length = (moves: number, next: (last: string) => string) => {
  let last = between();
  for (let n = 0; n < moves; n++) last = next(last);
  return last.length;
};
for (const n of [10, 100, 1000]) {
  console.log(
    `${n} moves: same gap ${length(n, k => between("V", k === "V" ? "k" : k))} chars,`,
    `always at the end ${length(n, k => between(k))} chars`,
  );
}
for (const limit of [128, 160]) {
  let last = "k";
  let n = 0;
  for (; last.length < limit; n++) last = between("V", last);
  console.log(`same gap reaches ${limit} chars after ${n} moves`);
}

// Always to the start, and no key between two equal ones.
let first = between();
for (let n = 0; n < 1000; n++) {
  const k = between("", first);
  assert(k < first && !k.endsWith("0"));
  first = k;
}
console.log(`1000 moves to the start: ${first.length} chars`);
assert.throws(() => between("V", "V"));

// The entry's apply(): a pending move on top of the confirmed columns.
type Move = { cardId: string; to: string; after: string | null };
type Columns = Record<string, string[]>;
function apply(columns: Columns, m: Move): Columns {
  const next: Columns = {};
  for (const [name, ids] of Object.entries(columns))
    next[name] = ids.filter(id => id !== m.cardId);
  const to = next[m.to]!;
  const at = m.after === null ? 0 : to.indexOf(m.after) + 1 || to.length;
  to.splice(at, 0, m.cardId); // a missing neighbor means the end
  return next;
}
const board: Columns = { todo: ["a", "b"], done: ["c", "d"] };
const moved = (after: string | null) =>
  apply(board, { cardId: "a", to: "done", after }).done;
assert.deepEqual(moved(null), ["a", "c", "d"]);
assert.deepEqual(moved("c"), ["c", "a", "d"]);
assert.deepEqual(moved("gone"), ["c", "d", "a"]);
assert.deepEqual(board.todo, ["a", "b"]);

// Halvings of one gap before a number stops being new.
const halvings = (
  lo: number,
  hi: number,
  mid: (l: number, h: number) => number,
) => {
  let n = 0;
  for (let m = mid(lo, hi); m !== lo && m !== hi; m = mid(lo, hi)) {
    hi = m;
    n++;
  }
  return n;
};
console.log(
  "integers 1024 apart:",
  halvings(1024, 2048, (l, h) => Math.floor((l + h) / 2)),
);
console.log(
  "doubles 1 and 2:",
  halvings(1, 2, (l, h) => (l + h) / 2),
);

// Estimates (all inputs are givens of the exercise).
const viewers = 20,
  secondsPerMove = 30,
  dragSeconds = 2;
const cards = 2000,
  bytesPerCard = 500,
  pollSeconds = 10,
  eventBytes = 200;
const moves = viewers / secondsPerMove;
console.log("moves/s on the board", moves.toFixed(2));
console.log(
  "others' moves during one drag",
  (((viewers - 1) * dragSeconds) / secondsPerMove).toFixed(2),
);
console.log("board MB", (cards * bytesPerCard) / 1e6);
console.log(
  "polling MB/s per board",
  (viewers * cards * bytesPerCard) / pollSeconds / 1e6,
);
console.log(
  "events KB/s per board",
  ((moves * viewers * eventBytes) / 1e3).toFixed(1),
);
console.log("elements in a 500-card column", 500 * 20);
