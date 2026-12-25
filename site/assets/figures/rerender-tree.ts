/**
 * <gr-rerender-tree> — a seven-component tree updated three ways. Change one
 * value and see which functions run and which text on screen is written. The
 * counts are a model of each update strategy, not a measurement of a framework.
 *
 * Attributes: `model` (`diff`, `memo` or `signals`; the model shown first).
 * Authoring contract for interactive figures: docs/figures.md. Every row has a
 * fixed height, so the figure never shifts.
 */
const MODELS = {
  diff: "re-render and diff",
  memo: "diff with memoization",
  signals: "signals",
};
type Model = keyof typeof MODELS;
type Change = "apple" | "type";
type Part = "App" | "Header" | "Search" | "List" | "Apples" | "Bread" | "Total";

const PARTS: { id: Part; name: string; depth: number }[] = [
  { id: "App", name: "App", depth: 0 },
  { id: "Header", name: "Header", depth: 1 },
  { id: "Search", name: "Search", depth: 1 },
  { id: "List", name: "CartList", depth: 1 },
  { id: "Apples", name: "Row (apples)", depth: 2 },
  { id: "Bread", name: "Row (bread)", depth: 2 },
  { id: "Total", name: "Total", depth: 2 },
];
const QUERIES = ["", "t", "te", "tea"];
const MAX_APPLES = 9;

const ALL_RAN = Object.fromEntries(
  PARTS.map(part => [part.id, "component ran"]),
);
/** What runs for each part; a part that is not listed does nothing. */
const RUNS: Record<Model, Record<Change, Partial<Record<Part, string>>>> = {
  diff: { apple: ALL_RAN, type: ALL_RAN },
  memo: {
    apple: {
      App: "component ran",
      Header: "skipped: same props",
      Search: "skipped: same props",
      List: "component ran",
      Apples: "component ran",
      Bread: "skipped: same props",
      Total: "component ran",
    },
    type: {
      App: "component ran",
      Header: "skipped: same props",
      Search: "component ran",
      List: "skipped: same props",
    },
  },
  signals: {
    apple: { Apples: "1 binding ran", Total: "sum + 1 binding ran" },
    type: { Search: "1 binding ran" },
  },
};
/** Prop sets compared, component functions run, small reactive functions run. */
const COUNTS: Record<Model, Record<Change, [number, number, number]>> = {
  diff: { apple: [0, 7, 0], type: [0, 7, 0] },
  memo: { apple: [6, 4, 0], type: [3, 2, 0] },
  signals: { apple: [0, 0, 3], type: [0, 0, 1] },
};
const WRITTEN: Record<Change, Part[]> = {
  apple: ["Apples", "Total"],
  type: ["Search"],
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .readout { margin: 0 0 0.75rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); column-gap: 0.75rem; height: 3em; padding: 0.35rem 0; border-top: 1px solid var(--border); white-space: nowrap; }
  .name { color: var(--text); padding-left: calc(var(--depth) * 1rem); }
  .ran { grid-column: 1; grid-row: 2; padding-left: calc(var(--depth) * 1rem); color: var(--muted); }
  li.active .ran { color: var(--text); font-weight: 700; }
  .screen { grid-column: 2; grid-row: 1; color: var(--text); }
  .write { grid-column: 2; grid-row: 2; justify-self: start; border: 1px solid var(--accent); color: var(--text); padding: 0 0.3rem; line-height: 1.3; }
  .write:empty { visibility: hidden; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="apple">Add an apple</button>
    <button type="button" data-action="type">Type a letter</button>
    <button type="button" data-action="reset">Reset</button>
    <label>Model <select></select></label>
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Component tree"></ul>`;

class RerenderTree extends HTMLElement {
  declare model: Model;
  declare apples: number;
  declare query: number;
  declare change: Change | null;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const asked = this.getAttribute("model") ?? "";
    this.model = Object.hasOwn(MODELS, asked) ? (asked as Model) : "diff";
    this.reset();

    const select = root.querySelector("select")!;
    select.append(
      ...Object.entries(MODELS).map(
        ([value, label]) => new Option(label, value),
      ),
    );
    select.value = this.model;
    select.addEventListener("change", () => {
      this.model = select.value as Model;
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = button.dataset.action as Change | "reset";
      if (action === "reset") this.reset();
      else {
        this.change = action;
        if (action === "apple") this.apples++;
        else this.query = (this.query + 1) % QUERIES.length;
      }
      this.render();
    });
    this.render();
  }

  reset() {
    this.apples = 1;
    this.query = 0;
    this.change = null;
  }

  render() {
    const root = this.shadowRoot!;
    const { model, change, apples } = this;
    const text: Record<Part, string> = {
      App: "",
      Header: "Shop",
      Search: `search: "${QUERIES[this.query]}"`,
      List: "",
      Apples: `apples × ${apples}`,
      Bread: "bread × 1",
      Total: `${apples + 1} items`,
    };
    root.querySelector("ul")!.innerHTML = PARTS.map(({ id, name, depth }) => {
      const ran = change ? (RUNS[model][change][id] ?? "not run") : "waiting";
      const written = change !== null && WRITTEN[change].includes(id);
      const active = ran.includes("ran");
      return `<li class="${active ? "active" : ""}" style="--depth: ${depth}"><span class="name">${name}</span><span class="screen">${text[id]}</span><span class="ran">${ran}</span><span class="write">${written ? "DOM written" : ""}</span></li>`;
    }).join("");

    const readout = root.querySelector(".readout")!;
    if (change) {
      const [compared, components, small] = COUNTS[model][change];
      const writes = WRITTEN[change].length;
      const what = change === "apple" ? "One more apple" : "One more keystroke";
      readout.textContent = `${what}, with ${MODELS[model]}. Component functions run: ${components}. Bindings and sums run: ${small}. Prop sets compared: ${compared}. Text nodes written: ${writes}.`;
    } else {
      readout.textContent = `Model: ${MODELS[model]}. Press a button to change one value.`;
    }
    root
      .querySelector('[data-action="apple"]')!
      .setAttribute("aria-disabled", String(apples >= MAX_APPLES));
  }
}

customElements.define("gr-rerender-tree", RerenderTree);
