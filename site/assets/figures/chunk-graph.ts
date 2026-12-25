/**
 * <gr-chunk-graph> — five modules and their imports. The reader switches three
 * imports between static, dynamic and unused, and the figure shows which chunks
 * form and what the first load downloads. A simplified model: sizes are toy
 * values, and modules needed by the same set of entry points share a chunk.
 *
 * Authoring contract: docs/figures.md.
 */
type Name = "main" | "home" | "settings" | "dates" | "chart";
type Mode = "static" | "dynamic" | "unused";

const MODULES: Record<Name, { kb: number; x: number; y: number }> = {
  main: { kb: 40, x: 160, y: 22 },
  home: { kb: 20, x: 72, y: 108 },
  settings: { kb: 30, x: 236, y: 108 },
  dates: { kb: 25, x: 72, y: 194 },
  chart: { kb: 120, x: 248, y: 194 },
};
const NAMES = Object.keys(MODULES) as Name[];
const TOTAL = NAMES.reduce((sum, name) => sum + MODULES[name].kb, 0);
const SWITCHED = [
  ["main", "home"],
  ["main", "settings"],
  ["settings", "chart"],
] as const;
const FIXED = [
  ["home", "dates"],
  ["settings", "dates"],
] as const;
const MODES: Mode[] = ["static", "dynamic", "unused"];
const LETTERS = ["A", "B", "C", "D", "E"];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: end; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; cursor: pointer; }
  label.check { display: inline-flex; gap: 0.4rem; align-items: center; min-height: 2rem; }
  input { accent-color: var(--accent); }
  select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.25rem; align-items: start; }
  svg { display: block; width: 100%; max-width: 22rem; height: auto; margin-inline: auto; }
  path { fill: none; stroke: var(--text-2); stroke-width: 1.5; }
  path.dynamic { stroke-dasharray: 7 4; }
  path.unused { stroke-dasharray: 1 5; }
  rect { fill: var(--surface-2); stroke: var(--border-strong); stroke-width: 1; }
  rect.first { stroke: var(--accent); stroke-width: 3; }
  rect.dropped { fill: none; stroke-dasharray: 3 3; }
  text { fill: var(--text); font: 500 11px var(--font-mono); text-anchor: middle; }
  text.edge { fill: var(--text-2); stroke: var(--surface); stroke-width: 5; paint-order: stroke; }
  .readout { margin: 0 0 0.75rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { min-height: 4.5em; padding-block: 0.3rem; border-top: 1px solid var(--border); }
  li b { color: var(--text); }
  li.none { color: var(--muted); }
  @media (max-width: 36rem) { .stage { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const select = (label: string) =>
  `<label>${label}<select>${MODES.map(mode => `<option>${mode}</option>`).join("")}</select></label>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${SWITCHED.map(([from, to]) => select(`${from} imports ${to}`)).join("")}
    <label class="check"><input type="checkbox"> chart has a side effect</label>
  </div>
  <div class="stage">
    <svg viewBox="0 0 320 220" role="img"></svg>
    <div>
      <p class="readout" role="status"></p>
      <ul aria-label="Chunks"></ul>
    </div>
  </div>`;

/**
 * Entry points are `main` and every module reached by a dynamic import. Returns,
 * for each module, the entry points that need it through static imports.
 */
function owners(edges: { from: Name; to: Name; mode: Mode }[]) {
  const needs = new Map<Name, Name[]>(NAMES.map(name => [name, []]));
  const entries: Name[] = ["main"];
  for (const entry of entries) {
    const queue: Name[] = [entry];
    for (const name of queue) {
      needs.get(name)!.push(entry);
      for (const { from, to, mode } of edges) {
        if (from !== name) continue;
        if (mode === "static" && !queue.includes(to)) queue.push(to);
        if (mode === "dynamic" && !entries.includes(to)) entries.push(to);
      }
    }
  }
  return needs;
}

class ChunkGraph extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const selects = [...root.querySelectorAll("select")];
    const effect = root.querySelector("input")!;
    selects[0].value = "static";
    selects[1].value = "static";
    selects[2].value = "static";
    root.addEventListener("change", () => this.render(selects, effect.checked));
    this.render(selects, effect.checked);
  }

  render(selects: HTMLSelectElement[], sideEffect: boolean) {
    const root = this.shadowRoot!;
    const drawn = [
      ...SWITCHED.map(([from, to], i) => ({
        from,
        to,
        mode: selects[i].value as Mode,
      })),
      ...FIXED.map(([from, to]) => ({ from, to, mode: "static" as Mode })),
    ];
    // An unused import of a module with a side effect still has to run it.
    const needs = owners(
      drawn.map(edge =>
        edge.mode === "unused" && edge.to === "chart" && sideEffect
          ? { ...edge, mode: "static" as Mode }
          : edge,
      ),
    );

    const chunks = new Map<string, Name[]>();
    for (const name of NAMES) {
      const by = needs.get(name)!;
      if (by.length === 0) continue;
      const key = by.includes("main") ? "main" : by.join(" or ");
      chunks.set(key, [...(chunks.get(key) ?? []), name]);
    }
    const list = [...chunks].map(([key, members], i) => ({
      key,
      members,
      letter: LETTERS[i],
      kb: members.reduce((sum, name) => sum + MODULES[name].kb, 0),
    }));

    const edges = drawn
      .map(({ from, to, mode }) => {
        const a = MODULES[from];
        const b = MODULES[to];
        const [x1, y1, x2, y2] = [a.x, a.y + 19, b.x, b.y - 19];
        return `<path class="${mode}" d="M${x1} ${y1}L${x2} ${y2}"/><text class="edge" x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 + 4}">${mode}</text>`;
      })
      .join("");
    const nodes = NAMES.map(name => {
      const { x, y, kb } = MODULES[name];
      const chunk = list.find(item => item.members.includes(name));
      const state = !chunk ? "dropped" : chunk.key === "main" ? "first" : "";
      return `<rect class="${state}" x="${x - 58}" y="${y - 19}" width="116" height="38"/><text x="${x}" y="${y - 3}">${name} ${kb} KB</text><text x="${x}" y="${y + 12}">${chunk ? `chunk ${chunk.letter}` : "dropped"}</text>`;
    }).join("");
    const svg = root.querySelector("svg")!;
    svg.innerHTML = edges + nodes;
    svg.setAttribute(
      "aria-label",
      `Module graph. ${drawn.map(edge => `${edge.from} to ${edge.to}: ${edge.mode}.`).join(" ")}`,
    );

    const first = list[0].kb;
    const kept = list.reduce((sum, chunk) => sum + chunk.kb, 0);
    root.querySelector(".readout")!.textContent =
      `The first load downloads chunk A, ${first} KB of the ${TOTAL} KB of source. ` +
      `${list.length === 1 ? "There are no other chunks" : `${kept - first} KB waits in other chunks`}, and ${TOTAL - kept} KB is dropped.`;
    root.querySelector("ul")!.innerHTML = LETTERS.map((letter, i) => {
      const chunk = list[i];
      if (!chunk) return `<li class="none">Chunk ${letter}: not created</li>`;
      const when =
        chunk.key === "main" ? "first load" : `on import() of ${chunk.key}`;
      return `<li><b>Chunk ${letter}, ${chunk.kb} KB</b>: ${chunk.members.join(", ")}<br>${when}</li>`;
    }).join("");
  }
}

customElements.define("gr-chunk-graph", ChunkGraph);
