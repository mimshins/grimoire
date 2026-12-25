// Estimates for content/frontend-engineering/interview-problems/checkout-form.md.
// Every input is a given of the exercise.
const orders = 100_000; // paid orders a day
const sessions = 300_000; // visits to checkout a day
const peakFactor = 10;
const day = 86_400;
const savesPerVisit = 8;
const draftBytes = 2_000;
const keptDays = 7;
const link = 200_000; // bytes a second on a weak phone connection

console.log(
  "orders/s",
  (orders / day).toFixed(2),
  "peak",
  ((orders * peakFactor) / day).toFixed(1),
);
console.log("visits/s peak", ((sessions * peakFactor) / day).toFixed(1));
console.log("abandoned a day", sessions - orders);
console.log(
  "saves/s",
  ((sessions * savesPerVisit) / day).toFixed(1),
  "peak",
  ((sessions * savesPerVisit * peakFactor) / day).toFixed(0),
);
console.log("draft GB", (sessions * draftBytes * keptDays) / 1e9);
console.log("lost answers a day (1 in 100 submits)", orders / 100);
console.log("bank detours a day (1 in 5)", orders / 5);
console.log("changed quotes a day (1 in 200 visits)", sessions / 200);
for (const kb of [60, 400]) console.log(`${kb} KB takes s`, (kb * 1000) / link);
