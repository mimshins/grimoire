// Arithmetic behind "Design an LLM Gateway". All inputs are givens of the exercise.
const callsPerDay = 2_000_000;
const peakFactor = 5;
const inputTokens = 4_000;
const outputTokens = 500;
const outputCap = 4_000;
const defaultCap = 16_384; // LiteLLM's hold when a request sends no cap
const inputPrice = 3 / 1e6; // units of money per token
const outputPrice = 15 / 1e6;
const secondsPerCall = 11; // 1 s to first token, then 500 tokens at 50 a second

const peak = (callsPerDay / 86_400) * peakFactor;
const cost = (out: number) => inputTokens * inputPrice + out * outputPrice;
const actual = cost(outputTokens);
const hold = cost(outputCap);
const inFlight = peak * secondsPerCall;

console.log("calls/s average, peak", callsPerDay / 86_400, peak);
console.log("in flight at peak", inFlight);
console.log("tokens/minute at peak", peak * (inputTokens + outputTokens) * 60);
console.log(
  "cost per call, day, 30 days",
  actual,
  actual * callsPerDay,
  actual * callsPerDay * 30,
);
console.log(
  "spend per second at peak",
  peak * actual,
  "in 10 s",
  peak * actual * 10,
  "in 10 min",
  peak * actual * 600,
);
console.log(
  "hold, ratio",
  hold,
  hold / actual,
  "default-cap hold, ratio",
  cost(defaultCap),
  cost(defaultCap) / actual,
);
console.log("held vs real at peak", inFlight * hold, inFlight * actual);
console.log(
  "open calls on one of 6 instances, their holds",
  inFlight / 6,
  (inFlight / 6) * hold,
);
console.log(
  "share of a month's spend unchecked in 10 minutes",
  (peak * actual * 600) / (actual * callsPerDay * 30),
);
console.log(
  "open calls that fit in 10.00, calls it can pay for",
  Math.floor(10 / hold),
  Math.floor(10 / actual),
);
console.log("after one settle from 1.00", 1 - hold, 1 - actual);

const recordBytes = 1_000;
const contentBytes = (inputTokens + outputTokens) * 4;
console.log(
  "records GB/day",
  (callsPerDay * recordBytes) / 1e9,
  "13 months GB",
  (callsPerDay * recordBytes * 395) / 1e9,
);
console.log(
  "content GB/day, 30 days GB",
  (callsPerDay * contentBytes) / 1e9,
  (callsPerDay * contentBytes * 30) / 1e9,
);

const prefix = 40_000;
const read = prefix * inputPrice * 0.1;
const write = prefix * inputPrice * 1.25;
console.log(
  "prefix: cached read, cold write, ratio",
  read,
  write,
  write / read,
);

const instances = 12;
console.log(
  "stranded per team, share of a 50 budget",
  instances * 1,
  (instances * 1) / 50,
  "all teams",
  instances * 40,
);
console.log("downtime minutes per 30 days at 99.95%", 30 * 1440 * 0.0005);
