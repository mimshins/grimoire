/**
 * <gr-flame-graph> — a flame graph built from simulated stack samples. The reader
 * changes the number of samples and watches small frames appear and vanish, and
 * clicks a frame to zoom. Width and position carry the meaning; the readout and
 * the table state every share in text.
 *
 * Attributes: `samples` (one of the offered sample counts).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const COUNTS = [20, 100, 1000, 10_000];

/** Every stack a sample can find, with its true share of CPU time in percent. */
const STACKS: [string, number][] = [
  ["main", 2],
  ["main;auth", 1],
  ["main;auth;verify", 9],
  ["main;log", 0.6],
  ["main;query", 6],
  ["main;query;decode", 24],
  ["main;render", 4],
  ["main;render;date", 3],
  ["main;render;escape", 1.4],
  ["main;render;template", 49],
];

type Frame = { path: string; name: string; depth: number };

/** All frames, parents before children, siblings in alphabetical order. */
const FRAMES: Frame[] = [
  ...new Set(
    STACKS.flatMap(([stack]) => {
      const parts = stack.split(";");
      return parts.map((_, i) => parts.slice(0, i + 1).join(";"));
    }),
  ),
]
  .toSorted()
  .map(path => {
    const parts = path.split(";");
    return { path, name: parts.at(-1)!, depth: parts.length - 1 };
  });

const within = (stack: string, path: string) =>
  stack === path || stack.startsWith(`${path};`);

/** mulberry32: a small seeded generator, so a run always draws the same samples. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Samples per stack. A longer run of the same seed starts with the shorter one. */
function draw(count: number, run: number) {
  const next = random(run);
  const hits = STACKS.map(() => 0);
  for (let i = 0; i < count; i++) {
    let left = next() * 100;
    const at = STACKS.findIndex(([, share]) => (left -= share) < 0);
    hits[at < 0 ? hits.length - 1 : at]++;
  }
  return hits;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  .controls button { padding: 0.35rem 0.7rem; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; z-index: 1; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .graph { position: relative; height: 7rem; margin-bottom: 0.75rem; }
  .graph button { position: absolute; height: 1.65rem; padding: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border-radius: 0; text-align: left; }
  .graph button[hidden] { display: none; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.15rem 0; text-align: right; font-weight: 400; border-bottom: 1px solid var(--border); white-space: nowrap; }
  th:first-child { text-align: left; }
  thead th { color: var(--muted); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>samples <select>${COUNTS.map(n => `<option value="${n}">${n.toLocaleString("en-US")}</option>`).join("")}</select></label>
    <button type="button" data-action="again">sample again</button>
    <button type="button" data-action="out">zoom out</button>
  </div>
  <div class="graph" role="group" aria-label="Flame graph, callers below, callees above">${FRAMES.map(frame => `<button type="button" data-path="${frame.path}" style="bottom: ${frame.depth * 1.75}rem">${frame.name}</button>`).join("")}</div>
  <p class="readout" role="status"></p>
  <table aria-label="Self time of each function">
    <thead><tr><th scope="col">self time</th><th scope="col">true</th><th scope="col">this run</th><th scope="col">samples</th></tr></thead>
    <tbody>${STACKS.map(([stack, share]) => `<tr><th scope="row">${stack.split(";").at(-1)}</th><td>${share.toFixed(1)}%</td><td></td><td></td></tr>`).join("")}</tbody>
  </table>`;

class FlameGraph extends HTMLElement {
  declare count: number;
  declare run: number;
  declare zoom: string;
  declare hits: number[];
  declare frames: HTMLButtonElement[];
  declare rows: HTMLTableRowElement[];
  declare out: HTMLButtonElement;
  declare readout: HTMLElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = Number(this.getAttribute("samples"));
    this.count = COUNTS.includes(asked) ? asked : 100;
    this.run = 1;
    this.zoom = "main";
    this.frames = [...root.querySelectorAll<HTMLButtonElement>("[data-path]")];
    this.rows = [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")];
    this.out = root.querySelector<HTMLButtonElement>('[data-action="out"]')!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    const select = root.querySelector("select")!;
    select.value = String(this.count);
    this.sample();

    select.addEventListener("change", () => {
      this.count = Number(select.value);
      this.sample();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "again") {
        this.run++;
        this.sample();
        return;
      }
      this.zoom = button.dataset.path ?? "main";
      this.render(this.describe(this.zoom));
    });
  }

  inside(path: string) {
    return this.hits.reduce(
      (sum, hit, i) => sum + (within(STACKS[i][0], path) ? hit : 0),
      0,
    );
  }

  sample() {
    this.hits = draw(this.count, this.run);
    // A zoomed frame can lose every sample; fall back to the whole graph.
    if (this.inside(this.zoom) === 0) this.zoom = "main";
    const missed = STACKS.filter((_, i) => this.hits[i] === 0).map(([stack]) =>
      stack.split(";").at(-1),
    );
    const seen = missed.length
      ? `No sample landed in ${missed.join(", ")}.`
      : "Every function got at least one sample.";
    this.render(
      `Run ${this.run}, ${this.count.toLocaleString("en-US")} samples. ${seen}`,
    );
  }

  describe(path: string) {
    const hit = this.inside(path);
    const truth = STACKS.reduce(
      (sum, [stack, share]) => sum + (within(stack, path) ? share : 0),
      0,
    );
    return `${path.split(";").at(-1)} is in ${hit.toLocaleString("en-US")} of ${this.count.toLocaleString("en-US")} samples (${((hit / this.count) * 100).toFixed(1)}%). Its true share is ${truth.toFixed(1)}%.`;
  }

  render(message: string) {
    const total = this.inside(this.zoom);
    for (const [i, frame] of FRAMES.entries()) {
      const button = this.frames[i];
      const hit = this.inside(frame.path);
      // Ancestors of the zoomed frame span the whole width.
      const ancestor = within(this.zoom, frame.path);
      const shown = hit > 0 && (ancestor || within(frame.path, this.zoom));
      button.hidden = !shown;
      if (!shown) continue;
      let before = 0;
      if (!ancestor) {
        for (const [j, [stack]] of STACKS.entries()) {
          // STACKS is alphabetical, so earlier entries lie to the left.
          if (stack >= frame.path) break;
          if (within(stack, this.zoom)) before += this.hits[j];
        }
      }
      button.style.left = `${(before / total) * 100}%`;
      button.style.width = `${ancestor ? 100 : (hit / total) * 100}%`;
      button.title = this.describe(frame.path);
      button.setAttribute("aria-label", button.title);
    }
    for (const [i, row] of this.rows.entries()) {
      row.cells[2].textContent = `${((this.hits[i] / this.count) * 100).toFixed(1)}%`;
      row.cells[3].textContent =
        this.hits[i] === 0 ? "none" : this.hits[i].toLocaleString("en-US");
    }
    this.out.setAttribute("aria-disabled", String(this.zoom === "main"));
    this.readout.textContent = message;
  }
}

customElements.define("gr-flame-graph", FlameGraph);
