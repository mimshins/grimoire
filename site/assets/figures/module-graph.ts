/**
 * <gr-module-graph> — an interactive module dependency graph. Pick the module
 * that changes and switch forbidden dependencies on; the figure marks every
 * module that may be affected and every dependency cycle. State is written in
 * each node and carried by outline and line style; color only reinforces it.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
type NodeId =
  | "notifications"
  | "checkout"
  | "orders"
  | "catalog"
  | "billing"
  | "inventory";
type Point = [number, number];
/** `from` depends on `to`; `bend` is the control point of a curve. */
type Edge = [from: NodeId, to: NodeId, bend?: Point];

const NODES: Record<NodeId, Point> = {
  notifications: [62, 22],
  checkout: [262, 22],
  orders: [150, 108],
  catalog: [336, 108],
  billing: [62, 204],
  inventory: [262, 204],
};
const ALLOWED: Edge[] = [
  ["notifications", "orders"],
  ["checkout", "orders"],
  ["checkout", "catalog"],
  ["orders", "billing"],
  ["orders", "inventory"],
  ["inventory", "catalog"],
];
// A third entry is the control point of a curved line.
const FORBIDDEN: Edge[] = [
  ["billing", "orders"],
  ["catalog", "orders"],
  ["inventory", "notifications", [6, 150]],
];
const HALF_W = 54;
const HALF_H = 17;

const name = (id: string) => id[0].toUpperCase() + id.slice(1);
const list = (ids: string[]) => ids.map(name).join(", ");

/** Every module reachable from `start` by following dependencies backwards. */
function dependentsOf(start: NodeId, edges: Edge[]) {
  const seen = new Set<NodeId>();
  const queue = [start];
  for (const target of queue) {
    for (const [from, to] of edges) {
      if (to !== target || seen.has(from)) continue;
      seen.add(from);
      queue.push(from);
    }
  }
  return seen;
}

