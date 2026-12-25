// Numbers and merge rules for content/frontend-engineering/interview-problems/chat-client.md.
// Run: node scripts/experiments/chat-client.ts
import assert from "node:assert/strict";

// Givens of the exercise.
const usersOnline = 100_000;
const tabsPerUser = 2;
const perUserPerDay = 1_000; // messages a user receives in an 8-hour day
const peakFactor = 3;
const bytesPerMessage = 1_000;
const elementsPerMessage = 20;

const tabs = usersOnline * tabsPerUser;
const perTab = (perUserPerDay / (8 * 3600)) * peakFactor;
console.log("tabs", tabs);
for (const interval of [1, 5])
  console.log(
    `poll ${interval}s: ${tabs / interval} req/s, mean wait ${interval / 2}s`,
  );
console.log("messages per tab per second at peak", perTab.toFixed(3));
console.log("deliveries per second at peak", Math.round(tabs * perTab));
console.log("empty share of 1s polls", Math.exp(-perTab).toFixed(2));
console.log(
  "reconnects/s, one socket per tab",
  tabs / 5,
  "per user",
  usersOnline / 5,
);
console.log("5-minute check: req/s", Math.round(tabs / 300));
console.log(
  "100,000 messages: MB",
  (100_000 * bytesPerMessage) / 1e6,
  "elements",
  100_000 * elementsPerMessage,
);
console.log(
  "cache 20x200: messages",
  20 * 200,
  "MB",
  (20 * 200 * bytesPerMessage) / 1e6,
);
console.log(
  "30 days on disk: MB",
  (30 * perUserPerDay * bytesPerMessage) / 1e6,
);
console.log("pages of 50 for one missed day", perUserPerDay / 50);

// The merge rules shown in the entry.
type Message = { id: string; seq?: number; text: string };
const LAST = Number.MAX_SAFE_INTEGER;
const merge = (byId: Map<string, Message>, m: Message) =>
  byId.set(m.id, { ...byId.get(m.id), ...m });
const inOrder = (byId: Map<string, Message>) =>
  [...byId.values()].toSorted((a, b) => (a.seq ?? LAST) - (b.seq ?? LAST));

const byId = new Map<string, Message>();
merge(byId, { id: "mine", text: "hi" });
merge(byId, { id: "mine2", text: "there" });
merge(byId, { id: "theirs", seq: 8, text: "yo" });
assert.deepEqual(
  inOrder(byId).map(m => m.id),
  ["theirs", "mine", "mine2"],
);
merge(byId, { id: "mine", seq: 9, text: "hi" }); // the echo
merge(byId, { id: "mine", seq: 9, text: "hi" }); // the response
assert.deepEqual(
  inOrder(byId).map(m => m.id),
  ["theirs", "mine", "mine2"],
);
assert.equal(byId.size, 3);
console.log("merge rules hold");
