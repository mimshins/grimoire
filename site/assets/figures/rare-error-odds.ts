/**
 * <gr-rare-error-odds> — what a sample rate does to a rare error and to a 75th
 * percentile. Both results come from a formula, not from a simulation. Load
 * times are assumed lognormal (median 1,800 ms, sigma 0.6).
 *
 * Attributes: `sessions` (per day), `rate` (one affected session in `rate`),
 * `sample` (percent kept), `slice` (percent of traffic in the segment).
 */
const SELECTS = {
  sessions: {
    label: "Sessions a day",
    fallback: 200_000,
    options: [10_000, 200_000, 1_000_000],
  },
  rate: {
    label: "Error hits",
    fallback: 10_000,
    options: [10_000, 1_000, 100],
  },
  sample: { label: "Sample", fallback: 10, options: [1, 10, 50, 100] },
  slice: { label: "Slice", fallback: 1, options: [100, 10, 1] },
};
type Name = keyof typeof SELECTS;

const format = (n: number) => n.toLocaleString("en-US");
const optionText: Record<Name, (n: number) => string> = {
  sessions: format,
  rate: n => `1 in ${format(n)}`,
  sample: n => `${n}%`,
  slice: n => (n === 100 ? "all traffic" : `${n}% of traffic`),
};

// Inverse of the standard normal CDF (Acklam's rational approximation).
function z(p: number): number {
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269,
    -30.66479806614716, 2.506628277459239,
  ];
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866,
    66.80131188771972, -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    0.007784695709041462, 0.3224671290700398, 2.445134137142996,
    3.754408661907416,
  ];
  const poly = (k: number[], x: number) => k.reduce((sum, v) => sum * x + v, 0);
  if (p < 0.02425 || p > 0.97575) {
    const q = Math.sqrt(-2 * Math.log(Math.min(p, 1 - p)));
    const tail = poly(c, q) / (poly(d, q) * q + 1);
    return p < 0.5 ? tail : -tail;
  }
  const q = p - 0.5;
  return (poly(a, q * q) * q) / (poly(b, q * q) * q * q + 1);
}