/** The point where the line from a node's center toward `to` leaves its box. */
function edgeOfBox([x, y]: Point, [tx, ty]: Point, gap: number) {
  const dx = tx - x;
  const dy = ty - y;
  const k = Math.min(
    (HALF_W + gap) / Math.abs(dx || 1e-9),
    (HALF_H + gap) / Math.abs(dy || 1e-9),
  );
  return [x + dx * k, y + dy * k].map(v => Number(v.toFixed(1)));
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  fieldset { display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; border: 0; margin: 0; padding: 0; min-width: 0; }
  legend { float: left; padding: 0; margin-right: 1rem; color: var(--muted); }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; margin-inline: auto; overflow: visible; }
  .edge { fill: none; stroke: var(--border-strong); stroke-width: 1.5; }
  .edge--forbidden { stroke: var(--text); stroke-dasharray: 5 4; }
  .edge--cycle { stroke: var(--series-2); stroke-width: 3.5; }
  .head { fill: var(--border-strong); }
  .head--forbidden { fill: var(--text); }
  .head--cycle { fill: var(--series-2); }
  .box { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; }
  .hit .box { stroke: var(--accent); stroke-width: 3; }
  .changed .box { fill: var(--text); stroke: var(--text); }
  text { font: 600 12px var(--font-mono); text-anchor: middle; dominant-baseline: central; fill: var(--text); }
  .state { font-weight: 400; font-size: 10px; fill: var(--text-2); }
  .changed text { fill: var(--surface); }
  .readout { margin: 1rem 0 0; min-height: 7.5em; color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 12em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>changed module <select></select></label>
    <fieldset>
      <legend>add forbidden:</legend>
      ${FORBIDDEN.map(([from, to], i) => `<label><input type="checkbox" value="${i}"> ${name(from)} → ${name(to)}</label>`).join("")}
    </fieldset>
  </div>
  <svg viewBox="0 0 400 226" role="img"></svg>
  <p class="readout" role="status"></p>`;

class ModuleGraph extends HTMLElement {
  declare select: HTMLSelectElement;
  /** The checkboxes that add the forbidden dependencies. */
  declare boxes: HTMLInputElement[];
  declare svg: SVGSVGElement;
  declare readout: HTMLElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.select = root.querySelector("select")!;
    this.boxes = [...root.querySelectorAll("input")];
    this.svg = root.querySelector("svg")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.select.innerHTML = Object.keys(NODES)
      .map(id => `<option value="${id}">${name(id)}</option>`)
      .join("");
    this.select.value = "billing";
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const added = FORBIDDEN.filter((_, i) => this.boxes[i].checked);
    const edges = [...ALLOWED, ...added];
    const changed = this.select.value as NodeId;
    const hit = dependentsOf(changed, edges);
    hit.delete(changed);
    const reaches = (from: NodeId, to: NodeId) =>
      dependentsOf(to, edges).has(from);
    const cyclic = (Object.keys(NODES) as NodeId[]).filter(id =>
      reaches(id, id),
    );

    const lines = edges
      .map(([from, to, bend]) => {
        const forbidden = added.some(e => e[0] === from && e[1] === to);
        const inCycle = reaches(to, from);
        // Two opposite dependencies are drawn side by side.
        const twoWay = edges.some(e => e[0] === to && e[1] === from);
        let a = NODES[from];
        let b = NODES[to];
        if (twoWay) {
          const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const nx = ((a[1] - b[1]) / length) * 7;
          const ny = ((b[0] - a[0]) / length) * 7;
          a = [a[0] + nx, a[1] + ny];
          b = [b[0] + nx, b[1] + ny];
        }
        const start = edgeOfBox(a, bend ?? b, 0);
        const end = edgeOfBox(b, bend ?? a, 2);
        const via = bend ?? start;
        const angle = Math.atan2(end[1] - via[1], end[0] - via[0]);
        const wing = (turn: number) =>
          [
            end[0] - 8 * Math.cos(angle + turn),
            end[1] - 8 * Math.sin(angle + turn),
          ]
            .map(v => v.toFixed(1))
            .join(" ");
        const kind = inCycle ? "cycle" : forbidden ? "forbidden" : "";
        const classes = [
          "edge",
          forbidden && "edge--forbidden",
          inCycle && "edge--cycle",
        ]
          .filter(Boolean)
          .join(" ");
        const path = bend ? `Q${bend} ${end}` : `L${end}`;
        return `<path class="${classes}" d="M${start}${path}"/><path class="head${kind ? ` head--${kind}` : ""}" d="M${end}L${wing(0.45)}L${wing(-0.45)}Z"/>`;
      })
      .join("");

    const nodes = (Object.entries(NODES) as [NodeId, Point][])
      .map(([id, [x, y]]) => {
        const kind = id === changed ? "changed" : hit.has(id) ? "hit" : "";
        const state = [
          id === changed ? "changed" : hit.has(id) ? "may break" : "safe",
          cyclic.includes(id) && "cycle",
        ]
          .filter(Boolean)
          .join(" · ");
        return `<g class="${kind}"><rect class="box" x="${x - HALF_W}" y="${y - HALF_H}" width="${HALF_W * 2}" height="${HALF_H * 2}"/><text x="${x}" y="${y - 6}">${name(id)}</text><text class="state" x="${x}" y="${y + 8}">${state}</text></g>`;
      })
      .join("");

    const impact = hit.size
      ? `${hit.size} of 5 other modules may break: ${list([...hit])}.`
      : "No other module depends on it, so nothing else may break.";
    const cycles = cyclic.length
      ? `In a cycle: ${list(cyclic)}.`
      : "No cycles.";
    this.readout.textContent = `Change ${name(changed)}. ${impact} ${cycles}`;
    this.svg.setAttribute(
      "aria-label",
      `Six modules and ${edges.length} dependencies: ${edges.map(([f, t]) => `${name(f)} uses ${name(t)}`).join(", ")}.`,
    );
    this.svg.innerHTML = lines + nodes;
  }
}

customElements.define("gr-module-graph", ModuleGraph);
