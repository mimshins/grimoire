/**
 * The arithmetic in "Design a Stock Exchange". Every input is a given of the
 * exercise; nothing here is a measurement.
 */
const STOCKS = 1_000;
const MESSAGES_PER_DAY = 200_000_000;
const SESSION_S = 6.5 * 3600;
const PEAK = 100_000; // order messages a second, all stocks
const BUSY_PEAK = 10_000; // order messages a second, busiest stock
const BUSY_DAY_SHARE = 0.1;
const BYTES = 100; // one logged input
const TX_MS = 2; // one database transaction, lock held throughout
const MATCH_US = 1; // one order in memory
const SNAPSHOT_EVERY_S = 600;

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

console.log("average messages/s", fmt(MESSAGES_PER_DAY / SESSION_S));
console.log("average per stock/s at peak", fmt(PEAK / STOCKS));
console.log("log bytes a day (GB)", (MESSAGES_PER_DAY * BYTES) / 1e9);
console.log("one stock, one transaction at a time/s", 1000 / TX_MS);
console.log("busiest stock needs x times that", BUSY_PEAK / (1000 / TX_MS));
console.log("one core can match/s", fmt(1e6 / MATCH_US));
console.log("core busy, busiest stock", `${(BUSY_PEAK * MATCH_US) / 1e4}%`);
console.log("core busy, all stocks", `${(PEAK * MATCH_US) / 1e4}%`);

const budget = (name: string, steps: [string, number][]) => {
  let total = 0;
  console.log(`\n${name}`);
  for (const [step, us] of steps) {
    total += us;
    console.log(`  ${step}: ${us} us (running total ${fmt(total)})`);
  }
  return total;
};

const replicated = budget("Solution 2 budget", [
  ["gateway reads and validates", 100],
  ["gateway to risk service", 250],
  ["risk check", 10],
  ["risk service to log leader", 250],
  ["majority has it on disk (500 network + 500 flush)", 1000],
  ["match", MATCH_US],
  ["matcher to gateway", 250],
  ["gateway writes the reply", 100],
]);
const bypass = budget("Solution 3 budget", [
  ["gateway reads and validates", 5],
  ["gateway to risk service", 5],
  ["risk check", 2],
  ["risk service to sequencer", 5],
  ["sequence and match", MATCH_US],
  ["standby confirms it holds the input", 10],
  ["matcher to gateway", 5],
  ["gateway writes the reply", 5],
]);
console.log("\nratio", fmt(replicated / bypass));

const batchMs = 1; // one round trip and one disk write, one batch at a time
console.log("orders in one batch, busiest stock", BUSY_PEAK * (batchMs / 1000));
console.log("budget with a wait for the batch ahead (us)", replicated + 1000);

const replaySnapshot = (BUSY_PEAK * SNAPSHOT_EVERY_S * MATCH_US) / 1e6;
const replayDay = (MESSAGES_PER_DAY * BUSY_DAY_SHARE * MATCH_US) / 1e6;
console.log("replay after a 10-minute-old snapshot (s)", replaySnapshot);
console.log("replay a whole day, busiest stock (s)", replayDay);

// Money: 1/10,000 of a dollar as an integer.
const UNIT = 10_000;
console.log(
  "largest safe integer in dollars",
  fmt(Number.MAX_SAFE_INTEGER / UNIT),
);

// Worked example used in the text: a buy of 500 at limit 10.02.
const sells = [
  { id: 2, price: 100_100, qty: 200 },
  { id: 5, price: 100_100, qty: 100 },
  { id: 3, price: 100_200, qty: 300 },
];
let left = 500;
const fills: string[] = [];
for (const s of sells) {
  if (left === 0 || s.price > 100_200) break;
  const q = Math.min(left, s.qty);
  left -= q;
  s.qty -= q;
  fills.push(`#${s.id} ${q}@${s.price / UNIT}`);
}
console.log("fills", fills.join(", "), "left over", left, "seller 3 keeps 100");
if (left !== 0 || sells[2].qty !== 100) throw new Error("example is wrong");
