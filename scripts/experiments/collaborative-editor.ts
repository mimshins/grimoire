// Estimates for "Design a Collaborative Editor", and a check of its transform
// function. Every input below is a given of the exercise.
// run: node scripts/experiments/collaborative-editor.ts
import assert from "node:assert/strict";

const connected = 500_000;
const typingShare = 1 / 5;
const changesPerTypist = 5; // per second
const changeBytes = 50;
const docBytes = 100_000;
const saveEvery = 2; // seconds, whole-document saves
const hotPeople = 100;
const hotTypists = 50;
const bundlesPerSecond = 10;
const cursorPerSecond = 5;
const historyChanges = 500_000;
const snapshotEvery = 1_000;
const perServer = 20_000;
const offlineMine = 10_000;
const offlineTheirs = 100_000;

const typists = connected * typingShare;
const changes = typists * changesPerTypist;
const hotIn = hotTypists * changesPerTypist;

console.log({
  typists,
  changesPerSecond: changes,
  changeMegabytesPerSecond: (changes * changeBytes) / 1e6,
  wholeSaveGigabytesPerSecond: (typists * docBytes) / saveEvery / 1e9,
  hotDocChangesIn: hotIn,
  hotDocMessagesOut: hotIn * (hotPeople - 1),
  hotDocBundledOut: bundlesPerSecond * hotPeople,
  hotDocCursorOut: hotPeople * cursorPerSecond * (hotPeople - 1),
  historyMegabytes: (historyChanges * changeBytes) / 1e6,
  historyToTextRatio: (historyChanges * changeBytes) / docBytes,
  loadTailKilobytes: (snapshotEvery * changeBytes) / 1e3,
  secondsBetweenHotSnapshots: snapshotEvery / hotIn,
  servers: connected / perServer,
  offlineTransforms: offlineMine * offlineTheirs,
});

type Op =
  | { kind: "insert"; at: number; text: string; by: string }
  | { kind: "delete"; at: number; by: string };

// Rewrites `op` so that it applies after `done`. null means nothing is left.
function transform(op: Op, done: Op): Op | null {
  if (done.kind === "insert") {
    const goesFirst =
      done.at < op.at ||
      (done.at === op.at && (op.kind === "delete" || done.by < op.by));
    return goesFirst ? { ...op, at: op.at + done.text.length } : op;
  }
  if (done.at < op.at) return { ...op, at: op.at - 1 };
  if (done.at === op.at && op.kind === "delete") return null;
  return op;
}

function apply(doc: string, op: Op | null): string {
  if (op === null) return doc;
  const tail =
    op.kind === "insert" ? op.text + doc.slice(op.at) : doc.slice(op.at + 1);
  return doc.slice(0, op.at) + tail;
}

function allOps(doc: string, by: string): Op[] {
  const ops: Op[] = [];
  for (let at = 0; at <= doc.length; at++) {
    ops.push(
      { kind: "insert", at, text: by, by },
      { kind: "insert", at, text: by + by, by },
    );
    if (at < doc.length) ops.push({ kind: "delete", at, by });
  }
  return ops;
}

const doc = "abcd";
let pairs = 0;
for (const a of allOps(doc, "A")) {
  for (const b of allOps(doc, "B")) {
    const aThenB = apply(apply(doc, a), transform(b, a));
    const bThenA = apply(apply(doc, b), transform(a, b));
    assert.equal(aThenB, bThenA, JSON.stringify({ a, b }));
    pairs++;
  }
}
console.log({ pairsThatConverge: pairs });

const ann: Op = { kind: "insert", at: 2, text: "r", by: "ann" };
const ben: Op = { kind: "insert", at: 3, text: "s", by: "ben" };
assert.equal(apply(apply("cat", ann), ben), "carst");
assert.equal(apply(apply("cat", ann), transform(ben, ann)), "carts");
