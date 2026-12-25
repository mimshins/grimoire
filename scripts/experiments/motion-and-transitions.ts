/**
 * The numbers in content/frontend-engineering/css-and-layout/motion-and-transitions.md.
 * Run: node scripts/experiments/motion-and-transitions.ts
 */
import assert from "node:assert/strict";

/** CSS cubic-bezier(x1, y1, x2, y2): output progress at input progress x. */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const axis = (a: number, b: number, t: number) =>
    3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  return (x: number) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (axis(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return axis(y1, y2, lo);
  };
}
const easeOut = bezier(0, 0, 0.58, 1);
assert.ok(Math.abs(easeOut(1) - 1) < 1e-6);

// 1. A panel slides 0 -> 200 px in 300 ms and is sent back at 100 ms.
const DISTANCE = 200;
const DURATION = 300;
const TURN = 100;
const reached = DISTANCE * easeOut(TURN / DURATION);
// CSS Transitions 1, "faster reversing": the way back takes `progress` of the time.
const backTime = DURATION * (reached / DISTANCE);
const transition = (t: number) =>
  t <= TURN
    ? DISTANCE * easeOut(t / DURATION)
    : reached * (1 - easeOut(Math.min(1, (t - TURN) / backTime)));

// Critically damped spring (no overshoot), solved exactly from any x and v.
const OMEGA = (2 * Math.PI) / 0.3; // rad/s
function spring(x0: number, v0: number, target: number, seconds: number) {
  const a = x0 - target;
  const b = v0 + OMEGA * a;
  const decay = Math.exp(-OMEGA * seconds);
  return {
    x: target + (a + b * seconds) * decay,
    v: (b - OMEGA * (a + b * seconds)) * decay,
  };
}
const atTurn = spring(0, 0, DISTANCE, TURN / 1000);
const springAt = (t: number) =>
  t <= TURN
    ? spring(0, 0, DISTANCE, t / 1000).x
    : spring(atTurn.x, atTurn.v, 0, (t - TURN) / 1000).x;

const times = Array.from({ length: 21 }, (_, i) => i * 20);
console.log("labels", JSON.stringify(times));
console.log(
  "transition",
  JSON.stringify(times.map(t => Math.round(transition(t)))),
);
console.log("spring", JSON.stringify(times.map(t => Math.round(springAt(t)))));
const speed = (f: (t: number) => number, t: number) =>
  Math.round(((f(t + 0.01) - f(t)) / 0.01) * 1000);
console.log(
  "turn at",
  Math.round(reached),
  "px; back takes",
  Math.round(backTime),
  "ms",
);
console.log(
  "transition px/s before/after",
  speed(transition, TURN - 0.01),
  speed(transition, TURN),
);
console.log(
  "spring px/s before/after",
  speed(springAt, TURN - 0.01),
  speed(springAt, TURN),
);
const peak = Math.max(
  ...Array.from({ length: 4000 }, (_, i) => springAt(i / 10)),
);
console.log("spring turns around at", Math.round(peak), "px");

// 2. A bouncy spring turned into linear() stops.
const ZETA = 0.6;
const W = (2 * Math.PI) / 0.4;
const bouncy = (s: number) => {
  const wd = W * Math.sqrt(1 - ZETA ** 2);
  return (
    1 -
    Math.exp(-ZETA * W * s) *
      (Math.cos(wd * s) + ((ZETA * W) / wd) * Math.sin(wd * s))
  );
};
const SETTLE = 0.6;
for (const stops of [6, 11, 21, 31]) {
  const points = Array.from({ length: stops }, (_, i) =>
    bouncy((SETTLE * i) / (stops - 1)),
  );
  points[stops - 1] = 1;
  let worst = 0;
  for (let k = 0; k <= 6000; k++) {
    const at = (k / 6000) * (stops - 1);
    const i = Math.min(stops - 2, Math.floor(at));
    const line = points[i]! + (points[i + 1]! - points[i]!) * (at - i);
    worst = Math.max(worst, Math.abs(line - bouncy((SETTLE * k) / 6000)));
  }
  console.log(
    `${stops} stops: worst error ${(worst * 100).toFixed(1)}% of the distance, peak ${Math.max(...points).toFixed(3)}`,
  );
  if (stops === 11)
    console.log(`linear(${points.map(p => +p.toFixed(3)).join(", ")})`);
}

// 3. The worked example: rows 48 px tall with an 8 px gap, sorted again mid-flight.
const PITCH = 48 + 8;
const top = (index: number) => index * PITCH;
const invert = top(4) - top(0);
assert.equal(invert, 224);
const MS = 250;
const elapsed = 100;
const offset = invert * (1 - easeOut(elapsed / MS));
const visual = top(0) + offset;
console.log(
  "invert",
  invert,
  "px; after",
  elapsed,
  "ms the row is drawn at",
  Math.round(visual),
  "px",
);
console.log(
  "second sort to index 2: new invert",
  Math.round(visual - top(2)),
  "px",
);
