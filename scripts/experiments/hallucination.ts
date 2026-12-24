/**
 * The abstention-threshold example in the Hallucination entry. Every number is a
 * given of the exercise: 1,000 labeled questions in ten confidence-score bands,
 * and costs in minutes of staff time.
 *
 * Run: node scripts/experiments/hallucination.ts
 */
import assert from "node:assert/strict";

const answered = [20, 30, 40, 50, 70, 90, 110, 130, 180, 280];
const correct = [1, 3, 7, 13, 25, 41, 62, 88, 140, 258];
const RIGHT = 1;
const DECLINE = 9;

/** Totals when the assistant answers only the bands at or above `from`. */
function outcome(from: number, wrongCost: number) {
  let right = 0;
  let wrong = 0;
  let declined = 0;
  answered.forEach((count, band) => {
    if (band < from) declined += count;
    else {
      right += correct[band];
      wrong += count - correct[band];
    }
  });
  const cost = right * RIGHT + wrong * wrongCost + declined * DECLINE;
  return { right, wrong, declined, cost };
}

console.log("band  questions  correct  accuracy");
answered.forEach((count, band) => {
  const share = ((100 * correct[band]) / count).toFixed(1);
  console.log(
    `${(band / 10).toFixed(1)}  ${count}  ${correct[band]}  ${share}%`,
  );
});

for (const wrongCost of [11, 41, 201]) {
  const needed = (wrongCost - DECLINE) / (wrongCost - RIGHT);
  console.log(
    `\nwrong = ${wrongCost}, break-even accuracy ${needed.toFixed(3)}`,
  );
  const costs = [];
  for (let from = 0; from <= 10; from++) {
    const o = outcome(from, wrongCost);
    costs.push(o.cost);
    console.log(
      `threshold ${(from / 10).toFixed(1)}: right ${o.right}, wrong ${o.wrong}, declined ${o.declined}, cost ${o.cost}`,
    );
  }
  const best = costs.indexOf(Math.min(...costs));
  console.log(`cheapest threshold ${(best / 10).toFixed(1)}`);
  // The cheapest threshold is the first band whose accuracy clears break-even.
  const first = answered.findIndex((n, i) => correct[i] / n >= needed);
  assert.equal(best, first === -1 ? 10 : first);
}
