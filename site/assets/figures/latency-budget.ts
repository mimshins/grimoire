/**
 * <gr-latency-budget> — builds one request's time out of four rungs of the
 * latency ladder. The reader sets how many of each operation the request does,
 * one after another, and sees each rung's subtotal and its share of the total.
 * Bar length is the primary encoding; every value is also written as text.
 *
 * Attributes (initial counts): `memory`, `datacenter`, `seeks`, `continent`.
 * Unit times are the 2009 figures quoted in the entry (numbers-to-know.md).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in one bar at the top and every row has a reserved size, so nothing shifts.
 */
const MEMORY_STEPS = [0, 1e3, 1e4, 1e5, 1e6, 1e7];
const RUNGS = [
  { id: "memory", name: "Memory reference", ns: 100, steps: MEMORY_STEPS },
  { id: "datacenter", name: "Datacenter round trip", ns: 5e5, max: 50 },
  { id: "seeks", name: "Disk seek", ns: 1e7, max: 50 },
  { id: "continent", name: "Cross-continent round trip", ns: 1.5e8, max: 5 },
];
const DEFAULTS: Record<string, number> = {
  memory: 1e5,
  datacenter: 4,
  seeks: 0,
  continent: 0,
};

const trim = (value: number) => String(Number(value.toPrecision(3)));
const count = (value: number) => value.toLocaleString("en-US");
function time(ns: number) {
  if (ns === 0) return "0 ms";
  if (ns < 1e3) return `${trim(ns)} ns`;
  if (ns < 1e6) return `${trim(ns / 1e3)} µs`;
  if (ns < 1e9) return `${trim(ns / 1e6)} ms`;
  return `${trim(ns / 1e9)} s`;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 0.6rem 1.25rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.1rem 0.5rem; }
  label span, label output { white-space: nowrap; overflow: hidden; }
  label output { color: var(--text); font-variant-numeric: tabular-nums; }
  input { grid-column: 1 / -1; width: 100%; margin: 0; accent-color: var(--accent); }
  button { justify-self: start; font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.7rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) 7ch; gap: 0 0.75rem; }
  li > * { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; height: 1.5em; }
  .name { color: var(--text); }
  .sum, .share { text-align: right; }
  .sum { color: var(--text); }
  .calc, .share { color: var(--muted); }
  .track { grid-column: 1 / -1; height: 10px; margin-top: 0.2rem; background: var(--chart-cell); }
  .fill { display: block; height: 100%; width: 0; background: var(--series-1); }
  .total { padding-top: 0.6rem; border-top: 1px solid var(--border); }
  .total .name, .total .sum { font-weight: 600; }
  @media (max-width: 34rem) { .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${RUNGS.map(
      rung => `<label><span>${rung.name}s</span><output></output>
      <input type="range" data-rung="${rung.id}" min="0" max="${rung.steps ? rung.steps.length - 1 : rung.max}" step="1"></label>`,
    ).join("")}
    <button type="button">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Time spent on each kind of operation">
    ${RUNGS.map(
      rung => `<li data-rung="${rung.id}"><span class="name">${rung.name}</span><span class="sum"></span>
      <span class="calc"></span><span class="share"></span>
      <span class="track"><span class="fill"></span></span></li>`,
    ).join("")}
    <li class="total"><span class="name">Total, done one after another</span><span class="sum"></span></li>
  </ul>`;

class LatencyBudget extends HTMLElement {
  declare inputs: HTMLInputElement[];
  declare outputs: HTMLOutputElement[];
  declare rows: HTMLLIElement[];
  declare total: HTMLElement;
  declare readout: HTMLElement;
  /** Slider positions the figure started with. */
  declare initial: number[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.inputs = [...root.querySelectorAll("input")];
    this.outputs = [...root.querySelectorAll("output")];
    this.rows = [...root.querySelectorAll<HTMLLIElement>("li[data-rung]")];
    this.total = root.querySelector<HTMLElement>(".total .sum")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;

    this.initial = RUNGS.map(rung => {
      const asked = Number(this.getAttribute(rung.id) ?? DEFAULTS[rung.id]);
      const wanted = Number.isFinite(asked) ? asked : DEFAULTS[rung.id];
      if (!rung.steps) return Math.max(0, Math.min(rung.max!, wanted));
      const nearest = rung.steps.findLastIndex(step => step <= wanted);
      return Math.max(0, nearest);
    });
    this.set(this.initial);
    this.render("Set how many of each operation one request performs.");

    root.addEventListener("input", event => {
      const index = this.inputs.indexOf(event.target as HTMLInputElement);
      if (index < 0) return;
      const rung = RUNGS[index];
      const n = this.counts()[index];
      this.render(
        `${rung.name}: ${count(n)} × ${time(rung.ns)} = ${time(n * rung.ns)}.`,
      );
    });
    root.querySelector("button")!.addEventListener("click", () => {
      this.set(this.initial);
      this.render("Back to the starting counts.");
    });
  }

  set(positions: number[]) {
    this.inputs.forEach((input, i) => (input.value = String(positions[i])));
  }

  counts() {
    return RUNGS.map((rung, i) => {
      const position = Number(this.inputs[i].value);
      return rung.steps ? rung.steps[position] : position;
    });
  }

  render(lead: string) {
    const counts = this.counts();
    const sums = RUNGS.map((rung, i) => counts[i] * rung.ns);
    const total = sums.reduce((a, b) => a + b, 0);
    const shares = sums.map(sum => (total ? (sum / total) * 100 : 0));
    RUNGS.forEach((rung, i) => {
      const [, sum, calc, share, track] = this.rows[i].children;
      this.outputs[i].textContent = count(counts[i]);
      this.inputs[i].setAttribute("aria-valuetext", count(counts[i]));
      sum!.textContent = time(sums[i]);
      calc!.textContent = `${count(counts[i])} × ${time(rung.ns)}`;
      share!.textContent = `${Math.round(shares[i])}%`;
      (track.firstElementChild as HTMLElement).style.width = `${shares[i]}%`;
    });
    this.total.textContent = time(total);
    const top = shares.indexOf(Math.max(...shares));
    const verdict = total
      ? `The request takes ${time(total)}; ${RUNGS[top].name.toLowerCase()}s are ${Math.round(shares[top])}% of it.`
      : "The request now does nothing, so it takes no time.";
    this.readout.textContent = `${lead} ${verdict}`;
  }
}

customElements.define("gr-latency-budget", LatencyBudget);
