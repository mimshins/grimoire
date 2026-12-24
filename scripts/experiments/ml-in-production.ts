/**
 * Arithmetic behind content/ai-engineering/machine-learning-systems/ml-in-production.md.
 * A toy subscription service, not real data. The model is one threshold on one
 * feature. The leak is built in on purpose: today's logins are 0 for every
 * customer who cancelled. The figure site/assets/figures/leaky-join.ts draws
 * the same rows.
 * Run: node scripts/experiments/ml-in-production.ts
 */
type Row = {
  cancelled: boolean;
  /** Feature values on the day of the prediction. */
  atEvent: { logins: number; price: number };
  /** The same columns, read months later. */
  today: { logins: number; price: number };
};
type Join = "atEvent" | "today";
type Feature = "logins" | "price";
type Rule = { atMost: boolean; cut: number };

function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function month(seed: number, size: number): Row[] {
  const next = random(seed);
  return Array.from({ length: size }, () => {
    const habit = next();
    const visits = () =>
      Array.from({ length: 14 }).filter(() => next() < habit).length;
    const logins = visits();
    const price = [10, 20, 40][Math.floor(next() * 3)];
    const risk =
      (logins <= 2 ? 0.6 : logins <= 5 ? 0.35 : 0.12) +
      (price === 40 ? 0.3 : 0);
    const cancelled = next() < risk;
    const later = visits();
    return {
      cancelled,
      atEvent: { logins, price },
      today: { logins: cancelled ? 0 : later, price },
    };
  });
}

const flags = (rule: Rule, value: number) =>
  rule.atMost ? value <= rule.cut : value >= rule.cut;

function score(rows: Row[], rule: Rule, feature: Feature, join: Join) {
  let flagged = 0;
  let caught = 0;
  let right = 0;
  let cancelled = 0;
  for (const row of rows) {
    const yes = flags(rule, row[join][feature]);
    if (yes) flagged++;
    if (row.cancelled) cancelled++;
    if (yes && row.cancelled) caught++;
    if (yes === row.cancelled) right++;
  }
  return { flagged, caught, cancelled, accuracy: right / rows.length };
}

/** "Training": keep the threshold that is right most often. */
function fit(rows: Row[], feature: Feature, join: Join): Rule {
  let best: Rule = { atMost: true, cut: -1 };
  let top = score(rows, best, feature, join).accuracy;
  for (const atMost of [true, false]) {
    for (let cut = 0; cut <= 40; cut++) {
      const { accuracy } = score(rows, { atMost, cut }, feature, join);
      if (accuracy > top) [best, top] = [{ atMost, cut }, accuracy];
    }
  }
  return best;
}

const training = month(1, 600);
const testing = month(2, 300);
const live = month(3, 300);
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

for (const feature of ["logins", "price"] as const) {
  for (const join of ["atEvent", "today"] as const) {
    const rule = fit(training, feature, join);
    const test = score(testing, rule, feature, join);
    const real = score(live, rule, feature, "atEvent");
    console.log(
      `${feature}, joined ${join}: cancel if ${rule.atMost ? "<=" : ">="} ${rule.cut};`,
      `test ${pct(test.accuracy)}, live ${pct(real.accuracy)};`,
      `live flags ${real.flagged}, catches ${real.caught} of ${real.cancelled}`,
    );
  }
}
const stayers = live.filter(row => !row.cancelled).length;
console.log("Always 'stays', live:", pct(stayers / live.length));

// A tracking bug: a third of customers report no logins at all.
const rule = fit(training, "logins", "atEvent");
const broken = live.map((row, i) =>
  i % 3 === 0 ? { ...row, atEvent: { ...row.atEvent, logins: 0 } } : row,
);
for (const [name, rows] of [
  ["test month", testing],
  ["live month", live],
  ["live month with the bug", broken],
] as const) {
  const { flagged } = score(rows, rule, "logins", "atEvent");
  console.log(`Share flagged, ${name}:`, pct(flagged / rows.length));
}
