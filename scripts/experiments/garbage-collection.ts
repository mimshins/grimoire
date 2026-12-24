// Steady-state model of a tracing collector with a heap target, after the cost
// model in the Go GC guide. All inputs are givens of the entry's worked example.
// Run: node scripts/experiments/garbage-collection.ts
const MARK = 500; // MiB marked per CPU-second
const ALLOC = 100; // MiB allocated per second
const OTHER = 50; // MiB outside the heap
const CONTAINER = 1024; // MiB
const LIMIT = 950; // MiB, the runtime memory limit

function run(live: number, gogc: number, limit = Infinity) {
  const room = Math.min((live * gogc) / 100, limit - OTHER - live);
  const perSecond = ALLOC / room;
  return {
    peak: live + room + OTHER,
    perSecond,
    cpu: perSecond * (live / MARK),
  };
}

console.log(`headroom under limit: ${(1 - LIMIT / CONTAINER) * 100}%`);
for (const live of [200, 400, 600, 700, 800, 850]) {
  for (const [name, limit] of [
    ["GOGC=100", Infinity],
    ["with limit", LIMIT],
  ] as const) {
    const r = run(live, 100, limit);
    console.log(
      `live ${live} ${name}: peak ${r.peak} MiB${r.peak > CONTAINER ? " (killed)" : ""}, ` +
        `${r.perSecond.toFixed(2)} cycles/s, ${r.cpu.toFixed(2)} CPU`,
    );
  }
}
for (const gogc of [50, 100, 200]) {
  const r = run(200, gogc);
  console.log(`live 200 GOGC=${gogc}: peak ${r.peak}, ${r.cpu.toFixed(2)} CPU`);
}
