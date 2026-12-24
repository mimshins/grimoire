/**
 * <gr-compute-split> — one training budget split between model size and training
 * text. The reader picks a budget and a model size, and the text is whatever the
 * budget still pays for (C = 6ND). The curve is the loss predicted by the Epoch
 * AI refit of the Chinchilla law (arXiv 2404.10102, equation 3), the same one
 * as `scripts/experiments/model-training.ts`. It is a fitted formula, not a
 * training run.
 *
 * Attributes: `size` (model size in billions of parameters, one of SIZES).
 * Authoring contract for interactive figures: docs/figures.md. The plot keeps
 * one view box and the readout reserves its tallest text, so nothing shifts.
 */
const SIZES = [1, 2, 5, 10, 20, 40, 70, 140, 280, 500, 1000];
const BUDGETS = [1e22, 5.8e23, 1e25];
const LEFT = 40;
const STEP = 25;
const TOP = 10;
const PLOT = 110;

const sizeCost = (n: number) => 482.01 * n ** -0.3478;
const textCost = (d: number) => 2085.43 * d ** -0.3658;
const split = (billions: number, budget: number) => {
  const n = billions * 1e9;
  const d = budget / (6 * n);
  const model = sizeCost(n);
  const text = textCost(d);
  return { d, model, text, loss: 1.8172 + model + text };
};
const tokens = (d: number) =>
  d >= 1e12
    ? `${(d / 1e12).toFixed(d >= 1e13 ? 0 : 1)} trillion`
    : `${(d / 1e9).toFixed(d >= 1e10 ? 0 : 1)} billion`;
const size = (billions: number) =>
  billions >= 1000 ? "1 trillion" : `${billions} billion`;
const x = (index: number) => LEFT + index * STEP;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  input { width: 9rem; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { min-width: 11ch; color: var(--text); font-weight: 600; }
  svg { display: block; width: 100%; max-width: 34rem; height: auto; }
  text { fill: var(--muted); font: 9px var(--font-mono); }
  .end { text-anchor: end; }
  .mid { text-anchor: middle; }
  .axis { fill: none; stroke: var(--border-strong); stroke-width: 1; shape-rendering: crispEdges; }
  .curve { fill: none; stroke: var(--series-1); stroke-width: 2; }
  .dot { fill: var(--series-1); }
  .best { fill: none; stroke: var(--text); stroke-width: 1.5; }
  .pick { fill: var(--series-2); }
  .guide { stroke: var(--series-2); stroke-width: 1; stroke-dasharray: 3 3; }
  .readout { margin: 0.9rem 0; min-height: 6em; color: var(--text); }
  dl { display: grid; grid-template-columns: 1fr; gap: 0.5rem; margin: 0; font-variant-numeric: tabular-nums; }
  dt { color: var(--text); }
  dd { display: grid; grid-template-columns: 1fr 4ch; gap: 0.6rem; align-items: center; margin: 0; }
  .track { height: 8px; background: var(--surface-2); border: 1px solid var(--border); }
  .fill { display: block; height: 100%; background: var(--series-2); }
  @media (max-width: 30rem) { .readout { min-height: 10.5em; } text { font-size: 11px; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Budget <select>
      <option value="0">1e22 FLOPs</option>
      <option value="1">5.8e23 FLOPs</option>
      <option value="2">1e25 FLOPs</option>
    </select></label>
    <label>Model size <input type="range" min="0" max="${SIZES.length - 1}" step="1"></label>
    <output></output>
  </div>
  <svg viewBox="0 0 300 158" role="img"></svg>
  <p class="readout" role="status"></p>
  <dl>
    <div><dt>Loss added because the model is small</dt><dd><span class="track"><span class="fill"></span></span><span></span></dd></div>
    <div><dt>Loss added because the text is short</dt><dd><span class="track"><span class="fill"></span></span><span></span></dd></div>
  </dl>`;

class ComputeSplit extends HTMLElement {
  declare range: HTMLInputElement;
  declare select: HTMLSelectElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.range = root.querySelector("input")!;
    this.select = root.querySelector("select")!;
    const initial = SIZES.indexOf(Number(this.getAttribute("size")));
    this.range.value = String(initial < 0 ? SIZES.indexOf(280) : initial);
    this.select.value = "1";
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const budget = BUDGETS[Number(this.select.value)]!;
    const picked = Number(this.range.value);
    const points = SIZES.map(billions => split(billions, budget));
    const losses = points.map(point => point.loss);
    const low = Math.min(...losses);
    const high = Math.max(...losses);
    const best = losses.indexOf(low);
    const y = (loss: number) => TOP + ((high - loss) / (high - low)) * PLOT;
    const here = points[picked]!;
    const billions = SIZES[picked]!;

    this.range.setAttribute("aria-valuetext", `${size(billions)} parameters`);
    root.querySelector("output")!.textContent = size(billions);

    const svg = root.querySelector("svg")!;
    svg.setAttribute(
      "aria-label",
      `Predicted loss by model size. Lowest at ${size(SIZES[best]!)} parameters. Selected ${size(billions)}.`,
    );
    svg.innerHTML = `
      <path class="axis" d="M${LEFT - 6} ${TOP - 4}V${TOP + PLOT + 8}H${x(SIZES.length - 1) + 6}"/>
      <text class="end" x="${LEFT - 9}" y="${TOP + 3}">${high.toFixed(2)}</text>
      <text class="end" x="${LEFT - 9}" y="${TOP + PLOT + 3}">${low.toFixed(2)}</text>
      <text x="2" y="${TOP + PLOT / 2}">loss</text>
      <line class="guide" x1="${x(picked)}" x2="${x(picked)}" y1="${TOP - 4}" y2="${TOP + PLOT + 8}"/>
      <polyline class="curve" points="${losses.map((loss, i) => `${x(i)},${y(loss)}`).join(" ")}"/>
      ${losses.map((loss, i) => `<rect class="dot" x="${x(i) - 2}" y="${y(loss) - 2}" width="4" height="4"/>`).join("")}
      <rect class="best" x="${x(best) - 6}" y="${y(low) - 6}" width="12" height="12"/>
      <rect class="pick" x="${x(picked) - 4}" y="${y(here.loss) - 4}" width="8" height="8"/>
      ${[0, 3, 6, 8, 10].map(i => `<text class="mid" x="${x(i)}" y="${TOP + PLOT + 19}">${SIZES[i]! >= 1000 ? "1T" : `${SIZES[i]}B`}</text>`).join("")}
      <text class="mid" x="${x(5)}" y="${TOP + PLOT + 32}">model size (parameters)</text>`;

    const verdict =
      picked === best
        ? "No other size in this list scores lower."
        : picked > best
          ? `The model is too big for this budget. ${size(SIZES[best]!)} parameters score ${(here.loss - low).toFixed(3)} lower.`
          : `The model is too small for this budget. ${size(SIZES[best]!)} parameters score ${(here.loss - low).toFixed(3)} lower.`;
    root.querySelector(".readout")!.textContent =
      `A model of ${size(billions)} parameters can train on ${tokens(here.d)} tokens, for a predicted loss of ${here.loss.toFixed(3)}. ${verdict}`;

    const fills = root.querySelectorAll<HTMLElement>(".fill");
    root.querySelectorAll("dd > span:last-child").forEach((cell, i) => {
      const value = i === 0 ? here.model : here.text;
      cell.textContent = value.toFixed(2);
      // A full bar is 1.0 of loss. The two largest values here are just under it.
      fills[i]!.style.width = `${Math.min(100, value * 100)}%`;
    });
  }
}

customElements.define("gr-compute-split", ComputeSplit);
