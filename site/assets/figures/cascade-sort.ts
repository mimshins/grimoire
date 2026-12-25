/**
 * <gr-cascade-sort> — four declarations compete for one button. The reader
 * changes origin, importance, layer, selector, scope, and position, and the
 * list re-sorts by the cascade's steps, naming the step that decided. It is a
 * model: a page cannot add real user or user agent style sheets. Context,
 * animations, and transitions are left out.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Origin = "ua" | "user" | "author" | "attr";

type Decl = {
  id: string;
  origin: Origin;
  important: boolean;
  layer: number;
  selector: number;
  scope: number;
};

const ORIGINS: Record<Origin, string> = {
  ua: "user agent",
  user: "user",
  author: "author",
  attr: "style attribute",
};
const ORIGIN_RANK: Record<Origin, number> = {
  ua: 1,
  user: 2,
  author: 3,
  attr: 3,
};
const LAYERS = ["layer base", "layer components", "unlayered"];
const SELECTORS = [
  { text: "button", spec: [0, 0, 1] },
  { text: ".save", spec: [0, 1, 0] },
  { text: ":where(#bar) .save", spec: [0, 1, 0] },
  { text: "#bar .save", spec: [1, 1, 0] },
];
// .card > .toolbar > #bar > button.save. A scoped `#bar .save` matches only
// while #bar is inside the scoping root.
const SCOPES = [
  { text: "no scope", hops: Infinity },
  { text: "@scope (.toolbar)", hops: 2 },
  { text: "@scope (.card)", hops: 3 },
];

const START: Decl[] = [
  {
    id: "A",
    origin: "author",
    important: false,
    layer: 1,
    selector: 3,
    scope: 0,
  },
  {
    id: "B",
    origin: "author",
    important: false,
    layer: 2,
    selector: 1,
    scope: 0,
  },
  {
    id: "C",
    origin: "author",
    important: false,
    layer: 0,
    selector: 0,
    scope: 0,
  },
  { id: "D", origin: "ua", important: false, layer: 2, selector: 0, scope: 0 },
];

// Important flips the origin order: user agent, then user, then author.
const tier = (d: Decl) =>
  d.important ? 7 - ORIGIN_RANK[d.origin] : ORIGIN_RANK[d.origin];

/** Positive when `a` beats `b`, with the deciding step. `line` = file order. */
function compare(a: Decl, b: Decl, lineA: number, lineB: number) {
  let diff = tier(a) - tier(b);
  if (diff) return { diff, step: "step 1, origin and importance" };
  const attrA = a.origin === "attr";
  const attrB = b.origin === "attr";
  diff = Number(attrA) - Number(attrB);
  if (diff) return { diff, step: "step 3, style attribute" };
  if (!attrA) {
    diff = (a.layer - b.layer) * (a.important ? -1 : 1);
    if (diff) return { diff, step: "step 4, layers" };
    const x = SELECTORS[a.selector].spec;
    const y = SELECTORS[b.selector].spec;
    diff = x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    if (diff) return { diff, step: "step 5, specificity" };
    const near = SCOPES[a.scope].hops;
    const far = SCOPES[b.scope].hops;
    if (near !== far)
      return { diff: far > near ? 1 : -1, step: "step 6, scope proximity" };
  }
  return { diff: lineA - lineB, step: "step 7, order of appearance" };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: inline-flex; gap: 0.3rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); box-shadow: none; text-decoration: underline; text-underline-offset: 3px; }
  [aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  input { accent-color: var(--accent); }
  .readout { margin: 0 0 0.9rem; min-height: 3em; color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  li { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr); gap: 0.6rem; min-height: 6em; padding: 0.5rem 0.6rem; border: 1px solid var(--border); align-content: start; }
  li:first-child { border: 2px solid var(--accent); }
  .rank { color: var(--text); font-weight: 600; }
  .facts, .verdict { display: block; }
  .verdict { color: var(--text); }
  @media (max-width: 30rem) { li { min-height: 10.5em; } .readout { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const options = (labels: string[], values?: string[]) =>
  labels
    .map((label, i) => `<option value="${values?.[i] ?? i}">${label}</option>`)
    .join("");

const TEMPLATE = `
  <div class="controls">
    <span class="group" role="group" aria-label="Declaration to change">
      ${START.map(d => `<button type="button" data-pick="${d.id}">${d.id}</button>`).join("")}
    </span>
    <label>origin <select data-field="origin">${options(Object.values(ORIGINS), Object.keys(ORIGINS))}</select></label>
    <label><input type="checkbox" data-field="important"> !important</label>
    <label>layer <select data-field="layer">${options(LAYERS)}</select></label>
    <label>selector <select data-field="selector">${options(SELECTORS.map(s => s.text))}</select></label>
    <label>scope <select data-field="scope">${options(SCOPES.map(s => s.text))}</select></label>
    <button type="button" data-move="-1">move up in file</button>
    <button type="button" data-move="1">move down in file</button>
    <button type="button" data-reset>reset</button>
  </div>
  <p class="readout" role="status"></p>
  <ol>${START.map(() => `<li><span class="rank"></span><span><span class="facts"></span><span class="verdict"></span></span></li>`).join("")}</ol>`;

class CascadeSort extends HTMLElement {
  #decls: Decl[] = [];
  #picked = "A";

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.addEventListener("click", event => this.#click(event));
    root.addEventListener("change", event => this.#change(event));
    this.#decls = START.map(d => ({ ...d }));
    this.#render();
  }

  #click(event: Event) {
    const button = (event.target as Element).closest("button");
    if (!button) return;
    const { pick, move } = button.dataset;
    if (pick) this.#picked = pick;
    else if (move) {
      const from = this.#decls.findIndex(d => d.id === this.#picked);
      const to = from + Number(move);
      if (to < 0 || to >= this.#decls.length) return;
      const [decl] = this.#decls.splice(from, 1);
      this.#decls.splice(to, 0, decl);
    } else this.#decls = START.map(d => ({ ...d }));
    this.#render();
  }

  #change(event: Event) {
    const control = event.target as HTMLInputElement | HTMLSelectElement;
    const decl = this.#decls.find(d => d.id === this.#picked)!;
    const field = control.dataset.field;
    if (control.getAttribute("aria-disabled") !== "true") {
      if (field === "important")
        decl.important = (control as HTMLInputElement).checked;
      else if (field === "origin") decl.origin = control.value as Origin;
      else if (field === "layer" || field === "selector" || field === "scope")
        decl[field] = Number(control.value);
    }
    this.#render();
  }

  #render() {
    const root = this.shadowRoot!;
    const lines = new Map(this.#decls.map((d, i) => [d, i + 1]));
    const sorted = this.#decls.toSorted(
      (a, b) => compare(b, a, lines.get(b)!, lines.get(a)!).diff,
    );
    const [winner] = sorted;
    const why = (d: Decl) =>
      compare(winner, d, lines.get(winner)!, lines.get(d)!).step;

    root.querySelectorAll("li").forEach((row, i) => {
      const d = sorted[i];
      const attr = d.origin === "attr";
      const selector = SELECTORS[d.selector];
      row.querySelector(".rank")!.textContent =
        `${i + 1}. ${d.id}${i ? "" : " wins"}`;
      row.querySelector(".facts")!.textContent = [
        ORIGINS[d.origin] + (d.important ? " !important" : ""),
        ...(attr
          ? []
          : [
              LAYERS[d.layer],
              `${selector.text} (${selector.spec.join(",")})`,
              SCOPES[d.scope].text,
            ]),
        `line ${lines.get(d)}`,
      ].join(" · ");
      row.querySelector(".verdict")!.textContent = i
        ? `Loses to ${winner.id} at ${why(d)}.`
        : "First in the sorted list.";
    });

    root.querySelector(".readout")!.textContent =
      `${winner.id} wins. It beats ${sorted[1].id}, the runner-up, at ${why(sorted[1])}. ` +
      `You are changing declaration ${this.#picked}.`;

    const index = this.#decls.findIndex(d => d.id === this.#picked);
    const picked = this.#decls[index];
    for (const button of root.querySelectorAll<HTMLButtonElement>("button")) {
      const { pick, move } = button.dataset;
      if (pick)
        button.setAttribute("aria-pressed", String(pick === this.#picked));
      if (move)
        button.setAttribute(
          "aria-disabled",
          String(
            move === "-1" ? index === 0 : index === this.#decls.length - 1,
          ),
        );
    }
    for (const control of root.querySelectorAll<
      HTMLInputElement | HTMLSelectElement
    >("[data-field]")) {
      const field = control.dataset.field as keyof Decl;
      if (field === "important")
        (control as HTMLInputElement).checked = picked.important;
      else control.value = String(picked[field]);
      control.setAttribute(
        "aria-disabled",
        String(
          picked.origin === "attr" &&
            (field === "layer" || field === "selector" || field === "scope"),
        ),
      );
    }
  }
}

customElements.define("gr-cascade-sort", CascadeSort);
