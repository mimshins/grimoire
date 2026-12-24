/**
 * Numbers for content/software-engineering/runtime-and-performance/event-loops-and-thread-pools.md.
 * Run: node scripts/experiments/event-loops-and-thread-pools.ts
 *
 * 1. The arithmetic of the worked example (Little's law and CPU demand).
 * 2. The model behind the `serving-timeline` figure: requests that all arrive at
 *    once, each computing half its CPU time, waiting, and computing the rest.
 */

// Worked example: the givens of the exercise.
const rate = 400; // requests per second
const cpu = 5; // ms of CPU per request
const wait = 195; // ms waiting on the pricing API
const cores = 4;

const latency = cpu + wait;
const inFlight = (rate * latency) / 1000;
const coresBusy = (rate * cpu) / 1000;
console.log(`in flight: ${inFlight}, cores busy: ${coresBusy} of ${cores}`);
console.log(`CPU ceiling: ${(cores * 1000) / cpu}/s`);
console.log(`one loop ceiling: ${1000 / cpu}/s`);
for (const threads of [10, 20, 40, 80, 120, 160, 320]) {
  const ceiling = Math.min((threads * 1000) / latency, (cores * 1000) / cpu);
  console.log(`pool of ${threads}: ${ceiling}/s`);
}
const slow = 2000 + cpu;
console.log(
  `pricing at 2 s: in flight ${(rate * slow) / 1000}, pool of 120 serves ${((120 * 1000) / slow).toFixed(0)}/s`,
);

// Figure model. A request holds a thread from its first computation to its end.
// Computation needs a core, first come, first served, without preemption. An
// event loop is the case of one core and a "thread" for every request.
function simulate(
  threads: number,
  coreCount: number,
  cpuMs: number,
  waitMs: number,
  count = 8,
) {
  const free = Array<number>(coreCount).fill(0);
  const jobs = Array.from({ length: Math.min(threads, count) }, (_, id) => ({
    id,
    first: true,
    ready: 0,
  }));
  let next = jobs.length;
  const done: number[] = [];
  while (jobs.length > 0) {
    jobs.sort((a, b) => a.ready - b.ready || a.id - b.id);
    const job = jobs.shift()!;
    const core = free.indexOf(Math.min(...free));
    const end = Math.max(job.ready, free[core]) + cpuMs / 2;
    free[core] = end;
    if (job.first) {
      jobs.push({ id: job.id, first: false, ready: end + waitMs });
    } else {
      done[job.id] = end;
      if (next < count) jobs.push({ id: next++, first: true, ready: end });
    }
  }
  const total = Math.max(...done);
  const mean = done.reduce((sum, at) => sum + at, 0) / count;
  return { total, mean, busy: (count * cpuMs) / (total * coreCount) };
}

const show = (label: string, r: ReturnType<typeof simulate>) =>
  console.log(
    `${label}: all done ${r.total} ms, mean ${r.mean} ms, cores busy ${Math.round(r.busy * 100)}%`,
  );

console.log("\n8 requests, 10 ms CPU and 100 ms waiting each, 4 cores");
for (const threads of [1, 2, 4, 8]) {
  show(`pool of ${threads}`, simulate(threads, 4, 10, 100));
}
show("event loop", simulate(8, 1, 10, 100));

console.log("\n8 requests, 40 ms CPU and no waiting, 4 cores");
show("pool of 4", simulate(4, 4, 40, 0));
show("pool of 8", simulate(8, 4, 40, 0));
show("event loop", simulate(8, 1, 40, 0));
