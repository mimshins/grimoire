/**
 * <gr-step-compounding> — how the chance that a whole task succeeds falls as
 * steps are added, with and without a check on each step. The reader sets the
 * per-step success, the number of steps, and how often the check catches a
 * wrong result or flags a right one.
 *
 * Attributes: `step` (percent), `steps`, `catch` (percent), `alarm` (percent).
 * An attribute that is not one of the listed options falls back to the default.
 * The model is the one in `scripts/experiments/agents-and-workflows.ts`: a
 * flagged step is redone once and the redo is accepted.
 *
 * Authoring contract for interactive figures: docs/figures.md. The plot keeps
 * one aspect ratio and the readout reserves its tallest message.
 */
const CONTROLS = [
  {
    name: "step",
    label: "step success",
    unit: "%",
    options: [90, 95, 98, 99, 99.9],
    fallback: 95,
  },
  {
    name: "steps",
    label: "steps",
    unit: "",
    options: [1, 3, 5, 10, 20, 50],
    fallback: 20,
  },
  {
    name: "catch",
    label: "check catches",
    unit: "%",
    options: [0, 20, 50, 80, 95, 100],
    fallback: 80,
  },
  {
    name: "alarm",
    label: "false alarms",
    unit: "%",
    options: [0, 5, 10, 30],
    fallback: 0,
  },
];
const MAX_STEPS = 50;
const LEFT = 40;
const RIGHT = 350;
const TOP = 12;
const BOTTOM = 172;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  .readout { margin: 0 0 0.75rem; min-height: 4.5em; color: var(--text); }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 0 0.75rem; margin: 0 0 0.75rem; }
  dt { display: flex; gap: 0.5rem; align-items: center; }
  dd { margin: 0; color: var(--text); font-weight: 600; }
  .key { width: 1.5rem; border-top: 2px dashed var(--series-2); }
  .key.on { border-top: 2px solid var(--series-1); }
  svg { display: block; width: 100%; max-width: 34rem; height: auto; }
  text { fill: var(--muted); font: 0.6875rem var(--font-mono); }
  .grid { stroke: var(--border); fill: none; }
  .line { fill: none; stroke-width: 2; stroke: var(--series-2); stroke-dasharray: 5 4; }
  .line.on { stroke: var(--series-1); stroke-dasharray: none; }
  .mark { stroke: var(--text); stroke-dasharray: 2 3; }
  .dot { fill: var(--surface); stroke: var(--series-2); stroke-width: 2; }
  .dot.on { fill: var(--series-1); stroke: var(--series-1); }
  @media (max-width: 34rem) {
    .controls { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem; }
    label { display: grid; gap: 0.25rem; }
    .readout { min-height: 9em; }
    text { font-size: 0.875rem; }
  }
  @media print { .controls { display: none; } }
`);

const x = (n: number) => LEFT + ((n - 1) / (MAX_STEPS - 1)) * (RIGHT - LEFT);
const y = (share: number) => BOTTOM - share * (BOTTOM - TOP);
const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
const curve = (step: number) =>
  Array.from(
    { length: MAX_STEPS },
    (_, i) => `${x(i + 1).toFixed(1)},${y(step ** (i + 1)).toFixed(1)}`,
  ).join(" ");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${CONTROLS.map(
      c =>
        `<label>${c.label} <select data-name="${c.name}">${c.options.map(o => `<option value="${o}">${o}${c.unit}</option>`).join("")}</select></label>`,
    ).join("")}
  </div>
  <p class="readout" role="status"></p>
  <dl>
    <dt><span class="key"></span>no check</dt><dd class="plain"></dd>
    <dt><span class="key on"></span>with check</dt><dd class="checked"></dd>
  </dl>
  <svg viewBox="0 0 360 204" role="img" aria-label="Chance that the whole task succeeds, by number of steps">
    ${[0, 0.5, 1].map(s => `<path class="grid" d="M${LEFT} ${y(s)}H${RIGHT}"/><text x="${LEFT - 6}" y="${y(s) + 4}" text-anchor="end">${s * 100}%</text>`).join("")}
    ${[1, 10, 20, 30, 40, 50].map(n => `<text x="${x(n)}" y="${BOTTOM + 14}" text-anchor="middle">${n}</text>`).join("")}
    <text x="${(LEFT + RIGHT) / 2}" y="${BOTTOM + 29}" text-anchor="middle">steps in the task</text>
    <path class="mark"/>
    <polyline class="line"/>
    <polyline class="line on"/>
    <rect class="dot" width="9" height="9"/>
    <rect class="dot on" width="6" height="6"/>
  </svg>`;

class StepCompounding extends HTMLElement {
  declare selects: HTMLSelectElement[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.selects = [...root.querySelectorAll("select")];
    for (const [i, control] of CONTROLS.entries()) {
      const asked = Number(this.getAttribute(control.name) ?? Number.NaN);
      this.selects[i].value = String(
        control.options.includes(asked) ? asked : control.fallback,
      );
    }
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const [stepPct, steps, catchPct, alarmPct] = this.selects.map(s =>
      Number(s.value),
    );
    const p = stepPct / 100;
    const c = catchPct / 100;
    const f = alarmPct / 100;
    // Right and not flagged, or flagged (rightly or not) and right on the redo.
    const q = p * (1 - f) + (p * f + (1 - p) * c) * p;
    const plain = p ** steps;
    const checked = q ** steps;

    root.querySelector(".plain")!.textContent = percent(plain);
    root.querySelector(".checked")!.textContent = percent(checked);
    const [bare, on] = root.querySelectorAll("polyline");
    bare.setAttribute("points", curve(p));
    on.setAttribute("points", curve(q));
    root
      .querySelector(".mark")!
      .setAttribute("d", `M${x(steps)} ${TOP}V${BOTTOM}`);
    const [outline, filled] = root.querySelectorAll("rect");
    outline.setAttribute("x", String(x(steps) - 4.5));
    outline.setAttribute("y", String(y(plain) - 4.5));
    filled.setAttribute("x", String(x(steps) - 3));
    filled.setAttribute("y", String(y(checked) - 3));

    const verdict =
      c === f
        ? "The two rates are equal, so the curves overlap."
        : c < f
          ? "The check lowers the chance of success."
          : `The check raises each step to ${percent(q)}.`;
    root.querySelector(".readout")!.textContent =
      `With ${steps} ${steps === 1 ? "step" : "steps"} at ${stepPct}% each, the task succeeds ${percent(plain)} of the time without a check and ${percent(checked)} with it. ${verdict}`;
  }
}

customElements.define("gr-step-compounding", StepCompounding);
