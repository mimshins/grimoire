// Arithmetic behind the entry "Design a Recommendation Feed".
// Run: node scripts/experiments/recommendation-feed.ts
// Every input below is a given of the exercise, not a measurement.

const CATALOG = 10_000_000;
const NEW_PER_DAY = 200_000;
const DAILY = 20_000_000;
const MONTHLY = 50_000_000;
const PAGES = 10;
const PAGE = 10;
const PEAK = 3;
const CORE_US = 20; // ranking model time per video on one core
const FEATURE_BYTES = 1_000; // per video, and per logged row
const CANDIDATES = 500;
const DIMENSIONS = 128;
const HISTORY = 3_000; // videos remembered per user (100 a day for 30 days)
const EXPLORE_VIEWS = 500; // impressions owed to each new video

const show = (label: string, value: number | string): void =>
  console.log(label.padEnd(44), value);

const requests = DAILY * PAGES;
const peak = (requests / 86_400) * PEAK;
const shown = requests * PAGE;
show("requests a day", requests);
show("average requests a second", Math.round(requests / 86_400));
show("peak requests a second", Math.round(peak));
show("videos shown a day", shown);

const allSeconds = (CATALOG * CORE_US) / 1e6;
show("score all: core-seconds per request", allSeconds);
show("score all: cores per request within 0.2 s", allSeconds / 0.2);
show("score all: cores at peak", Math.round(allSeconds * peak));
show("score all: GB of features per request", (CATALOG * FEATURE_BYTES) / 1e9);

const someSeconds = (CANDIDATES * CORE_US) / 1e6;
show("score 500: core-ms per request", someSeconds * 1000);
show("score 500: busy cores at peak", Math.round(someSeconds * peak));
show("video feature rows a second at peak", Math.round(CANDIDATES * peak));
show(
  "GB a second if fetched over network",
  (CANDIDATES * peak * FEATURE_BYTES) / 1e9,
);
show("GB of features for the whole catalog", (CATALOG * FEATURE_BYTES) / 1e9);
show("GB of video vectors (float32)", (CATALOG * DIMENSIONS * 4) / 1e9);

show("popular lists, 200 x 1,000 ids, MB", (200 * 1000 * 8) / 1e6);

const nightly = MONTHLY * CANDIDATES * (CORE_US / 1e6);
show("nightly lists: GB of ids", (MONTHLY * CANDIDATES * 8) / 1e9);
show("nightly ranking: core-seconds", nightly);
show(
  "nightly ranking: cores for a 4 hour window",
  Math.round(nightly / (4 * 3600)),
);
show(
  "nightly lists not read that day, at least",
  `${100 * (1 - DAILY / MONTHLY)}%`,
);

// Bloom filter bits per item at false positive rate p: -ln(p) / ln(2)^2
const bits = -Math.log(0.01) / Math.LN2 ** 2;
show("seen history as ids, TB", (MONTHLY * HISTORY * 8) / 1e12);
show("Bloom filter bits per id at 1%", bits.toFixed(1));
show(
  "seen history as Bloom filters, GB",
  Math.round((MONTHLY * HISTORY * bits) / 8 / 1e9),
);

const explore = NEW_PER_DAY * EXPLORE_VIEWS;
show("impressions owed to new videos a day", explore);
show("share of all impressions", `${(100 * explore) / shown}%`);
show("impression log, TB a day", (shown * FEATURE_BYTES) / 1e12);

// Sample ratio mismatch: chi-square test with one degree of freedom.
function erfc(x: number): number {
  const t = 1 / (1 + 0.5 * x);
  const c = [
    -1.26551223, 1.00002368, 0.37409196, 0.09678418, -0.18628806, 0.27886807,
    -1.13520398, 1.48851587, -0.82215223, 0.17087277,
  ];
  const poly = c.reduceRight((sum, k) => sum * t + k, 0);
  return t * Math.exp(-x * x + poly);
}
function mismatch(a: number, b: number): { chi: number; p: number } {
  const half = (a + b) / 2;
  const chi = ((a - half) ** 2 + (b - half) ** 2) / half;
  return { chi, p: erfc(Math.sqrt(chi / 2)) };
}
const given = mismatch(501_500, 498_500);
show("501,500 vs 498,500: chi-square", given.chi);
show("501,500 vs 498,500: p", given.p.toFixed(4));

const budget = {
  "read user": 15,
  "user features": 15,
  candidates: 40,
  filters: 5,
  "video features": 10,
  ranking: 40,
  rules: 5,
  "save seen IDs": 10,
};
const used = Object.values(budget).reduce((a, b) => a + b, 0);
show("latency budget used, ms", used);
show("latency budget spare, ms", 200 - used);

console.assert(
  peak * someSeconds < 100,
  "ranking 500 should need fewer than 100 busy cores",
);
console.assert(
  Math.abs(mismatch(500, 500).p - 1) < 1e-6,
  "an even split has p = 1",
);
console.assert(
  mismatch(821_588, 815_482).p < 1 / 400_000,
  "matches the published example's order",
);
