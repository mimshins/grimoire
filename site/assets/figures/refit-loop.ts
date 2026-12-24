/**
 * <gr-refit-loop> — a toy of model collapse. A "model" is a table of shares over
 * 12 kinds of question. Each generation draws a batch from the table and fits
 * the next table by counting. The reader chooses what the next table is fitted
 * on. The same sampling rule is in scripts/experiments/synthetic-data.ts.
 *
 * Attributes: `seed` (first random run, 1 or more).
 * Authoring contract for interactive figures: docs/figures.md. Every kind has
 * a row from the start, so the figure never shifts.
 */
const REAL = [60, 40, 30, 20, 16, 12, 8, 6, 4, 2, 1, 1];
const BATCH = 200;
const LIMIT = 200;

const MODES = {
  replace: "the newest batch only",
  keep: "real data and the newest batch",
  accumulate: "real data and every batch",
};
type Mode = keyof typeof MODES;

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sum = (counts: number[]) => counts.reduce((a, b) => a + b, 0);

function sample(counts: number[], n: number, random: () => number) {
  const total = sum(counts);
  const out = counts.map(() => 0);
  for (let i = 0; i < n; i++) {
    let left = random() * total;
    let k = 0;
    while (left >= counts[k]) left -= counts[k++];
    out[k]++;
  }
  return out;
}

const percent = (value: number) =>
  value === 0 ? "0%" : `${value.toFixed(1)}%`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: end; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: grid; gap: 0.2rem; flex: 1 1 100%; max-width: 22rem; }
  select { width: 100%; }
  .readout { margin: 0 0 0.9rem; min-height: 9em; color: var(--text); }
  @media (min-width: 40rem) { .readout { min-height: 4.5em; } }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.2rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 4ch minmax(0, 1fr) 12ch; gap: 0.6rem; align-items: center; }
  .track { position: relative; height: 0.8rem; background: var(--surface-2); }
  .fill { position: absolute; inset: 0 auto 0 0; background: var(--series-1); }
  .real { position: absolute; top: -2px; bottom: -2px; width: 2px; background: var(--text); }
  .value { text-align: right; white-space: nowrap; }
  li.gone { color: var(--text); }
  li.gone .track { background: none; outline: 1px dashed var(--border-strong); outline-offset: -1px; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>next model is fitted on
      <select></select></label>
    <button type="button" data-action="one">next generation</button>
    <button type="button" data-action="ten">+10 generations</button>
    <button type="button" data-action="reset">reset</button>
    <button type="button" data-action="reseed">new random run</button>
  </div>
  <p class="readout" role="status"></p>
  <ol aria-label="Share of each kind of question"></ol>`;

class RefitLoop extends HTMLElement {
  declare readout: HTMLElement;
  declare rows: HTMLLIElement[];
  declare steps: HTMLButtonElement[];
  declare mode: Mode;
  declare seed: number;
  declare generation: number;
  declare train: number[];
  declare random: () => number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = root.querySelector("select")!;
    select.append(
      ...Object.entries(MODES).map(([value, text]) => new Option(text, value)),
    );
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    const list = root.querySelector("ol")!;
    list.innerHTML = REAL.map(
      (n, k) =>
        `<li><span>K${k + 1}</span><span class="track"><span class="fill"></span><span class="real" style="left: ${(100 * n) / BATCH}%"></span></span><span class="value"></span></li>`,
    ).join("");
    this.rows = [...list.querySelectorAll("li")];
    this.steps = [
      ...root.querySelectorAll<HTMLButtonElement>(
        '[data-action="one"], [data-action="ten"]',
      ),
    ];
    this.mode = "replace";
    this.seed = Math.max(1, Math.round(Number(this.getAttribute("seed"))) || 1);
    this.restart();

    select.addEventListener("change", () => {
      this.mode = select.value as Mode;
      this.restart();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = button.dataset.action;
      if (action === "one") this.advance(1);
      else if (action === "ten") this.advance(10);
      else {
        if (action === "reseed") this.seed++;
        this.restart();
      }
    });
  }

  restart() {
    this.random = mulberry32(this.seed);
    this.generation = 0;
    this.train = REAL;
    this.render();
  }

  advance(count: number) {
    for (let i = 0; i < count && this.generation < LIMIT; i++) {
      const batch = sample(this.train, BATCH, this.random);
      if (this.mode === "replace") this.train = batch;
      else {
        const base = this.mode === "keep" ? REAL : this.train;
        this.train = batch.map((n, k) => n + base[k]);
      }
      this.generation++;
    }
    this.render();
  }

  render() {
    const total = sum(this.train);
    let known = 0;
    let distance = 0;
    this.train.forEach((n, k) => {
      const share = (100 * n) / total;
      distance += Math.abs(share - (100 * REAL[k]) / BATCH) / 2;
      if (n > 0) known++;
      const row = this.rows[k];
      row.className = n > 0 ? "" : "gone";
      row.querySelector<HTMLElement>(".fill")!.style.width =
        n > 0 ? `max(2px, ${share}%)` : "0";
      row.querySelector(".value")!.textContent =
        n > 0 ? percent(share) : "gone";
    });
    const lost = REAL.length - known;
    this.readout.textContent =
      this.generation === 0
        ? `Generation 0, run ${this.seed}: the model matches the real data and knows all 12 kinds. The next model is fitted on ${MODES[this.mode]}.`
        : `Generation ${this.generation}, run ${this.seed}: the model knows ${known} of 12 kinds${lost ? `, and ${lost} cannot return` : ""}. You would have to move ${percent(distance)} of its answers to match the real mix.`;
    for (const button of this.steps) {
      button.setAttribute("aria-disabled", String(this.generation >= LIMIT));
    }
  }
}

customElements.define("gr-refit-loop", RefitLoop);
