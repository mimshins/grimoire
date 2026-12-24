/**
 * The arithmetic behind content/system-design/networking-and-security/
 * realtime-delivery.md: request rates and delays of polling, long polling and
 * push, gateway sizing, drain time, and presence fan-out. Closed form, no
 * randomness. All inputs are givens of the exercise.
 */
const clients = 1_000_000;
const perClient = 1 / 60; // events per second, arriving at random (Poisson)
const hold = 30; // long-poll timeout, seconds

console.log("Delivery styles, 1,000,000 clients, 1 event per client a minute");
for (const interval of [1, 5, 30]) {
  console.log(
    `poll every ${interval} s: ${Math.round(clients / interval)} req/s, mean wait ${interval / 2} s`,
  );
}
// A long poll ends at the next event or at the timeout: E[min(X, hold)].
const cycle = (1 - Math.exp(-perClient * hold)) / perClient;
console.log(
  `long poll (${hold} s): cycle ${cycle.toFixed(1)} s, ${Math.round(clients / cycle)} req/s`,
);
console.log(
  `push: ${Math.round(clients * perClient)} messages/s, 0 requests/s`,
);

const online = 10_000_000;
const memory = 64e9;
const perConnection = 40e3;
console.log("\nGateway sizing");
console.log(
  `connections per node by memory: ${(memory / 2 / perConnection).toFixed(0)}`,
);
const perNode = 250_000;
console.log(
  `nodes at ${perNode}: ${online / perNode}; with a third spare: ${(online / perNode) * 1.5}`,
);
console.log(
  `memory per node at ${perNode}: ${(perNode * perConnection) / 1e9} GB`,
);
console.log(`heartbeats/s at one per 30 s: ${Math.round(online / 30)}`);

const fleet = 60;
const onNode = online / fleet;
const closeRate = 1000;
console.log("\nDrain");
for (const batch of [1, 4]) {
  const seconds = ((fleet / batch) * onNode) / closeRate;
  console.log(
    `${batch} node(s) at a time: ${Math.round(onNode / closeRate)} s a batch, ${(seconds / 3600).toFixed(2)} h total, ${batch * closeRate} reconnects/s`,
  );
}

console.log(
  "\nPresence, 10,000,000 online, 1 change per user per 10 min, 100 watchers",
);
const changes = online / 600;
console.log(
  `changes/s: ${Math.round(changes)}, notifications/s: ${Math.round(changes * 100)}`,
);
console.log(`messages/s at 1 per user a minute: ${Math.round(online / 60)}`);

console.log("\nGateways holding a member, 40 gateways");
for (const members of [10, 10_000]) {
  console.log(
    `${members} members: ${(40 * (1 - (39 / 40) ** members)).toFixed(1)}`,
  );
}
