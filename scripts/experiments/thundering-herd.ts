/**
 * Reproducible numbers for
 * `content/system-design/reliability/thundering-herd.md`.
 *
 * Run: `node scripts/experiments/thundering-herd.ts`
 *
 * 1. The interactive figure's model (`site/assets/figures/reconnect-wave.ts`):
 *    30 clients reconnect to a server restarted at tick 0. The server completes
 *    `capacity` connections a tick and falls over when a tick brings more than
 *    twice that, dropping every connection and staying down for 3 ticks. With
 *    the admission ramp on, it sheds attempts above a limit that grows over 5
 *    ticks instead. The same model is copied into the figure module.
 * 2. Worked example: 40,000 clients reconnect to a gateway that completes 1,000
 *    connections a second for its first 20 seconds and 2,000 after, shedding
 *    the excess. Full jitter over a first window of W seconds, retries doubling
 *    the window up to 120 seconds.
 *
 * Deterministic: a seeded mulberry32 generator, one stream per client.
 */

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const CLIENTS = 30;
const TICKS = 60;
const DOWN = 3;
const RAMP = 5;
const SEED = 7;
const window = (tries: number) => Math.min(32, 4 * 2 ** tries);

type Delay = (tries: number) => number;

const POLICIES: Record<string, (client: number) => Delay> = {
  immediate: () => () => 1,
  fixed: () => () => 3,
  backoff: () => tries => window(tries),
  jitter: i => {
    const random = mulberry32(SEED * 1000 + i);
    return tries => 1 + Math.floor(random() * window(tries));
  },
  "same-seed": () => {
    const random = mulberry32(SEED * 1000);
    return tries => 1 + Math.floor(random() * window(tries));
  },
};

export function simulate(policy: string, capacity: number, ramp: boolean) {
  const clients = Array.from({ length: CLIENTS }, (_, i) => {
    const delay = POLICIES[policy](i);
    return { delay, tries: 0, next: delay(0), on: false };
  });
  const ticks = [];
  let upAt = 0;
  let doneAt = null;
  for (let t = 0; t < TICKS; t++) {
    const down = t < upAt;
    const limit = ramp
      ? Math.min(capacity, Math.ceil((capacity * (t - upAt + 1)) / RAMP))
      : capacity;
    const trying = clients.filter(c => !c.on && c.next === t);
    const crash = !down && !ramp && trying.length > 2 * capacity;
    const admitted = down || crash ? 0 : Math.min(limit, trying.length);
    trying.forEach((c, i) => {
      if (i < admitted) c.on = true;
      else c.next = t + c.delay(++c.tries);
    });
    if (crash) {
      upAt = t + DOWN + 1;
      for (const c of clients.filter(client => client.on)) {
        c.on = false;
        c.tries = 0;
        c.next = t + c.delay(0);
      }
    }
    const connected = clients.filter(c => c.on).length;
    if (connected === CLIENTS && doneAt === null) doneAt = t;
    ticks.push({
      attempts: trying.length,
      admitted,
      limit: down ? 0 : limit,
      down,
      crash,
      connected,
    });
  }
  return { ticks, doneAt, crashes: ticks.filter(k => k.crash).length };
}

function wave(clients: number, firstWindow: number, seconds = 600) {
  // Seconds count from 1, so the cold ones are 1 to 20.
  const capacity = (t: number) => (t <= 20 ? 1000 : 2000);
  const queue = Array.from({ length: seconds + 1 }, (): number[] => []);
  const state = Array.from({ length: clients }, (_, i) => {
    const random = mulberry32(SEED * 1_000_003 + i);
    const at = firstWindow === 0 ? 1 : 1 + Math.floor(random() * firstWindow);
    queue[at].push(i);
    return { random, n: 0 };
  });
  let peak = 0;
  let rejected = 0;
  let connected = 0;
  let doneAt = null;
  for (let t = 1; t <= seconds && doneAt === null; t++) {
    const trying = queue[t];
    peak = Math.max(peak, trying.length);
    const admitted = Math.min(capacity(t), trying.length);
    connected += admitted;
    for (const i of trying.slice(admitted)) {
      rejected++;
      const s = state[i];
      s.n++;
      const span =
        firstWindow === 0 ? 1 : Math.min(120, firstWindow * 2 ** s.n);
      const at = t + 1 + Math.floor(s.random() * span);
      if (at <= seconds) queue[at].push(i);
    }
    if (connected === clients) doneAt = t;
  }
  return { peak, rejected, doneAt };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log("1. Figure model: 30 clients, 60 ticks");
  console.log(
    "policy\tcapacity\tramp\tpeak\trejected\tcrashes\tall connected at",
  );
  for (const policy of Object.keys(POLICIES)) {
    for (const capacity of [4, 6, 8, 12]) {
      for (const ramp of [false, true]) {
        const { ticks, doneAt, crashes } = simulate(policy, capacity, ramp);
        const peak = Math.max(...ticks.map(k => k.attempts));
        const rejected = ticks.reduce((s, k) => s + k.attempts - k.admitted, 0);
        console.log(
          `${policy}\t${capacity}\t${ramp}\t${peak}\t${rejected}\t${crashes}\t${doneAt ?? "never"}`,
        );
      }
    }
  }

  console.log("\n2. Worked example: 40,000 clients, shedding above capacity");
  console.log(
    "first window (s)\tpeak/s\trejected attempts\tall connected at (s)",
  );
  for (const firstWindow of [0, 10, 30, 60, 90]) {
    const { peak, rejected, doneAt } = wave(40_000, firstWindow);
    console.log(`${firstWindow}\t${peak}\t${rejected}\t${doneAt ?? "never"}`);
  }
}
