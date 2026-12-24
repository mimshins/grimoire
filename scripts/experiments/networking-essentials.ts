/**
 * Reproducible numbers for the charts and the worked example in
 * `content/system-design/core-concepts/networking-essentials.md`.
 *
 * Run: `node scripts/experiments/networking-essentials.ts`
 *
 * The model counts the round trips a client waits for before the first byte of
 * an HTTP response, from the handshake flows in the specifications:
 *
 * - TCP opens in one round trip (RFC 9293, Figure 6).
 * - TLS 1.2 takes two round trips in full and one when it resumes a session
 *   (RFC 5246, Figures 1 and 2).
 * - TLS 1.3 takes one round trip, new or resumed, and none when the request
 *   rides in early data on a resumed connection (RFC 9846, Figures 1, 3, 4).
 * - QUIC carries the TLS 1.3 handshake inside its own, so transport and
 *   encryption share that one round trip, or none with early data (RFC 9000,
 *   Figures 5 and 6).
 * - The request and the first byte of its response are one more round trip.
 *
 * 1. Round trips before the first response byte, per stack and connection
 *    state.
 * 2. Worked example: the same count turned into milliseconds for a client far
 *    from the origin, directly and through an edge proxy near the client.
 *
 * Left out on purpose: DNS, server processing time, packet loss, and responses
 * larger than the initial congestion window. Deterministic: arithmetic only.
 */
const TLS_TRIPS = {
  tls12: { new: 2, resumed: 1 },
  tls13: { new: 1, resumed: 1 },
  quic: { new: 1, resumed: 1 },
};

type Connection = {
  stack: keyof typeof TLS_TRIPS;
  state: "new" | "resumed" | "open";
  early?: boolean;
};

function setupTrips({ stack, state, early = false }: Connection) {
  if (state === "open") return 0;
  const rides = early && state === "resumed" && stack !== "tls12";
  const transport = stack === "quic" ? 0 : 1;
  return transport + (rides ? 0 : TLS_TRIPS[stack][state]);
}

const firstByteTrips = (connection: Connection) => setupTrips(connection) + 1;

const CASES: [string, Connection][] = [
  ["TCP + TLS 1.2, new", { stack: "tls12", state: "new" }],
  ["TCP + TLS 1.2, resumed", { stack: "tls12", state: "resumed" }],
  ["TCP + TLS 1.3, new", { stack: "tls13", state: "new" }],
  ["TCP + TLS 1.3, resumed", { stack: "tls13", state: "resumed" }],
  [
    "TCP + TLS 1.3, resumed + 0-RTT",
    { stack: "tls13", state: "resumed", early: true },
  ],
  ["QUIC, new", { stack: "quic", state: "new" }],
  ["QUIC, resumed", { stack: "quic", state: "resumed" }],
  ["QUIC, resumed + 0-RTT", { stack: "quic", state: "resumed", early: true }],
  ["Any stack, connection already open", { stack: "tls13", state: "open" }],
];

console.log("Round trips before the first response byte");
for (const [label, connection] of CASES) {
  console.log(`${firstByteTrips(connection)}\t${label}`);
}

const DIRECT_RTT = 160;
const EDGE_RTT = 20;
const BACKHAUL_RTT = 150;

const direct = (connection: Connection) =>
  firstByteTrips(connection) * DIRECT_RTT;
const viaEdge = (connection: Connection) =>
  setupTrips(connection) * EDGE_RTT + EDGE_RTT + BACKHAUL_RTT;

const OPEN: Connection = { stack: "tls13", state: "open" };
const TLS12_NEW: Connection = { stack: "tls12", state: "new" };
const TLS13_NEW: Connection = { stack: "tls13", state: "new" };
const TLS13_EARLY: Connection = {
  stack: "tls13",
  state: "resumed",
  early: true,
};
const QUIC_NEW: Connection = { stack: "quic", state: "new" };
const QUIC_EARLY: Connection = { stack: "quic", state: "resumed", early: true };

const DESIGNS = [
  ["TLS 1.2, new connection per call", direct(TLS12_NEW), direct(TLS12_NEW)],
  ["TLS 1.2, connection reused", direct(TLS12_NEW), direct(OPEN)],
  ["TLS 1.3, connection reused", direct(TLS13_NEW), direct(OPEN)],
  ["TLS 1.3, resumed with 0-RTT", direct(TLS13_EARLY), direct(OPEN)],
  ["HTTP/3 direct, new", direct(QUIC_NEW), direct(OPEN)],
  ["HTTP/3 direct, resumed with 0-RTT", direct(QUIC_EARLY), direct(OPEN)],
  ["Edge, TLS 1.3, warm pool", viaEdge(TLS13_NEW), viaEdge(OPEN)],
  ["Edge, HTTP/3, warm pool", viaEdge(QUIC_NEW), viaEdge(OPEN)],
];

console.log(
  "\nWorked example: network time before the first response byte (ms)",
);
console.log(
  `client-origin RTT ${DIRECT_RTT}, client-edge RTT ${EDGE_RTT}, edge-origin RTT ${BACKHAUL_RTT}`,
);
console.log("first\tlater\tdesign");
for (const [label, first, later] of DESIGNS) {
  console.log(`${first}\t${later}\t${label}`);
}

const coldPool = viaEdge(TLS13_NEW) + setupTrips(TLS13_NEW) * BACKHAUL_RTT;
console.log(`${coldPool}\t-\tEdge, TLS 1.3, pool to the origin is cold`);
console.log(
  `edge detour on a warm call: +${viaEdge(OPEN) - direct(OPEN)} ms; saved on a cold TLS 1.3 call: ${direct(TLS13_NEW) - viaEdge(TLS13_NEW)} ms`,
);
