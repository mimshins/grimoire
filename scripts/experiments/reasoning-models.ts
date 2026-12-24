/**
 * Reproducible numbers for
 * `content/ai-engineering/model-foundations/reasoning-models.md`.
 *
 * Run: `node scripts/experiments/reasoning-models.ts`
 *
 * 1. Sampling several attempts: exact probability that a majority vote, or
 *    best-of-n behind a checker, returns the right answer. Attempts are assumed
 *    independent. The figure `answer-vote.ts` uses the same formulas.
 * 2. Worked example: success rate and expected cost of retry and escalation
 *    policies, from the givens stated in the entry.
 *
 * Deterministic: exact arithmetic on given numbers, no randomness.
 */
import assert from "node:assert/strict";

/**
 * Majority vote over `n` attempts. Each is right with probability `p`, else one
 * of `wrong` equally likely wrong answers. Ties are broken at random.
 */
function vote(p: number, wrong: number, n: number) {
  const fact = [1];
  for (let i = 1; i <= n; i++) fact[i] = fact[i - 1] * i;
  let total = 0;
  for (let right = 1; right <= n; right++) {
    const rest = n - right;
    // ways[used][ties]: sum of 1/(c1!…) over the wrong answers placed so far.
    let ways = Array.from({ length: rest + 1 }, () =>
      Array.from({ length: wrong + 1 }, () => 0),
    );
    ways[0][0] = 1;
    for (let answer = 0; answer < wrong; answer++) {
      const next = ways.map(row => row.map(() => 0));
      for (let used = 0; used <= rest; used++) {
        for (let ties = 0; ties <= answer; ties++) {
          for (let c = 0; c <= Math.min(right, rest - used); c++) {
            next[used + c][ties + (c === right ? 1 : 0)] +=
              ways[used][ties] / fact[c];
          }
        }
      }
      ways = next;
    }
    const share = ways[rest].reduce((sum, w, ties) => sum + w / (ties + 1), 0);
    total +=
      (fact[n] / fact[right]) * p ** right * ((1 - p) / wrong) ** rest * share;
  }
  return total;
}

/**
 * Best-of-n: the checker passes every right answer and a share `falsePass` of
 * wrong ones. One passing answer is returned at random.
 */
function bestOf(p: number, falsePass: number, n: number) {
  const pass = p + (1 - p) * falsePass;
  return (p / pass) * (1 - (1 - pass) ** n);
}

assert.ok(Math.abs(vote(0.4, 1, 1) - 0.4) < 1e-12);
assert.ok(Math.abs(vote(0.6, 1, 3) - (0.6 ** 3 + 3 * 0.36 * 0.4)) < 1e-12);
assert.ok(Math.abs(vote(0.2, 4, 9) - 0.2) < 1e-12);
assert.ok(Math.abs(bestOf(0.4, 0, 3) - (1 - 0.6 ** 3)) < 1e-12);

const percent = (x: number) => Number((x * 100).toFixed(1));

console.log("One attempt right 40%. Percent right after n attempts:");
console.table(
  [1, 3, 9, 27, 81].map(n => ({
    n,
    "vote, wrong spread over 4": percent(vote(0.4, 4, n)),
    "vote, one wrong answer": percent(vote(0.4, 1, n)),
    "best-of-n, exact checker": percent(bestOf(0.4, 0, n)),
    "best-of-n, passes 10% of wrong": percent(bestOf(0.4, 0.1, n)),
    "best-of-n, passes 30% of wrong": percent(bestOf(0.4, 0.3, n)),
  })),
);

// Worked example: dollars per million tokens, and token counts per attempt.
const IN = 4;
const OUT = 20;
const cost = (thinking: number) => (2000 * IN + (thinking + 300) * OUT) / 1e6;
const low = { p: 0.6, cost: cost(1000) };
const high = { p: 0.8, cost: cost(6000) };

/** Try the attempts in order and stop at the first one the checker passes. */
function chain(attempts: { p: number; cost: number }[]) {
  let failing = 1;
  let spend = 0;
  for (const attempt of attempts) {
    spend += failing * attempt.cost;
    failing *= 1 - attempt.p;
  }
  return { success: percent(1 - failing), cost: Number(spend.toFixed(4)) };
}

console.log("Worked example (success %, expected dollars per task):");
console.table({
  "low once": chain([low]),
  "high once": chain([high]),
  "low up to 3": chain([low, low, low]),
  "low, low, high": chain([low, low, high]),
});
console.log("Three low attempts in parallel cost", (3 * low.cost).toFixed(3));
