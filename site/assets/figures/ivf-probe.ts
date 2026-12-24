/**
 * <gr-ivf-probe> — an inverted file index over 2-D points. Change nprobe and see
 * which cells are scanned, how many points are compared, and which true nearest
 * neighbors are missed. Shape carries the meaning (large square: found; cross:
 * missed; thick outline: scanned cell); color only reinforces it.
 *
 * Attributes: `nprobe` (initial number of cells scanned).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top and the readout has a reserved height, so nothing shifts.
 */
type Point = [x: number, y: number];
type Index = ReturnType<typeof build>;

const WIDTH = 400;
const HEIGHT = 280;
const POINTS = 300;
const LISTS = 16;
const K = 10;
const QUERIES = 12;

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const distance = (a: Point, b: Point) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
const byDistance = (points: Point[], to: Point) =>
  points
    .map((point, i) => [distance(point, to), i])
    .toSorted((a, b) => a[0] - b[0])
    .map(([, i]) => i);

function build() {
  const random = mulberry32(7);
  const within = (size: number, margin: number) =>
    margin + random() * (size - 2 * margin);
  const blobs = Array.from({ length: 7 }, (): Point => [
    within(WIDTH, 50),
    within(HEIGHT, 45),
  ]);
  const clamp = (value: number, size: number) =>
    Math.min(size - 6, Math.max(6, value));
  const points = Array.from({ length: POINTS }, (_, i): Point => {
    const [x, y] = blobs[i % blobs.length];
    const radius = 46 * Math.sqrt(-Math.log(1 - random() * 0.95));
    const angle = random() * 2 * Math.PI;
    return [
      clamp(x + radius * Math.cos(angle) * 0.8, WIDTH),
      clamp(y + radius * Math.sin(angle) * 0.8, HEIGHT),
    ];
  });

  // k-means: start from evenly spaced points, then move each centroid to the mean of its cell.
  let centroids = Array.from(
    { length: LISTS },
    (_, i) => points[Math.floor((i * POINTS) / LISTS)],
  );
  let cellOf: number[] = [];
  for (let round = 0; round < 12; round++) {
    cellOf = points.map(point => byDistance(centroids, point)[0]);
    centroids = centroids.map((old, c) => {
      const members = points.filter((_, i) => cellOf[i] === c);
      if (!members.length) return old;
      return [0, 1].map(
        axis => members.reduce((sum, p) => sum + p[axis], 0) / members.length,
      ) as Point;
    });
  }
  cellOf = points.map(point => byDistance(centroids, point)[0]);

  const queries = Array.from({ length: QUERIES }, (): Point => {
    const point = points[Math.floor(random() * POINTS)];
    return [
      clamp(point[0] + (random() - 0.5) * 40, WIDTH),
      clamp(point[1] + (random() - 0.5) * 40, HEIGHT),
    ];
  });
  return { points, centroids, cellOf, queries };
}

