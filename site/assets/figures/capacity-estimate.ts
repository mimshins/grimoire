/**
 * <gr-capacity-estimate> — a back-of-the-envelope calculator. Six inputs go in;
 * request rate, storage, and bandwidth come out, each with the formula that
 * produced it. The readout names which results an input moved and by how much.
 * Everything is text in fixed rows; there is no encoding by color.
 *
 * Attributes (initial values, snapped to the nearest step): `users`,
 * `actions`, `bytes`, `peak`, `years`, `copies`. Sizes use decimal units.
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in one bar at the top and every row has a reserved size, so nothing shifts.
 */
type InputId = "users" | "actions" | "bytes" | "peak" | "years" | "copies";
type RowId =
  | "perDay"
  | "average"
  | "peakRate"
  | "dataDay"
  | "dataYear"
  | "stored"
  | "band"
  | "peakBand";
/** Every chosen input and every result derived from them. */
type Values = Record<InputId | RowId, number>;
type Input = {
  id: InputId;
  label: string;
  steps: number[];
  initial: number;
  show: (value: number) => string;
};
type Row = {
  id: RowId;
  label: string;
  value: (values: Values) => number;
  show: (value: number) => string;
  formula: (values: Values) => string;
};

const DAY = 86_400;
const ladder = (from: number, to: number) => {
  const steps = [];
  for (let power = from; power <= to; power++) {
    for (const digit of [1, 2, 5]) steps.push(digit * 10 ** power);
  }
  return steps.filter(step => step <= 10 ** to);
};

