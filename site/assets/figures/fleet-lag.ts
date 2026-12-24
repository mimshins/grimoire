/**
 * <gr-fleet-lag> — a fleet that follows a traffic spike, where a new instance
 * takes time to start. The reader sets the target, the start time, the minimum,
 * the shape of the rise, and a schedule, and compares requests over capacity
 * with instance-hours. Same model as scripts/experiments/autoscaling.ts.
 * Contract: docs/figures.md — fixed axes and a reserved readout, so the figure
 * never shifts.
 */
const STEP = 15; // seconds
const STEPS = (45 * 60) / STEP;
const PER_INSTANCE = 100; // requests a second
const BASE = 400;
const PEAK = 2000;
const WINDOW = (5 * 60) / STEP;
const SPIKE = 10 * 60;
const EARLY = 6 * 60;
const HOLD_END = 25 * 60;
const SCHEDULED = 36; // instances: the peak, spread evenly over three zones
const FALL = 5 * 60;

function demandAt(t: number, rise: number) {
  if (t < SPIKE) return BASE;
  if (t < HOLD_END)
    return BASE + (PEAK - BASE) * Math.min(1, (t - SPIKE) / rise);
  return PEAK - (PEAK - BASE) * Math.min(1, (t - HOLD_END) / FALL);
}

type Setup = {
  target: number;
  delay: number;
  min: number;
  rise: number;
  scheduled: boolean;
};

function simulate({ target, delay, min, rise, scheduled }: Setup) {
  const each = PER_INSTANCE * target;
  let ready = Math.max(min, Math.ceil(BASE / each));
  let starting: number[] = []; // the time at which each one is ready
  const recent: number[] = [];
  const steps = [];
  let over = 0;
  let paid = 0;
  for (let i = 0; i < STEPS; i++) {
    const t = i * STEP;
    const due = starting.filter(at => at <= t).length;
    ready += due;
    starting = starting.slice(due);

    const seen = demandAt(Math.max(0, t - STEP), rise);
    const total = ready + starting.length;
    const ratio = seen / (total * each);
    let wanted = Math.abs(ratio - 1) <= 0.1 ? total : Math.ceil(seen / each);
    if (scheduled && t >= EARLY && t < HOLD_END)
      wanted = Math.max(wanted, SCHEDULED);
    wanted = Math.max(wanted, min);
    recent.push(wanted);
    if (recent.length > WINDOW) recent.shift();

    if (wanted > total) {
      for (let n = total; n < wanted; n++) starting.push(t + delay);
    } else {
      let extra = total - Math.max(...recent);
      while (extra > 0 && starting.length) {
        starting.pop();
        extra--;
      }
      if (extra > 0) ready -= extra;
    }
    const demand = demandAt(t, rise);
    over += Math.max(0, demand - ready * PER_INSTANCE) * STEP;
    paid += (ready + starting.length) * STEP;
    steps.push({
      demand,
      ready: ready * PER_INSTANCE,
      paid: (ready + starting.length) * PER_INSTANCE,
    });
  }
  return { steps, over: Math.round(over), hours: paid / 3600 };
}

const L = 40;
const RIGHT = 474;
const TOP = 22;
const FLOOR = 214;
const TOP_RATE = 4000;
const x = (i: number) => L + (i / STEPS) * (RIGHT - L);
const y = (rate: number) => FLOOR - (rate / TOP_RATE) * (FLOOR - TOP);
const at = (n: number) => n.toFixed(1);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.75rem; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } svg text { font-size: 15px; } }
  svg { display: block; width: 100%; height: auto; }
  text { font: 11px var(--font-mono); fill: var(--text-2); }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .over { fill: var(--critical); }
  .demand { fill: none; stroke: var(--text); stroke-width: 1.5; }
  .ready { fill: none; stroke: var(--series-1); stroke-width: 2.5; }
  .paid { fill: none; stroke: var(--series-2); stroke-width: 1.5; stroke-dasharray: 4 3; }
  .key { list-style: none; display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; margin: 0.75rem 0 0; padding: 0; }
  .key li { display: inline-flex; gap: 0.4rem; align-items: center; }
  .key i { display: inline-block; width: 14px; height: 0; }
  .k-demand { border-top: 2px solid var(--text); }
  .k-ready { border-top: 3px solid var(--series-1); }
  .k-paid { border-top: 2px dashed var(--series-2); }
  .key .k-over { width: 10px; height: 10px; background: var(--critical); }
  @media print { .controls { display: none; } }
