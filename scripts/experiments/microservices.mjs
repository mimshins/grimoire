/**
 * Availability and latency of a synchronous call chain, as quoted in
 * content/software-engineering/architecture/microservices.md. Givens: each
 * service is up 99.9% of the time, failures are independent, a service does
 * 10 ms of work, each call between services adds 5 ms, and 1 reply in 100 from
 * each service is slow.
 *
 * Run: node scripts/experiments/microservices.mjs
 */
const AVAILABILITY = 0.999;
const MINUTES = 30 * 24 * 60;

for (const n of [1, 2, 3, 5, 10]) {
  const up = AVAILABILITY ** n;
  console.log(
    `${n} services: ${(up * 100).toFixed(2)}% available, ` +
      `${((1 - up) * MINUTES).toFixed(1)} min failing per 30 days, ` +
      `${((1 - 0.99 ** n) * 100).toFixed(1)}% of requests hit a slow reply`,
  );
}
for (const [services, work] of [
  [1, 50],
  [5, 50],
])
  console.log(
    `${services} services, ${work} ms of work: ${work + (services - 1) * 5} ms`,
  );
