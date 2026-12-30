// Numbers for content/system-design/interview-problems/rate-limiter.md.
// Run: node scripts/experiments/rate-limiter.ts
// Givens of the exercise.
const gateways = 20;
const peak = 50_000; // requests a second
const dailyActive = 200_000;
const registered = 1_000_000;
const addresses = 10_000_000; // anonymous callers in a bad day
const bytesPerKey = 200;
const rate = 100; // tokens a second
const burst = 200;
const daily = 1_000_000;
const shardRate = 25_000; // scripts a second that one shard is assumed to run
const busyShare = 0.6;
const lease = 5;

const mb = (bytes: number) => `${bytes / 1e6} MB`;
console.log("memory, active today:", mb(dailyActive * bytesPerKey));
console.log("memory, all registered:", mb(registered * bytesPerKey));
console.log("memory, anonymous addresses:", mb(addresses * bytesPerKey));
console.log("sliding log, one customer's day:", mb(daily * 8));
console.log("live anonymous records at peak:", mb(peak * bytesPerKey));
console.log("shards needed:", peak / shardRate, "run:", 4);

console.log("share per gateway:", rate / gateways, "burst", burst / gateways);
console.log("customer seen by 2 gateways gets:", (2 * rate) / gateways);
console.log(
  "fallback at twice the share, worst:",
  2 * rate,
  "burst",
  2 * burst,
);
console.log("export burst per gateway:", 5 / gateways);
console.log("refused checks a second, 10 ms memory:", gateways * 100);

const allowed10s = burst + rate * 10;
console.log("plan over 10 s:", allowed10s, "10% of it:", allowed10s / 10);
console.log(
  "tokens all gateways can hold:",
  gateways * lease,
  `${((gateways * lease * 100) / allowed10s).toFixed(1)}%`,
);
console.log(
  "most gateways within 10% at this lease:",
  Math.floor(allowed10s / 10 / lease),
);
const busy = peak * busyShare;
const leaseCalls = busy / lease + (peak - busy);
console.log("store calls with leases:", leaseCalls, "of", peak);
console.log(
  "report-later, 2000 req/s, 1 s sync:",
  2_000 * 1,
  "admitted before anyone knows",
);

// Leases: 4 gateways, a limit of 40, 40 requests that arrive in turn. A gateway
// that was told "nothing left" does not ask again.
for (const size of [1, 5, 15]) {
  let left = 40;
  let admitted = 0;
  let calls = 0;
  const held = [0, 0, 0, 0];
  const emptied = [false, false, false, false];
  for (let i = 0; i < 40; i++) {
    const g = i % 4;
    if (held[g] === 0 && !emptied[g]) {
      calls++;
      held[g] = Math.min(size, left);
      left -= held[g];
      emptied[g] = held[g] === 0;
    }
    if (held[g] > 0) {
      held[g]--;
      admitted++;
    }
  }
  console.log(`lease ${size}: admitted ${admitted}, store calls ${calls}`);
}
