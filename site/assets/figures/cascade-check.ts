/**
 * <gr-cascade-check> — a cheap-model-first cascade against one large model. The
 * reader sets how often the small model is right and how good the check is, and
 * sees 100 tasks split by path, plus the cost of both designs. Every group is
 * labeled with its count, so nothing depends on color.
 *
 * Attributes: `small`, `catches`, `rejects` (percentages, 0–100). Prices and the
 * large model's success rate are given numbers, the same ones as
 * `scripts/experiments/model-selection-and-routing.ts`.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; there are always four groups and two rows, and the
 * readout reserves its tallest message, so the figure never shifts.
 */
const SMALL = 1;
const LARGE = 10;
const CHECK = 0.5;
const LARGE_RIGHT = 0.9;
const FAILURE = 50;

const GROUPS = [
  "small model, right",
  "small model, wrong",
  "large model, right",
  "large model, wrong",
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: grid; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: 14rem minmax(0, 14rem) 4ch; gap: 0.75rem; align-items: center; }
  input { width: 100%; margin: 0; accent-color: var(--accent); cursor: pointer; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { color: var(--text); font-weight: 600; text-align: right; }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0 0 1.1rem; padding: 0; display: grid; gap: 0.35rem; }
  li { display: grid; grid-template-columns: 14rem 5ch minmax(0, 1fr); gap: 0.75rem; align-items: center; margin: 0; }
  li b { color: var(--text); text-align: right; }
  .bar { height: 0.7rem; border: 1px solid var(--border); }
  .bar i { display: block; height: 100%; background: var(--series-1); }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; }
  th, td { padding: 0.25rem 0.3rem; text-align: right; font-weight: 400; border: 0; background: none; }
  thead th { color: var(--muted); font-size: 0.6875rem; text-transform: uppercase; vertical-align: bottom; }
  tbody th { text-align: left; color: var(--text); }
  .name { width: 34%; text-align: left; }
  @media (max-width: 34rem) {
    label { grid-template-columns: minmax(0, 1fr) 4ch; }
    label span { grid-column: 1 / -1; }
    li { grid-template-columns: minmax(0, 1fr) 5ch; }
    .bar { grid-column: 1 / -1; }
    .readout { min-height: 10.5em; }
    th, td { padding-inline: 0.15rem; }
  }
  @media print { .controls { display: none; } }
`);

const slider = (name: string, text: string) =>
  `<label><span>${text}</span><input data-name="${name}" type="range" min="0" max="100" step="5"><output></output></label>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${slider("small", "small model right")}
    ${slider("catches", "check catches bad answers")}
    ${slider("rejects", "check rejects good answers")}
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Where 100 tasks end up in the cascade">${GROUPS.map(
    group =>
      `<li><span>${group}</span><b></b><div class="bar" aria-hidden="true"><i></i></div></li>`,
  ).join("")}</ul>
  <table aria-label="Cost and quality per task">
    <thead><tr>
      <th class="name">design</th>
      <th>right</th>
      <th>model cost</th>
      <th>with failures</th>
    </tr></thead>
    <tbody>
      <tr><th scope="row">large only</th><td></td><td></td><td></td></tr>
      <tr><th scope="row">cascade</th><td></td><td></td><td></td></tr>
    </tbody>
  </table>`;

class CascadeCheck extends HTMLElement {
  declare inputs: HTMLInputElement[];
  declare readout: HTMLElement;
  declare bars: HTMLElement[];
  declare counts: HTMLElement[];
  declare rows: HTMLTableRowElement[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.inputs = [...root.querySelectorAll("input")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.bars = [...root.querySelectorAll<HTMLElement>(".bar i")];
    this.counts = [...root.querySelectorAll<HTMLElement>("li b")];
    this.rows = [...root.querySelector("tbody")!.rows];

    for (const [i, fallback] of [70, 80, 10].entries()) {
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
    for (const input of this.inputs) {
      input.nextElementSibling!.textContent = `${input.value}%`;
    }
    const [small, catches, rejects] = this.inputs.map(
      input => Number(input.value) / 100,
    );

    const keptRight = small * (1 - rejects);
    const keptWrong = (1 - small) * (1 - catches);
    const escalated = 1 - keptRight - keptWrong;
    const shares = [
      keptRight,
      keptWrong,
      escalated * LARGE_RIGHT,
      escalated * (1 - LARGE_RIGHT),
    ];
    for (const [i, share] of shares.entries()) {
      this.bars[i].style.width = `${share * 100}%`;
      this.counts[i].textContent = (share * 100).toFixed(1);
    }

    const right = keptRight + shares[2];
    const cost = SMALL + CHECK + escalated * LARGE;
    const large = LARGE + (1 - LARGE_RIGHT) * FAILURE;
    const whole = cost + (1 - right) * FAILURE;
    const values = [
      [LARGE_RIGHT, LARGE, large],
      [right, cost, whole],
    ];
    for (const [i, [share, spend, sum]] of values.entries()) {
      const cells = this.rows[i].cells;
      cells[1].textContent = `${(share * 100).toFixed(1)}%`;
      cells[2].textContent = spend.toFixed(2);
      cells[3].textContent = sum.toFixed(2);
    }

    const bill =
      Math.abs(cost - LARGE) < 0.005
        ? "The model bill equals the large model's"
        : cost < LARGE
          ? "The model bill is lower"
          : "The model bill is higher";
    const quality =
      right >= LARGE_RIGHT - 1e-9
        ? "at least as many tasks come out right"
        : "fewer tasks come out right";
    const verdict =
      whole < large - 0.005
        ? "With failures counted, the cascade wins."
        : whole > large + 0.005
          ? "With failures counted, the large model alone wins."
          : "With failures counted, the two tie.";
    this.readout.textContent = `${(escalated * 100).toFixed(1)} of 100 tasks escalate. ${bill} and ${quality}. ${verdict}`;
  }
}

customElements.define("gr-cascade-check", CascadeCheck);
