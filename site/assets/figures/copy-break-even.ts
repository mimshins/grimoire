/**
 * <gr-copy-break-even> — weighs a denormalized copy over one day: the lookups
 * it removes from reads against the records it adds to writes. The reader moves
 * how often the source changes and how many copies each change rewrites. Both
 * amounts are printed as numbers and the verdict is a sentence; bar length and
 * color only reinforce them.
 *
 * Attributes: `saved` (lookups the copy removes per second), `overhead`
 * (records the copy adds per second whatever the change rate), `writes`
 * (initial changes per day), `copies` (initial copies per change), `largest`
 * (an extra stop on the copies slider, for the worst case).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in one bar at the top; every value has a reserved width and the readout a
 * reserved height, so the figure never shifts.
 */
const DAY = 86_400;
type Name = "writes" | "copies";

const number = (value: number) => Math.round(value).toLocaleString("en-US");
const count = (value: number, one: string, many: string) =>
  `${number(value)} ${Math.round(value) === 1 ? one : many}`;
const times = (ratio: number) =>
  ratio >= 10 ? number(ratio) : (Math.round(ratio * 10) / 10).toFixed(1);

function stops(limit: number, extras: number[]) {
  const values = new Set(extras.filter(value => value >= 1 && value <= limit));
  for (let power = 1; power <= limit; power *= 10) {
    for (const lead of [1, 2, 5]) {
      if (lead * power <= limit) values.add(lead * power);
    }
  }
  return [...values].toSorted((a, b) => a - b);
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem 1.5rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: minmax(0, 1fr) 7.5em; gap: 0.2rem 0.5rem; align-items: center; }
  label span { grid-column: 1 / -1; color: var(--text); }
  input { width: 100%; margin: 0; accent-color: var(--accent); cursor: pointer; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { color: var(--text); text-align: right; font-variant-numeric: tabular-nums; }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  dl { margin: 0; display: grid; gap: 0.75rem; }
  dt { color: var(--text); }
  dd { margin: 0; display: grid; grid-template-columns: minmax(0, 1fr) 11.5em; gap: 0.75rem; align-items: center; }
  .track { height: 0.9rem; background: var(--chart-cell); }
  .fill { display: block; height: 100%; min-width: 1px; background: var(--c); }
  .amount { text-align: right; color: var(--text); font-variant-numeric: tabular-nums; white-space: nowrap; }
  @media (max-width: 34rem) { .controls { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label><span>changes to the source, per day</span>
      <input type="range" min="0" step="1" data-input="writes"><output></output>
    </label>
    <label><span>copies rewritten by one change</span>
      <input type="range" min="0" step="1" data-input="copies"><output></output>
    </label>
  </div>
  <p class="readout" role="status"></p>
  <dl>
    <div>
      <dt>Reference: lookups per day the copy would remove</dt>
      <dd><span class="track"><span class="fill" style="--c: var(--series-1)"></span></span><span class="amount"></span></dd>
    </div>
    <div>
      <dt>Copy: records per day it adds</dt>
      <dd><span class="track"><span class="fill" style="--c: var(--series-2)"></span></span><span class="amount"></span></dd>
    </div>
  </dl>`;

class CopyBreakEven extends HTMLElement {
  /** Lookups per day the copy removes. */
  declare saved: number;
  /** Records per day the copy adds whatever the change rate. */
  declare overhead: number;
  /** The values each slider position stands for. */
  declare scales: Record<Name, number[]>;
  declare inputs: Record<Name, HTMLInputElement>;
  declare readout: HTMLElement;
  declare fills: NodeListOf<HTMLElement>;
  declare amounts: NodeListOf<HTMLElement>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const attribute = (name: string, fallback: number) => {
      const value = Number(this.getAttribute(name));
      return value > 0 ? value : fallback;
    };
    this.saved = attribute("saved", 100) * DAY;
    this.overhead = attribute("overhead", 0) * DAY;
    const writes = attribute("writes", 20);
    const copies = attribute("copies", 100);
    this.scales = {
      writes: stops(10_000_000, [writes]),
      copies: stops(1_000_000, [copies, attribute("largest", copies)]),
    };
    this.inputs = {} as Record<Name, HTMLInputElement>;
    for (const input of root.querySelectorAll("input")) {
      const name = input.dataset.input as Name;
      const scale = this.scales[name];
      input.max = String(scale.length - 1);
      input.value = String(scale.indexOf(name === "writes" ? writes : copies));
      this.inputs[name] = input;
    }
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.fills = root.querySelectorAll<HTMLElement>(".fill");
    this.amounts = root.querySelectorAll<HTMLElement>(".amount");
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const value = {} as Record<Name, number>;
    for (const [name, input] of Object.entries(this.inputs)) {
      value[name as Name] = this.scales[name as Name][Number(input.value)];
      input.nextElementSibling!.textContent = number(value[name as Name]);
      input.setAttribute("aria-valuetext", number(value[name as Name]));
    }
    const added = value.writes * value.copies + this.overhead;
    const amounts = [this.saved, added];
    const largest = Math.max(...amounts);
    amounts.forEach((amount, i) => {
      this.fills[i].style.width = `${(amount / largest) * 100}%`;
      this.amounts[i].textContent = number(amount);
    });

    const even = (this.saved - this.overhead) / value.copies;
    const copies = count(value.copies, "copy", "copies");
    const verdict =
      this.saved > added
        ? `The copy wins: it removes ${times(this.saved / added)} lookups for every record it adds.`
        : this.saved < added
          ? `The reference wins: the copy adds ${times(added / this.saved)} records for every lookup it removes.`
          : "The two are even.";
    const limit =
      even >= 1
        ? `At ${copies} per change, the copy stops paying past ${count(even, "change", "changes")} a day.`
        : `At ${copies} per change, the copy never pays.`;
    this.readout.textContent = `${count(value.writes, "change", "changes")} a day, ${copies} each. ${verdict} ${limit}`;
  }
}

customElements.define("gr-copy-break-even", CopyBreakEven);
