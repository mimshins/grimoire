/**
 * Reproducible numbers for the worked example in
 * `content/system-design/core-concepts/cap-and-consistency.md`.
 *
 * Run: `node scripts/experiments/cap-and-consistency.ts`
 *
 * The exercise: one replica in each of three regions, with the round-trip
 * times below as givens. A linearizable operation goes to the leader and
 * returns once a majority (the leader plus one follower) has it, so it costs
 *
 *   local hop + RTT(client region, leader) + RTT(leader, nearest reachable follower)
 *
 * A read from the local replica costs the local hop alone. Processing and disk
 * time are left out: the point is the network's share.
 *
 * 1. Leader placement: the latency of a linearizable operation from each
 *    region, for each choice of leader, with no partition.
 * 2. Partitions: the same latency when one region is cut off from the other
 *    two. A client in the cut-off region is refused. If the leader is the
 *    region cut off, the other two elect a new one (the first of them in list
 *    order — either pick gives the same two numbers, swapped).
 *
 * Deterministic: plain arithmetic on the givens, no randomness.
 */
const REGIONS = ["Europe", "US East", "Asia"];
const LOCAL_MS = 2;
const RTT_MS: Record<string, number> = {
  "Europe|US East": 90,
  "Asia|Europe": 160,
  "Asia|US East": 220,
};

const rtt = (a: string, b: string) =>
  a === b ? 0 : RTT_MS[[a, b].toSorted().join("|")];

function linearizable(
  client: string,
  leader: string,
  cut: string | null = null,
) {
  if (client === cut) return null;
  const acting =
    leader === cut ? REGIONS.find(region => region !== cut)! : leader;
  const followers = REGIONS.filter(
    region => region !== acting && region !== cut,
  );
  const nearest = Math.min(...followers.map(region => rtt(acting, region)));
  return LOCAL_MS + rtt(client, acting) + nearest;
}

const cell = (value: number | null) =>
  value === null ? "refused" : `${value} ms`;

console.log("Round-trip times between regions (givens of the exercise)");
for (const [pair, ms] of Object.entries(RTT_MS)) {
  console.log(`${pair.replace("|", " <-> ")}\t${ms} ms`);
}
console.log(`inside a region\t${LOCAL_MS} ms`);

console.log("\nLinearizable operation, no partition (ms)");
console.log(`leader\t\t${REGIONS.join("\t")}\tworst`);
for (const leader of REGIONS) {
  const row = REGIONS.map(client => linearizable(client, leader)!);
  console.log(`${leader.padEnd(8)}\t${row.join("\t")}\t${Math.max(...row)}`);
}

const LEADER = "Europe";
const baseline = REGIONS.map(client => linearizable(client, LEADER)!);
console.log(
  `\nLeader in ${LEADER}: linearizable vs a ${LOCAL_MS} ms local read`,
);
REGIONS.forEach((client, i) => {
  console.log(
    `${client.padEnd(8)}\t${baseline[i]} ms\t${baseline[i] / LOCAL_MS}x a local read`,
  );
});

console.log(`\nLeader in ${LEADER}, one region cut off from the other two`);
console.log(`cut off\t\t${REGIONS.join("\t")}`);
for (const cut of [null, ...REGIONS]) {
  const row = REGIONS.map(client => cell(linearizable(client, LEADER, cut)));
  console.log(`${(cut ?? "none").padEnd(8)}\t${row.join("\t")}`);
}

const fallback = LOCAL_MS + rtt("Asia", LEADER);
console.log(
  `\nRead-your-writes from Asia: ${LOCAL_MS} ms when the local replica has the session's last write, ${fallback} ms when the read falls back to the leader's replica`,
);
