// Estimates for "Design a Key-Value Store". Every input is a given of the exercise.
// Run: node scripts/experiments/key-value-store.ts
import assert from "node:assert/strict";

const keys = 10e9;
const itemBytes = 1_000;
const readsPerSec = 200_000;
const writesPerSec = 50_000;
const copies = 3;
const dataPerNodeBytes = 1e12; // half of a 2 TB disk
const shards = 1_000;
const writeAmplification = 20;
const bloomBitsPerKey = 10;
const hashIndexBytesPerKey = 60;

const dataBytes = keys * itemBytes;
const nodes = (dataBytes * copies) / dataPerNodeBytes;
const keysPerNode = (keys * copies) / nodes;
const writesPerNode = (writesPerSec * copies) / nodes;
console.log({
  dataTB: dataBytes / 1e12,
  replicatedTB: (dataBytes * copies) / 1e12,
  nodes,
  shardGB: dataBytes / shards / 1e9,
  shardCopiesPerNode: (shards * copies) / nodes,
  leadersPerNode: shards / nodes,
  writesPerShard: writesPerSec / shards,
  writesPerNode,
  diskWriteMBps: (writesPerNode * itemBytes * writeAmplification) / 1e6,
  leaderReadsPerNode: readsPerSec / nodes,
  twoReplicaReadsPerNode: (readsPerSec * 2) / nodes,
  allReplicaReadsPerNode: (readsPerSec * copies) / nodes,
  bloomGB: (keysPerNode * bloomBitsPerKey) / 8 / 1e9,
  hashIndexGB: (keysPerNode * hashIndexBytesPerKey) / 1e9,
});

// Adding nodes, and rebuilding a lost one. Each shard keeps one replica per zone,
// so data moves only onto nodes of one zone, and a zone holds one full copy.
const zones = 3;
const nodesPerZone = nodes / zones;
const movedBytes = dataBytes / (nodesPerZone + 1); // per new node, one added per zone
const receiveBytesPerSec = 100e6;
console.log({
  movedTB: movedBytes / 1e12,
  moveHoursAt100MBps: movedBytes / receiveBytesPerSec / 3600,
  rebuildMinutesInto9Nodes:
    dataPerNodeBytes / ((nodesPerZone - 1) * receiveBytesPerSec) / 60,
  rebuildHoursIntoOneNode: dataPerNodeBytes / receiveBytesPerSec / 3600,
});

// Share of requests that hit a stall, when one of three copies is sick.
// A request is slow when it has to wait for a stalled copy. Stalls are independent.
const sick = 0.05;
const healthy = 0.001;

/** Chance that at least `need` of the given copies stall. */
function atLeast(need: number, stalls: number[]): number {
  if (need <= 0) return 1;
  const [p, ...rest] = stalls;
  if (p === undefined) return 0;
  return p * atLeast(need - 1, rest) + (1 - p) * atLeast(need, rest);
}

const either = (a: number, b: number) => 1 - (1 - a) * (1 - b);
const shares = {
  leaderReadSickLeader: sick,
  leaderWriteSickLeader: either(sick, atLeast(2, [healthy, healthy])),
  leaderWriteSickFollower: either(healthy, atLeast(2, [sick, healthy])),
  quorumOneSickCopy: atLeast(2, [sick, healthy, healthy]),
};
// Leader reads over all shards: the sick node leads 1 of every `nodes` shards.
const wholeStoreReads = sick / nodes + healthy * (1 - 1 / nodes);
for (const [name, share] of Object.entries({ ...shares, wholeStoreReads }))
  console.log(name, `${(share * 100).toFixed(3)}%`);

assert.equal(nodes, 30);
assert.equal(atLeast(1, [0.5, 0.5]), 0.75);
assert.ok(
  shares.leaderReadSickLeader > 0.01 && shares.quorumOneSickCopy < 0.001,
);
