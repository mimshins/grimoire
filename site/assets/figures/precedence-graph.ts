/**
 * <gr-precedence-graph> — a schedule of reads and writes beside the precedence
 * graph it produces. The reader picks a schedule, swaps two neighboring steps,
 * and sees which conflict edges exist and whether they form a cycle. A step
 * sits in its transaction's column, every edge is listed with the operations
 * behind it, and the verdict is a sentence; color only reinforces the cycle.
 *
 * Attribute: `schedule` (serial, interleaved, lost-update, or write-skew).
 * Authoring contract: docs/figures.md. Every schedule has six steps and at
 * most four edges, so every part has a reserved size and nothing shifts.
 */
type Preset = "serial" | "interleaved" | "lost-update" | "write-skew";
type Op = { kind: string; tx: number; item: string };
type Edge = {
  text: string;
  /** The two operations that put the edge there. */
  cause: string;
  ends: [number, number];
  /** Whether the edge is part of the cycle shown. */
  hot: boolean;
};

const PRESETS: Record<Preset, string> = {
  serial: "r1x w1x w1y r2x r2y w2y|T1 finishes before T2 starts.",
  interleaved:
    "r1x r2y w1x r3x w2y w3y|three transactions take turns, yet no two edges disagree.",
  "lost-update":
    "r1x r2x w1x w2x r3y w3y|T1 and T2 both read x before either writes it; T3 touches only y.",
  "write-skew":
    "r1x r1y r2x r2y w1x w2y|each transaction reads both items, then writes a different one.",
};
const STEPS = 6;
const EDGE_ROWS = 4;
const NODES: Record<number, [number, number]> = {
  1: [40, 26],
  2: [160, 26],
  3: [100, 96],
};

const parse = (text: string) =>
  text.split(" ").map(op => ({ kind: op[0], tx: Number(op[1]), item: op[2] }));
const show = (op: Op) => `${op.kind}${op.tx}(${op.item})`;
const conflict = (a: Op, b: Op) =>
  a.tx !== b.tx && a.item === b.item && (a.kind === "w" || b.kind === "w");
const chain = (list: number[], joint: string) =>
  list.map(tx => `T${tx}`).join(joint);

function analyse(ops: Op[]) {
  const found = new Map<string, { a: Op; b: Op }>();
  ops.forEach((a, i) => {
    for (const b of ops.slice(i + 1)) {
      const key = `${a.tx}${b.tx}`;
      if (conflict(a, b) && !found.has(key)) found.set(key, { a, b });
    }
  });
  const order: number[] = [];
  let left = [...new Set(ops.map(op => op.tx))].toSorted();
  const blocked = (tx: number) =>
    left.find(other => found.has(`${other}${tx}`));
  for (let free: number | undefined; (free = left.find(tx => !blocked(tx)));) {
    order.push(free);
    left = left.filter(tx => tx !== free);
  }
  const path: number[] = [];
  let tx: number | undefined = left[0];
  while (tx && !path.includes(tx)) {
    path.unshift(tx);
    tx = blocked(tx);
  }
  let cycle = path.slice(0, path.indexOf(tx!) + 1);
  const first = cycle.indexOf(Math.min(...cycle));
  cycle = [...cycle.slice(first), ...cycle.slice(0, first)];
  const edges = [...found.values()].map(({ a, b }): Edge => ({
    text: `T${a.tx} → T${b.tx}`,
    cause: `${show(a)} before ${show(b)}`,
    ends: [a.tx, b.tx],
    hot: cycle.some(
      (t, i) => t === a.tx && cycle.at(i + 1 - cycle.length) === b.tx,
    ),
  }));
  return { edges, order, cycle };
}

