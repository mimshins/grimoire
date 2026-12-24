/**
 * <gr-answer-threshold> — move an abstention threshold over 1,000 labeled
 * questions and see right, wrong, and declined answers and the total cost. The
 * counts are the givens of the Hallucination entry's worked example
 * (`scripts/experiments/hallucination.ts`), not measurements of a model.
 *
 * Attributes: `threshold` (initial, 0 to 1 in tenths).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const ASKED = [20, 30, 40, 50, 70, 90, 110, 130, 180, 280];
const CORRECT = [1, 3, 7, 13, 25, 41, 62, 88, 140, 258];
const RIGHT_COST = 1;
const DECLINE_COST = 9;
const WRONG_COSTS = [11, 41, 201];

const BASE = 170;
const SCALE = 0.55;
const STEP = 32;

function outcome(from: number, wrongCost: number) {
  let right = 0;
  let wrong = 0;
  let declined = 0;
  ASKED.forEach((count, band) => {
    if (band < from) declined += count;
    else {
      right += CORRECT[band];
      wrong += count - CORRECT[band];
    }
  });
  const cost = right * RIGHT_COST + wrong * wrongCost + declined * DECLINE_COST;
  return { right, wrong, declined, cost };
}

const number = (value: number) => value.toLocaleString("en-US");
const score = (band: number) => (band / 10).toFixed(1);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  input { accent-color: var(--accent); width: 9rem; cursor: pointer; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { color: var(--text); min-width: 3ch; }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; margin-inline: auto; }
  .right { fill: var(--series-1); }
  .wrong { fill: url(#hatch); stroke: var(--series-2); stroke-width: 1; }
  .declined { fill: none; stroke: var(--border-strong); stroke-width: 1; stroke-dasharray: 3 2; }
  .hatch { stroke: var(--series-2); stroke-width: 2; }
  .axis { stroke: var(--border-strong); stroke-width: 1; }
  .cut { stroke: var(--text); stroke-width: 1.5; }
  text { fill: var(--text-2); font: 10px var(--font-mono); text-anchor: middle; }
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: 0.5rem 1rem; margin: 1rem 0; font-variant-numeric: tabular-nums; }
  dt { display: flex; gap: 0.4rem; align-items: center; }
  dd { margin: 0; color: var(--text); font-size: 1rem; }
  i { flex: none; width: 10px; height: 10px; box-sizing: border-box; }
  .k-right { background: var(--series-1); }
  .k-wrong { border: 1px solid var(--series-2); background: var(--series-2); height: 4px; }
  .k-declined { border: 1px dashed var(--border-strong); }
  p { margin: 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>threshold <input type="range" min="0" max="10" step="1"><output></output></label>
    <label>a wrong answer costs <select>${WRONG_COSTS.map(cost => `<option value="${cost}">${cost} min</option>`).join("")}</select></label>
  </div>
  <svg viewBox="0 0 320 202" role="img">
    <defs><pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch" x1="0" y1="0" x2="0" y2="5"/></pattern></defs>
    <g></g>
    <line class="axis" x1="0" y1="${BASE}" x2="320" y2="${BASE}"/>
    <line class="cut" y1="4" y2="${BASE + 6}"/>
    ${ASKED.map((_, band) => `<text x="${band * STEP + 16}" y="${BASE + 16}">${score(band)}</text>`).join("")}
    <text x="160" y="${BASE + 29}">confidence score, lower edge of each band</text>
  </svg>
  <dl>
    <div><dt><i class="k-right"></i>right</dt><dd data-key="right"></dd></div>
    <div><dt><i class="k-wrong"></i>wrong</dt><dd data-key="wrong"></dd></div>
    <div><dt><i class="k-declined"></i>declined</dt><dd data-key="declined"></dd></div>
    <div><dt>total cost</dt><dd data-key="cost"></dd></div>
  </dl>
  <p role="status"></p>`;

class AnswerThreshold extends HTMLElement {
  declare from: number;
  declare wrongCost: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const asked = Number(this.getAttribute("threshold") ?? 0.5);
    this.from = Number.isFinite(asked)
      ? Math.max(0, Math.min(10, Math.round(asked * 10)))
      : 5;
    this.wrongCost = 41;

    const range = root.querySelector("input")!;
    const select = root.querySelector("select")!;
    range.value = String(this.from);
    select.value = String(this.wrongCost);
    range.addEventListener("input", () => {
      this.from = Number(range.value);
      this.render();
    });
    select.addEventListener("change", () => {
      this.wrongCost = Number(select.value);
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const now = outcome(this.from, this.wrongCost);
    const costs = Array.from(
      { length: 11 },
      (_, from) => outcome(from, this.wrongCost).cost,
    );
    const best = costs.indexOf(Math.min(...costs));

    root.querySelector("g")!.innerHTML = ASKED.map((count, band) => {
      const x = band * STEP + 5;
      const height = count * SCALE;
      if (band < this.from) {
        return `<rect class="declined" x="${x}" y="${BASE - height}" width="22" height="${height}"/>`;
      }
      const right = CORRECT[band] * SCALE;
      return `<rect class="right" x="${x}" y="${BASE - right}" width="22" height="${right}"/><rect class="wrong" x="${x}" y="${BASE - height}" width="22" height="${height - right}"/>`;
    }).join("");

    const cut = root.querySelector(".cut")!;
    const at = String(Math.max(1, Math.min(319, this.from * STEP)));
    cut.setAttribute("x1", at);
    cut.setAttribute("x2", at);

    const label =
      this.from === 10 ? "decline all" : `${score(this.from)} and up`;
    root.querySelector("output")!.textContent = score(this.from);
    root
      .querySelector("input")!
      .setAttribute("aria-valuetext", `${score(this.from)}, ${label}`);
    root
      .querySelector("svg")!
      .setAttribute(
        "aria-label",
        `Ten confidence bands. Threshold ${score(this.from)}: ${now.right} right, ${now.wrong} wrong, ${now.declined} declined.`,
      );
    for (const key of ["right", "wrong", "declined", "cost"] as const) {
      const unit = key === "cost" ? " min" : "";
      root.querySelector(`[data-key="${key}"]`)!.textContent =
        number(now[key]) + unit;
    }

    const rule =
      this.from === 10
        ? "Declining every question"
        : `Answering at score ${score(this.from)} and up`;
    const bestText = best === 10 ? "declining everything" : score(best);
    const verdict =
      now.cost === costs[best]
        ? "That is the cheapest threshold for this price of a wrong answer."
        : `The cheapest threshold here is ${bestText}, at ${number(costs[best])} minutes.`;
    root.querySelector("p")!.textContent =
      `${rule} costs ${number(now.cost)} minutes per 1,000 questions. ${verdict}`;
  }
}

customElements.define("gr-answer-threshold", AnswerThreshold);
