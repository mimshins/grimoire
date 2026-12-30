/**
 * <gr-growth-crossover> — two cost functions, each a growth class times a
 * constant, plotted on log-log axes. Move n and find where they cross. Costs
 * are counted steps from the formula, not measured time.
 *
 * Attributes: `a`, `b` (growth class of each algorithm), `a-factor`,
 * `b-factor` (steps per unit of growth).
 */
const CLASSES: Record<string, (n: number) => number> = {
  "1": () => 1,
  "log n": n => Math.log2(n),
  n: n => n,
  "n log n": n => n * Math.log2(n),
  "n²": n => n * n,
};
const FACTORS = [1, 2, 10, 40, 100, 1000, 10000];
const MAX_LOG = 20;
const MAX_N = 2 ** MAX_LOG;
const TOP = 16; // powers of ten on the value axis: 10000 * (2^20)^2 is about 1e16
const W = 320;
const H = 200;
const LEFT = 36;
const BOTTOM = 18;

type Algorithm = { growth: string; factor: number };

const cost = (algorithm: Algorithm, n: number) =>
  algorithm.factor * CLASSES[algorithm.growth](n);
const x = (n: number) => LEFT + (Math.log2(n) / MAX_LOG) * (W - LEFT - 4);
const y = (value: number) =>
  H - BOTTOM - (Math.log10(Math.max(1, value)) / TOP) * (H - BOTTOM - 4);
const format = (value: number) =>
  value < 1e9
    ? Math.round(value).toLocaleString("en-US")
    : value.toExponential(1);

/** First n in 2..MAX_N where the cheaper side changes. The ratio of two of
 * these classes only rises or only falls, so there is at most one. */
function crossing(a: Algorithm, b: Algorithm) {
  const side = (n: number) => Math.sign(cost(a, n) - cost(b, n));
  // Two classes can tie at n = 2 and then part, which is not a crossing.
  const first = side(2) || side(3);
  if (side(MAX_N) === first) return null;
  let lo = 2;
  let hi = MAX_N;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (side(mid) === first) lo = mid;
    else hi = mid;
  }
  return hi;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; gap: 0.6rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .row { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  input { accent-color: var(--accent); flex: 1; min-width: 0; }
  .size { display: flex; }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  svg { display: block; width: 100%; max-width: 36rem; margin-inline: auto; height: auto; overflow: visible; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  text { fill: var(--text-2); font: 9px var(--font-mono); }
  .line { fill: none; stroke-width: 2; }
  .a { stroke: var(--series-1); }
  .b { stroke: var(--series-2); stroke-dasharray: 6 4; }
  .mark { fill: var(--text); }
  .now { stroke: var(--text); stroke-width: 1; }
  .cross { fill: none; stroke: var(--text); stroke-width: 2; }
  .readout { margin: 0.75rem 0 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const options = (values: (string | number)[]) =>
  values.map(value => `<option value="${value}">${value}</option>`).join("");

const picker = (id: string, name: string) => `
  <div class="row">
    <label>${name} grows as <select data-id="${id}">${options(Object.keys(CLASSES))}</select></label>
    <label>times <select data-id="${id}-factor">${options(FACTORS)}</select></label>
  </div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${picker("a", "A (solid)")}
    ${picker("b", "B (dashed)")}
    <label class="size">n <input type="range" min="1" max="${MAX_LOG}" step="0.1"></label>
  </div>
  <svg viewBox="0 0 ${W} ${H}" role="img"></svg>
  <p class="readout" role="status"></p>`;

class GrowthCrossover extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = (id: string) =>
      root.querySelector<HTMLSelectElement>(`[data-id="${id}"]`)!;
    const slider = root.querySelector("input")!;

    const initial = { a: "n²", "a-factor": "1", b: "n", "b-factor": "40" };
    for (const [id, fallback] of Object.entries(initial)) {
      const asked = this.getAttribute(id) ?? fallback;
      const control = select(id);
      control.value = asked;
      if (control.selectedIndex < 0) control.value = fallback;
    }
    slider.value = "4";

    const read = (id: string): Algorithm => ({
      growth: select(id).value,
      factor: Number(select(`${id}-factor`).value),
    });
    const render = () =>
      this.render(read("a"), read("b"), Number(slider.value));
    root.addEventListener("input", render);
    root.addEventListener("change", render);
    render();
  }

  render(a: Algorithm, b: Algorithm, log: number) {
    const root = this.shadowRoot!;
    const n = Math.round(2 ** log);
    const cross = crossing(a, b);
    const costA = cost(a, n);
    const costB = cost(b, n);

    const grid = [0, 4, 8, 12, 16]
      .map(power => {
        const at = y(10 ** power);
        return `<line class="grid" x1="${LEFT}" x2="${W - 4}" y1="${at}" y2="${at}"/><text x="${LEFT - 4}" y="${at + 3}" text-anchor="end">10^${power}</text>`;
      })
      .join("");
    const ticks = [2, 32, 1024, 32768, MAX_N]
      .map(
        value =>
          `<text x="${x(value)}" y="${H - 4}" text-anchor="${value === MAX_N ? "end" : "middle"}">${format(value)}</text>`,
      )
      .join("");
    const path = (algorithm: Algorithm) =>
      Array.from({ length: 77 }, (_, i) => {
        const size = 2 ** (1 + (i * (MAX_LOG - 1)) / 76);
        return `${i ? "L" : "M"}${x(size).toFixed(1)} ${y(cost(algorithm, size)).toFixed(1)}`;
      }).join("");
    // The letter of the costlier algorithm goes above, so the two never swap.
    const mark = (name: string, algorithm: Algorithm, above: boolean) =>
      `<rect class="mark" x="${x(n) - 3}" y="${y(cost(algorithm, n)) - 3}" width="6" height="6"/><text x="${x(n) + (n > 1000 ? -10 : 6)}" y="${y(cost(algorithm, n)) + (above ? -5 : 11)}">${name}</text>`;
    const ring = cross
      ? `<rect class="cross" x="${x(cross) - 6}" y="${y(cost(a, cross)) - 6}" width="12" height="12"/>`
      : "";

    const svg = root.querySelector("svg")!;
    svg.setAttribute(
      "aria-label",
      `Steps against n for A, ${a.factor} times ${a.growth}, and B, ${b.factor} times ${b.growth}.`,
    );
    svg.innerHTML = `${grid}${ticks}<path class="line a" d="${path(a)}"/><path class="line b" d="${path(b)}"/><line class="now" x1="${x(n)}" x2="${x(n)}" y1="4" y2="${H - BOTTOM}"/>${ring}${mark("A", a, costA >= costB)}${mark("B", b, costA < costB)}`;
    const cheaper =
      costA === costB
        ? "Both cost the same here."
        : `${costA < costB ? "A" : "B"} is cheaper here.`;
    const winner = cross && (cost(a, MAX_N) < cost(b, MAX_N) ? "A" : "B");
    const verdict = cross
      ? `From n = ${format(cross)} upward, ${winner} is never the more costly one.`
      : "The order never changes between n = 2 and n = 1,048,576.";
    root.querySelector(".readout")!.textContent =
      `At n = ${format(n)}, A takes ${format(costA)} steps and B takes ${format(costB)}. ${cheaper} ${verdict}`;
    root
      .querySelector("input")!
      .setAttribute("aria-valuetext", `n = ${format(n)}`);
  }
}

customElements.define("gr-growth-crossover", GrowthCrossover);
