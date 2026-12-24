/**
 * Reproducible data for the figures and the worked example in
 * `content/system-design/distributed-coordination/gossip-protocols.md`.
 *
 * Run: `node scripts/experiments/gossip-protocols.ts`
 *
 * The model: time moves in rounds. One node knows a fact at round 0. In a
 * round, every node that takes part picks `fanout` distinct peers uniformly
 * among the other nodes; what was learned in a round is passed on from the
 * next round. Push: nodes that know tell their peers. Pull: nodes that do not
 * know ask their peers. Push-pull: every node exchanges with its peers, and
 * both sides end up knowing if either did.
 *
 * 1. Rounds until every node knows, push, by cluster size and fanout.
 * 2. Where those rounds go: the slow start, the fast middle, the long tail.
 * 3. Push, pull, and push-pull compared at fanout 1.
 * 4. Worked example: 1,000 nodes with lost messages and dead nodes, when each
 *    node stops passing an update on after 16 sends.
 * 5. The exact run drawn by the interactive figure `gossip-rounds`.
 *
 * Deterministic: a seeded mulberry32 generator, no other randomness.
 */
const RUNS = 400;
const FIGURE_SEED = 7;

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

function peers(self: number, n: number, fanout: number, random: () => number) {
  const chosen: number[] = [];
  while (chosen.length < fanout) {
    let peer = Math.floor(random() * (n - 1));
    if (peer >= self) peer++;
    if (!chosen.includes(peer)) chosen.push(peer);
  }
  return chosen;
}

type Style = "push" | "pull" | "push-pull";

type Options = {
  n: number;
  fanout: number;
  style?: Style;
  loss?: number;
  dead?: number;
  /** Most sends a node makes before it stops passing the update on. */
  limit?: number;
  random: () => number;
};

function spread({
  n,
  fanout,
  style = "push",
  loss = 0,
  dead = 0,
  limit = Infinity,
  random,
}: Options) {
  const alive = n - dead;
  const knows = new Uint8Array(n);
  const sent = new Uint32Array(n);
  knows[0] = 1;
  const counts = [1];
  let known = 1;
  let active = true;
  while (known < alive && active) {
    const learned = [];
    active = false;
    for (let node = 0; node < alive; node++) {
      if (style === "push" && !knows[node]) continue;
      if (style === "pull" && knows[node]) continue;
      const sends = Math.min(fanout, limit - sent[node]);
      if (sends <= 0) continue;
      sent[node] += sends;
      active = true;
      for (const peer of peers(node, n, sends, random)) {
        if (loss > 0 && random() < loss) continue;
        if (peer >= alive) continue;
        if (knows[node] && !knows[peer] && style !== "pull") learned.push(peer);
        if (!knows[node] && knows[peer] && style !== "push") learned.push(node);
      }
    }
    for (const node of learned) {
      if (!knows[node]) known++;
      knows[node] = 1;
    }
    if (active) counts.push(known);
  }
  return counts;
}

const mean = (values: number[]) =>
  values.reduce((sum, v) => sum + v, 0) / values.length;
const median = (values: number[]) =>
  [...values].toSorted((a, b) => a - b)[values.length >> 1];
const fixed = (value: number) => value.toFixed(1);

function trial(options: Omit<Options, "random">, runs = RUNS) {
  const random = mulberry32(1);
  return Array.from({ length: runs }, () => spread({ ...options, random }));
}

console.log(`Rounds until every node knows (push, mean of ${RUNS} runs)`);
console.log("nodes\tfanout 1\tfanout 2\tfanout 3\tlog2(n) + ln(n)");
for (const n of [16, 64, 256, 1024, 4096, 16384]) {
  const cells = [1, 2, 3].map(fanout =>
    fixed(mean(trial({ n, fanout }).map(counts => counts.length - 1))),
  );
  console.log(
    `${n}\t${cells.join("\t\t")}\t\t${fixed(Math.log2(n) + Math.log(n))}`,
  );
}

console.log("\nWhere the rounds go: 1,024 nodes, push (mean rounds)");
console.log("fanout\tto 10%\t10% to 90%\t90% to all\ttotal");
for (const fanout of [1, 3]) {
  const runs = trial({ n: 1024, fanout });
  const first = (fraction: number) =>
    mean(runs.map(counts => counts.findIndex(c => c >= 1024 * fraction)));
  const total = mean(runs.map(counts => counts.length - 1));
  console.log(
    `${fanout}\t${fixed(first(0.1))}\t${fixed(first(0.9) - first(0.1))}\t\t${fixed(total - first(0.9))}\t\t${fixed(total)}`,
  );
}

console.log("\nExchange styles: 1,024 nodes, fanout 1 (mean rounds)");
console.log("style\t\tto 90%\t90% to all\ttotal");
for (const style of ["push", "pull", "push-pull"] as const) {
  const runs = trial({ n: 1024, fanout: 1, style });
  const to90 = mean(runs.map(counts => counts.findIndex(c => c >= 921.6)));
  const total = mean(runs.map(counts => counts.length - 1));
  console.log(
    `${style.padEnd(9)}\t${fixed(to90)}\t${fixed(total - to90)}\t\t${fixed(total)}`,
  );
}

const LIMIT = 16;
console.log(
  `\nWorked example: 1,000 nodes, push, at most ${LIMIT} sends per node (1,000 runs)`,
);
console.log(
  "condition\t\t\tfanout\tmedian\tworst\truns that missed a node\tmost missed",
);
const conditions: [string, { loss: number; dead: number }][] = [
  ["no loss", { loss: 0, dead: 0 }],
  ["10% of messages lost", { loss: 0.1, dead: 0 }],
  ["30% of messages lost", { loss: 0.3, dead: 0 }],
  ["30% lost, 100 nodes dead", { loss: 0.3, dead: 100 }],
];
for (const fanout of [1, 3]) {
  for (const [label, condition] of conditions) {
    const live = 1000 - condition.dead;
    const runs = trial({ n: 1000, fanout, limit: LIMIT, ...condition }, 1000);
    const full = runs.filter(counts => counts.at(-1) === live);
    const rounds = full.map(counts => counts.length - 1);
    const missed = Math.max(...runs.map(counts => live - counts.at(-1)!));
    console.log(
      `${label.padEnd(24)}\t${fanout}\t${median(rounds)}\t${Math.max(...rounds)}\t${runs.length - full.length}\t\t\t${missed}`,
    );
  }
}

console.log(`\nThe figure's run: 64 nodes, push, seed ${FIGURE_SEED}`);
for (const fanout of [1, 2, 3]) {
  const counts = spread({ n: 64, fanout, random: mulberry32(FIGURE_SEED) });
  const sent = counts.slice(0, -1).reduce((sum, c) => sum + c * fanout, 0);
  console.log(
    `fanout ${fanout}: ${counts.length - 1} rounds, ${sent} messages, nodes that know after each round: ${counts.join(" ")}`,
  );
}
