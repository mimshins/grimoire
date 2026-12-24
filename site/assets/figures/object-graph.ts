/**
 * <gr-object-graph> — a small heap as a graph. Drop references and watch two
 * collectors: mark and sweep, one object per step, and reference counting,
 * which frees at once and misses the cycle. Every state is written as text in
 * the object's box; outlines only reinforce it.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Id = "A" | "B" | "C" | "D" | "E";
type Name = Id | "stack" | "global";
type Edge = { from: Name; to: Id };

const IDS: Id[] = ["A", "B", "C", "D", "E"];
const AT: Record<Name, [number, number]> = {
  stack: [32, 36],
  global: [32, 164],
  A: [120, 36],
  B: [216, 100],
  C: [120, 164],
  D: [216, 164],
  E: [312, 164],
};
const EDGES: Edge[] = [
  { from: "stack", to: "A" },
  { from: "A", to: "B" },
  { from: "global", to: "C" },
  { from: "C", to: "B" },
  { from: "C", to: "D" },
  { from: "D", to: "E" },
  { from: "E", to: "D" },
];
const key = (edge: Edge) => `${edge.from}>${edge.to}`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  svg { display: block; width: 100%; max-width: 34rem; height: auto; margin-inline: auto; overflow: visible; }
  .edge { stroke: var(--text-2); stroke-width: 1.25; fill: none; }
  .head { fill: var(--text-2); }
  .box { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1.25; }
  .box.root { stroke: var(--text-2); }
  .box.live { stroke: var(--accent); stroke-width: 3; }
  .box.freed { stroke-dasharray: 3 3; }
  text { fill: var(--text); font: 11px var(--font-mono); text-anchor: middle; dominant-baseline: central; }
  text.gone { fill: var(--muted); }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media (min-width: 34rem) { .readout { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-cut="stack>A">drop stack → A</button>
    <button type="button" data-cut="global>C">drop global → C</button>
    <button type="button" data-cut="C>D">drop C → D</button>
    <button type="button" data-action="step">collector step</button>
    <button type="button" data-action="reset">reset</button>
    <label>collector <select>
      <option value="trace">mark and sweep</option>
      <option value="count">reference counting</option>
    </select></label>
  </div>
  <svg viewBox="0 0 360 200" role="img"></svg>
  <p class="readout" role="status"></p>`;

class ObjectGraph extends HTMLElement {
  declare svg: SVGSVGElement;
  declare readout: HTMLElement;
  declare counting: boolean;
  declare cut: Set<string>;
  declare freed: Set<Id>;
  declare marked: Set<Id>;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.svg = root.querySelector("svg")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.counting = false;
    this.reset();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { cut, action } = button.dataset;
      if (cut) this.drop(cut);
      else if (action === "step") this.step();
      else this.reset();
      this.render();
    });
    root.querySelector("select")!.addEventListener("change", event => {
      this.counting = (event.target as HTMLSelectElement).value === "count";
      this.reset();
    });
  }

  reset() {
    this.cut = new Set();
    this.freed = new Set();
    this.marked = new Set();
    this.message = this.counting
      ? "Each object shows its reference count. Drop a reference and watch the counts."
      : "Drop a reference, then press collector step to mark one object at a time.";
    this.render();
  }

  edges() {
    return EDGES.filter(
      edge => !this.cut.has(key(edge)) && !this.freed.has(edge.from as Id),
    );
  }

  refs(id: Id) {
    return this.edges().filter(edge => edge.to === id).length;
  }

  /** Objects a root can reach, in the order a walk from the roots finds them. */
  reachable() {
    const seen = new Set<Name>(["stack", "global"]);
    // A set iterates over members added during the loop, so this is a full walk.
    for (const name of seen) {
      for (const edge of this.edges())
        if (edge.from === name) seen.add(edge.to);
    }
    return [...seen].filter((name): name is Id => IDS.includes(name as Id));
  }

  drop(cut: string) {
    this.cut.add(cut);
    const name = cut.replace(">", " → ");
    if (!this.counting) {
      this.marked = new Set();
      this.message = `Dropped ${name}. Nothing is freed until the collector traces from the roots. Any earlier marks are cleared.`;
      return;
    }
    const gone: Id[] = [];
    let next: Id | undefined;
    while (
      (next = IDS.find(id => !this.freed.has(id) && this.refs(id) === 0))
    ) {
      this.freed.add(next);
      gone.push(next);
    }
    const reachable = this.reachable();
    const leaked = IDS.filter(
      id => !this.freed.has(id) && !reachable.includes(id),
    );
    this.message =
      `Dropped ${name}. ` +
      (gone.length
        ? `Counts hit 0, so ${gone.join(", ")} freed at once.`
        : "No count hit 0, so nothing was freed.") +
      (leaked.length
        ? ` Leak: ${leaked.join(" and ")} hold each other's count above 0, and no root reaches them.`
        : "");
  }

  step() {
    const reachable = this.reachable();
    const next = reachable.find(id => !this.marked.has(id));
    if (next) {
      this.marked.add(next);
      this.message = `Mark: a root reaches ${next}, so ${next} is live. ${this.marked.size} marked so far.`;
      return;
    }
    const swept = IDS.filter(id => !this.freed.has(id) && !this.marked.has(id));
    for (const id of swept) this.freed.add(id);
    this.message = swept.length
      ? `Sweep: ${swept.join(", ")} had no mark, so their memory is free. Cycles make no difference. The marks are now cleared.`
      : "Sweep: every remaining object was marked, so nothing was freed. The marks are now cleared.";
    this.marked = new Set();
  }

  render() {
    const edges = this.edges();
    const lines = edges
      .map(({ from, to }) => {
        const [x1, y1] = AT[from];
        const [x2, y2] = AT[to];
        const length = Math.hypot(x2 - x1, y2 - y1);
        const ux = (x2 - x1) / length;
        const uy = (y2 - y1) / length;
        // Distance from a box's center to its border along this direction.
        const edge = Math.min(28 / Math.abs(ux), 18 / Math.abs(uy));
        // The two edges of the cycle run side by side.
        const shift = from === "D" || from === "E" ? 7 : 0;
        const ax = x1 + ux * edge - uy * shift;
        const ay = y1 + uy * edge + ux * shift;
        const bx = x2 - ux * edge - uy * shift;
        const by = y2 - uy * edge + ux * shift;
        const head = [
          [bx, by],
          [bx - ux * 7 - uy * 4, by - uy * 7 + ux * 4],
          [bx - ux * 7 + uy * 4, by - uy * 7 - ux * 4],
        ]
          .map(point => point.map(n => n.toFixed(1)).join(","))
          .join(" ");
        return `<line class="edge" x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}"/><polygon class="head" points="${head}"/>`;
      })
      .join("");
    const box = (name: Name, state: string, label: string, gone = false) => {
      const [x, y] = AT[name];
      const cls = gone ? ' class="gone"' : "";
      return `<rect class="box ${state}" x="${x - 28}" y="${y - 18}" width="56" height="36"/><text${cls} x="${x}" y="${y - 7}">${name}</text><text${cls} x="${x}" y="${y + 8}">${label}</text>`;
    };
    const objects = IDS.map(id => {
      if (this.freed.has(id)) return box(id, "freed", "freed", true);
      if (this.counting) return box(id, "", `count ${this.refs(id)}`);
      return this.marked.has(id)
        ? box(id, "live", "marked")
        : box(id, "", "no mark");
    }).join("");
    const live = IDS.filter(id => !this.freed.has(id));
    this.svg.setAttribute(
      "aria-label",
      `Object graph. In memory: ${live.join(", ") || "none"}. References: ${edges.map(e => `${e.from} to ${e.to}`).join(", ") || "none"}.`,
    );
    this.svg.innerHTML = `${lines}${box("stack", "root", "root")}${box("global", "root", "root")}${objects}`;
    this.readout.textContent = this.message;

    const buttons = this.shadowRoot!.querySelectorAll("button");
    for (const button of buttons) {
      const { cut, action } = button.dataset;
      const off = cut
        ? this.cut.has(cut) || !edges.some(edge => key(edge) === cut)
        : action === "step" &&
          (this.counting || this.freed.size === IDS.length);
      button.setAttribute("aria-disabled", String(off));
    }
  }
}

customElements.define("gr-object-graph", ObjectGraph);
