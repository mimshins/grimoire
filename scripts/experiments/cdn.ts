/**
 * Reproducible numbers for the figure and the worked example in
 * `content/system-design/networking-and-security/cdn.md`.
 *
 * Run: `node scripts/experiments/cdn.ts`
 *
 * Six edge locations in front of one origin. Each second, every edge receives
 * a fixed number of requests (25, 30, 10, 30, 20, 5 — 120 in all) for objects
 * drawn from a catalog of 100 with Zipf popularity (weight 1/rank). An edge
 * keeps an object for the TTL after fetching it; a fetch completes within the
 * second, so concurrent misses for one object at one cache cost one fetch. With
 * an origin shield, edges fetch from the shield and only the shield's misses
 * reach the origin; a copy from the shield expires when the shield's copy
 * does, as an HTTP cache counts the Age it receives. A purge empties every
 * cache at once.
 *
 * Each run starts with every object cached, each copy with a random remaining
 * lifetime so expiries are spread out, runs 600 s, then measures a 60 s
 * window; a purge,
 * when there is one, happens at second 20 of the window. Round-trip times are
 * givens of the exercise: user to edge, and edge to origin (the shield sits
 * beside the origin, 2 ms from it).
 *
 * Deterministic: a seeded PRNG (mulberry32), the same request stream for
 * every setting. The figure `site/assets/figures/cdn-edge-map.ts` runs the
 * same model.
 */
export const REGIONS = [
  { name: "US West", rate: 25, edge: 10, origin: 65 },
  { name: "US East", rate: 30, edge: 10, origin: 10 },
  { name: "S. America", rate: 10, edge: 15, origin: 120 },
  { name: "Europe", rate: 30, edge: 10, origin: 80 },
  { name: "Asia", rate: 20, edge: 15, origin: 200 },
  { name: "Oceania", rate: 5, edge: 15, origin: 200 },
];
const OBJECTS = 100;
const WARM = 600;
const WINDOW = 60;
const PURGE_AT = 20;
const SHIELD_RTT = 2;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const weights = Array.from({ length: OBJECTS }, (_, i) => 1 / (i + 1));
const total = weights.reduce((sum, w) => sum + w, 0);
let running = 0;
const cdf = weights.map(w => (running += w / total));

function stream(variants: number) {
  const random = mulberry32(42);
  return Array.from({ length: WARM + WINDOW }, () =>
    REGIONS.map(region =>
      Array.from({ length: region.rate }, () => {
        const u = random();
        const object = cdf.findIndex(edge => u <= edge);
        const variant = Math.floor(random() * variants);
        return variants > 1 ? `${object}?v=${variant}` : String(object);
      }),
    ),
  );
}

type Settings = {
  ttl: number;
  shield: boolean;
  purge: boolean;
  variants?: number;
};

export function simulate({ ttl, shield, purge, variants = 1 }: Settings) {
  const requests = stream(variants);
  const edges = REGIONS.map(() => new Map<string, number>());
  const parent = new Map<string, number>();
  const origin: number[] = [];
  const hits = REGIONS.map(() => 0);
  const misses = REGIONS.map(() => 0);
  const shieldMisses = REGIONS.map(() => 0);
  const random = mulberry32(7);
  for (let object = 0; object < OBJECTS; object++) {
    for (let v = 0; v < variants; v++) {
      const key = variants > 1 ? `${object}?v=${v}` : String(object);
      const at = 1 + Math.floor(random() * ttl);
      parent.set(key, at);
      edges.forEach(cache =>
        cache.set(key, shield ? at : 1 + Math.floor(random() * ttl)),
      );
    }
  }
  requests.forEach((tick, t) => {
    if (purge && t === WARM + PURGE_AT) {
      edges.forEach(cache => cache.clear());
      parent.clear();
    }
    let fetched = 0;
    tick.forEach((objects, e) => {
      for (const key of objects) {
        const measured = t >= WARM;
        if ((edges[e].get(key) ?? -1) > t) {
          if (measured) hits[e]++;
          continue;
        }
        if (measured) misses[e]++;
        let expires = t + ttl;
        if (shield) {
          if ((parent.get(key) ?? -1) > t) expires = parent.get(key)!;
          else {
            parent.set(key, expires);
            fetched++;
            if (measured) shieldMisses[e]++;
          }
        } else fetched++;
        edges[e].set(key, expires);
      }
    });
    if (t >= WARM) origin.push(fetched);
  });
  return { origin, hits, misses, shieldMisses };
}

/** Per-second origin requests, and per-region counts over the window. */
type Result = {
  origin: number[];
  hits: number[];
  misses: number[];
  shieldMisses: number[];
};

export function meanRtt(result: Result, e: number, shield: boolean) {
  const { edge, origin } = REGIONS[e];
  const { hits, misses, shieldMisses } = result;
  const missRtt = edge + origin;
  const extra = shield ? shieldMisses[e] * SHIELD_RTT : 0;
  return (hits[e] * edge + misses[e] * missRtt + extra) / (hits[e] + misses[e]);
}

const pct = (part: number, whole: number) => ((100 * part) / whole).toFixed(1);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

if (import.meta.url === `file://${process.argv[1]}`) {
  const all = WINDOW * sum(REGIONS.map(r => r.rate));
  console.log("Steady state, no purge: hit ratio and origin requests/s");
  console.log(
    "ttl\tshield\thit%\torigin/s\tper-edge hit% (" +
      REGIONS.map(r => r.name).join(", ") +
      ")",
  );
  for (const ttl of [10, 60, 600]) {
    for (const shield of [false, true]) {
      const r = simulate({ ttl, shield, purge: false });
      const hit = sum(r.hits);
      const perEdge = r.hits.map((h, e) => pct(h, h + r.misses[e]));
      console.log(
        `${ttl}\t${shield}\t${pct(hit, all)}\t${(sum(r.origin) / WINDOW).toFixed(1)}\t${perEdge.join(" ")}`,
      );
    }
  }

  console.log("\nPurge at second 20: origin requests in seconds 18-25");
  for (const ttl of [60, 600]) {
    for (const shield of [false, true]) {
      const r = simulate({ ttl, shield, purge: true });
      console.log(
        `ttl ${ttl}, shield ${shield}: ${r.origin.slice(18, 26).join(" ")}; peak ${Math.max(...r.origin)}; first 10 s after purge ${sum(r.origin.slice(20, 30))}; window total ${sum(r.origin)}`,
      );
    }
  }

  console.log("\nMean round trip per region (ms), TTL 60, no purge");
  const r60 = simulate({ ttl: 60, shield: false, purge: false });
  const s60 = simulate({ ttl: 60, shield: true, purge: false });
  REGIONS.forEach((region, e) => {
    console.log(
      `${region.name}\tno CDN ${region.edge + region.origin}\thit ${region.edge}\tmean ${meanRtt(r60, e, false).toFixed(1)}\twith shield ${meanRtt(s60, e, true).toFixed(1)}`,
    );
  });

  console.log(
    "\nCache key fragmented by a tracking parameter, TTL 60, no shield",
  );
  for (const variants of [1, 20]) {
    const r = simulate({ ttl: 60, shield: false, purge: false, variants });
    console.log(
      `${variants} variant(s): hit ${pct(sum(r.hits), all)}%, origin ${(sum(r.origin) / WINDOW).toFixed(1)}/s`,
    );
  }
}
