/**
 * <gr-hash-ring> — an interactive consistent-hashing ring. Add or remove a node
 * and see which keys change owner. Position on the ring is the primary encoding
 * (a key belongs to the next node clockwise); color only reinforces it, and the
 * readout states every count in text.
 *
 * Attributes: `nodes` (initial node count, 2–5), `keys` (number of keys).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
const LABELS = ["A", "B", "C", "D", "E"];
const MAX_KEYS = 200;
const RING = 88;
const KEY_RING = 70;

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

const angleOf = (text: string) => (hash(text) / 2 ** 32) * 360;
const point = (angle: number, radius: number) => {
  const rad = (angle * Math.PI) / 180;
  return [radius * Math.sin(rad), -radius * Math.cos(rad)].map(value =>
    Number(value.toFixed(2)),
  );
};
const color = (node: string) => `var(--series-${LABELS.indexOf(node) + 1})`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .stage { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: 1.5rem; align-items: center; }
  svg { display: block; width: 100%; height: auto; overflow: visible; shape-rendering: crispEdges; }
  .track, .arc { shape-rendering: geometricPrecision; }
  .track { fill: none; stroke: var(--chart-grid); stroke-width: 1; }
  .arc { fill: none; stroke-width: 4; }
  .key { stroke: var(--surface); stroke-width: 1; }
  .key--moved { stroke: var(--text); stroke-width: 2; }
  .node { stroke: var(--surface); stroke-width: 2; }
  .node-label { fill: var(--text); font: 600 10px var(--font-mono); text-anchor: middle; dominant-baseline: central; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; font-variant-numeric: tabular-nums; }
  li { display: flex; gap: 0.5rem; align-items: center; }
  .swatch { flex: none; width: 8px; height: 8px; background: var(--c); }
  li.off { color: var(--muted); }
  li.off .swatch { background: none; box-shadow: inset 0 0 0 1px var(--border-strong); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } svg { max-width: 15rem; margin-inline: auto; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="add">+ add node</button>
    <button type="button" data-action="remove">− remove node</button>
    <label><input type="checkbox"> virtual nodes ×8</label>
  </div>
  <div class="stage">
    <svg viewBox="-112 -112 224 224" role="img"></svg>
    <div>
      <p class="readout" role="status"></p>
      <ul aria-label="Keys per node"></ul>
    </div>
  </div>`;

class HashRing extends HTMLElement {
  declare parts: {
    add: HTMLButtonElement;
    remove: HTMLButtonElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    loads: HTMLUListElement;
  };
  /** Labels of the nodes on the ring. */
  declare nodes: string[];
  /** Angle of each key, in degrees. */
  declare keys: number[];
  declare virtual: boolean;
  declare message: string;
  /** The node that owns each key, by the key's index. */
  declare owners: string[];
  /** Indexes of the keys the last change moved. */
  declare moved: Set<number>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      add: root.querySelector<HTMLButtonElement>('[data-action="add"]')!,
      remove: root.querySelector<HTMLButtonElement>('[data-action="remove"]')!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      loads: root.querySelector("ul")!,
    };

    const initial = Math.round(Number(this.getAttribute("nodes"))) || 3;
    const asked = Number(this.getAttribute("keys") ?? 24);
    const count = Number.isNaN(asked) ? 24 : Math.min(MAX_KEYS, asked);
    this.nodes = LABELS.slice(0, Math.max(2, Math.min(LABELS.length, initial)));
    this.keys = Array.from({ length: count }, (_, i) => angleOf(`key-${i}`));
    this.virtual = false;
    this.message = "Add or remove a node to see which keys change owner.";
    this.owners = this.assign();
    this.moved = new Set();
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.change(button.dataset.action === "add" ? 1 : -1);
    });
    root.addEventListener("change", event => {
      this.virtual = (event.target as HTMLInputElement).checked;
      this.message = this.virtual
        ? "Each node now holds 8 positions on the ring, so the arcs even out."
        : "Each node holds one position again.";
      this.owners = this.assign();
      this.moved = new Set();
      this.render();
    });
  }

  positions() {
    const copies = this.virtual ? 8 : 1;
    return this.nodes
      .flatMap(node =>
        Array.from({ length: copies }, (_, i) => ({
          node,
          angle: angleOf(`${node}#${i}`),
        })),
      )
      .toSorted((a, b) => a.angle - b.angle);
  }

  assign() {
    const ring = this.positions();
    return this.keys.map(
      key => (ring.find(position => position.angle >= key) ?? ring[0]).node,
    );
  }

  change(delta: number) {
    const before = this.owners;
    const label =
      delta > 0
        ? LABELS.find(name => !this.nodes.includes(name))!
        : this.nodes.at(-1)!;
    this.nodes = delta > 0 ? [...this.nodes, label] : this.nodes.slice(0, -1);
    this.owners = this.assign();
    this.moved = new Set(
      this.owners.flatMap((owner, i) => (owner === before[i] ? [] : [i])),
    );
    const share = Math.round((this.moved.size / this.keys.length) * 100);
    this.message = `Node ${label} ${delta > 0 ? "joined" : "left"}: ${this.moved.size} of ${this.keys.length} keys changed owner (${share}%). The rest did not move.`;
    this.render();
  }

  render() {
    const ring = this.positions();
    const arcs = ring
      .map((position, i) => {
        const start = ring.at(i - 1)!.angle;
        const span = (position.angle - start + 360) % 360 || 360;
        if (span <= 2) return "";
        const [x1, y1] = point(start + 1, RING);
        const [x2, y2] = point(position.angle - 1, RING);
        return `<path class="arc" style="stroke: ${color(position.node)}" d="M${x1} ${y1}A${RING} ${RING} 0 ${span > 180 ? 1 : 0} 1 ${x2} ${y2}"/>`;
      })
      .join("");
    const keys = this.keys
      .map((key, i) => {
        const [x, y] = point(key, KEY_RING);
        const moved = this.moved.has(i) ? " key--moved" : "";
        return `<rect class="key${moved}" x="${x - 4}" y="${y - 4}" width="8" height="8" style="fill: ${color(this.owners[i])}"/>`;
      })
      .join("");
    const nodes = ring
      .map((position, i) => {
        const [x, y] = point(position.angle, RING);
        const first =
          ring.findIndex(other => other.node === position.node) === i;
        const labeled = first || !this.virtual;
        const size = labeled ? 12 : 6;
        const [lx, ly] = point(position.angle, RING + 13);
        const label = labeled
          ? `<text class="node-label" x="${lx}" y="${ly}">${position.node}</text>`
          : "";
        return `<rect class="node" x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}" style="fill: ${color(position.node)}"/>${label}`;
      })
      .join("");

    const { add, remove, svg, readout, loads } = this.parts;
    svg.setAttribute(
      "aria-label",
      `Hash ring with ${this.nodes.length} nodes and ${this.keys.length} keys.`,
    );
    svg.innerHTML = `<circle class="track" r="${KEY_RING}"/>${arcs}${keys}${nodes}`;
    readout.textContent = this.message;
    loads.innerHTML = LABELS.map(node => {
      const active = this.nodes.includes(node);
      const held = this.owners.filter(owner => owner === node).length;
      const text = active ? `${held} keys` : "not in the ring";
      return `<li class="${active ? "" : "off"}"><span class="swatch" style="--c: ${color(node)}"></span>Node ${node}: ${text}</li>`;
    }).join("");
    add.setAttribute(
      "aria-disabled",
      String(this.nodes.length >= LABELS.length),
    );
    remove.setAttribute("aria-disabled", String(this.nodes.length <= 2));
  }
}

customElements.define("gr-hash-ring", HashRing);
