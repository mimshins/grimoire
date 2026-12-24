/**
 * <gr-restore-week> — one week of backups. Pick the moment of an accident and
 * the backups you keep, and see what is lost and how long the restore takes.
 * A deliberately simple model: backups finish at once, and every rate is a
 * given (the same ones as scripts/experiments/backups.ts).
 *
 * Attributes: `hour` (initial accident, 1–167 hours after Sunday 00:00).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const FULL_GB = 2000;
const INCREMENTAL_GB = 60;
const LOG_GB_PER_HOUR = 8;
const COPY_GB_PER_S = 0.4;
const REPLAY_GB_PER_S = 0.05;
const FIXED_HOURS = 0.5;
const LAST_HOUR = 167;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Longest possible restore, so the bars share one scale. */
const SCALE_HOURS = 10;

const LEFT = 8;
const WIDTH = 324;
const x = (hour: number) => Number((LEFT + (hour / 168) * WIDTH).toFixed(2));
const moment = (hour: number) =>
  `${DAYS[Math.floor(hour / 24)]} ${String(hour % 24).padStart(2, "0")}:00`;
const span = (hours: number) => {
  const minutes = Math.round(hours * 60);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  label.slider { flex: 1 1 100%; min-width: 0; }
  input { accent-color: var(--accent); }
  input[type="range"] { flex: 1; min-width: 0; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  svg { display: block; width: 100%; max-width: 40rem; height: auto; margin-inline: auto; shape-rendering: crispEdges; }
  text { fill: var(--text-2); font: 9px var(--font-mono); }
  .day { stroke: var(--chart-grid); stroke-width: 1; }
  .backup { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; }
  .backup.used { fill: var(--series-1); stroke: var(--text); }
  .lost { fill: url(#hatch); stroke: var(--text); stroke-width: 1; }
  .hatch { stroke: var(--series-2); stroke-width: 2; }
  .accident { stroke: var(--text); stroke-width: 2; }
  .accident-mark { fill: var(--text); font-weight: 600; text-anchor: middle; }
  .readout { margin: 0.75rem 0; min-height: 6em; color: var(--text); }
  dl { display: grid; grid-template-columns: 8.5rem minmax(0, 1fr) 6.5rem; gap: 0.3rem 0.6rem; align-items: center; margin: 0; font-variant-numeric: tabular-nums; }
  dt, dd { margin: 0; }
  dd.value { text-align: right; white-space: nowrap; }
  .bar { height: 8px; background: var(--surface-2); }
  .bar span { display: block; height: 100%; background: var(--series-1); }
  .total { font-weight: 600; color: var(--text); }
  @media (max-width: 30rem) { dl { grid-template-columns: 6.5rem minmax(0, 1fr) 6.5rem; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const ROWS = [
  "Set up",
  "Copy full",
  "Incrementals",
  "Replay log",
  "Restore time",
];

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label class="slider">accident <input type="range" min="1" max="${LAST_HOUR}" step="1"></label>
    <label><input type="checkbox" data-kind="incrementals"> daily incrementals</label>
    <label><input type="checkbox" data-kind="log"> log shipping</label>
  </div>
  <svg viewBox="0 0 340 112" role="img"></svg>
  <p class="readout" role="status"></p>
  <dl>${ROWS.map((row, i) => {
    const total = i === ROWS.length - 1 ? " total" : "";
    return `<dt class="${total}">${row}</dt><dd class="bar" aria-hidden="true"><span></span></dd><dd class="value${total}"></dd>`;
  }).join("")}</dl>`;

class RestoreWeek extends HTMLElement {
  declare parts: {
    slider: HTMLInputElement;
    incrementals: HTMLInputElement;
    log: HTMLInputElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    bars: HTMLElement[];
    values: HTMLElement[];
  };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      slider: root.querySelector<HTMLInputElement>('[type="range"]')!,
      incrementals: root.querySelector<HTMLInputElement>(
        '[data-kind="incrementals"]',
      )!,
      log: root.querySelector<HTMLInputElement>('[data-kind="log"]')!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      bars: [...root.querySelectorAll<HTMLElement>(".bar span")],
      values: [...root.querySelectorAll<HTMLElement>(".value")],
    };
    const asked = Math.round(Number(this.getAttribute("hour")));
    this.parts.slider.value = String(
      asked >= 1 && asked <= LAST_HOUR ? asked : 111,
    );
    this.parts.log.checked = true;
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const { slider, incrementals, log, svg, readout, bars, values } =
      this.parts;
    const hour = Number(slider.value);
    const count = incrementals.checked ? Math.floor(hour / 24) : 0;
    const base = count * 24;
    const replayed = log.checked ? hour - base : 0;
    const parts = [
      FIXED_HOURS,
      FULL_GB / COPY_GB_PER_S / 3600,
      (count * INCREMENTAL_GB) / COPY_GB_PER_S / 3600,
      (replayed * LOG_GB_PER_HOUR) / REPLAY_GB_PER_S / 3600,
    ];
    const total = parts.reduce((sum, part) => sum + part, 0);

    [...parts, total].forEach((part, i) => {
      bars[i].style.width = `${Math.min(100, (part / SCALE_HOURS) * 100)}%`;
      values[i].textContent = span(part);
    });

    const lost = log.checked
      ? "Lost: at most about 1 minute, the log not yet shipped."
      : `Lost: ${hour - base} hours, all writes since ${moment(base)}.`;
    const chain = [
      "the full backup",
      count > 0
        ? `${count} incremental${count > 1 ? "s" : ""}`
        : "no incrementals",
      replayed > 0 ? `${replayed} hours of log` : "no log",
    ].join(", ");
    readout.textContent = `Accident on ${moment(hour)}. The restore uses ${chain}. ${lost} Restore time: ${span(total)}.`;
    slider.setAttribute("aria-valuetext", moment(hour));

    const days = DAYS.map(
      (day, i) =>
        `<line class="day" x1="${x(i * 24)}" x2="${x(i * 24)}" y1="14" y2="96"/><text x="${x(i * 24) + 3}" y="108">${day}</text>`,
    ).join("");
    const full = `<rect class="backup used" x="${x(0)}" y="28" width="12" height="28"/><text x="${x(0)}" y="24">full</text>`;
    const small = incrementals.checked
      ? DAYS.slice(1)
          .map((_, i) => {
            const at = x((i + 1) * 24);
            const used = i < count ? " used" : "";
            return `<rect class="backup${used}" x="${at}" y="40" width="7" height="16"/>`;
          })
          .join("")
      : "";
    const logs = log.checked
      ? `<rect class="backup" x="${x(0)}" y="64" width="${x(hour) - x(0)}" height="8"/>` +
        (replayed > 0
          ? `<rect class="backup used" x="${x(base)}" y="64" width="${x(hour) - x(base)}" height="8"/>`
          : "")
      : "";
    const gap = log.checked
      ? ""
      : `<rect class="lost" x="${x(base)}" y="78" width="${x(hour) - x(base)}" height="14"/>`;
    const note = log.checked ? "" : "hatched: lost";

    svg.setAttribute(
      "aria-label",
      `One week of backups with an accident on ${moment(hour)}.`,
    );
    svg.innerHTML = `<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch" x1="0" y1="0" x2="0" y2="6"/></pattern></defs>${days}${full}${small}${logs}${gap}<line class="accident" x1="${x(hour)}" x2="${x(hour)}" y1="14" y2="96"/><text class="accident-mark" x="${Math.min(322, Math.max(40, x(hour)))}" y="10">accident</text><text x="${x(168)}" y="24" text-anchor="end">${note}</text>`;
  }
}

customElements.define("gr-restore-week", RestoreWeek);
