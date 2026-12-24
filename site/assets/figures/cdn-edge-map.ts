/**
 * <gr-cdn-edge-map> — six edges in front of one origin. The reader toggles the
 * CDN, picks a TTL, adds an origin shield, and purges every cache at second 20,
 * then reads each region's hit ratio and round trip and the origin's requests
 * per second against its capacity. Line width carries request rate; text
 * carries every number. The model and seeds mirror scripts/experiments/cdn.ts.
 * Attributes: `ttl` (10, 60, 600), `capacity`. Contract: docs/figures.md.
 */
const REGIONS = [
  { name: "US West", code: "USW", rate: 25, edge: 10, origin: 65 },
  { name: "US East", code: "USE", rate: 30, edge: 10, origin: 10 },
  { name: "S. America", code: "SAM", rate: 10, edge: 15, origin: 120 },
  { name: "Europe", code: "EUR", rate: 30, edge: 10, origin: 80 },
  { name: "Asia", code: "ASI", rate: 20, edge: 15, origin: 200 },
  { name: "Oceania", code: "OCE", rate: 5, edge: 15, origin: 200 },
];
const [OBJECTS, WARM, WINDOW, PURGE_AT] = [100, 600, 60, 20];
const [SHIELD_RTT, TOTAL, OX, SX] = [2, 120, 150, 222];
const MESSAGES = {
  off: "The CDN is off: every request goes to the origin; TTL, shield, and purge do not apply.",
  "cdn-true": "The CDN is on: edges answer what they hold.",
  "shield-true": "The shield now stands between the edges and the origin.",
  "shield-false": "No shield: each edge fetches from the origin itself.",
  "purge-true": "Every cache is emptied at second 20.",
  "purge-false": "No purge this minute.",
};

type Key = "cdn" | "ttl" | "shield" | "purge";
type Region = { hit: number; mean: number; missRate: number };
type Origin = { origin: number[]; deep: number };

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let STREAM: number[][][] | undefined;
function stream() {
  if (STREAM) return STREAM;
  const weights = Array.from({ length: OBJECTS }, (_, i) => 1 / (i + 1));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let running = 0;
  const cdf = weights.map(w => (running += w / total));
  const random = seeded(42);
  const draw = (u = random(), _variant = random()) =>
    cdf.findIndex(c => u <= c);
  const tick = () =>
    REGIONS.map(r => Array.from({ length: r.rate }, () => draw()));
  STREAM = Array.from({ length: WARM + WINDOW }, tick);
  return STREAM;
}

