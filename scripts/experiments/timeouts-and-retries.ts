/**
 * Reproducible numbers for
 * `content/system-design/reliability/timeouts-and-retries.md`.
 *
 * Run: `node scripts/experiments/timeouts-and-retries.ts`
 *
 * 1. Retry storm: 20 clients whose first requests all fail when a server goes
 *    down at second 0. The server serves 5 requests a second once it is back
 *    and rejects the rest. Each client retries with one of four strategies.
 *    The same model, with the same seed, drives the `retry-storm` figure.
 * 2. Worked example: requests per second reaching a payment service, for four
 *    retry policies, in a brownout (30% of attempts fail, independently) and
 *    in an outage (every attempt fails), at 1,000 user requests per second.
 *    Each policy names the retries per layer; layers are listed bottom first,
 *    and a budget caps retries at that fraction of first attempts.
 *
 * Deterministic: a seeded generator, no `Math.random`.
 */
export const CLIENTS = 20;
export const CAPACITY = 5;
export const SLOTS = 40;
const BASE = 2;
const CAP = 8;
const FIXED = 4;

function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Strategy = "none" | "fixed" | "exponential" | "jitter";

function wait(strategy: Strategy, retry: number, random: () => number) {
  const expo = Math.min(CAP, BASE * 2 ** (retry - 1));
  if (strategy === "none") return 1;
  if (strategy === "fixed") return FIXED;
  if (strategy === "exponential") return expo;
  return 1 + Math.floor(random() * expo);
}

export function simulate(strategy: Strategy, retries: number, outage: number) {
  const random = generator(7);
  const next = Array(CLIENTS).fill(0);
  const tries = Array(CLIENTS).fill(0);
  const done = Array(CLIENTS).fill(-1);
  const load = [];
  const served = [];
  let attempts = 0;
  for (let slot = 0; next.some(at => at >= 0); slot++) {
    const arriving = next.flatMap((at, client) =>
      at === slot ? [client] : [],
    );
    for (let i = arriving.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [arriving[i], arriving[j]] = [arriving[j], arriving[i]];
    }
    const room = slot < outage ? 0 : CAPACITY;
    load.push(arriving.length);
    served.push(Math.min(room, arriving.length));
    attempts += arriving.length;
    arriving.forEach((client, rank) => {
      if (rank < room) {
        done[client] = slot;
        next[client] = -1;
      } else if (tries[client] < retries) {
        tries[client] += 1;
        next[client] = slot + wait(strategy, tries[client], random);
      } else next[client] = -1;
    });
  }
  const succeeded = done.filter(at => at >= 0);
  return {
    load,
    served,
    attempts,
    peak: Math.max(0, ...load.slice(outage)),
    succeeded: succeeded.length,
    last: succeeded.length ? Math.max(...succeeded) : -1,
  };
}

function policyLoad(
  rate: number,
  fail: number,
  layers: number[],
  budget: number,
) {
  let attempts = 1;
  let failure = fail;
  for (const tries of layers) {
    let sum = 0;
    for (let k = 0; k < tries; k++) sum += failure ** k;
    attempts *= sum;
    failure **= tries;
  }
  const load = rate * attempts;
  return Math.round(budget ? Math.min(load, rate * (1 + budget)) : load);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log("1. Retry storm (20 clients, capacity 5/s, seed 7)");
  for (const outage of [4, 8, 12]) {
    for (const retries of [3, 4, 6]) {
      for (const strategy of [
        "none",
        "fixed",
        "exponential",
        "jitter",
      ] as const) {
        const r = simulate(strategy, retries, outage);
        console.log(
          `  outage ${outage}s retries ${retries} ${strategy.padEnd(11)} peak after recovery ${r.peak}  succeeded ${r.succeeded}/${CLIENTS}  last ${r.last}s  attempts ${r.attempts}`,
        );
      }
    }
  }

  console.log("\n2. Worked example: requests/s reaching payments at 1,000/s");
  const policies: [string, number[], number][] = [
    ["No retries", [1], 0],
    ["Checkout 2", [3], 0],
    ["App 2, gateway 1, checkout 2", [3, 2, 3], 0],
    ["Checkout 2, 10% budget", [3], 0.1],
  ];
  for (const [name, layers, budget] of policies) {
    console.log(
      `  ${name.padEnd(30)} brownout ${policyLoad(1000, 0.3, layers, budget)}  outage ${policyLoad(1000, 1, layers, budget)}`,
    );
  }
}
