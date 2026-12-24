/**
 * <gr-label-cardinality> — one service emits one metric with the labels the
 * reader picks. The figure multiplies the label sizes into the number of time
 * series (an upper bound: a series exists once its combination is seen), costs
 * them at 25 KB each in the metrics store, and sets them against the events
 * per day the same traffic would produce as one wide event per request.
 *
 * Numbers match scripts/experiments/observability.ts. Per-series cost: Grafana
 * Mimir's capacity guide (2.5 GB per 300,000 in-memory series, 3 copies). The
 * 2,000 line is the OpenTelemetry metrics SDK's default cardinality limit.
 * Attributes: `labels` (space-separated names checked at start), `rps`.
 * Authoring contract: docs/figures.md. Every part has a reserved size.
 */
const LABELS: [name: string, size: number][] = [
  ["method", 5],
  ["status", 6],
  ["region", 4],
  ["endpoint", 40],
  ["user_id", 100_000],
];
const RATES = [100, 1_000, 10_000, 100_000];
const BYTES_PER_SERIES = 25_000;
const EVENT_BYTES = 1_000;
const DAY = 86_400;
const LIMIT = 2_000;
const DECADES = 10;
const pct = (value: number) => (Math.log10(Math.max(1, value)) / DECADES) * 100;
const full = (value: number) => value.toLocaleString("en-US");

function compact(value: number) {
  if (value < 10_000) return full(value);
  const [div, unit] =
    value >= 1e9 ? [1e9, "B"] : value >= 1e6 ? [1e6, "M"] : [1e3, "k"];
  return `${Number((value / div).toPrecision(3))}${unit}`;
}

