// Input tokens of an agent loop that looks at a screen. Run: node scripts/experiments/computer-use.ts
// Givens of the entry, except the two cited ones: Claude's patch formula and toolset overhead.
const screenshot = Math.ceil(1280 / 28) * Math.ceil(720 / 28);
const toolset = 4520;
const task = 200;
const reply = 150;
const textSnapshot = 3000;

/** Input tokens summed over `steps` calls, keeping the last `keep` observations. */
function input(steps: number, observation: number, keep: number) {
  let total = 0;
  for (let k = 1; k <= steps; k++) {
    total += toolset + task + (k - 1) * reply + Math.min(k, keep) * observation;
  }
  return total;
}

console.log("screenshot tokens", screenshot);
for (const [name, tokens] of [
  ["screenshot", screenshot],
  ["text snapshot", textSnapshot],
] as const) {
  for (const keep of [Infinity, 3, 1]) {
    console.log(name, "20 steps, keep", keep, input(20, tokens, keep));
  }
}

const invoice = input(6, screenshot, 3);
console.log("one invoice, 6 steps", invoice);
console.log("40 invoices a day", 40 * invoice, "model calls", 40 * 6);
console.log("one repair of 10 steps", input(10, screenshot, 3));
