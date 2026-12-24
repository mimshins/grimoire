/**
 * <gr-judge-correction> — a pass-or-fail judge with known error rates. Set the
 * true pass rate and the two rates of the judge, and compare the pass rate the
 * judge reports with the corrected one and its 95% interval. A grid of 100
 * answers shows each case: the mark is the truth, the fill is the verdict.
 *
 * Attributes: `truth`, `passes-good`, `fails-bad` (whole percentages).
 * The math is checked in scripts/experiments/llm-as-judge.ts.
 */
const OUTPUTS = 2000;
const Z = 1.96;

const SLIDERS = [
  { name: "truth", text: "true pass rate", min: 0, initial: 85 },
  { name: "passes-good", text: "passes a good answer", min: 50, initial: 90 },
  { name: "fails-bad", text: "fails a bad answer", min: 50, initial: 70 },
] as const;

const clip = (value: number) => Math.min(1, Math.max(0, value));
const pct = (value: number) => `${(100 * value).toFixed(1)}%`;

/** The 95% interval of Lee et al. (2026), equations 6 to 8. */
function interval(p: number, q1: number, q0: number, labels: number) {
  const n = OUTPUTS + Z * Z;
  const m = labels + 2;
  const pAdj = (OUTPUTS * p + (Z * Z) / 2) / n;
  const q1Adj = (labels * q1 + 1) / m;
  const q0Adj = (labels * q0 + 1) / m;
  const j = q0Adj + q1Adj - 1;
  const theta = (pAdj + q0Adj - 1) / j;
  const var1 = (q1Adj * (1 - q1Adj)) / m;
  const var0 = (q0Adj * (1 - q0Adj)) / m;
  const shift = 2 * Z * Z * (-(1 - theta) * var0 + theta * var1);
  const half =
    (Z *
      Math.sqrt(
        (pAdj * (1 - pAdj)) / n + (1 - theta) ** 2 * var0 + theta ** 2 * var1,
      )) /
    j;
  return [clip(theta + shift - half), clip(theta + shift + half)] as const;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 0.6rem 1.25rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.3rem; min-width: 0; }
  label b { font-weight: 600; color: var(--text); font-variant-numeric: tabular-nums; }
  input { width: 100%; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  .grid { display: grid; grid-template-columns: repeat(10, 1fr); gap: 2px; }
  .cell { display: grid; place-items: center; aspect-ratio: 1; border: 1px solid var(--border-strong); color: var(--text); font-size: 0.7rem; line-height: 1; }
  .cell.passed { background: var(--text); border-color: var(--text); color: var(--surface); }
  ul { list-style: none; margin: 0.6rem 0 0; padding: 0; font-variant-numeric: tabular-nums; }
  li { display: flex; gap: 0.5rem; align-items: center; }
  li .cell { width: 1rem; flex: none; }
  .rows { display: grid; gap: 0.9rem; font-variant-numeric: tabular-nums; }
  .row span { display: flex; justify-content: space-between; gap: 0.5rem; }
  .row b { color: var(--text); white-space: nowrap; }
  .track { position: relative; height: 0.9rem; margin-top: 0.25rem; background: var(--surface-2); }
  .bar { display: block; height: 100%; background: var(--series-1); }
  .row.reported .bar { background: var(--series-2); }
  .whisker { position: absolute; box-sizing: border-box; top: -3px; bottom: -3px; border: solid var(--text); border-width: 0 2px; }
  .whisker::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; border-top: 2px solid var(--text); }
  .range { min-height: 1.5em; margin: 0.3rem 0 0; }
  .readout { margin: 1rem 0 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .grid, ul { max-width: 15rem; margin-inline: auto; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${SLIDERS.map(
      slider =>
        `<label><span>${slider.text} <b data-out="${slider.name}"></b></span><input type="range" name="${slider.name}" min="${slider.min}" max="100" step="1"></label>`,
    ).join("")}
    <label>labels of each kind
      <select name="labels">
        <option value="30">30</option>
        <option value="100" selected>100</option>
        <option value="1000">1000</option>
      </select>
    </label>
  </div>
  <div class="stage">
    <div>
      <div class="grid" role="img"></div>
      <ul></ul>
    </div>
    <div>
      <div class="rows">
        ${["true", "reported", "corrected"]
          .map(
            key =>
              `<div class="row ${key}"><span>${key === "true" ? "True pass rate" : key === "reported" ? "Judge reports" : "Corrected"}<b></b></span><div class="track"><i class="bar"></i>${key === "corrected" ? '<i class="whisker"></i>' : ""}</div></div>`,
          )
          .join("")}
      </div>
      <p class="range"></p>
      <p class="readout" role="status"></p>
    </div>
  </div>`;

class JudgeCorrection extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    for (const slider of SLIDERS) {
      const asked = Math.round(Number(this.getAttribute(slider.name) ?? NaN));
      const value = Number.isNaN(asked) ? slider.initial : asked;
      root.querySelector<HTMLInputElement>(`[name="${slider.name}"]`)!.value =
        String(Math.max(slider.min, Math.min(100, value)));
    }
    root.addEventListener("input", () => this.render());
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const read = (name: string) =>
      Number(root.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value);
    for (const { name } of SLIDERS) {
      root.querySelector(`[data-out="${name}"]`)!.textContent =
        `${read(name)}%`;
    }
    const good = read("truth");
    const q1 = read("passes-good") / 100;
    const q0 = read("fails-bad") / 100;
    const labels = Number(root.querySelector("select")!.value);
    const truth = good / 100;
    const p = truth * q1 + (1 - truth) * (1 - q0);
    const usable = q1 + q0 > 1;

    const goodPassed = Math.round(good * q1);
    const badPassed = Math.round((100 - good) * (1 - q0));
    const kinds = [
      ["✓", true, goodPassed, "good, passed"],
      ["✓", false, good - goodPassed, "good, failed"],
      ["✗", true, badPassed, "bad, passed"],
      ["✗", false, 100 - good - badPassed, "bad, failed"],
    ] as const;
    const cell = (mark: string, passed: boolean) =>
      `<span class="cell${passed ? " passed" : ""}" aria-hidden="true">${mark}</span>`;
    const grid = root.querySelector(".grid")!;
    grid.innerHTML = kinds
      .map(([mark, passed, count]) => cell(mark, passed).repeat(count))
      .join("");
    grid.setAttribute(
      "aria-label",
      `100 answers: ${kinds.map(kind => `${kind[2]} ${kind[3]}`).join(", ")}.`,
    );
    root.querySelector("ul")!.innerHTML = kinds
      .map(
        ([mark, passed, count, text]) =>
          `<li>${cell(mark, passed)}<span>${text}: ${count}</span></li>`,
      )
      .join("");

    const set = (key: string, value: number | null) => {
      const row = root.querySelector(`.row.${key}`)!;
      row.querySelector("b")!.textContent =
        value === null ? "no value" : pct(value);
      row.querySelector<HTMLElement>(".bar")!.style.width =
        `${100 * (value ?? 0)}%`;
    };
    set("true", truth);
    set("reported", p);
    set("corrected", usable ? truth : null);

    const whisker = root.querySelector<HTMLElement>(".whisker")!;
    const [low, high] = usable ? interval(p, q1, q0, labels) : [0, 0];
    whisker.hidden = !usable;
    whisker.style.left = `min(${100 * low}%, calc(100% - 4px))`;
    whisker.style.width = `${100 * (high - low)}%`;
    root.querySelector(".range")!.textContent = usable
      ? `95% interval: ${pct(low)} to ${pct(high)}`
      : "95% interval: none";

    const gap = 100 * (p - truth);
    const off =
      Math.abs(gap) < 0.05
        ? "matches the truth here"
        : `is ${Math.abs(gap).toFixed(1)} points too ${gap > 0 ? "high" : "low"}`;
    root.querySelector(".readout")!.textContent = usable
      ? `The judge reports ${pct(p)}, which ${off}. Correction recovers ${pct(truth)}, and a real change of 10 points shows up as ${(10 * (q1 + q0 - 1)).toFixed(1)}.`
      : "This judge passes good and bad answers equally often, so its pass rate says nothing and no correction exists.";
  }
}

customElements.define("gr-judge-correction", JudgeCorrection);