function simulate(ttl: number, shield: boolean, purge: boolean) {
  const edges = REGIONS.map(() => new Map<number, number>());
  const parent = new Map<number, number>();
  const origin: number[] = [];
  const [hits, misses, deep] = [0, 0, 0].map(() => REGIONS.map(() => 0));
  const random = seeded(7);
  for (let key = 0; key < OBJECTS; key++) {
    const at = 1 + Math.floor(random() * ttl);
    parent.set(key, at);
    for (const cache of edges) {
      cache.set(key, shield ? at : 1 + Math.floor(random() * ttl));
    }
  }
  stream().forEach((tick, t) => {
    if (purge && t === WARM + PURGE_AT) {
      edges.forEach(cache => cache.clear());
      parent.clear();
    }
    let fetched = 0;
    tick.forEach((keys, e) => {
      for (const key of keys) {
        const measured = t >= WARM;
        if ((edges[e].get(key) ?? -1) > t) {
          if (measured) hits[e]++;
          continue;
        }
        if (measured) misses[e]++;
        let expires = t + ttl;
        if (!shield) fetched++;
        else if ((parent.get(key) ?? -1) > t) expires = parent.get(key)!;
        else {
          parent.set(key, expires);
          fetched++;
          if (measured) deep[e]++;
        }
        edges[e].set(key, expires);
      }
    });
    if (t >= WARM) origin.push(fetched);
  });
  return REGIONS.map<Region | Origin>((r, e) => {
    const n = hits[e] + misses[e];
    const direct = r.edge + r.origin;
    const mean = hits[e] * r.edge + misses[e] * direct + deep[e] * SHIELD_RTT;
    return { hit: hits[e] / n, mean: mean / n, missRate: misses[e] / WINDOW };
  }).concat([{ origin, deep: deep.reduce((a, b) => a + b, 0) / WINDOW }]);
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; } label[aria-disabled="true"] { opacity: 0.45; }
  input { accent-color: var(--accent); } select { width: 6.5rem; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); } button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  svg { display: block; width: 100%; max-width: 36rem; height: auto; margin: 0 auto 0.8rem; shape-rendering: crispEdges; }
  .t { fill: var(--text-2); font: 11px var(--font-mono); } .t--strong { fill: var(--text); font-weight: 600; } .mid { text-anchor: middle; } .end { text-anchor: end; }
  .node { fill: var(--surface); stroke: var(--text); stroke-width: 1.5; } .edge { fill: var(--series-1); } .shield { fill: var(--series-2); } .user { fill: var(--text-2); }
  .edge--off { fill: var(--surface); stroke: var(--border-strong); stroke-dasharray: 2 2; }
  .path { stroke: var(--series-1); fill: none; shape-rendering: geometricPrecision; } .path--origin { stroke: var(--text-2); }
  .grid { stroke: var(--chart-grid); stroke-width: 1; } .cap { stroke: var(--critical); stroke-width: 1; stroke-dasharray: 4 3; }
  .bar { fill: var(--series-1); } .bar--over { fill: var(--critical); }
  table { width: 100%; max-width: 36rem; margin: 0 auto 0.8rem; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.15rem 0.4rem; text-align: right; border-bottom: 1px solid var(--border); white-space: nowrap; }
  th:first-child, td:first-child { text-align: left; } th { color: var(--muted); font-weight: 500; } td { color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } th, td { padding-inline: 0.2rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label><input type="checkbox" data-k="cdn" checked> CDN</label>
    <label>TTL <select data-k="ttl"><option value="10">10 s</option><option value="60">60 s</option><option value="600">600 s</option></select></label>
    <label><input type="checkbox" data-k="shield"> origin shield</label>
    <button type="button" data-k="purge" aria-pressed="false">purge at 20 s</button>
  </div>
  <p class="readout" role="status"></p>
  <svg class="strip" viewBox="0 0 360 132" role="img"></svg>
  <table><thead><tr><th scope="col">Region</th><th scope="col">Hit</th><th scope="col">Hit/miss RTT</th><th scope="col">Mean RTT</th></tr></thead>
  <tbody>${REGIONS.map(() => "<tr><td></td><td></td><td></td><td></td></tr>").join("")}</tbody></table>
  <svg class="chart" viewBox="0 0 360 112" role="img"></svg>`;

const X = (i: number) => 35 + i * 58;
const fmt = (v: number, d = 1) => v.toFixed(d);
const width = (rate: number) => fmt(0.6 + (rate / 30) * 4.4, 2);
const pct = (v: number, d = 1) => `${fmt(100 * v, d)}%`;

class CdnEdgeMap extends HTMLElement {
  declare strip: SVGSVGElement;
  declare chart: SVGSVGElement;
  declare body: HTMLTableSectionElement;
  declare readout: HTMLElement;
  declare controls: {
    cdn: HTMLInputElement;
    ttl: HTMLSelectElement;
    shield: HTMLInputElement;
    purge: HTMLButtonElement;
  };
  /** Requests per second the origin can take. */
  declare capacity: number;
  declare state: {
    cdn: boolean;
    ttl: number;
    shield: boolean;
    purge: boolean;
  };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const q = (selector: string) => root.querySelector(selector)!;
    const parts = ".strip .chart tbody .readout".split(" ").map(q);
    [this.strip, this.chart, this.body, this.readout] = parts as [
      SVGSVGElement,
      SVGSVGElement,
      HTMLTableSectionElement,
      HTMLElement,
    ];
    this.controls = Object.fromEntries(
      ["cdn", "ttl", "shield", "purge"].map(k => [k, q(`[data-k="${k}"]`)]),
    ) as CdnEdgeMap["controls"];
    const capacity = Number(this.getAttribute("capacity"));
    this.capacity = capacity > 0 && Number.isFinite(capacity) ? capacity : 60;
    const ttl = this.getAttribute("ttl") ?? "60";
    this.controls.ttl.value = ["10", "60", "600"].includes(ttl) ? ttl : "60";
    const start = Number(this.controls.ttl.value);
    this.state = { cdn: true, ttl: start, shield: false, purge: false };
    root.addEventListener("change", event => {
      const { dataset, value, checked } = event.target as HTMLInputElement;
      (this.state as Record<string, number | boolean>)[dataset.k!] =
        dataset.k === "ttl" ? Number(value) : checked;
      this.render(dataset.k as Key);
    });
    this.controls.purge.addEventListener("click", () => {
      if (!this.state.cdn) return;
      this.state.purge = !this.state.purge;
      this.render("purge");
    });
    this.render("cdn");
  }

  render(changed: Key) {
    const { cdn, ttl, shield, purge } = this.state;
    const all = cdn ? simulate(ttl, shield, purge) : null;
    const rows = REGIONS.map((r, i) =>
      cdn
        ? (all![i] as Region)
        : { hit: 0, mean: r.edge + r.origin, missRate: 0 },
    );
    const origin = cdn
      ? (all!.at(-1) as Origin).origin
      : Array<number>(WINDOW).fill(TOTAL);
    const on = cdn && shield;

    const lines = REGIONS.map((r, i) => {
      const x = X(i);
      if (!cdn) {
        return `<path class="path path--origin" stroke-width="${width(r.rate)}" d="M${x} 112 L${OX} 22"/>`;
      }
      return `<path class="path" stroke-width="${width(r.rate)}" d="M${x} 112 L${x} 70"/>
        <path class="path path--origin" stroke-width="${width(rows[i].missRate)}" d="M${x} 60 L${on ? SX : OX} 22"/>`;
    }).join("");
    const deep = on
      ? `<path class="path path--origin" stroke-width="${width((all!.at(-1) as Origin).deep)}" d="M${SX - 7} 15 L${OX + 7} 15"/>`
      : "";
    const nodes = REGIONS.map((r, i) => {
      const x = X(i);
      return `<rect class="${cdn ? "edge" : "edge edge--off"}" x="${x - 6}" y="59" width="12" height="12"/>
        <text class="t t--strong" x="${x + 6}" y="88">${r.code}</text><text class="t" x="${x + 6}" y="101">${cdn ? pct(rows[i].hit, 0) : "off"}</text>
        <rect class="user" x="${x - 3}" y="112" width="6" height="6"/>`;
    }).join("");
    this.strip.innerHTML = `${lines}${deep}${nodes}
      <rect class="node" x="${OX - 7}" y="8" width="14" height="14"/><text class="t t--strong end" x="${OX - 12}" y="19">origin</text>
      <rect class="${on ? "shield" : "edge--off"}" x="${SX - 7}" y="8" width="14" height="14"/>
      <text class="t" x="${SX + 12}" y="19">${on ? "shield" : "no shield"}</text><text class="t" x="0" y="130">users</text>`;
    const via = ["users go straight to it", "no shield", "a shield"][
      (cdn as boolean | number as number) + (on as boolean | number as number)
    ];
    this.strip.setAttribute("aria-label", `Six edges, one origin, ${via}.`);

    REGIONS.forEach((r, i) => {
      const cells = this.body.rows[i].cells;
      const direct = r.edge + r.origin;
      cells[0].textContent = r.name;
      cells[1].textContent = cdn ? pct(rows[i].hit) : "—";
      cells[2].textContent = `${cdn ? r.edge : "—"} / ${direct} ms`;
      cells[3].textContent = `${fmt(rows[i].mean)} ms`;
    });

    const h = (v: number) => (v / TOTAL) * 80;
    const cap = this.capacity;
    const capY = 94 - h(cap);
    const purgeX = 40 + PURGE_AT * 5;
    const bar = (v: number, t: number) =>
      `<rect class="bar${v > cap ? " bar--over" : ""}" x="${40 + t * 5}" y="${fmt(94 - h(v), 2)}" width="4" height="${fmt(h(v), 2)}"/>`;
    const bars = origin.map(bar).join("");
    const peak = Math.max(...origin);
    const sum = origin.reduce((a, b) => a + b, 0);
    this.chart.innerHTML = `<line class="grid" x1="40" x2="340" y1="94" y2="94"/><line class="grid" x1="40" x2="340" y1="14" y2="14"/>
      <line class="cap" x1="40" x2="340" y1="${fmt(capY, 2)}" y2="${fmt(capY, 2)}"/>
      <text class="t end" x="36" y="97">0</text><text class="t end" x="36" y="17">${TOTAL}</text><text class="t end" x="36" y="${fmt(capY + 3, 2)}">${cap}</text>
      ${bars}<text class="t" x="40" y="108">origin requests per second, 0–60 s</text>
      <text class="t t--strong end" x="340" y="9">peak ${peak}/s</text>
      ${purge && cdn ? `<line class="cap" x1="${purgeX}" x2="${purgeX}" y1="12" y2="96"/><text class="t" x="${purgeX + 4}" y="9">purge</text>` : ""}`;
    this.chart.setAttribute("aria-label", `Origin load, peak ${peak}/s.`);

    for (const k of ["ttl", "shield", "purge"] as const) {
      const control = this.controls[k];
      control.setAttribute("aria-disabled", String(!cdn));
      control.closest("label")?.setAttribute("aria-disabled", String(!cdn));
    }
    this.controls.purge.setAttribute("aria-pressed", String(cdn && purge));

    const key = cdn ? `${changed}-${this.state[changed]}` : "off";
    const lead =
      MESSAGES[key as keyof typeof MESSAGES] ?? `The TTL is now ${ttl} s.`;
    const level = peak > cap ? "over" : "within";
    this.readout.textContent = `${lead} Origin: ${sum} of ${TOTAL * WINDOW} requests this minute, peak ${peak}/s, ${level} its ${cap}/s capacity. Asia averages ${fmt(rows[4].mean)} ms.`;
  }
}

customElements.define("gr-cdn-edge-map", CdnEdgeMap);