function bytes(value: number) {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000;
    i++;
  }
  return `${Number(value.toPrecision(3)).toLocaleString("en-US")} ${units[i]}`;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; white-space: nowrap; }
  input { accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .formula { margin: 0 0 0.75rem; min-height: 3em; color: var(--text); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.6rem; margin-bottom: 0.9rem; }
  .stat { border: 1px solid var(--border); padding: 0.35rem 0.5rem; min-width: 0; }
  .stat[data-over="true"] { border-color: var(--attention); }
  .k, .note { display: block; color: var(--muted); font-size: 0.6875rem; min-height: 3em; }
  .k { text-transform: uppercase; letter-spacing: 0.06em; min-height: 1.5em; }
  .v { display: block; color: var(--text); font-size: 0.875rem; font-variant-numeric: tabular-nums; }
  .meter { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: 0.35rem 0.5rem; align-items: center; font-variant-numeric: tabular-nums; }
  .name { color: var(--text); }
  .track { position: relative; height: 14px; background: var(--well); }
  .bar { position: absolute; left: 0; top: 0; bottom: 0; }
  .bar--series { background: var(--series-1); }
  .bar--series.over { background: var(--attention); }
  .bar--events { background: var(--series-3); }
  .band { position: absolute; top: -3px; bottom: -3px; right: 0; border: 1px dashed var(--attention); }
  .band-label { color: var(--text-2); white-space: nowrap; }
  .axis { position: relative; height: 1.5em; color: var(--muted); }
  .axis span { position: absolute; top: 0; transform: translateX(-50%); }
  .axis span:first-child { transform: none; }
  .axis span:last-child { transform: translateX(-100%); }
  .readout { margin: 0.9rem 0 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 30rem) { .stats { gap: 0.35rem; } .stat { padding: 0.3rem 0.35rem; } .meter { grid-template-columns: 4.5rem minmax(0, 1fr); } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const AXIS = ["1", "100", "10k", "1M", "100M", "10B"]
  .map((text, i) => `<span style="left: ${i * 20}%">${text}</span>`)
  .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${LABELS.map(([name, size]) => `<label><input type="checkbox" value="${name}"> ${name} ×${full(size)}</label>`).join("")}
    <label>requests/s <select>${RATES.map(r => `<option value="${r}">${full(r)}</option>`).join("")}</select></label>
  </div>
  <p class="formula"></p>
  <div class="stats">
    <div class="stat" data-stat="series"><span class="k">series</span><span class="v"></span><span class="note"></span></div>
    <div class="stat"><span class="k">memory</span><span class="v" data-v="memory"></span><span class="note">at 25 KB per series</span></div>
    <div class="stat"><span class="k">events/day</span><span class="v" data-v="events"></span><span class="note" data-v="eventbytes"></span></div>
  </div>
  <div class="meter" role="img">
    <span></span><span class="band-label" style="padding-left: ${pct(LIMIT)}%">past 2,000: overflow</span>
    <span class="name">series</span><div class="track"><div class="bar bar--series"></div><div class="band" style="left: ${pct(LIMIT)}%"></div></div>
    <span class="name">events/day</span><div class="track"><div class="bar bar--events"></div></div>
    <span></span><div class="axis">${AXIS}</div>
  </div>
  <p class="readout" role="status"></p>`;

/** What the checked labels and the traffic add up to. */
type Totals = {
  chosen: typeof LABELS;
  rps: number;
  series: number;
  /** Wide events per day. */
  events: number;
};

class LabelCardinality extends HTMLElement {
  declare parts: {
    boxes: HTMLInputElement[];
    select: HTMLSelectElement;
    formula: HTMLElement;
    seriesStat: HTMLElement;
    memory: HTMLElement;
    events: HTMLElement;
    eventBytes: HTMLElement;
    seriesBar: HTMLElement;
    eventsBar: HTMLElement;
    meter: HTMLElement;
    readout: HTMLElement;
  };
  declare previous: Totals;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const $ = <E extends Element = HTMLElement>(selector: string) =>
      root.querySelector<E>(selector)!;
    this.parts = {
      boxes: [
        ...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
      ],
      select: $<HTMLSelectElement>("select"),
      formula: $(".formula"),
      seriesStat: $('[data-stat="series"]'),
      memory: $('[data-v="memory"]'),
      events: $('[data-v="events"]'),
      eventBytes: $('[data-v="eventbytes"]'),
      seriesBar: $(".bar--series"),
      eventsBar: $(".bar--events"),
      meter: $(".meter"),
      readout: $(".readout"),
    };
    const start = (
      this.getAttribute("labels") ?? "method status endpoint"
    ).split(/\s+/);
    for (const box of this.parts.boxes) box.checked = start.includes(box.value);
    const rps = Number(this.getAttribute("rps") ?? 1_000);
    this.parts.select.value = String(RATES.includes(rps) ? rps : 1_000);
    this.previous = this.state();
    this.render(
      "Tick a label to attach it to the metric; change the traffic to see which cost follows it.",
    );

    root.addEventListener("change", event => {
      const before = this.previous;
      const now = this.state();
      this.previous = now;
      if (event.target === this.parts.select) {
        this.render(
          `Traffic is now ${full(now.rps)} requests/s: ${full(now.events)} events per day. The metric still has ${full(now.series)} series — its cost follows label combinations, not traffic.`,
        );
        return;
      }
      const [name, size] = LABELS.find(
        ([label]) => label === (event.target as HTMLInputElement).value,
      )!;
      const verb = (event.target as HTMLInputElement).checked
        ? "Added"
        : "Removed";
      const op = (event.target as HTMLInputElement).checked ? "×" : "÷";
      this.render(
        `${verb} ${name} (${full(size)} values): series ${op}${full(size)}, from ${full(before.series)} to ${full(now.series)}. Events per day did not change — an event carries ${name} as one more field.`,
      );
    });
  }

  state(): Totals {
    const chosen = LABELS.filter((_, i) => this.parts.boxes[i].checked);
    const rps = Number(this.parts.select.value);
    return {
      chosen,
      rps,
      series: chosen.reduce((n, [, size]) => n * size, 1),
      events: rps * DAY,
    };
  }

  render(message: string) {
    const { chosen, series, events } = this.state();
    const p = this.parts;
    const over = series > LIMIT;
    p.formula.textContent = chosen.length
      ? `series = ${chosen.map(([, size]) => full(size)).join(" × ")} = ${full(series)}`
      : "series = 1 (no labels: one time series)";
    p.seriesStat.querySelector(".v")!.textContent = compact(series);
    p.seriesStat.querySelector(".note")!.textContent = over
      ? `over the ${full(LIMIT)} limit`
      : `within the ${full(LIMIT)} limit`;
    p.seriesStat.dataset.over = String(over);
    p.memory.textContent = bytes(series * BYTES_PER_SERIES);
    p.events.textContent = compact(events);
    p.eventBytes.textContent = `${bytes(events * EVENT_BYTES)} at 1 KB each`;
    p.seriesBar.style.width = `max(2px, ${pct(series)}%)`;
    p.seriesBar.classList.toggle("over", over);
    p.eventsBar.style.width = `${pct(events)}%`;
    p.meter.setAttribute(
      "aria-label",
      `Log scale: ${full(series)} metric series${over ? ", past the 2,000 limit" : ""}; ${full(events)} events per day.`,
    );
    p.readout.textContent = message;
  }
}

customElements.define("gr-label-cardinality", LabelCardinality);
