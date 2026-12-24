/**
 * <gr-dependency-flip> — five modules and the arrows between them. The reader
 * picks what changes and inverts one dependency; every module that depends on
 * the changed one, directly or through others, is marked for a rebuild.
 *
 * Authoring contract for interactive figures: docs/figures.md. Boxes never
 * move and every text has a fixed slot, so the figure never shifts.
 */
type BoxId = "main" | "web" | "orders" | "sql" | "driver";
/** [from, to] */
type Edge = [BoxId, BoxId];
type Box = { x: number; y: number; w: number; name: string };

const BOXES = {
  main: { x: 100, y: 6, w: 120, name: "Main" },
  web: { x: 4, y: 100, w: 120, name: "Web" },
  orders: { x: 172, y: 100, w: 124, name: "Orders" },
  sql: { x: 172, y: 206, w: 124, name: "SqlOrders" },
  driver: { x: 172, y: 312, w: 124, name: "DB driver" },
};

const CHANGES = {
  driver: "The DB driver",
  orders: "An order rule",
  web: "The request format",
};

// [from, to] reads "from depends on to".
const BASE: Edge[] = [
  ["main", "web"],
  ["main", "orders"],
  ["main", "sql"],
  ["web", "orders"],
  ["sql", "driver"],
];

const PATHS: Record<string, string> = {
  "main>web": "M130 62 L76 100",
  "main>orders": "M190 62 L226 100",
  "main>sql": "M220 34 H312 V234 H296",
  "web>orders": "M124 128 H172",
  "sql>driver": "M234 262 V312",
  "orders>sql": "M234 156 V206",
  "sql>orders": "M234 206 V156",
};

/** The changed module plus everything that reaches it along the arrows. */
function affected(edges: Edge[], changed: BoxId) {
  const seen = new Set([changed]);
  for (const id of seen) {
    for (const [from, to] of edges) if (to === id) seen.add(from);
  }
  return seen;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  svg { display: block; width: 100%; max-width: 26rem; height: auto; margin-inline: auto; shape-rendering: crispEdges; }
  path { fill: none; stroke: var(--text-2); stroke-width: 1.5; shape-rendering: geometricPrecision; }
  .head { fill: var(--text-2); stroke: none; }
  rect { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; }
  .hit rect { fill: var(--surface-2); stroke: var(--accent); stroke-width: 3; }
  .changed rect { stroke: var(--series-2); stroke-dasharray: 6 3; }
  text { fill: var(--text); font: 11px var(--font-mono); text-anchor: middle; }
  .name { font-weight: 600; }
  .note, .state { fill: var(--text-2); font-size: 10px; }
  .hit .state { fill: var(--text); font-weight: 600; }
  .readout { margin: 0.9rem 0 0; min-height: 6em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const box = ([id, { x, y, w, name }]: [string, Box]) => `
  <g data-box="${id}">
    <rect x="${x}" y="${y}" width="${w}" height="56" />
    <text class="name" x="${x + w / 2}" y="${y + 17}">${name}</text>
    <text class="note" x="${x + w / 2}" y="${y + 32}"></text>
    <text class="state" x="${x + w / 2}" y="${y + 48}"></text>
  </g>`;

const TEMPLATE = `
  <div class="controls">
    <button type="button" aria-pressed="false">Invert the dependency</button>
    <label>What changes
      <select>${Object.entries(CHANGES)
        .map(([value, text]) => `<option value="${value}">${text}</option>`)
        .join("")}</select>
    </label>
  </div>
  <svg viewBox="0 0 320 374" aria-hidden="true">
    <defs>
      <marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
        <path class="head" d="M0 0 L8 4 L0 8 Z" />
      </marker>
    </defs>
    <g class="edges"></g>
    ${Object.entries(BOXES).map(box).join("")}
  </svg>
  <p class="readout" role="status"></p>`;

class DependencyFlip extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const button = root.querySelector("button")!;
    const select = root.querySelector("select")!;
    button.addEventListener("click", () => {
      const inverted = button.getAttribute("aria-pressed") !== "true";
      button.setAttribute("aria-pressed", String(inverted));
      this.draw();
    });
    select.addEventListener("change", () => this.draw());
    this.draw();
  }

  draw() {
    const root = this.shadowRoot!;
    const inverted =
      root.querySelector("button")!.getAttribute("aria-pressed") === "true";
    const changed = root.querySelector("select")!.value as keyof typeof CHANGES;
    const edges: Edge[] = [
      ...BASE,
      inverted ? ["sql", "orders"] : ["orders", "sql"],
    ];
    const hit = affected(edges, changed);

    root.querySelector(".edges")!.innerHTML = edges
      .map(
        ([from, to]) =>
          `<path d="${PATHS[`${from}>${to}`]}" marker-end="url(#tip)" />`,
      )
      .join("");

    const notes = {
      main: "wires it up",
      web: "HTTP handler",
      orders: inverted ? "owns OrderStore" : "calls SqlOrders",
      sql: inverted ? "is an OrderStore" : "SQL queries",
      driver: "third party",
    };
    for (const group of root.querySelectorAll<SVGGElement>("[data-box]")) {
      const id = group.dataset.box as BoxId;
      group.classList.toggle("hit", hit.has(id));
      group.classList.toggle("changed", id === changed);
      group.querySelector(".note")!.textContent = notes[id];
      group.querySelector(".state")!.textContent =
        id === changed ? "CHANGED" : hit.has(id) ? "REBUILD" : "untouched";
    }

    const others = [...hit]
      .filter(id => id !== changed)
      .map(id => BOXES[id].name);
    const orders =
      changed === "driver"
        ? hit.has("orders")
          ? " The business rules are dragged along."
          : " The business rules are untouched."
        : "";
    root.querySelector(".readout")!.textContent =
      `${inverted ? "Inverted" : "Layered"}. ${CHANGES[changed]} changes, ` +
      `and ${others.length} other ${others.length === 1 ? "module" : "modules"} ` +
      `must rebuild: ${others.join(", ")}.${orders}`;
  }
}

customElements.define("gr-dependency-flip", DependencyFlip);
