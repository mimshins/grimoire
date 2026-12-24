/**
 * Reproducible numbers for
 * `content/system-design/core-technologies/api-gateway.md`.
 *
 * Run: `node scripts/experiments/api-gateway.ts`
 *
 * 1. The request chain: how far each kind of request travels, the status it
 *    gets, and the work done before the answer, for each position of the rate
 *    limiter. The work units are a stated model, not measurements; the figure
 *    module `site/assets/figures/gateway-chain.ts` uses the same table.
 * 2. Worked example, step 1: a flood of requests without credentials, counted
 *    as authentication checks and as gateway work per second.
 * 3. Worked example, step 3: requests in flight to one upstream, as rate times
 *    the time each request is held.
 * 4. Worked example, step 4: attempts that reach a failing upstream when two
 *    layers retry.
 *
 * Deterministic: arithmetic over the givens, no randomness.
 */
const COST = {
  tls: 1,
  route: 1,
  auth: 5,
  "limit-address": 2,
  "limit-caller": 2,
  validate: 3,
  upstream: 20,
};
const TIMED_OUT = 60;

type Stage = keyof typeof COST;
type GatewayRequest = {
  credential?: boolean;
  addressOver?: boolean;
  callerOver?: boolean;
  route?: boolean;
  body?: boolean;
  slow?: boolean;
};

const CHAINS: Record<string, Stage[]> = {
  "limit by caller, after authentication": [
    "tls",
    "route",
    "auth",
    "limit-caller",
    "validate",
    "upstream",
  ],
  "limit by address, before authentication": [
    "tls",
    "route",
    "limit-address",
    "auth",
    "validate",
    "upstream",
  ],
  "both limiters": [
    "tls",
    "route",
    "limit-address",
    "auth",
    "limit-caller",
    "validate",
    "upstream",
  ],
};

const REQUESTS: Record<string, GatewayRequest> = {
  valid: {},
  "no credential": { credential: false },
  "flood, no credential": { credential: false, addressOver: true },
  "over quota": { callerOver: true },
  "unknown route": { route: false },
  "malformed body": { body: false },
  "slow upstream": { slow: true },
};

const REFUSALS: Partial<Record<Stage, (request: GatewayRequest) => number>> = {
  route: request => (request.route === false ? 404 : 0),
  auth: request => (request.credential === false ? 401 : 0),
  "limit-address": request => (request.addressOver ? 429 : 0),
  "limit-caller": request => (request.callerOver ? 429 : 0),
  validate: request => (request.body === false ? 400 : 0),
};

function travel(request: GatewayRequest, chain: Stage[]) {
  let work = 0;
  for (const stage of chain) {
    if (stage === "upstream") {
      work += request.slow ? TIMED_OUT : COST.upstream;
      return { status: request.slow ? 504 : 200, stage, work, upstream: true };
    }
    work += COST[stage];
    const status = REFUSALS[stage]?.(request) ?? 0;
    if (status) return { status, stage, work, upstream: false };
  }
  throw new Error("a chain must end at the upstream");
}

console.log("1. The request chain (work in model units)");
for (const [name, chain] of Object.entries(CHAINS)) {
  console.log(`\n${name}: ${chain.join(" > ")}`);
  console.log("request\tstatus\tstopped at\twork\treached upstream");
  for (const [label, request] of Object.entries(REQUESTS)) {
    const { status, stage, work, upstream } = travel(request, chain);
    console.log(
      `${label}\t${status}\t${status === 200 ? "-" : stage}\t${work}\t${upstream ? "yes" : "no"}`,
    );
  }
}

const VALID_RATE = 1000;
const FLOOD_RATE = 5000;
const FLOOD_ADDRESSES = 50;
const ADDRESS_LIMIT = 20;
const floodPassed = FLOOD_ADDRESSES * ADDRESS_LIMIT;
const floodRefused = FLOOD_RATE - floodPassed;

console.log("\n2. Worked example, step 1: a flood without credentials");
console.log(
  `${FLOOD_RATE} req/s from ${FLOOD_ADDRESSES} addresses, ${ADDRESS_LIMIT} req/s allowed per address: ${floodPassed} pass the address limiter, ${floodRefused} do not`,
);
console.log("chain\tauth checks/s\tgateway work on the flood (units/s)");
for (const [name, chain] of Object.entries(CHAINS)) {
  const first = chain.includes("limit-address");
  const under = travel(REQUESTS["no credential"], chain).work;
  const over = travel(REQUESTS["flood, no credential"], chain).work;
  const checks = VALID_RATE + (first ? floodPassed : FLOOD_RATE);
  const work = first
    ? floodPassed * under + floodRefused * over
    : FLOOD_RATE * over;
  console.log(`${name}\t${checks}\t${work}`);
}

const ORDERS_RATE = 290;
console.log("\n3. Worked example, step 3: requests in flight to orders");
console.log("held for (s)\tin flight");
for (const seconds of [0.1, 20, 2]) {
  console.log(`${seconds}\t${Math.round(ORDERS_RATE * seconds)}`);
}

console.log("\n4. Worked example, step 4: attempts per tap on a failing GET");
console.log("client retries\tgateway retries\tattempts");
for (const [client, gateway] of [
  [0, 0],
  [3, 0],
  [3, 1],
  [3, 5],
]) {
  console.log(`${client}\t${gateway}\t${(1 + client) * (1 + gateway)}`);
}
