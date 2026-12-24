/**
 * <gr-token-sampler> — a toy next-token distribution over six tokens. The
 * reader moves temperature and top-p and sees each token's probability change
 * shape and then lose the tail. Every value is a number, and a removed token
 * says "cut", so nothing depends on color.
 *
 * Attributes: `temperature` (0–2), `top-p` (0.1–1). The scores are given
 * numbers, the same ones as `scripts/experiments/sampling-and-decoding.ts`.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; there are always six rows and the readout reserves its
 * tallest message, so the figure never shifts.
 */
const TOKENS = ["sunny", "cloudy", "rainy", "warm", "cold", "purple"];
const LOGITS = [4, 3, 2.5, 2, 1, -1];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  input { width: 8rem; margin: 0; accent-color: var(--accent); cursor: pointer; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { min-width: 4ch; color: var(--text); font-weight: 600; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; }
  th, td { padding: 0.25rem 0.3rem; text-align: right; font-weight: 400; white-space: nowrap; border: 0; background: none; }
  thead th { color: var(--muted); font-size: 0.6875rem; text-transform: uppercase; vertical-align: bottom; white-space: normal; }
  tbody th { text-align: left; color: var(--text); }
  .word { width: 4.5rem; text-align: left; }
  .num { width: 3.6rem; }
  .bar div { height: 0.7rem; border: 1px solid var(--border); }
  .bar i { display: block; height: 100%; background: var(--series-1); }
  tr.cut th, tr.cut td { color: var(--muted); }
  @media (max-width: 34rem) { input { width: 6.5rem; } .word { width: 3.8rem; } .num { width: 3.2rem; } th, td { padding-inline: 0.15rem; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>temperature <input data-name="temperature" type="range" min="0" max="2" step="0.1"><output></output></label>
    <label>top-p <input data-name="top-p" type="range" min="0.1" max="1" step="0.05"><output></output></label>
  </div>
  <p class="readout" role="status"></p>
  <table aria-label="Toy probabilities of the next token">
    <thead><tr>
      <th class="word">token</th>
      <th class="num">after temp.</th>
      <th class="num">sum above</th>
      <th aria-label="chance of being drawn, as a bar"></th>
      <th class="num">drawn</th>
    </tr></thead>
    <tbody></tbody>
  </table>`;

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

class TokenSampler extends HTMLElement {
  declare inputs: HTMLInputElement[];
  declare readout: HTMLElement;
  declare rows: HTMLTableRowElement[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.inputs = [...root.querySelectorAll("input")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    const body = root.querySelector("tbody")!;
    body.innerHTML = TOKENS.map(
      token =>
        `<tr><th scope="row" class="word">${token}</th><td></td><td></td><td class="bar"><div><i></i></div></td><td></td></tr>`,
    ).join("");
    this.rows = [...body.rows];

    for (const [i, fallback] of [1, 1].entries()) {
      const input = this.inputs[i];
      const asked = Number.parseFloat(
        this.getAttribute(input.dataset.name!) ?? "",
      );
      input.value = String(Number.isFinite(asked) ? asked : fallback);
    }
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const [temperature, limit] = this.inputs.map(input => Number(input.value));
    this.inputs[0].nextElementSibling!.textContent = temperature.toFixed(1);
    this.inputs[1].nextElementSibling!.textContent = limit.toFixed(2);

    // Temperature 0 cannot divide, so it means "take the highest score".
    const weights = LOGITS.map((z, i) =>
      temperature === 0 ? Number(i === 0) : Math.exp(z / temperature),
    );
    const total = weights.reduce((a, b) => a + b, 0);
    const shaped = weights.map(w => w / total);
    let sum = 0;
    const above = shaped.map(p => {
      const before = sum;
      sum += p;
      return before;
    });
    const kept = above.map(before => before < limit);
    const mass = shaped.reduce((a, p, i) => a + (kept[i] ? p : 0), 0);

    for (const [i, row] of this.rows.entries()) {
      const drawn = kept[i] ? shaped[i] / mass : 0;
      const [, shapedCell, aboveCell, barCell, drawnCell] = row.cells;
      shapedCell.textContent = percent(shaped[i]);
      aboveCell.textContent = percent(above[i]);
      barCell.querySelector("i")!.style.width = percent(drawn);
      drawnCell.textContent = kept[i] ? percent(drawn) : "cut";
      row.classList.toggle("cut", !kept[i]);
    }

    const count = kept.filter(Boolean).length;
    this.readout.textContent =
      temperature === 0
        ? "Temperature 0 is greedy decoding: sunny is taken every time, and top-p has nothing left to do."
        : count === 1
          ? "Only sunny survives the cut, so every draw gives sunny."
          : `Top-p keeps ${count} of 6 tokens. Together they held ${percent(mass)}, which is rescaled to 100%. The top token is drawn ${percent(shaped[0] / mass)} of the time.`;
  }
}

customElements.define("gr-token-sampler", TokenSampler);
