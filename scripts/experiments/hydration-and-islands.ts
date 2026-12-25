/**
 * The model behind "Hydration and Islands": one product page whose sizes and
 * speeds are givens. It prints the script loaded at the start and the moment
 * each control can answer, for every strategy. Run with `node`.
 */
import { strictEqual } from "node:assert";

const PAINT = 500; // ms until the server's HTML is on screen
const NETWORK = 5; // ms per KB
const CPU = 2; // ms per KB
const RUNTIME = 40; // KB
const STATIC = { "Article text": 60 };
const EAGER = { Menu: 10, "Buy button": 5 };
const LOWER = { Gallery: 30, Reviews: 45 };

const sum = (part: Record<string, number>) =>
  Object.values(part).reduce((total, kb) => total + kb, 0);

/** One download and one main thread, both used in page order. */
function queue(sizes: number[]) {
  let arrived = PAINT;
  let done = PAINT;
  return sizes.map(kb => {
    arrived += kb * NETWORK;
    done = Math.max(arrived, done) + kb * CPU;
    return done;
  });
}

const fullKb = RUNTIME + sum(STATIC) + sum(EAGER) + sum(LOWER);
const [full] = queue([fullKb]);
const [, menu, buy, gallery, reviews] = queue([
  RUNTIME,
  ...Object.values(EAGER),
  ...Object.values(LOWER),
]);

console.log(`Full hydration: ${fullKb} KB, every control at ${full} ms`);
console.log(
  `Islands on load: ${RUNTIME + sum(EAGER) + sum(LOWER)} KB, Menu ${menu}, Buy ${buy}, Gallery ${gallery}, Reviews ${reviews} ms`,
);
console.log(
  `Lower parts deferred: ${RUNTIME + sum(EAGER)} KB at the start, Menu ${menu}, Buy ${buy} ms`,
);
for (const [name, kb] of Object.entries(LOWER)) {
  console.log(`On click, ${name} answers after ${kb * (NETWORK + CPU)} ms`);
  console.log(
    `Visible 400 ms before the click, ${name} is ready ${400 - kb * (NETWORK + CPU)} ms early`,
  );
}

strictEqual(fullKb, 190);
strictEqual(full, 1830);
strictEqual(buy, 810);
strictEqual(reviews, 1240);