`);

const select = (
  key: string,
  text: string,
  choices: [number, string][],
  chosen: number,
) =>
  `<label>${text} <select data-key="${key}">${choices
    .map(
      ([v, name]) =>
        `<option value="${v}"${v === chosen ? " selected" : ""}>${name}</option>`,
    )
    .join("")}</select></label>`;

const START: Setup = {
  target: 0.6,
  delay: 180,
  min: 4,
  rise: 30,
  scheduled: false,
};

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${select(
      "target",
      "target",
      [0.5, 0.6, 0.7, 0.8, 0.9].map(n => [n, `${n * 100}%`]),
      START.target,
    )}
    ${select(
      "delay",
      "start time",
      [
        [30, "30 s"],
        [60, "1 min"],
        [180, "3 min"],
        [300, "5 min"],
      ],
      START.delay,
    )}
    ${select(
      "min",
      "minimum",
      [4, 12, 20, 24, 36].map(n => [n, String(n)]),
      START.min,
    )}
    ${select(
      "rise",
      "rise",
      [
        [30, "sudden"],
        [480, "over 8 min"],
      ],
      START.rise,
    )}
    <label><input type="checkbox" data-key="scheduled"> schedule 36 at minute 6</label>
  </div>
  <p class="readout" role="status"></p>
  <svg viewBox="0 0 480 240" role="img"></svg>
  <ul class="key" aria-hidden="true">
    <li><i class="k-demand"></i>demand</li>
    <li><i class="k-ready"></i>ready capacity</li>
    <li><i class="k-paid"></i>paid capacity</li>
    <li><i class="k-over"></i>over capacity</li>
  </ul>`;

class FleetLag extends HTMLElement {
  declare svg: SVGSVGElement;
  declare readout: HTMLElement;
  declare state: Setup;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.svg = root.querySelector("svg")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.state = { ...START };
    root.addEventListener("change", event => {
      const input = event.target as HTMLInputElement;
      const key = input.dataset.key as keyof Setup;
      if (key === "scheduled") this.state.scheduled = input.checked;
      else this.state[key] = Number(input.value);
      this.render();
    });
    this.render();
  }

  render() {
    const { steps, over, hours } = simulate(this.state);
    const grid = [0, 1000, 2000, 3000, 4000]
      .map(
        n =>
          `<line class="grid" x1="${L}" x2="${RIGHT}" y1="${y(n)}" y2="${y(n)}"/><text x="${L - 5}" y="${y(n) + 4}" text-anchor="end">${n / 1000}k</text>`,
      )
      .join("");
    const axis = [0, 10, 20, 30, 40]
      .map(
        m =>
          `<text x="${x((m * 60) / STEP)}" y="234" text-anchor="middle">${m}m</text>`,
      )
      .join("");
    const stairs = (key: "demand" | "ready" | "paid") =>
      `M${L} ${at(y(steps[0][key]))}` +
      steps.map((s, i) => `V${at(y(s[key]))}H${at(x(i + 1))}`).join("");
    const shortfall = steps
      .map((s, i) =>
        s.demand > s.ready
          ? `<rect class="over" x="${at(x(i))}" y="${at(y(s.demand))}" width="${at(x(1) - L)}" height="${at(y(s.ready) - y(s.demand))}"/>`
          : "",
      )
      .join("");

    const count = over.toLocaleString("en-US");
    this.svg.setAttribute(
      "aria-label",
      `Demand and capacity over 45 minutes. ${count} requests over capacity.`,
    );
    this.svg.innerHTML = `<text x="${L}" y="11">requests a second</text>${grid}${shortfall}<path class="paid" d="${stairs("paid")}"/><path class="ready" d="${stairs("ready")}"/><path class="demand" d="${stairs("demand")}"/>${axis}`;
    this.readout.textContent = over
      ? `${count} requests arrive over capacity, so they queue or fail. The fleet costs ${hours.toFixed(1)} instance-hours.`
      : `Every request finds capacity. The fleet costs ${hours.toFixed(1)} instance-hours.`;
  }
}

customElements.define("gr-fleet-lag", FleetLag);