function arrow({ ends: [from, to], hot }: Edge) {
  const [ax, ay] = NODES[from];
  const [bx, by] = NODES[to];
  const length = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / length;
  const uy = (by - ay) / length;
  const at = (x: number, y: number, along: number, side: number) =>
    `${(x + ux * along - uy * side).toFixed(1)} ${(y + uy * along + ux * side).toFixed(1)}`;
  return `<path class="edge${hot ? " edge--cycle" : ""}" d="M${at(ax, ay, 28, 6)}L${at(bx, by, -36, 6)}M${at(bx, by, -28, 6)}L${at(bx, by, -37, 10.5)}L${at(bx, by, -37, 1.5)}Z"/>`;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  select { padding-inline: 0.4rem; max-width: 100%; }
  button:hover:not([aria-disabled="true"]), select:hover { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  input { width: 6rem; accent-color: var(--accent); }
  output { color: var(--text); font-variant-numeric: tabular-nums; white-space: pre; }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1rem 1.5rem; align-items: start; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { height: 2em; padding: 0.2rem 0.4rem; border: 1px solid var(--border); text-align: left; font-weight: 400; color: var(--text); white-space: pre; }
  thead th, .cap { color: var(--muted); font-size: 0.6875rem; letter-spacing: 0.04em; text-transform: uppercase; }
  th.off { text-decoration: line-through; }
  tbody th { width: 2.6rem; color: var(--muted); }
  tr.pick th { color: var(--text); font-weight: 600; }
  tr.pick td { background: var(--well); }
  svg { display: block; width: 100%; max-width: 15rem; height: auto; margin-inline: auto; }
  .node { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1.5; }
  .node-label { fill: var(--text); font: 600 11px var(--font-mono); text-anchor: middle; dominant-baseline: central; }
  .edge { fill: var(--text-2); stroke: var(--text-2); stroke-width: 1.5; }
  .edge--cycle { fill: var(--critical); stroke: var(--critical); stroke-width: 3; }
  .cap { margin: 0.75rem 0 0.25rem; }
  ul { list-style: none; margin: 0; padding: 0; color: var(--text); }
  li { min-height: 1.5em; }
  .mark { display: inline-block; width: 8px; height: 8px; margin-right: 0.5rem; background: var(--c, transparent); box-shadow: inset 0 0 0 1px var(--border-strong); }
  .text { grid-column: 1 / -1; }
  .text p { margin: 0; color: var(--text); }
  .verdict { min-height: 3em; }
  .kind { font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; }
  .readout { min-height: 3em; margin-top: 0.6rem; padding-top: 0.6rem; border-top: 1px solid var(--border); }
  @container (max-width: 37rem) { .stage { grid-template-columns: minmax(0, 1fr); } .verdict { min-height: 4.5em; } .readout { min-height: 7.5em; } }
  @container (max-width: 19rem) { li { min-height: 3em; } .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>schedule <select><option value="serial">serial</option><option value="interleaved">interleaved</option><option value="lost-update">lost update</option><option value="write-skew">write skew</option></select></label>
    <label>pair <input type="range" min="1" max="${STEPS - 1}" step="1"> <output></output></label>
    <button type="button" data-action="swap">swap pair</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <div class="stage">
    <table aria-label="Schedule: one step per row, one transaction per column">
      <thead><tr><th>step</th><th>T1</th><th>T2</th><th>T3</th></tr></thead>
      <tbody></tbody>
    </table>
    <div>
      <svg viewBox="0 0 200 116" role="img"></svg>
      <p class="cap">Conflict edges</p>
      <ul aria-label="Conflict edges"></ul>
    </div>
    <div class="text">
      <p class="verdict"><span class="mark"></span><span class="kind"></span> <span class="why"></span></p>
      <p class="readout" role="status"></p>
    </div>
  </div>`;

class PrecedenceGraph extends HTMLElement {
  declare find: <T extends Element = HTMLElement>(selector: string) => T;
  declare message: string;
  declare key: Preset;
  declare ops: Op[];
  /** Position, from 1, of the first step of the selected pair. */
  declare pair: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.find = <T extends Element = HTMLElement>(selector: string) =>
      root.querySelector<T>(selector)!;
    const wanted = this.getAttribute("schedule");
    this.load(
      Object.hasOwn(PRESETS, wanted!) ? (wanted as Preset) : "interleaved",
    );
    this.message = "Swap two neighboring steps and watch the edges.";
    this.render();

    root.addEventListener("change", event => {
      if ((event.target as Element).localName !== "select") return;
      this.load((event.target as HTMLSelectElement).value as Preset);
      this.render();
    });
    root.addEventListener("input", event => {
      if ((event.target as Element).localName !== "input") return;
      this.pair = Number((event.target as HTMLInputElement).value);
      const [a, b] = this.picked();
      let effect = "They do not conflict: swapping them changes no edge.";
      if (conflict(a, b)) effect = "They conflict: a swap reverses their edge.";
      if (a.tx === b.tx)
        effect = `Both are T${a.tx}'s, so their order is fixed.`;
      this.message = `Steps ${this.pair} and ${this.pair + 1} selected: ${show(a)} and ${show(b)}. ${effect}`;
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "swap") this.swap();
      else this.load(this.key, "Back to the starting schedule.");
      this.render();
    });
  }

  picked() {
    return this.ops.slice(this.pair - 1, this.pair + 1);
  }

  load(key: Preset, message?: string) {
    const [ops, note] = PRESETS[key].split("|");
    this.key = key;
    this.ops = parse(ops);
    this.pair = [3, 4, 2].find(at => this.ops[at - 1].tx !== this.ops[at].tx)!;
    this.message = message ?? `Schedule loaded: ${note}`;
  }

  swap() {
    const [a, b] = this.picked();
    const before = analyse(this.ops).cycle.length > 0;
    this.ops.splice(this.pair - 1, 2, b, a);
    const after = analyse(this.ops).cycle.length > 0;
    let effect = "They do not conflict, so the graph stays the same.";
    const turned = `They conflict, so their edge now runs T${b.tx} → T${a.tx}.`;
    if (conflict(a, b)) effect = turned;
    const now = after ? "no longer" : "now";
    if (before !== after) effect += ` The schedule is ${now} serializable.`;
    this.message = `Swapped steps ${this.pair} and ${this.pair + 1}: ${show(b)} now runs before ${show(a)}. ${effect}`;
  }

  render() {
    const { edges, order, cycle } = analyse(this.ops);
    const { find, pair } = this;
    const [a, b] = this.picked();
    const present = new Set(this.ops.map(op => op.tx));
    const same = String(a.tx === b.tx);
    find<HTMLSelectElement>("select").value = this.key;
    find<HTMLInputElement>("input").value = String(pair);
    find("output").textContent = `steps ${pair}–${pair + 1}`;
    find('[data-action="swap"]').setAttribute("aria-disabled", same);
    find("thead th:last-child").classList.toggle("off", !present.has(3));

    find("tbody").innerHTML = this.ops
      .map((op, i) => {
        const picked = i === pair - 1 || i === pair;
        const text = `${op.kind}(${op.item})`;
        const cells = [1, 2, 3].map(tx => (op.tx === tx ? text : ""));
        return `<tr class="${picked ? "pick" : ""}"><th>${picked ? "▸" : " "} ${i + 1}</th><td>${cells.join("</td><td>")}</td></tr>`;
      })
      .join("");

    const nodes = [...present].map(tx => {
      const [x, y] = NODES[tx];
      return `<rect class="node" x="${x - 18}" y="${y - 12}" width="36" height="24"/><text class="node-label" x="${x}" y="${y}">T${tx}</text>`;
    });
    const svg = find("svg");
    const names = edges.map(edge => edge.text).join(", ");
    svg.setAttribute("aria-label", `Precedence graph with edges ${names}.`);
    svg.innerHTML = edges.map(arrow).join("") + nodes.join("");

    find("ul").innerHTML = Array.from({ length: EDGE_ROWS }, (_, i) => {
      const edge = edges[i];
      if (!edge) return "<li></li>";
      return `<li><span class="mark" style="--c: ${edge.hot ? "var(--critical)" : "transparent"}"></span>${edge.text} · ${edge.cause}${edge.hot ? " · cycle" : ""}</li>`;
    }).join("");

    const bad = cycle.length > 0;
    const tone = bad ? "var(--critical)" : "var(--good)";
    find(".verdict .mark").style.setProperty("--c", tone);
    find(".kind").textContent = bad ? "Not serializable" : "Serializable";
    find(".why").textContent = bad
      ? `Cycle ${chain([...cycle, cycle[0]], " → ")}: no serial order can satisfy every edge.`
      : `Every edge points forward in the serial order ${chain(order, ", ")}, so the result is the same.`;
    find(".readout").textContent = this.message;
  }
}

customElements.define("gr-precedence-graph", PrecedenceGraph);
