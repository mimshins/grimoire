// Every number in content/system-design/interview-problems/support-assistant.md
// that is derived from the exercise's givens. Run: node scripts/experiments/support-assistant.ts

const conversationsPerMonth = 300_000;
const messagesPerConversation = 4;
const messagesPerDay = (conversationsPerMonth / 30) * messagesPerConversation;
const peakPerSecond = (messagesPerDay / 86_400) * 5;

// Prices in dollars per million tokens: givens of the exercise.
const large = { in: 3, cachedIn: 0.3, out: 15 };
const small = { in: 0.25, out: 1.25 };
const cost = (p: { in: number; out: number }, input: number, output: number) =>
  (input * p.in + output * p.out) / 1e6;

const route = cost(small, 1_000, 50);
const answer = cost(large, 4_000, 300);
const check = cost(small, 2_500, 50);
const workflowMessage = route + answer + check;
const agentMessage =
  cost(large, 4_000, 100) +
  cost(large, 6_000, 100) +
  cost(large, 7_000, 300) +
  check;

// The agent when one lookup is enough: two calls instead of three.
const oneLookupMessage =
  cost(large, 4_000, 100) + cost(large, 6_000, 300) + check;

const helpTokens = 500 * 1_300;

// Typical seconds: givens of the exercise.
const call = (output: number) => 1 + output / 60;
const workflowSeconds = 0.5 + 0.1 + call(300) + 0.7;
const agentSeconds = call(100) + 0.1 + call(100) + 0.2 + call(300) + 0.7;
const oneLookupSeconds = call(100) + 0.1 + call(300) + 0.7;

// Exact one-sided 95% upper bound on an error rate, after `errors` in `n`.
const atMost = (errors: number, n: number, p: number) => {
  let term = (1 - p) ** n;
  let sum = term;
  for (let k = 1; k <= errors; k++) {
    term *= ((n - k + 1) / k) * (p / (1 - p));
    sum += term;
  }
  return sum;
};
const upperBound = (errors: number, n: number) => {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (atMost(errors, n, mid) > 0.05) low = mid;
    else high = mid;
  }
  return high;
};

const personDollars = 5;
const extraPerMonth =
  (agentMessage - workflowMessage) *
  messagesPerConversation *
  conversationsPerMonth;

console.log({
  messagesPerDay,
  averagePerSecond: messagesPerDay / 86_400,
  peakPerSecond,
  inFlightAtPeak: peakPerSecond * workflowSeconds,
  peakInputTokensPerMinute: peakPerSecond * 4_000 * 60,
  helpTokens,
  chunks: helpTokens / 400,
  wholeHelpPerMessage: (helpTokens * large.in) / 1e6,
  wholeHelpCachedPerMessage: (helpTokens * large.cachedIn) / 1e6,
  rebuildDollars: (helpTokens * 0.1) / 1e6,
  route,
  answer,
  check,
  workflowMessage,
  agentMessage,
  workflowConversation: workflowMessage * messagesPerConversation,
  agentConversation: agentMessage * messagesPerConversation,
  workflowMonth:
    workflowMessage * messagesPerConversation * conversationsPerMonth,
  agentMonth: agentMessage * messagesPerConversation * conversationsPerMonth,
  extraPerMonth,
  onePointOfResolvedDollars: conversationsPerMonth * 0.01 * personDollars,
  breakEvenPoints:
    extraPerMonth / (conversationsPerMonth * 0.01 * personDollars),
  workflowSeconds,
  agentSeconds,
  oneLookupMessage,
  oneLookupConversation: oneLookupMessage * messagesPerConversation,
  oneLookupBreakEvenPoints:
    ((oneLookupMessage - workflowMessage) * messagesPerConversation) / 0.05,
  oneLookupSeconds,
});

for (const [errors, n] of [
  [0, 300],
  [0, 400],
  [1, 400],
  [2, 400],
] as const)
  console.log(
    `${errors} wrong in ${n}: at most ${(upperBound(errors, n) * 100).toFixed(2)}%`,
  );

// Weekly review of 500 answers, alarm at 10 or more wrong.
for (const rate of [0.01, 0.03])
  console.log(
    `true rate ${rate}: alarm chance ${((1 - atMost(9, 500, rate)) * 100).toFixed(1)}%`,
  );
