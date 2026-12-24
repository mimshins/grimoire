/**
 * <gr-flaky-suite> — what retries do to two builds at once: one on correct
 * code with flaky tests, and one that carries a real race.
 *
 * Attributes: `rate` (chance one test flakes in one run, percent), `tests`,
 * `retries`, `race` (chance the racing test fails in one run, percent). Each
 * takes one of the listed values, else the default. The model assumes every
 * run of every test is independent.
 *
 * Authoring contract for interactive figures: docs/figures.md. Both grids
 * always hold 100 cells and the readout reserves its tallest message.
 */
const CONTROLS = [
  {
    name: "rate",
    label: "flake rate per test",
    values: [0.01, 0.1, 1],
    fallback: 0.1,
    unit: "%",
  },
  {
    name: "tests",
    label: "tests",
    values: [100, 1000, 10000],
    fallback: 1000,
    unit: "",
  },
  {
    name: "retries",
    label: "retries",
    values: [0, 1, 2, 3],
    fallback: 0,
    unit: "",
  },
  {
    name: "race",
    label: "race fails",
    values: [5, 20, 50],
    fallback: 20,
    unit: "%",
  },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--series-1); outline-offset: 2px; }
  .readout { margin: 0 0 0.75rem; min-height: 4.5em; color: var(--text); }
  .panels { display: grid; grid-template-columns: repeat(2, minmax(0, 15rem)); gap: 1.5rem; }
  h3 { margin: 0 0 0.5rem; font: inherit; font-weight: 600; color: var(--text); min-height: 3em; }
  .grid { display: grid; grid-template-columns: repeat(10, 1fr); gap: 2px; }
  i { aspect-ratio: 1; box-sizing: border-box; border: 1px solid var(--border); }
  i.red { position: relative; border-color: var(--series-2); }
  i.red::before, i.red::after { content: ""; position: absolute; top: calc(50% - 1px); left: 0; right: 0; border-top: 2px solid var(--series-2); }
  i.red::after { rotate: 90deg; }
  .key { display: inline-block; width: 0.75rem; vertical-align: -0.1rem; margin-right: 0.25rem; }
  .legend { display: flex; flex-wrap: wrap; gap: 0.25rem 1.5rem; margin: 0.75rem 0 0; }
  @media (max-width: 34rem) { .readout { min-height: 10.5em; } .panels { gap: 0.75rem; } h3 { min-height: 6em; } }
  @media print { .controls { display: none; } }
`);

/** No share in this model is exactly 0 or 1, although floating point can round to them. */
const percent = (share: number) => {
  if (share < 0.0001) return "under 0.01%";
  if (share > 0.9999) return "over 99.99%";
  const digits = share < 0.001 || share > 0.999 ? 2 : 1;
  return `${(share * 100).toFixed(digits)}%`;
};

const cells = `<div class="grid" aria-hidden="true">${"<i></i>".repeat(100)}</div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${CONTROLS.map(c => `<label>${c.label} <select data-name="${c.name}">${c.values.map(v => `<option value="${v}">${v.toLocaleString("en-US")}${c.unit}</option>`).join("")}</select></label>`).join("")}
  </div>
  <p class="readout" role="status"></p>
  <div class="panels">
    <div><h3></h3>${cells}</div>
    <div><h3></h3>${cells}</div>
  </div>
  <p class="legend"><span><i class="key red"></i>crossed: red build</span><span><i class="key"></i>empty: green build</span></p>`;

class FlakySuite extends HTMLElement {
  declare selects: HTMLSelectElement[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.selects = [...root.querySelectorAll("select")];
    for (const [i, c] of CONTROLS.entries()) {
      const asked = Number(this.getAttribute(c.name) ?? Number.NaN);
      this.selects[i].value = String(
        c.values.includes(asked) ? asked : c.fallback,
      );
    }
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const [rate, tests, retries, race] = this.selects.map(s => Number(s.value));
    const attempts = retries + 1;
    const falseRed = 1 - (1 - (rate / 100) ** attempts) ** tests;
    const caught = (race / 100) ** attempts;

    const headings = root.querySelectorAll("h3");
    headings[0].textContent = `Correct code: ${percent(falseRed)} of builds red`;
    headings[1].textContent = `Code with a race: ${percent(1 - caught)} of builds miss it`;
    for (const [i, share] of [falseRed, caught].entries()) {
      const red = Math.round(share * 100);
      const grid = root.querySelectorAll(".grid")[i];
      for (const [j, cell] of [...grid.children].entries()) {
        cell.classList.toggle("red", j < red);
      }
    }
    const times = retries === 1 ? "retry" : "retries";
    root.querySelector(".readout")!.textContent =
      `With ${retries} ${times}, correct code gets a red build ${percent(falseRed)} of the time, and the racing test passes ${percent(1 - caught)} of the time.`;
  }
}

customElements.define("gr-flaky-suite", FlakySuite);
