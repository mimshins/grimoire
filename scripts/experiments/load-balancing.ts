/**
 * Reproducible numbers for the worked example and the figure in
 * `content/system-design/networking-and-security/load-balancing.md`.
 *
 * Run: `node scripts/experiments/load-balancing.ts`
 *
 * Six servers behind one balancer: four fast ones and two that work at half
 * speed. Each has 4 workers and a first-come, first-served queue. 3,000
 * requests arrive at 1,500 per second (seeded Poisson arrivals); 90% cost
 * about 6 ms of work and 10% about 46 ms, a mean of 10 ms on a fast server. A
 * fast server can serve 400 requests per second and a slow one 200, so the
 * pool runs at 75% of its capacity. Requests come from 40 clients whose rates
 * follow a Zipf curve, which only matters to hashing by client.
 *
 * With "fail fast" on, server S2 answers every request with an error after
 * 1 ms. Latency percentiles count successful requests only.
 *
 * The same model, seed, and algorithms run in
 * `site/assets/figures/balancer-queues.ts`.
 */
const SERVERS = 6;
const SPEED = [1, 1, 1, 1, 0.5, 0.5];
const WORKERS = 4;
const REQUESTS = 3000;
const RATE = 1.5;
const CLIENTS = 40;
const FAILING = 1;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function workload() {
  const rand = mulberry32(2016);
  const weights = Array.from({ length: CLIENTS }, (_, i) => 1 / (i + 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let clock = 0;
  return Array.from({ length: REQUESTS }, () => {
    clock += -Math.log(1 - rand()) / RATE;
    const long = rand() < 0.1;
    const cost = -Math.log(1 - rand()) * (long ? 46 : 6);
    let pick = rand() * total;
    let client = 0;
    while (pick > weights[client] && client < CLIENTS - 1) {
      pick -= weights[client];
      client++;
    }
    return { at: clock, cost, client };
  });
}

const clientHash = (client: number) =>
  (Math.imul(client + 1, 2654435761) >>> 0) % SERVERS;

type Policy =
  | "round-robin"
  | "weighted"
  | "random"
  | "least"
  | "two-choices"
  | "hash";
type Done = { s: number; at: number; end: number; error: boolean };

function simulate(policy: Policy, failFast: boolean, { weights = SPEED } = {}) {
  const rand = mulberry32(7);
  const free = SPEED.map(() => new Array(WORKERS).fill(0));
  const finishes = SPEED.map((): number[] => []);
  const done: Done[] = [];
  let turn = 0;
  let credit = new Array(SERVERS).fill(0);

  for (const request of workload()) {
    const t = request.at;
    const busy = finishes.map((list, s) => {
      finishes[s] = list.filter(end => end > t);
      return finishes[s].length;
    });
    let s: number;
    if (policy === "round-robin") s = turn++ % SERVERS;
    else if (policy === "weighted") {
      const sum = weights.reduce((a, b) => a + b, 0);
      credit = credit.map((c, i) => c + weights[i]);
      s = credit.indexOf(Math.max(...credit));
      credit[s] -= sum;
    } else if (policy === "random") s = Math.floor(rand() * SERVERS);
    else if (policy === "least") {
      const low = Math.min(...busy);
      s = [...Array(SERVERS).keys()]
        .map(i => (turn + i) % SERVERS)
        .find(i => busy[i] === low)!;
      turn = s + 1;
    } else if (policy === "two-choices") {
      const a = Math.floor(rand() * SERVERS);
      let b = Math.floor(rand() * (SERVERS - 1));
      if (b >= a) b++;
      s = busy[b] < busy[a] ? b : a;
    } else s = clientHash(request.client);

    const error = failFast && s === FAILING;
    const work = error ? 1 : request.cost / SPEED[s];
    const slots = free[s];
    const w = slots.indexOf(Math.min(...slots));
    const end = Math.max(t, slots[w]) + work;
    slots[w] = end;
    finishes[s].push(end);
    done.push({ s, at: t, end, error });
  }
  return done;
}

function summarize(done: Done[]) {
  const ok = done.filter(r => !r.error).map(r => r.end - r.at);
  ok.sort((a, b) => a - b);
  const pct = (q: number) =>
    ok[Math.min(ok.length - 1, Math.floor(q * ok.length))];
  const span = done.at(-1)!.at;
  const peak = new Array(SERVERS).fill(0);
  for (let k = 0; k < 40; k++) {
    const t = ((k + 0.5) / 40) * span;
    for (let s = 0; s < SERVERS; s++) {
      const depth = done.filter(
        r => r.s === s && r.at <= t && r.end > t,
      ).length;
      peak[s] = Math.max(peak[s], depth);
    }
  }
  const share = Array.from(
    { length: SERVERS },
    (_, s) =>
      Math.round((done.filter(r => r.s === s).length / done.length) * 1000) /
      10,
  );
  const errors = done.filter(r => r.error).length;
  return {
    p50: Math.round(pct(0.5)),
    p99: Math.round(pct(0.99)),
    errors: Math.round((errors / done.length) * 1000) / 10,
    share,
    peak,
  };
}

const requests = workload();
const meanCost = requests.reduce((a, r) => a + r.cost, 0) / REQUESTS;
const busiest = requests.filter(r => r.client === 0).length / REQUESTS;
console.log(`mean cost on a fast server\t${meanCost.toFixed(1)} ms`);
console.log(`busiest client's share\t\t${(busiest * 100).toFixed(1)}%`);
console.log(`busiest client hashes to\tS${clientHash(0) + 1}`);

const policies: Policy[] = [
  "round-robin",
  "weighted",
  "random",
  "least",
  "two-choices",
  "hash",
];
for (const failFast of [false, true]) {
  console.log(`\nfail fast on S2: ${failFast ? "on" : "off"}`);
  console.log(
    "policy\t\tp50 ms\tp99 ms\terrors %\tshare % S1..S6\t\tpeak depth",
  );
  for (const policy of policies) {
    const r = summarize(simulate(policy, failFast));
    console.log(
      `${policy.padEnd(12)}\t${r.p50}\t${r.p99}\t${r.errors}\t${r.share.join(" ")}\t${r.peak.join(" ")}`,
    );
  }
}
