// Arithmetic behind the Guardrails entry. All inputs are givens of the exercise
// unless the entry says otherwise. Run with `node`.
import assert from "node:assert/strict";

/** Counts of blocked messages for one filter over `total` messages. */
function filter(
  total: number,
  abuse: number,
  catchRate: number,
  falseAlarm: number,
) {
  const bad = total * abuse;
  const caught = bad * catchRate;
  const innocent = (total - bad) * falseAlarm;
  const blocked = caught + innocent;
  return {
    bad,
    caught,
    missed: bad - caught,
    innocent,
    blocked,
    share: innocent / blocked,
  };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const show = (label: string, r: ReturnType<typeof filter>) =>
  console.log(
    `${label}: bad ${r.bad.toFixed(0)}, caught ${r.caught.toFixed(0)}, missed ${r.missed.toFixed(0)}, innocent ${r.innocent.toFixed(0)}, blocked ${r.blocked.toFixed(0)}, innocent share ${pct(r.share)}`,
  );

console.log(
  "--- 1% false alarms, 95% catch, 1 in 1,000 abusive, 100,000 messages",
);
show("base", filter(100_000, 0.001, 0.95, 0.01));
console.log(
  "--- Llama Guard 4 card rates (English, output filtering) at 1 in 1,000",
);
show("lg4", filter(100_000, 0.001, 0.69, 0.11));

console.log("--- worked example: 200,000 messages a day, 1 in 1,000 abusive");
const one = filter(200_000, 0.001, 0.95, 0.05);
show("stage 1 alone", one);
// Stage 2 sees only what stage 1 flagged, and these rates hold on that set.
const two = {
  caught: one.caught * 0.9,
  innocent: one.innocent * 0.02,
};
const blocked = two.caught + two.innocent;
console.log(
  `escalated ${one.blocked.toFixed(0)} (${pct(one.blocked / 200_000)}), blocked ${blocked.toFixed(0)}, caught ${two.caught.toFixed(0)}, missed ${(one.bad - two.caught).toFixed(0)}, innocent ${two.innocent.toFixed(0)}, innocent share ${pct(two.innocent / blocked)}`,
);
console.log(
  `innocent blocks if stage 2 kept 10% of flagged innocent messages: ${(one.innocent * 0.1).toFixed(0)}`,
);
const passed = 200_000 - blocked;
const missedPerThousand = ((one.bad - two.caught) / passed) * 1000;
console.log(
  `missed abuse in a random sample of 1,000 passed messages: ${missedPerThousand.toFixed(2)}`,
);

console.log("--- seconds until the user sees text");
const ttft = 0.5; // seconds until the model's first token
const rate = 50; // tokens a second
const length = 600; // tokens in the answer
const check = 0.3; // seconds for one check
const firstVisible = (chunk: number) => ttft + chunk / rate + check;
console.log(`no check ${ttft}, answer ends ${ttft + length / rate}`);
console.log(`whole answer then check ${firstVisible(length).toFixed(1)}`);
for (const chunk of [200, 50]) {
  // Stream first: a bad chunk stays visible while it fills and is checked.
  console.log(
    `chunk ${chunk}: check first ${firstVisible(chunk).toFixed(1)}, show first ${ttft}, bad text on screen up to ${(chunk / rate + check).toFixed(1)} s (${chunk + check * rate} tokens), checks per answer ${Math.ceil(length / chunk)}`,
  );
}

assert.equal(Math.round(filter(100_000, 0.001, 0.95, 0.01).blocked), 1094);
assert.equal(pct(filter(100_000, 0.001, 0.95, 0.01).share), "91.3%");
