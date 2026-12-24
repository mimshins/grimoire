/**
 * <gr-review-queue> — how long a change waits for review, by its size. The team
 * writes a fixed number of lines a day, so smaller changes mean more changes,
 * and each one costs a fixed overhead. The team's review time is one M/M/1
 * server (random arrivals, exponential service times), a simplification that
 * the guide states. Same formula as `scripts/experiments/code-review.ts`.
 *
 * Attributes: `size`, `lines`, `hours`, `overhead`, each one of the listed
 * options. Authoring contract: docs/figures.md.
 */
const SIZES = [100, 200, 300, 400, 600, 800, 1200, 1600];
const FIELDS = {
  size: { label: "lines per change", options: SIZES, start: 800 },
  lines: { label: "lines per day", options: [750, 1500, 2250], start: 1500 },
  hours: { label: "review hours per day", options: [3, 4, 5, 6], start: 4 },
  overhead: {
    label: "fixed minutes per change",
    options: [5, 10, 20],
    start: 20,
  },
};
type Field = keyof typeof FIELDS;
const FIELD_NAMES = Object.keys(FIELDS) as Field[];
const MINUTES_PER_100_LINES = 10;
const DAY = 8;
/** Top of the chart, in working hours. Longer waits sit on the top edge. */
const TOP = 32;
const X0 = 34;
const STEP = 38;
const Y0 = 150;
const HEIGHT = 130;

function queue(size: number, lines: number, hours: number, overhead: number) {
  const changes = lines / size;
  const minutes = overhead + (size / 100) * MINUTES_PER_100_LINES;
  const load = (changes * minutes) / 60 / hours;
  const service = ((minutes / 60) * DAY) / hours;
  const wait = load < 1 ? (load / (1 - load)) * service : Infinity;
  return { changes, minutes, load, wait };
}

const x = (i: number) => X0 + STEP * i + STEP / 2;
const y = (wait: number) => Y0 - (Math.min(wait, TOP) / TOP) * HEIGHT;
const round = (value: number) => Number(value.toFixed(1));

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: 0.5rem 0.75rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.25rem; align-content: end; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  svg { display: block; width: 100%; max-width: 30rem; margin-inline: auto; height: auto; shape-rendering: crispEdges; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  text { fill: var(--text-2); font: 9px var(--font-mono); text-anchor: middle; }
  .tick { text-anchor: end; }
  .line { fill: none; stroke: var(--series-1); stroke-width: 2; shape-rendering: geometricPrecision; }
  .dot { fill: var(--series-1); }
  .never { stroke: var(--series-2); stroke-width: 2; }
  .now { fill: none; stroke: var(--text); stroke-width: 2; }
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: 0.5rem 1rem; margin: 0.9rem 0; font-variant-numeric: tabular-nums; }
  dt { color: var(--muted); }
  dd { margin: 0; color: var(--text); }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

class ReviewQueue extends HTMLElement {
  declare values: Record<Field, number>;
  declare svg: SVGSVGElement;
  declare stats: HTMLElement;
  declare readout: HTMLElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    this.values = {} as Record<Field, number>;
    for (const name of FIELD_NAMES) {
      const { options, start } = FIELDS[name];
      const asked = Number(this.getAttribute(name));
      this.values[name] = options.includes(asked) ? asked : start;
    }
    const selects = FIELD_NAMES.map(name => {
      const { label, options } = FIELDS[name];
      const items = options
        .map(
          option =>
            `<option${option === this.values[name] ? " selected" : ""}>${option}</option>`,
        )
        .join("");
      return `<label>${label}<select data-field="${name}">${items}</select></label>`;
    }).join("");
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Figure controls">${selects}</div>
      <svg viewBox="0 0 ${X0 + STEP * SIZES.length + 4} 180" role="img"></svg>
      <dl></dl>
      <p class="readout" role="status"></p>`;
    this.svg = root.querySelector("svg")!;
    this.stats = root.querySelector("dl")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      this.values[select.dataset.field as Field] = Number(select.value);
      this.render();
    });
    this.render();
  }

  render() {
    const { size, lines, hours, overhead } = this.values;
    const all = SIZES.map(s => queue(s, lines, hours, overhead));
    const grid = [0, 8, 16, 24, 32]
      .map(
        wait =>
          `<line class="grid" x1="${X0}" x2="${X0 + STEP * SIZES.length}" y1="${y(wait)}" y2="${y(wait)}"/><text class="tick" x="${X0 - 4}" y="${y(wait) + 3}">${wait}${wait === TOP ? "+" : ""}</text>`,
      )
      .join("");
    let path = "";
    let pen = "M";
    const marks = all
      .map((q, i) => {
        const label = `<text x="${x(i)}" y="${Y0 + 13}">${SIZES[i]}</text>`;
        if (q.wait === Infinity) {
          pen = "M";
          const top = y(TOP);
          return `${label}<path class="never" d="M${x(i) - 4} ${top - 4}l8 8m0 -8l-8 8"/><text x="${x(i)}" y="${top - 8}">never</text>`;
        }
        path += `${pen}${x(i)} ${round(y(q.wait))}`;
        pen = "L";
        return `${label}<rect class="dot" x="${x(i) - 3}" y="${round(y(q.wait)) - 3}" width="6" height="6"/>`;
      })
      .join("");
    const at = SIZES.indexOf(size);
    const now = all[at]!;
    const never = now.wait === Infinity;
    const ring = `<rect class="now" x="${x(at) - 8}" y="${round(y(now.wait)) - 8}" width="16" height="16"/>`;
    this.svg.innerHTML = `${grid}<path class="line" d="${path}"/>${marks}${ring}<text x="${X0 + (STEP * SIZES.length) / 2}" y="${Y0 + 27}">lines per change. Height is the wait in working hours</text>`;
    this.svg.setAttribute(
      "aria-label",
      `Mean wait by change size. ${all.map((q, i) => `${SIZES[i]} lines: ${q.wait === Infinity ? "never clears" : `${round(q.wait)} hours`}`).join(", ")}.`,
    );
    const load = Math.round(now.load * 100);
    const waitText = never ? "no limit" : `${round(now.wait)} h`;
    this.stats.innerHTML = [
      ["changes a day", round(now.changes)],
      ["review per change", `${Math.round(now.minutes)} min`],
      ["review load", `${load}%`],
      ["mean wait", waitText],
    ]
      .map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`)
      .join("");
    const finite = all.flatMap((q, i) => (q.wait === Infinity ? [] : [i]));
    const best = finite.length
      ? finite.reduce((a, b) => (all[b]!.wait < all[a]!.wait ? b : a))
      : -1;
    const advice =
      best < 0
        ? "No size in the list keeps up, so add review time or cut the work."
        : best === at
          ? "This is the shortest wait of all the sizes shown."
          : `The shortest wait is at ${SIZES[best]} lines: ${round(all[best]!.wait)} hours.`;
    const verdict = never
      ? `At ${size} lines, review needs ${load}% of the time available, so the queue only grows.`
      : `At ${size} lines, review load is ${load}% and a change waits ${round(now.wait)} working hours on average.`;
    this.readout.textContent = `${verdict} ${advice}`;
  }
}

customElements.define("gr-review-queue", ReviewQueue);
