/**
 * The same call wrapped in log, cache, and retry, in all six orders. Prints the
 * table in the worked example of design-patterns.md. Deterministic: the service
 * fails every fifth call it receives.
 */
import assert from "node:assert/strict";

type Rate = (currency: string) => number;
type Layer = "log" | "cache" | "retry";

const REQUESTS = 1000;
const CURRENCIES = 20;
const ATTEMPTS = 3;
const ORDERS: Layer[][] = [
  ["log", "cache", "retry"],
  ["cache", "log", "retry"],
  ["cache", "retry", "log"],
  ["log", "retry", "cache"],
  ["retry", "log", "cache"],
  ["retry", "cache", "log"],
];

function run(order: Layer[], keepErrors: boolean) {
  let calls = 0;
  let lines = 0;
  const service: Rate = () => {
    if (++calls % 5 === 0) throw new Error("service error");
    return 1;
  };
  const wrap: Record<Layer, (next: Rate) => Rate> = {
    log: next => currency => {
      lines++;
      return next(currency);
    },
    cache: next => {
      const stored = new Map<string, number | Error>();
      return currency => {
        let value = stored.get(currency);
        if (value === undefined) {
          try {
            value = next(currency);
          } catch (error) {
            if (keepErrors) stored.set(currency, error as Error);
            throw error;
          }
          stored.set(currency, value);
        }
        if (value instanceof Error) throw value;
        return value;
      };
    },
    retry: next => currency => {
      for (let attempt = 1; ; attempt++) {
        try {
          return next(currency);
        } catch (error) {
          if (attempt === ATTEMPTS) throw error;
        }
      }
    },
  };
  const rate = order.reduceRight((next, layer) => wrap[layer](next), service);
  let failed = 0;
  for (let i = 0; i < REQUESTS; i++) {
    try {
      rate(`C${i % CURRENCIES}`);
    } catch {
      failed++;
    }
  }
  return { calls, lines, failed };
}

for (const order of ORDERS) {
  const good = run(order, false);
  const bad = run(order, true);
  // Without stored errors, the order changes only what the log sees.
  assert.equal(good.failed, 0);
  assert.equal(good.calls, run(ORDERS[0]!, false).calls);
  console.log(order.join(" → "), { errorsNotStored: good, errorsStored: bad });
}
