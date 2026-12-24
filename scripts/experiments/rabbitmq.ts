// Arithmetic for the worked example in content/.../rabbitmq.md. All inputs are
// givens of the exercise. Run: node scripts/experiments/rabbitmq.ts
const paid = 100;
const cancelled = 10;
const other = 190;
const total = paid + cancelled + other;
const bytes = 2_000;

const emailRate = paid + cancelled;
const emailSeconds = 0.2;
const warehouseSeconds = 0.05;
console.log("events/s", total, "email queue/s", emailRate);
console.log("email consumers needed", emailRate * emailSeconds);
console.log("warehouse consumers needed", paid * warehouseSeconds);

const day = total * bytes * 86_400;
console.log("audit stream GB/day", day / 1e9, "7 days", (7 * day) / 1e9);
console.log("audit stream GB, 3 replicas", (21 * day) / 1e9);

const backlog = paid * 3_600;
console.log(
  "1 h backlog",
  backlog,
  "MB on disk/replica",
  (backlog * bytes) / 1e6,
);
console.log("queue index MB at 1 MB per 30,000", backlog / 30_000);
for (const consumers of [8, 16]) {
  const net = consumers / warehouseSeconds - paid;
  console.log(consumers, "consumers drain in minutes", backlog / net / 60);
}

// Linear delayed retry: min(1 s * deliveryCount, 30 s), delivery limit 20.
let wait = 0;
for (let n = 1; n <= 20; n++) wait += Math.min(n, 30);
console.log("total retry delay s", wait);