const quantile = (p: number) => 1800 * Math.exp(0.6 * z(p));
const TRUE_P75 = quantile(0.75);
const LIMIT = 2500;
const MIN = 1500;
const MAX = 4500;
const x = (ms: number) =>
  10 + ((Math.min(MAX, Math.max(MIN, ms)) - MIN) / (MAX - MIN)) * 300;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: 0.5rem 0.75rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.25rem; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  h4 { margin: 0 0 0.5rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  .days { display: grid; grid-template-columns: repeat(20, 1fr); gap: 2px; max-width: 24rem; }
  .days i { aspect-ratio: 1; box-shadow: inset 0 0 0 1px var(--border-strong); }
  .days i.hit { background: var(--series-1); box-shadow: none; }
  p { margin: 0.5rem 0 0; }
  .found { min-height: 4.5em; margin-bottom: 1.1rem; }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; }
  svg text { font: 10px var(--font-mono); fill: var(--text); }
  .axis { stroke: var(--border-strong); stroke-width: 1; }
  .limit { stroke: var(--text); stroke-width: 1; stroke-dasharray: 3 3; }
  .range { stroke: var(--series-2); stroke-width: 6; }
  .cap { stroke: var(--text); stroke-width: 2; }
  .truth { fill: var(--text); }
  .readout { margin: 0.75rem 0 0; min-height: 9em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

class RareErrorOdds extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const controls = (Object.keys(SELECTS) as Name[])
      .map(name => {
        const { label, fallback, options } = SELECTS[name];
        const asked = Number(this.getAttribute(name));
        const chosen = options.includes(asked) ? asked : fallback;
        const list = options
          .map(
            n =>
              `<option value="${n}"${n === chosen ? " selected" : ""}>${optionText[name](n)}</option>`,
          )
          .join("");
        return `<label>${label}<select name="${name}">${list}</select></label>`;
      })
      .join("");
    root.innerHTML = `
      <div class="controls">${controls}</div>
      <h4>The rare error: 100 days like this one</h4>
      <div class="days" aria-hidden="true">${"<i></i>".repeat(100)}</div>
      <p class="found"></p>
      <h4>The 75th percentile of load time</h4>
      <svg viewBox="0 0 320 76" role="img">
        <line class="axis" x1="10" x2="310" y1="50" y2="50"/>
        ${[1500, 2500, 3500, 4500].map(ms => `<text x="${x(ms)}" y="70" text-anchor="${ms === 1500 ? "start" : ms === 4500 ? "end" : "middle"}">${format(ms)} ms</text>`).join("")}
        <line class="limit" x1="${x(LIMIT)}" x2="${x(LIMIT)}" y1="14" y2="56"/>
        <text x="${x(LIMIT) - 4}" y="10" text-anchor="end">good limit</text>
        <path class="truth" d="M${x(TRUE_P75)} 30 l-5 -9 h10 z"/>
        <text x="${x(TRUE_P75) + 7}" y="25">true value</text>
        <g class="estimate"><line class="range" y1="40" y2="40"/><line class="cap low" y1="33" y2="47"/><line class="cap high" y1="33" y2="47"/></g>
      </svg>
      <p class="readout" role="status"></p>`;
    root.addEventListener("change", () => this.update());
    this.update();
  }

  update() {
    const root = this.shadowRoot!;
    const value = (name: Name) =>
      Number(root.querySelector<HTMLSelectElement>(`[name="${name}"]`)!.value);
    const affected = value("sessions") / value("rate");
    const sample = value("sample") / 100;
    const seen = 1 - (1 - sample) ** affected;
    // Never round a near miss up to certainty.
    const hits = seen === 1 ? 100 : Math.min(99, Math.round(seen * 100));
    root
      .querySelectorAll(".days i")
      .forEach((cell, i) => cell.classList.toggle("hit", i < hits));
    const odds =
      seen === 1 ? "all 100" : seen > 0.995 ? "more than 99" : `about ${hits}`;
    root.querySelector(".found")!.textContent =
      `${format(affected)} ${affected === 1 ? "session a day hits" : "sessions a day hit"} the error. On ${odds} ${hits === 1 ? "day" : "days"} in 100, the sample holds at least one of them (filled squares).`;

    const n = Math.round(value("sessions") * sample * (value("slice") / 100));
    const half = 1.96 * Math.sqrt((0.75 * 0.25) / n);
    const low = quantile(0.75 - half);
    const high = quantile(0.75 + half);
    const enough = n >= 30;
    const estimate = root.querySelector<SVGGElement>(".estimate")!;
    estimate.style.visibility = enough ? "visible" : "hidden";
    let verdict = `This slice has ${format(n)} sampled ${n === 1 ? "session" : "sessions"}. That is too few for this estimate (under 30).`;
    if (enough) {
      const range = estimate.querySelector(".range")!;
      range.setAttribute("x1", String(x(low)));
      range.setAttribute("x2", String(x(high)));
      for (const [name, ms] of [
        ["low", low],
        ["high", high],
      ] as const) {
        const cap = estimate.querySelector(`.${name}`)!;
        cap.setAttribute("x1", String(x(ms)));
        cap.setAttribute("x2", String(x(ms)));
      }
      const call =
        low > LIMIT
          ? "All of it is above 2,500 ms, so the slice fails."
          : high < LIMIT
            ? "All of it is below 2,500 ms, so the slice passes."
            : "It includes 2,500 ms, so this sample cannot say pass or fail.";
      verdict = `This slice has ${format(n)} sampled sessions. Their 75th percentile lands between ${format(Math.round(low))} and ${format(Math.round(high))} ms, 95 times in 100. ${call}`;
    }
    root.querySelector(".readout")!.textContent = verdict;
    root.querySelector("svg")!.setAttribute("aria-label", verdict);
  }
}

customElements.define("gr-rare-error-odds", RareErrorOdds);
