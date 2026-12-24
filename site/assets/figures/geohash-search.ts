/**
 * <gr-geohash-search> — a radius search over geohash cells. Change the radius
 * and the geohash length, and search the query's own cell or its 3×3 block, to
 * see the candidates, the false positives, and the matches that are missed.
 * Cell sizes are those of geohash at the equator, on a flat local plane.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const SPAN = 1500; // meters from the query point to each edge of the map
const QUERY = { x: 40, y: 230 }; // 40 m east of a cell edge at every length
type Kind = "match" | "false" | "missed" | "other";

const SIZES: Record<string, { w: number; h: number }> = {
  5: { w: 40075017 / 2 ** 13, h: 20003931 / 2 ** 12 },
  6: { w: 40075017 / 2 ** 15, h: 20003931 / 2 ** 15 },
  7: { w: 40075017 / 2 ** 18, h: 20003931 / 2 ** 17 },
};

let seed = 7;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const POINTS = Array.from({ length: 220 }, () => ({
  x: QUERY.x + (random() * 2 - 1) * SPAN,
  y: QUERY.y + (random() * 2 - 1) * SPAN,
}));

const sx = (x: number) => ((x - QUERY.x + SPAN) / 10).toFixed(1);
const sy = (y: number) => ((SPAN - (y - QUERY.y)) / 10).toFixed(1);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { display: inline-block; min-width: 6ch; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 20rem) minmax(0, 1fr); gap: 1.5rem; align-items: center; }
  svg { box-sizing: border-box; display: block; width: 100%; height: auto; border: 1px solid var(--border); }
  .cell { fill: var(--accent); fill-opacity: 0.14; }
  .edge { stroke: var(--border-strong); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .circle { fill: none; stroke: var(--text); stroke-width: 1.5; stroke-dasharray: 5 3; }
  .match { fill: var(--accent); }
  .false { fill: var(--surface); stroke: var(--series-2); stroke-width: 1.5; }
  .missed { fill: none; stroke: var(--critical); stroke-width: 2; }
  .other { fill: var(--muted); }
  .query { stroke: var(--text); stroke-width: 2; }
  .readout { margin: 0 0 0.9rem; min-height: 7.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; font-variant-numeric: tabular-nums; }
  li { display: flex; gap: 0.5rem; align-items: center; }
  li svg { flex: none; width: 12px; height: 12px; border: 0; }
  @media (max-width: 40rem) { .stage { grid-template-columns: minmax(0, 1fr); } .stage > svg { max-width: 20rem; margin-inline: auto; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const MARKS: Record<Kind, (x: number, y: number) => string> = {
  match: (x, y) =>
    `<rect class="match" x="${x - 3}" y="${y - 3}" width="6" height="6"/>`,
  false: (x, y) =>
    `<rect class="false" x="${x - 3}" y="${y - 3}" width="6" height="6"/>`,
  missed: (x, y) =>
    `<path class="missed" d="M${x - 4} ${y - 4}l8 8m0 -8l-8 8"/>`,
  other: (x, y) =>
    `<rect class="other" x="${x - 1.5}" y="${y - 1.5}" width="3" height="3"/>`,
};

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>radius <input type="range" min="100" max="1200" step="50"><output></output></label>
    <label>geohash length <select><option>5</option><option selected>6</option><option>7</option></select></label>
    <label><input type="checkbox"> search the 8 neighbors</label>
  </div>
  <div class="stage">
    <svg class="map" viewBox="0 0 300 300" role="img"></svg>
    <div>
      <p class="readout" role="status"></p>
      <ul aria-label="Points by outcome"></ul>
    </div>
  </div>`;

class GeohashSearch extends HTMLElement {
  declare parts: {
    range: HTMLInputElement;
    output: HTMLOutputElement;
    select: HTMLSelectElement;
    neighbors: HTMLInputElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    list: HTMLUListElement;
  };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      range: root.querySelector<HTMLInputElement>('input[type="range"]')!,
      output: root.querySelector("output")!,
      select: root.querySelector("select")!,
      neighbors: root.querySelector<HTMLInputElement>(
        'input[type="checkbox"]',
      )!,
      svg: root.querySelector<SVGSVGElement>(".map")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      list: root.querySelector("ul")!,
    };
    this.parts.range.value = this.getAttribute("radius") ?? "450";
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const { range, output, select, neighbors, svg, readout, list } = this.parts;
    const radius = Number(range.value);
    const length = select.value;
    const { w, h } = SIZES[length];
    const home = { i: Math.floor(QUERY.x / w), j: Math.floor(QUERY.y / h) };
    const reach = neighbors.checked ? 1 : 0;
    output.textContent = `${radius} m`;

    const counts = { match: 0, false: 0, missed: 0, other: 0 };
    const points = POINTS.map(point => {
      const searched =
        Math.abs(Math.floor(point.x / w) - home.i) <= reach &&
        Math.abs(Math.floor(point.y / h) - home.j) <= reach;
      const near = Math.hypot(point.x - QUERY.x, point.y - QUERY.y) <= radius;
      const kind = searched
        ? near
          ? "match"
          : "false"
        : near
          ? "missed"
          : "other";
      counts[kind]++;
      return MARKS[kind](Number(sx(point.x)), Number(sy(point.y)));
    }).join("");

    let cells = "";
    for (let i = home.i - reach; i <= home.i + reach; i++) {
      for (let j = home.j - reach; j <= home.j + reach; j++) {
        cells += `<rect class="cell" x="${sx(i * w)}" y="${sy((j + 1) * h)}" width="${(w / 10).toFixed(1)}" height="${(h / 10).toFixed(1)}"/>`;
      }
    }
    let edges = "";
    for (
      let i = Math.ceil((QUERY.x - SPAN) / w);
      i * w <= QUERY.x + SPAN;
      i++
    ) {
      edges += `<line class="edge" x1="${sx(i * w)}" x2="${sx(i * w)}" y1="0" y2="300"/>`;
    }
    for (
      let j = Math.ceil((QUERY.y - SPAN) / h);
      j * h <= QUERY.y + SPAN;
      j++
    ) {
      edges += `<line class="edge" y1="${sy(j * h)}" y2="${sy(j * h)}" x1="0" x2="300"/>`;
    }
    svg.innerHTML = `${cells}${edges}${points}<circle class="circle" cx="150" cy="150" r="${radius / 10}"/><path class="query" d="M145 150h10M150 145v10"/>`;

    const searchedCells = (2 * reach + 1) ** 2;
    const candidates = counts.match + counts.false;
    const wide = radius > Math.min(w, h);
    let verdict;
    if (counts.missed > 0) {
      verdict = `${counts.missed} points inside the circle are missed.`;
    } else if (!neighbors.checked) {
      verdict = "None missed here, but the circle may cross a cell edge.";
    } else {
      verdict = "None missed.";
    }
    if (neighbors.checked && wide) {
      verdict += " The radius is wider than a cell, so 3×3 cannot cover it.";
    }
    readout.textContent = `${searchedCells} ${searchedCells === 1 ? "cell" : "cells"} of ${Math.round(w)} × ${Math.round(h)} m: ${candidates} candidates, ${counts.match} true matches, ${counts.false} false positives. ${verdict}`;
    svg.setAttribute(
      "aria-label",
      `Map 3 km wide with geohash cell edges, the searched cells shaded, and a ${radius} m circle.`,
    );
    list.innerHTML = (
      [
        ["match", "true match"],
        ["false", "false positive"],
        ["missed", "missed match"],
        ["other", "never read"],
      ] as const
    )
      .map(
        ([kind, name]) =>
          `<li><svg viewBox="-6 -6 12 12" aria-hidden="true">${MARKS[kind](0, 0)}</svg>${name}: ${counts[kind]}</li>`,
      )
      .join("");
  }
}

customElements.define("gr-geohash-search", GeohashSearch);
