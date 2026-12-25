// Numbers for content/frontend-engineering/rendering-and-architecture/where-to-render.md.
// A toy model of one page load, and the arithmetic of the worked example. Every
// input is a given of the exercise. Run: node scripts/experiments/where-to-render.ts

const BANDWIDTH_MBIT = 10;
const EDGE_TO_ORIGIN_MS = 120;
const SETUP_TRIPS = 2; // TCP, then TLS 1.3

type Inputs = {
  edge: number; // round trip to the nearest edge, ms
  data: number; // server time to read the data, ms
  render: number; // server time to build the HTML, ms
  kb: number; // compressed script, KB
  msPerKb: number; // time to parse and run 1 KB of script
};

function model({ edge, data, render, kb, msPerKb }: Inputs) {
  const origin = edge + EDGE_TO_ORIGIN_MS;
  const setup = SETUP_TRIPS * edge;
  const script = edge + (kb * 8) / BANDWIDTH_MBIT + kb * msPerKb;
  const csr = setup + edge + script + origin + data;
  const ssr = setup + origin + data + render;
  const cached = setup + edge;
  return {
    "browser (CSR)": { content: csr, reacts: csr },
    "each request (SSR)": { content: ssr, reacts: ssr + script },
    "before the request": { content: cached, reacts: cached + script },
    "shell + personal part": {
      content: ssr,
      shell: cached,
      reacts: Math.max(ssr, cached + script),
    },
  };
}

const base = { edge: 30, data: 60, render: 40, kb: 300 };
for (const [device, msPerKb] of [
  ["fast", 1],
  ["slow", 4],
] as const) {
  console.log(`\n${device} device`, base);
  console.table(model({ ...base, msPerKb }));
}
console.log("\nA 100 ms round trip to the edge, fast device");
console.table(model({ ...base, edge: 100, msPerKb: 1 }));
console.log("\nSequential round trips before the content shows");
console.table({
  "browser (CSR)": { toEdge: SETUP_TRIPS + 2, toOrigin: 1 },
  "each request (SSR)": { toEdge: SETUP_TRIPS, toOrigin: 1 },
  "before the request": { toEdge: SETUP_TRIPS + 1, toOrigin: 0 },
});

// Rendering near the user while the database stays in the origin region.
const userEdge = 30;
const userOrigin = userEdge + EDGE_TO_ORIGIN_MS;
const inRegion = 1;
console.log("\nOne response, without connection setup (ms), 40 ms render");
for (const queries of [1, 3]) {
  console.log(
    `${queries} queries in a row: at the edge ${userEdge + queries * EDGE_TO_ORIGIN_MS + 40}, at the origin ${userOrigin + queries * inRegion + 40}`,
  );
}

// Worked example: a shop with many product pages.
const PAGES = 200_000;
const RENDER_S = 0.04;
const WORKERS = 8;
const VIEWS_PER_DAY = 1_000_000;
const CHANGES_PER_DAY = 500;
const HOT_PAGES = 1_000;
const HOT_SHARE = 0.8;
const TTL_S = 60;
const DAY_S = 86_400;

const buildS = (PAGES * RENDER_S) / WORKERS;
console.log("\nFull build (min)", (buildS / 60).toFixed(1));
console.log(
  "Build hours a day, one build per change",
  ((CHANGES_PER_DAY * buildS) / 3600).toFixed(0),
);
console.log("Build hours a day, hourly", ((24 * buildS) / 3600).toFixed(1));
console.log("Build of the hot pages (s)", (HOT_PAGES * RENDER_S) / WORKERS);

// Timed refresh: after TTL seconds, the next view (Poisson arrivals, so it
// comes 1/rate later on average) triggers one new render.
function regen(views: number, pages: number) {
  const perPage = views / pages / DAY_S; // views a second
  const interval = TTL_S + 1 / perPage;
  return { rendersPerDay: (DAY_S / interval) * pages, gapS: 1 / perPage };
}
const hot = regen(VIEWS_PER_DAY * HOT_SHARE, HOT_PAGES);
const tail = regen(VIEWS_PER_DAY * (1 - HOT_SHARE), PAGES - HOT_PAGES);
console.log("\nViews a second, average", (VIEWS_PER_DAY / DAY_S).toFixed(1));
console.log(
  "Renders a day: every request",
  VIEWS_PER_DAY,
  "CPU hours",
  ((VIEWS_PER_DAY * RENDER_S) / 3600).toFixed(1),
);
console.log(
  "Renders a day: 60 s refresh",
  Math.round(hot.rendersPerDay + tail.rendersPerDay),
  "CPU hours",
  (((hot.rendersPerDay + tail.rendersPerDay) * RENDER_S) / 3600).toFixed(1),
);
console.log(
  "Hours between views of a tail page",
  (tail.gapS / 3600).toFixed(1),
);
console.log(
  "Renders a day: purge on change, at most",
  CHANGES_PER_DAY,
  "CPU seconds",
  CHANGES_PER_DAY * RENDER_S,
);
