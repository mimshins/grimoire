/**
 * Reproducible numbers for the worked example in
 * `content/system-design/reliability/circuit-breaker.md`.
 *
 * Run: `node scripts/experiments/circuit-breaker.ts`
 *
 * One checkout instance calls a recommendations service 250 times a second.
 * The service hangs for 300 s, then recovers. Every call made while it hangs
 * waits for the full timeout and fails; a healthy call takes 20 ms.
 *
 * The breaker follows the documented Resilience4j model: a count-based window
 * of the last 50 calls, a minimum of 50 calls, a 50% failure-rate threshold, a
 * fixed open duration, and a fixed number of probe calls in half-open. The
 * window starts full of successes; a call's outcome is recorded when it ends,
 * and only in the state it started in.
 *
 * Deterministic: one call every 4 ms, simulated in 1 ms steps.
 */
const STEP = 4;
const OUTAGE = 300_000;
const END = 330_000;
const HEALTHY = 20;
const WINDOW = 50;
const THRESHOLD = 0.5;
const PROBES = 5;

function simulate({
  timeout,
  breaker,
  openFor = 10_000,
}: {
  timeout: number;
  breaker: boolean;
  openFor?: number;
}) {
  const pending = new Map<number, { epoch: number; failed: boolean }[]>();
  let state = "closed";
  let epoch = 0;
  let window = Array(WINDOW).fill(false);
  let openedAt = 0;
  let started = 0;
  let probeResults = [];
  let inFlight = 0;
  const stats = {
    peak: 0,
    timedOut: 0,
    fastFailed: 0,
    probes: 0,
    tripAt: null as number | null,
    opens: 0,
    closedAt: null as number | null,
  };

  const open = (now: number) => {
    state = "open";
    openedAt = now;
    epoch++;
    stats.opens++;
    if (stats.tripAt === null) stats.tripAt = now;
  };

  for (let now = 0; now <= END; now++) {
    for (const call of pending.get(now) ?? []) {
      inFlight--;
      if (!breaker || call.epoch !== epoch) continue;
      if (state === "closed") {
        window = [...window.slice(1), call.failed];
        const failures = window.filter(Boolean).length;
        if (window.length >= WINDOW && failures / WINDOW >= THRESHOLD) {
          open(now);
        }
      } else if (state === "half-open") {
        probeResults.push(call.failed);
        if (probeResults.length === PROBES) {
          const rate = probeResults.filter(Boolean).length / PROBES;
          if (rate >= THRESHOLD) open(now);
          else {
            state = "closed";
            epoch++;
            window = [];
            if (now >= OUTAGE && stats.closedAt === null) stats.closedAt = now;
          }
        }
      }
    }
    pending.delete(now);
    if (now % STEP !== 0) continue;

    if (breaker && state === "open") {
      if (now - openedAt < openFor) {
        stats.fastFailed++;
        continue;
      }
      state = "half-open";
      epoch++;
      started = 0;
      probeResults = [];
    }
    if (breaker && state === "half-open") {
      if (started >= PROBES) {
        stats.fastFailed++;
        continue;
      }
      started++;
      stats.probes++;
    }

    const failed = now < OUTAGE;
    if (failed) stats.timedOut++;
    const done = now + (failed ? timeout : HEALTHY);
    pending.set(done, [...(pending.get(done) ?? []), { epoch, failed }]);
    inFlight++;
    stats.peak = Math.max(stats.peak, inFlight);
  }
  return stats;
}

const seconds = (ms: number) => (ms / 1000).toFixed(3);

for (const timeout of [1000, 250]) {
  for (const breaker of [false, true]) {
    const s = simulate({ timeout, breaker });
    console.log(
      `timeout ${timeout} ms, ${breaker ? "breaker" : "no breaker"}: ` +
        `peak in flight ${s.peak}; waited for a timeout ${s.timedOut}; ` +
        `thread-seconds waiting ${((s.timedOut * timeout) / 1000).toFixed(1)}; ` +
        `fast-failed ${s.fastFailed}; probes ${s.probes}; ` +
        `opened ${s.opens} times` +
        (breaker
          ? `; first trip at ${seconds(s.tripAt!)} s; closed again at ${seconds(s.closedAt!)} s`
          : ""),
    );
  }
}