const count = (value: number) => {
  if (value < 1e3) return String(Number(value.toPrecision(3)));
  if (value < 1e6) return `${Number((value / 1e3).toPrecision(3))} k`;
  if (value < 1e9) return `${Number((value / 1e6).toPrecision(3))} M`;
  return `${Number((value / 1e9).toPrecision(3))} bn`;
};
const scaled = (value: number, units: string[]) => {
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${Number(value.toPrecision(3))} ${units[unit]}`;
};
const BYTES = ["B", "kB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
const BITS = ["bps", "kbps", "Mbps", "Gbps", "Tbps", "Pbps"];
const bytes = (value: number) => scaled(value, BYTES);
const bits = (value: number) => scaled(value, BITS);
const rate = (value: number) =>
  value >= 100
    ? `${Math.round(value).toLocaleString("en-US")} /s`
    : `${Number(value.toPrecision(3))} /s`;

const INPUTS: Input[] = [
  {
    id: "users",
    label: "Daily active users",
    steps: ladder(4, 9),
    initial: 1e6,
    show: count,
  },
  {
    id: "actions",
    label: "Actions per user per day",
    steps: ladder(0, 2),
    initial: 10,
    show: count,
  },
  {
    id: "bytes",
    label: "Bytes per action",
    steps: ladder(2, 7),
    initial: 1e3,
    show: bytes,
  },
  {
    id: "peak",
    label: "Peak ÷ average",
    steps: [1, 1.5, 2, 3, 4, 5, 10],
    initial: 2,
    show: v => `${v}×`,
  },
  {
    id: "years",
    label: "Years kept",
    steps: [1, 2, 3, 5, 10],
    initial: 1,
    show: String,
  },
  {
    id: "copies",
    label: "Copies stored",
    steps: [1, 2, 3, 4, 5],
    initial: 3,
    show: String,
  },
];

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;
const ROWS: Row[] = [
  {
    id: "perDay",
    label: "Actions per day",
    value: v => v.users * v.actions,
    show: count,
    formula: v => `${count(v.users)} users × ${count(v.actions)}`,
  },
  {
    id: "average",
    label: "Average rate",
    value: v => v.perDay / DAY,
    show: rate,
    formula: v => `${count(v.perDay)} ÷ 86,400 s`,
  },
  {
    id: "peakRate",
    label: "Peak rate",
    value: v => v.average * v.peak,
    show: rate,
    formula: v => `${rate(v.average)} × ${v.peak}`,
  },
  {
    id: "dataDay",
    label: "New data per day",
    value: v => v.perDay * v.bytes,
    show: bytes,
    formula: v => `${count(v.perDay)} × ${bytes(v.bytes)}`,
  },
  {
    id: "dataYear",
    label: "New data per year",
    value: v => v.dataDay * 365,
    show: bytes,
    formula: v => `${bytes(v.dataDay)} × 365`,
  },
  {
    id: "stored",
    label: "Stored at the end",
    value: v => v.dataYear * v.years * v.copies,
    show: bytes,
    formula: v =>
      `${bytes(v.dataYear)} × ${plural(v.years, "year", "years")} × ${plural(v.copies, "copy", "copies")}`,
  },
  {
    id: "band",
    label: "Average bandwidth",
    value: v => (v.dataDay * 8) / DAY,
    show: bits,
    formula: v => `${bytes(v.dataDay)} × 8 ÷ 86,400 s`,
  },
  {
    id: "peakBand",
    label: "Peak bandwidth",
    value: v => v.band * v.peak,
    show: bits,
    formula: v => `${bits(v.band)} × ${v.peak}`,
  },
];

const EFFECTS: Record<InputId, string> = {
  users: "Every result scales with it",
  actions: "Every result scales with it",
  bytes: "Data and bandwidth scale with it; the request rates do not move",
  peak: "Only the two peak rows move; averages and storage do not",
  years: "Only the stored total moves",
  copies: "Only the stored total moves",
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 0.6rem 1.25rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.1rem 0.5rem; }
  label span, label output { white-space: nowrap; overflow: hidden; }
  label output { color: var(--text); font-variant-numeric: tabular-nums; }
  input { grid-column: 1 / -1; width: 100%; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 2ch minmax(0, 1fr) 14ch; gap: 0 0.5rem; padding-bottom: 0.5rem; border-bottom: 1px solid var(--border); }
  li > * { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; height: 1.5em; }
  li:last-child { padding-bottom: 0; border-bottom: 0; }
  .mark { color: var(--accent); }
  .name { color: var(--text); }
  .result { text-align: right; color: var(--text); font-weight: 600; }
  .formula { grid-column: 2 / -1; color: var(--muted); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${INPUTS.map(
      input => `<label><span>${input.label}</span><output></output>
      <input type="range" data-input="${input.id}" min="0" max="${input.steps.length - 1}" step="1"></label>`,
    ).join("")}
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Derived estimates">
    ${ROWS.map(
      row => `<li data-row="${row.id}"><span class="mark" aria-hidden="true"></span><span class="name">${row.label}</span>
      <span class="result"></span><span class="formula"></span></li>`,
    ).join("")}
  </ul>`;

class CapacityEstimate extends HTMLElement {
  declare inputs: HTMLInputElement[];
  declare outputs: HTMLOutputElement[];
  declare rows: HTMLLIElement[];
  declare readout: HTMLElement;
  /** The values on screen, to compare the next ones against. */
  declare previous: Values;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.inputs = [...root.querySelectorAll("input")];
    this.outputs = [...root.querySelectorAll("output")];
    this.rows = [...root.querySelectorAll("li")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;

    INPUTS.forEach((input, i) => {
      const asked = Number(this.getAttribute(input.id) ?? input.initial);
      const wanted = Number.isFinite(asked) ? asked : input.initial;
      const gaps = input.steps.map(step => Math.abs(Math.log(step / wanted)));
      this.inputs[i].value = String(gaps.indexOf(Math.min(...gaps)));
    });
    this.previous = this.compute();
    const start = this.previous;
    this.render(
      `Peak is ${rate(start.peakRate)} and ${bits(start.peakBand)}; ${bytes(start.stored)} stored. Move an input and see which results follow it.`,
      new Set(),
    );

    root.addEventListener("input", event => {
      const index = this.inputs.indexOf(event.target as HTMLInputElement);
      if (index < 0) return;
      const input = INPUTS[index];
      const now = this.compute();
      const moved = new Set(
        ROWS.filter(row => now[row.id] !== this.previous[row.id]).map(
          row => row.id,
        ),
      );
      const factor = Number(
        (now[input.id] / this.previous[input.id]).toPrecision(3),
      );
      const lead = moved.size
        ? `${input.label}: ${input.show(this.previous[input.id])} → ${input.show(now[input.id])}, ×${factor}. ${EFFECTS[input.id]}. Peak is now ${rate(now.peakRate)} and ${bits(now.peakBand)}; ${bytes(now.stored)} stored.`
        : `${input.label} is unchanged at ${input.show(now[input.id])}.`;
      this.previous = now;
      this.render(lead, moved);
    });
  }

  compute() {
    const values = {} as Values;
    INPUTS.forEach((input, i) => {
      values[input.id] = input.steps[Number(this.inputs[i].value)];
    });
    for (const row of ROWS) values[row.id] = row.value(values);
    return values;
  }

  render(lead: string, moved: Set<RowId>) {
    const values = this.previous;
    INPUTS.forEach((input, i) => {
      const text = input.show(values[input.id]);
      this.outputs[i].textContent = text;
      this.inputs[i].setAttribute("aria-valuetext", text);
    });
    ROWS.forEach((row, i) => {
      const [mark, , result, formula] = this.rows[i].children;
      mark.textContent = moved.has(row.id) ? "▸" : "";
      result.textContent = row.show(values[row.id]);
      formula.textContent = row.formula(values);
    });
    this.readout.textContent = lead;
  }
}

customElements.define("gr-capacity-estimate", CapacityEstimate);
