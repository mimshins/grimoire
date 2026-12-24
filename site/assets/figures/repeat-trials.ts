/**
 * <gr-repeat-trials> — how pass@k and pass^k part as k grows. The reader sets
 * the chance that one trial succeeds and the number of trials.
 *
 * Attributes: `p` (percent, 0 to 100 in steps of 5), `k` (1 to 10). A missing
 * or wrong attribute falls back to the default. The model assumes independent
 * trials of one task with a fixed chance.
 *
 * Authoring contract for interactive figures: docs/figures.md. The plot keeps
 * one aspect ratio and the readout reserves its tallest message.
 */
const CONTROLS = [
  {
    name: "p",
    label: "one trial succeeds",
    min: 0,
    max: 100,
    step: 5,
    fallback: 75,
    unit: "%",
  },
  {
    name: "k",
    label: "trials k",
    min: 1,
    max: 10,
    step: 1,
    fallback: 3,
    unit: "",
  },
];
const MAX_K = 10;
const LEFT = 40;
const RIGHT = 350;
const TOP = 12;
const BOTTOM = 172;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  output { display: inline-block; min-width: 4ch; color: var(--text); font-weight: 600; }
  input { width: 8rem; accent-color: var(--series-1); }
  input:focus-visible { outline: 2px solid var(--series-1); outline-offset: 2px; }
  .readout { margin: 0 0 0.75rem; min-height: 4.5em; color: var(--text); }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 0 0.75rem; margin: 0 0 0.75rem; }
  dt { display: flex; gap: 0.5rem; align-items: center; }
  dd { margin: 0; color: var(--text); font-weight: 600; }
  .key { width: 1.5rem; border-top: 2px dashed var(--series-2); }
  .key.any { border-top: 2px solid var(--series-1); }
  svg { display: block; width: 100%; max-width: 34rem; height: auto; }
  text { fill: var(--muted); font: 0.6875rem var(--font-mono); }
  .grid { stroke: var(--border); fill: none; }
  .line { fill: none; stroke-width: 2; stroke: var(--series-2); stroke-dasharray: 5 4; }
  .line.any { stroke: var(--series-1); stroke-dasharray: none; }
  .mark { stroke: var(--text); stroke-dasharray: 2 3; }
  .dot { fill: var(--surface); stroke: var(--series-2); stroke-width: 2; }
  .dot.any { fill: var(--series-1); stroke: var(--series-1); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } text { font-size: 0.875rem; } }
  @media print { .controls { display: none; } }
`);

const x = (k: number) => LEFT + ((k - 1) / (MAX_K - 1)) * (RIGHT - LEFT);
const y = (share: number) => BOTTOM - share * (BOTTOM - TOP);
const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
const points = (value: (k: number) => number) =>
  Array.from(
    { length: MAX_K },
    (_, i) => `${x(i + 1).toFixed(1)},${y(value(i + 1)).toFixed(1)}`,
  ).join(" ");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${CONTROLS.map(c => `<label>${c.label} <input type="range" data-name="${c.name}" min="${c.min}" max="${c.max}" step="${c.step}"><output></output></label>`).join("")}
  </div>
  <p class="readout" role="status"></p>
  <dl>
    <dt><span class="key any"></span>pass@k, at least one succeeds</dt><dd class="any-value"></dd>
    <dt><span class="key"></span>pass^k, all succeed</dt><dd class="all-value"></dd>
  </dl>
  <svg viewBox="0 0 360 204" role="img" aria-label="pass@k and pass^k for k from 1 to 10">
    ${[0, 0.5, 1].map(s => `<path class="grid" d="M${LEFT} ${y(s)}H${RIGHT}"/><text x="${LEFT - 6}" y="${y(s) + 4}" text-anchor="end">${s * 100}%</text>`).join("")}
    ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(k => `<text x="${x(k)}" y="${BOTTOM + 14}" text-anchor="middle">${k}</text>`).join("")}
    <text x="${(LEFT + RIGHT) / 2}" y="${BOTTOM + 29}" text-anchor="middle">trials k</text>
    <path class="mark"/>
    <polyline class="line any"/>
    <polyline class="line"/>
    <rect class="dot any" width="7" height="7"/>
    <circle class="dot" r="4"/>
  </svg>`;

class RepeatTrials extends HTMLElement {
  declare inputs: HTMLInputElement[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.inputs = [...root.querySelectorAll("input")];
    for (const [i, c] of CONTROLS.entries()) {
      const asked = Number(this.getAttribute(c.name) ?? Number.NaN);
      const valid =
        asked >= c.min && asked <= c.max && (asked - c.min) % c.step === 0;
      this.inputs[i].value = String(valid ? asked : c.fallback);
    }
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const [pct, k] = this.inputs.map(i => Number(i.value));
    const outputs = root.querySelectorAll("output");
    for (const [i, c] of CONTROLS.entries()) {
      outputs[i].textContent = `${this.inputs[i].value}${c.unit}`;
    }
    const p = pct / 100;
    const any = (n: number) => 1 - (1 - p) ** n;
    const all = (n: number) => p ** n;

    root.querySelector(".any-value")!.textContent = percent(any(k));
    root.querySelector(".all-value")!.textContent = percent(all(k));
    const [anyLine, allLine] = root.querySelectorAll("polyline");
    anyLine.setAttribute("points", points(any));
    allLine.setAttribute("points", points(all));
    root.querySelector(".mark")!.setAttribute("d", `M${x(k)} ${TOP}V${BOTTOM}`);
    const square = root.querySelector("rect")!;
    square.setAttribute("x", String(x(k) - 3.5));
    square.setAttribute("y", String(y(any(k)) - 3.5));
    const circle = root.querySelector("circle")!;
    circle.setAttribute("cx", String(x(k)));
    circle.setAttribute("cy", String(y(all(k))));

    root.querySelector(".readout")!.textContent =
      `With a ${pct}% chance per trial and k = ${k}, at least one trial succeeds ${percent(any(k))} of the time, and all of them succeed ${percent(all(k))} of the time.`;
  }
}

customElements.define("gr-repeat-trials", RepeatTrials);
