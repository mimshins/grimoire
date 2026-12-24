/**
 * Arithmetic behind "Design a Ticket Booking System": the admission rate that
 * keeps held seats at or under half the hall, and how long the sale then takes.
 * A deterministic model in one-second steps: shares of people, not random ones.
 * Run: node scripts/experiments/ticket-booking.ts
 */
const PER_ORDER = 2;
const BUY = 0.6; // share of admitted people who buy
const CHOOSE = 60; // seconds on the map
const PAY = 180; // a buyer holds seats this long
const ABANDON = 600; // eight minutes of hold and the two-minute extension

const averageHold = BUY * PAY + (1 - BUY) * ABANDON;

function sale(seats: number, rate: number) {
  const admitted: number[] = [];
  let [total, sold, held, peak] = [0, 0, 0, 0];
  const at: { slowed?: number; [share: number]: number } = {};
  const past = (t: number, ago: number) => (t >= ago ? admitted[t - ago] : 0);
  for (let t = 0; t < 6 * 3600; t += 1) {
    const taken = PER_ORDER * past(t, CHOOSE);
    const bought = PER_ORDER * BUY * past(t, CHOOSE + PAY);
    const returned = PER_ORDER * (1 - BUY) * past(t, CHOOSE + ABANDON);
    held += taken - bought - returned;
    sold += bought;
    peak = Math.max(peak, held);
    for (const share of [0.5, 0.9, 0.99]) {
      if (sold >= share * seats) at[share] ??= t;
    }
    let choosing = 0;
    for (let ago = 1; ago < CHOOSE; ago += 1) choosing += past(t, ago);
    const free = seats - sold - held - PER_ORDER * choosing;
    admitted[t] = Math.max(0, Math.min(rate, free / PER_ORDER));
    if (admitted[t] < rate) at.slowed ??= t;
    total += admitted[t];
    if (at[0.99]) break;
  }
  return { total, peak, at };
}

console.log("average hold, seconds", averageHold);
for (const seats of [20_000, 2_000]) {
  const limit = seats / 2 / PER_ORDER / averageHold;
  console.log(seats, "seats: highest rate", limit.toFixed(2), "a second");
}
for (const [seats, rate] of [
  [20_000, 20],
  [20_000, 14],
  [2_000, 1.4],
]) {
  const { total, peak, at } = sale(seats, rate);
  const minutes = (seconds: number) => (seconds / 60).toFixed(1);
  console.log(
    `${seats} seats at ${rate} a second: most held ${peak.toFixed(0)},`,
    `slows at ${minutes(at.slowed!)} min,`,
    `50% sold ${minutes(at[0.5])}, 90% ${minutes(at[0.9])}, 99% ${minutes(at[0.99])} min,`,
    `admitted ${total.toFixed(0)}`,
  );
}