/** The part of the drawing closer to centroid `c` than to any other. */
function voronoi(centroids: Point[], c: number) {
  let polygon: Point[] = [
    [0, 0],
    [WIDTH, 0],
    [WIDTH, HEIGHT],
    [0, HEIGHT],
  ];
  const own = centroids[c];
  for (const other of centroids) {
    if (other === own) continue;
    const side = (p: Point) => distance(p, own) - distance(p, other);
    polygon = polygon.flatMap((a, i) => {
      const b = polygon[(i + 1) % polygon.length];
      const [sa, sb] = [side(a), side(b)];
      const kept = sa <= 0 ? [a] : [];
      if (sa * sb < 0) {
        const t = sa / (sa - sb);
        kept.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
      return kept;
    });
  }
  return polygon.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}

function search(index: Index, query: Point, nprobe: number) {
  const { points, centroids, cellOf } = index;
  const probed = byDistance(centroids, query).slice(0, nprobe);
  const exact = byDistance(points, query).slice(0, K);
  const scanned = cellOf.filter(cell => probed.includes(cell)).length;
  const found = exact.filter(i => probed.includes(cellOf[i]));
  return { probed, exact, found, scanned };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  svg { display: block; box-sizing: border-box; width: 100%; max-width: 36rem; height: auto; margin-inline: auto; border: 1px solid var(--border); }
  .cell { fill: none; stroke: var(--border-strong); stroke-width: 1; }
  .cell--probed { stroke: var(--text); stroke-width: 2.5; }
  .point { fill: var(--muted); }
  .point--scanned { fill: var(--text); }
  .found { fill: var(--series-1); stroke: var(--text); stroke-width: 1; }
  .missed { stroke: var(--series-2); stroke-width: 2.5; fill: none; }
  .query { fill: var(--surface); stroke: var(--text); stroke-width: 2; }
  .rank { fill: var(--text); stroke: var(--surface); stroke-width: 4; paint-order: stroke; font: 600 13px var(--font-mono); text-anchor: middle; dominant-baseline: central; }
  .readout { margin: 0.9rem 0 0; min-height: 6em; color: var(--text); font-variant-numeric: tabular-nums; }
  @media (max-width: 34rem) { .readout { min-height: 12em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="less">− probe one cell less</button>
    <button type="button" data-action="more">+ probe one cell more</button>
    <button type="button" data-action="query">next query</button>
  </div>
  <svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img"></svg>
  <p class="readout" role="status"></p>`;

class IvfProbe extends HTMLElement {
  declare parts: {
    less: HTMLButtonElement;
    more: HTMLButtonElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
  };
  declare index: Index;
  /** Each cell's outline, as SVG polygon points. */
  declare cells: string[];
  declare nprobe: number;
  /** Which of the queries is shown. */
  declare query: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      less: root.querySelector<HTMLButtonElement>('[data-action="less"]')!,
      more: root.querySelector<HTMLButtonElement>('[data-action="more"]')!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
    };
    this.index = build();
    this.cells = this.index.centroids.map((_, c) =>
      voronoi(this.index.centroids, c),
    );
    const initial = Math.round(Number(this.getAttribute("nprobe"))) || 1;
    this.nprobe = Math.max(1, Math.min(LISTS, initial));
    this.query = 0;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action } = button.dataset;
      if (action === "query") this.query = (this.query + 1) % QUERIES;
      else this.nprobe += action === "more" ? 1 : -1;
      this.render();
    });
  }

  render() {
    const { points, cellOf, centroids, queries } = this.index;
    const query = queries[this.query];
    const { probed, exact, found, scanned } = search(
      this.index,
      query,
      this.nprobe,
    );
    const mean =
      queries.reduce(
        (sum, q) => sum + search(this.index, q, this.nprobe).found.length,
        0,
      ) /
      (QUERIES * K);

    // Probed cells are drawn last so their thick outline is not covered.
    const cells = this.cells
      .map(
        (polygon, c) =>
          [probed.includes(c) as boolean | number, polygon] as const,
      )
      .toSorted((a, b) => (a[0] as number) - (b[0] as number))
      .map(
        ([on, polygon]) =>
          `<polygon class="cell${on ? " cell--probed" : ""}" points="${polygon}"/>`,
      )
      .join("");
    const square = (i: number, size: number, name: string) =>
      `<rect class="${name}" x="${points[i][0] - size / 2}" y="${points[i][1] - size / 2}" width="${size}" height="${size}"/>`;
    const dots = points
      .map((_, i) => {
        if (exact.includes(i)) return "";
        const on = probed.includes(cellOf[i]);
        return square(i, on ? 4 : 3, on ? "point point--scanned" : "point");
      })
      .join("");
    const neighbors = exact
      .map(i => {
        if (found.includes(i)) return square(i, 8, "found");
        const [x, y] = points[i];
        return `<path class="missed" d="M${x - 5} ${y - 5}l10 10M${x - 5} ${y + 5}l10 -10"/>`;
      })
      .join("");
    const ranks = probed
      .map(
        (c, rank) =>
          `<text class="rank" x="${centroids[c][0]}" y="${centroids[c][1]}">${rank + 1}</text>`,
      )
      .join("");
    const [x, y] = query;
    const marker = `<path class="query" d="M${x} ${y - 8}l8 8l-8 8l-8 -8z"/>`;

    const { less, more, svg, readout } = this.parts;
    svg.setAttribute(
      "aria-label",
      `${POINTS} points in ${LISTS} cells; ${this.nprobe} cells scanned for query ${this.query + 1}.`,
    );
    svg.innerHTML = `${cells}${dots}${neighbors}${ranks}${marker}`;
    readout.textContent = `Query ${this.query + 1} of ${QUERIES}, nprobe ${this.nprobe} of ${LISTS}: compared ${LISTS} centroids and ${scanned} of ${POINTS} points. Found ${found.length} of the ${K} true nearest neighbors, so recall@${K} is ${(found.length / K).toFixed(2)}. Mean over all ${QUERIES} queries at this nprobe: ${mean.toFixed(2)}.`;
    less.setAttribute("aria-disabled", String(this.nprobe <= 1));
    more.setAttribute("aria-disabled", String(this.nprobe >= LISTS));
  }
}

customElements.define("gr-ivf-probe", IvfProbe);
