/**
 * <gr-failover-timeline> — one outage on a fixed time axis, and the stall that
 * the same settings mistake for one. The upper track is a real crash: detect,
 * decide and promote, redirect, laid end to end. The lower track is a primary
 * that only stalls. Both carry the detection window as an outlined box — a
 * crash is noticed somewhere inside it, and a stall that ends before it is
 * ignored. Position carries the meaning; every value is also written as text.
 *
 * Model: a heartbeat every `interval` seconds, dead after `misses` in a row, so
 * the window runs from (misses − 1) × interval to misses × interval.
 *
 * Attributes (initial values): `interval`, `misses`, `redirect`, `stall`, and
 * `promote` (seconds to decide and promote, fixed while the figure runs).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in one bar at the top and every row has a reserved size, so nothing shifts.
 */
type Setting = "interval" | "misses" | "redirect" | "stall";
type Control = {
  id: Setting;
  name: string;
  min: number;
  max: number;
  unit: string;
};

const CONTROLS: Control[] = [
  { id: "interval", name: "Heartbeat interval", min: 1, max: 5, unit: " s" },
  { id: "misses", name: "Missed before dead", min: 1, max: 10, unit: "" },
  { id: "redirect", name: "Redirect delay", min: 0, max: 60, unit: " s" },
  { id: "stall", name: "Stall length", min: 0, max: 60, unit: " s" },
];
const DEFAULTS = { interval: 2, misses: 3, redirect: 5, stall: 5, promote: 10 };
const PARTS = [
  ["detect", "1 Detect"],
  ["promote", "2 Decide and promote"],
  ["redirect", "3 Redirect"],
  ["window", "Detection window"],
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0.6rem 1.25rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.1rem 0.5rem; }
  label span, label output { white-space: nowrap; overflow: hidden; }
  label output { color: var(--text); font-variant-numeric: tabular-nums; }
  input { grid-column: 1 / -1; width: 100%; margin: 0; accent-color: var(--accent); }
  button { justify-self: start; font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  .row { margin-bottom: 0.9rem; }
  .row > span { display: block; height: 1.5em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
  .name { color: var(--text); font-weight: 600; }
  .track { position: relative; display: flex; height: 18px; margin-top: 0.45rem; background: var(--chart-cell); }
  .seg { flex: none; height: 100%; box-shadow: inset -1px 0 0 var(--surface); }
  .seg--detect, .mark--detect { background: var(--series-1); }
  .seg--promote, .mark--promote { background: var(--series-2); }
  .seg--redirect, .mark--redirect { background: var(--series-3); }
  .stall { position: absolute; left: 0; top: 4px; bottom: 4px; box-sizing: border-box; border: 1px solid var(--text-2); }
  .stall--may { background: var(--attention); border-color: var(--attention); }
  .stall--hit { background: var(--critical); border-color: var(--critical); }
  .window { position: absolute; top: -4px; bottom: -4px; box-sizing: border-box; min-width: 3px; border: 1px solid var(--text); }
  .axis { position: relative; height: 1.5em; margin-bottom: 0.9rem; color: var(--muted); font-variant-numeric: tabular-nums; }
  .axis span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
  .axis span:first-child { transform: none; }
  .axis span.end { left: auto; right: 0; transform: none; }
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.6rem 1.5rem; margin: 0; padding-top: 0.8rem; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  dt { display: flex; gap: 0.5rem; align-items: center; color: var(--text); }
  dd { margin: 0 0 0 calc(10px + 0.5rem); min-height: 3em; }
  .mark { flex: none; box-sizing: border-box; width: 10px; height: 10px; }
  .mark--window { border: 1px solid var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${CONTROLS.map(
      control => `<label><span>${control.name}</span><output></output>
      <input type="range" data-id="${control.id}" min="${control.min}" max="${control.max}" step="1"></label>`,
    ).join("")}
    <button type="button">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="row"><span class="name">The primary crashes</span><span class="sum"></span>
    <div class="track"><span class="seg seg--detect"></span><span class="seg seg--promote"></span><span class="seg seg--redirect"></span><span class="window"></span></div>
  </div>
  <div class="row"><span class="name"></span><span class="sum"></span>
    <div class="track"><span class="stall"></span><span class="window"></span></div>
  </div>
  <div class="axis" aria-hidden="true"></div>
  <dl>${PARTS.map(([id, name]) => `<div><dt><span class="mark mark--${id}"></span>${name}</dt><dd></dd></div>`).join("")}</dl>`;

class FailoverTimeline extends HTMLElement {
  declare inputs: HTMLInputElement[];
  declare outputs: HTMLOutputElement[];
  declare readout: HTMLElement;
  declare segments: HTMLElement[];
  declare windows: HTMLElement[];
  declare stallBar: HTMLElement;
  declare names: HTMLElement[];
  declare sums: HTMLElement[];
  declare facts: HTMLElement[];
  /** Seconds to decide and promote. */
  declare promote: number;
  /** Seconds that the full width of a track stands for. */
  declare scale: number;
  /** Starting value of each control, in the order of CONTROLS. */
  declare initial: number[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.inputs = [...root.querySelectorAll("input")];
    this.outputs = [...root.querySelectorAll("output")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.segments = [...root.querySelectorAll<HTMLElement>(".seg")];
    this.windows = [...root.querySelectorAll<HTMLElement>(".window")];
    this.stallBar = root.querySelector<HTMLElement>(".stall")!;
    this.names = [...root.querySelectorAll<HTMLElement>(".name")];
    this.sums = [...root.querySelectorAll<HTMLElement>(".sum")];
    this.facts = [...root.querySelectorAll("dd")];

    const asked = Number(this.getAttribute("promote") ?? DEFAULTS.promote);
    this.promote = Number.isFinite(asked)
      ? Math.max(1, Math.min(30, Math.round(asked)))
      : DEFAULTS.promote;
    this.scale = 5 * 10 + this.promote + 60;
    this.initial = CONTROLS.map(control => {
      const value = Number(
        this.getAttribute(control.id) ?? DEFAULTS[control.id],
      );
      const wanted = Number.isFinite(value) ? value : DEFAULTS[control.id];
      return Math.max(control.min, Math.min(control.max, Math.round(wanted)));
    });
    root.querySelector(".axis")!.innerHTML = [0, 30, 60, 90, 120]
      .filter(tick => tick <= this.scale)
      .map(tick =>
        tick === this.scale
          ? `<span class="end">${tick} s</span>`
          : `<span style="left:${this.share(tick)}">${tick} s</span>`,
      )
      .join("");
    this.set(this.initial);
    this.render("Move a control and watch both tracks.");

    root.addEventListener("input", event => {
      const index = this.inputs.indexOf(event.target as HTMLInputElement);
      if (index >= 0) this.render(this.lead(CONTROLS[index].id));
    });
    root.querySelector("button")!.addEventListener("click", () => {
      this.set(this.initial);
      this.render("Back to the starting settings.");
    });
  }

  share(seconds: number) {
    return `${(seconds / this.scale) * 100}%`;
  }

  set(values: number[]) {
    this.inputs.forEach((input, i) => (input.value = String(values[i])));
  }

  state() {
    const [interval, misses, redirect, stall] = this.inputs.map(input =>
      Number(input.value),
    );
    const low = (misses - 1) * interval;
    const high = misses * interval;
    const chance = Math.max(0, Math.min(1, (stall - low) / interval));
    return { interval, misses, redirect, stall, low, high, chance };
  }

  lead(id: Setting) {
    const { interval, misses, redirect, stall, low, high } = this.state();
    if (id === "redirect")
      return `Clients now need ${redirect} s to be redirected.`;
    if (id === "stall") return `The stall now lasts ${stall} s.`;
    return `A heartbeat every ${interval} s, dead after ${misses} missed: a crash is noticed ${low} to ${high} s after it happens.`;
  }

  render(lead: string) {
    const state = this.state();
    const { interval, misses, redirect, stall, low, high, chance } = state;
    const total = high + this.promote + redirect;
    CONTROLS.forEach((control, i) => {
      const text = `${state[control.id]}${control.unit}`;
      this.outputs[i].textContent = text;
      this.inputs[i].setAttribute("aria-valuetext", text);
    });

    [high, this.promote, redirect].forEach((seconds, i) => {
      this.segments[i].style.width = this.share(seconds);
    });
    this.windows.forEach(box => {
      box.style.left = this.share(low);
      box.style.width = this.share(interval);
    });
    this.stallBar.hidden = stall === 0;
    this.stallBar.style.width = this.share(stall);
    this.stallBar.classList.toggle("stall--may", chance > 0 && chance < 1);
    this.stallBar.classList.toggle("stall--hit", chance === 1);

    const percent = Math.round(chance * 100);
    const verdict =
      chance === 0
        ? "is ignored"
        : chance === 1
          ? "always triggers a needless failover"
          : `triggers a needless failover at ${percent}% of timings`;
    this.sums[0].textContent = `down for ${low + this.promote + redirect} to ${total} s`;
    this.names[1].textContent = `The primary only stalls for ${stall} s`;
    this.sums[1].textContent =
      chance === 0
        ? "ignored: it ends before the window"
        : chance === 1
          ? "needless failover: it outlasts the window"
          : `needless failover at ${percent}% of timings`;

    this.facts[0].textContent = `${low} to ${high} s: ${misses} missed heartbeat${misses === 1 ? "" : "s"}, ${interval} s apart.`;
    this.facts[1].textContent = `${this.promote} s, fixed in this figure.`;
    this.facts[2].textContent = `${redirect} s until clients reach the new primary.`;
    this.facts[3].textContent = `Up to ${low} s a stall is ignored; from ${high} s it always fails over.`;
    this.readout.textContent = `${lead} A real crash costs up to ${total} s of downtime. A ${stall} s stall ${verdict}.`;
  }
}

customElements.define("gr-failover-timeline", FailoverTimeline);
