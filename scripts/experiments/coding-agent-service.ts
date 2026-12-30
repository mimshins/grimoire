// Arithmetic for content/system-design/interview-problems/coding-agent-service.md.
// Traffic and task shape are givens of the exercise. Prices are USD, read in December 2026.
// Run: node scripts/experiments/coding-agent-service.ts
import assert from "node:assert/strict";

// Claude Sonnet 5.6 and gpt-6.2-sol list the same four rates, per million tokens.
// Above 272,000 input tokens, gpt-6.2-sol charges the whole request at its long rates.
const price = { input: 2, write: 2.5, read: 0.1, output: 10 };
// AWS Fargate, Linux/x86, US East: per vCPU-second and per GB-second.
const machinePerSecond = 4 * 0.000011244 + 8 * 0.000001235; // 4 vCPU, 8 GB

const start = 20_000; // tokens in the first request
const growth = 3_000; // tokens each turn adds
const output = 700; // tokens each reply holds (part of the growth)
const turnSeconds = 15 + 10; // model call + tool command

/** Token cost of one agent that runs `turns` model calls, with a warm prefix cache. */
function agent(turns: number) {
  const total = turns * start + (growth * turns * (turns - 1)) / 2;
  const written = start + growth * (turns - 1);
  const read = total - written;
  const out = turns * output;
  const cached =
    (written * price.write + read * price.read + out * price.output) / 1e6;
  const uncached = (total * price.input + out * price.output) / 1e6;
  return { total, written, read, out, cached, uncached };
}

const turns = 40;
const task = agent(turns);
const holdSeconds = turns * turnSeconds + 200; // plus 200 s of start-up and checks
const machine = holdSeconds * machinePerSecond;
console.log("task", task, "final context", start + growth * (turns - 1));
console.log("machine", holdSeconds, "s", machine.toFixed(3));
console.log(
  "per task",
  (task.cached + machine).toFixed(3),
  "uncached",
  (task.uncached + machine).toFixed(3),
);
console.log("machine share", (machine / (task.cached + machine)).toFixed(3));

const perDay = 50_000;
const peakPerSecond = (perDay / 86_400) * 4;
console.log(
  "per day $",
  Math.round(perDay * (task.cached + machine)),
  "machines $",
  Math.round(perDay * machine),
);
console.log(
  "peak starts/s",
  peakPerSecond.toFixed(2),
  "per hour",
  Math.round(peakPerSecond * 3600),
);
const running = peakPerSecond * holdSeconds;
console.log(
  "running at peak",
  Math.round(running),
  "vCPU",
  Math.round(running * 4),
  "GB",
  Math.round(running * 8),
);
console.log(
  "input tokens/s",
  Math.round(peakPerSecond * task.total),
  "of which new",
  Math.round(peakPerSecond * task.written),
);

const warm = 2 * Math.ceil(peakPerSecond * 30);
console.log(
  "warm pool",
  warm,
  "$/day",
  Math.round(warm * machinePerSecond * 86_400),
);

const slots = 3_000;
const freedPerSecond = slots / holdSeconds;
console.log("slot freed every", (1 / freedPerSecond).toFixed(2), "s");
console.log(
  "FIFO wait behind 5,000 tasks, min",
  Math.round(5_000 / freedPerSecond / 60),
);
console.log(
  "5,000 tasks under a 300 cap, hours",
  ((5_000 / 300) * holdSeconds) / 3600,
);

// A runaway task: the turn at which token spend passes the $5 cap.
let n = 1;
while (agent(n).cached < 5) n++;
console.log(
  "$5 cap hit at turn",
  n,
  "after min",
  Math.round((n * turnSeconds) / 60),
);
// The same runaway task on gpt-6.2-sol, request by request.
const longFrom = 272_000;
let spent = 0;
let solTurn = 0;
while (spent < 5) {
  const total = start + growth * solTurn;
  const written = solTurn === 0 ? start : growth;
  const long = total > longFrom;
  const prompt = written * price.write + (total - written) * price.read;
  spent +=
    (prompt * (long ? 2 : 1) + output * price.output * (long ? 1.5 : 1)) / 1e6;
  solTurn++;
}
console.log("$5 cap hit on gpt-6.2-sol at turn", solTurn);
console.log(
  "rewrite of the final context after a resume $",
  ((task.written * price.write) / 1e6).toFixed(2),
);

// Solution 3: a planner of 8 turns, four workers of 12, a closing pass of 6.
const parts = [
  agent(8),
  ...Array.from({ length: 4 }, () => agent(12)),
  agent(6),
];
const split = parts.reduce((sum, a) => sum + a.cached, 0);
const splitTotal = parts.reduce((sum, a) => sum + a.total, 0);
console.log(
  "split: turns 62, tokens",
  splitTotal,
  "$",
  split.toFixed(2),
  "vs",
  task.cached.toFixed(2),
);
console.log(
  "split model+tool seconds",
  (8 + 12 + 6) * turnSeconds,
  "vs",
  turns * turnSeconds,
);

assert.equal(task.total, 3_140_000);
assert.equal(task.written + task.read, task.total);

// Solution 3 machines: planner 200 s, four workers of 300 s, closing 150 s, checks 200 s.
const splitMachine = (200 + 4 * 300 + 150 + 200) * machinePerSecond;
console.log(
  "split total $",
  (split + splitMachine).toFixed(2),
  "ratio",
  (split + splitMachine) / (task.cached + machine),
);
