/**
 * <gr-throughput-forecast> — a Monte Carlo forecast from weekly throughput.
 * Change the backlog, the confidence, or the history and see the forecast move.
 * Filled and outlined columns carry the cut, and the readout states it in text.
 * The sampling matches scripts/experiments/estimation.ts.
 *
 * Attributes: `history` (items finished per week, comma separated), `backlog`
 * (10–100), `confidence` (50, 70, 85 or 95).
 */
const HISTORY = [5, 3, 6, 0, 4, 7, 2, 5, 4, 3, 6, 3];
const POOL = [0, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 1];
const LEVELS = [50, 70, 85, 95];
const TRIALS = 10_000;
const HISTORIES = 6;

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Weeks each trial needs to finish `backlog` items, sorted. */
function weeksNeeded(history: number[], backlog: number) {
  const next = random(1);
  return Array.from({ length: TRIALS }, () => {
    let done = 0;
    let weeks = 0;
    while (done < backlog) {
      done += history[Math.floor(next() * history.length)];
      weeks++;
    }
    return weeks;
  }).toSorted((a, b) => a - b);
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  p { margin: 0 0 0.3rem; color: var(--text); }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; margin-bottom: 1rem; }
  text { fill: var(--text-2); font: 10px var(--font-mono); text-anchor: middle; }
  .past { fill: var(--series-2); }
  .in { fill: var(--series-1); stroke: var(--series-1); }
  .out { fill: none; stroke: var(--series-1); }
  .axis { stroke: var(--border-strong); }
  .readout { min-height: 9em; margin: 0; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="history">other history</button>
    <button type="button" data-action="less">backlog −5</button>
    <button type="button" data-action="more">backlog +5</button>
    <label>confidence <select>${LEVELS.map(level => `<option value="${level}">${level}%</option>`).join("")}</select></label>
  </div>
  <p class="history-title"></p>
  <svg class="history" viewBox="0 0 320 76" role="img"></svg>
  <p class="forecast-title"></p>
  <svg class="forecast" viewBox="0 0 320 120" role="img"></svg>
  <p class="readout" role="status"></p>`;

class ThroughputForecast extends HTMLElement {
  declare first: number[];
  declare variant: number;
  declare backlog: number;
  declare confidence: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const given = (this.getAttribute("history") ?? "").split(",").map(Number);
    const valid =
      given.length === HISTORY.length &&
      given.every(n => Number.isInteger(n) && n >= 0 && n <= 20) &&
      given.some(n => n > 0);
    this.first = valid ? given : HISTORY;
    const backlog = Math.round(Number(this.getAttribute("backlog"))) || 40;
    this.backlog = Math.max(10, Math.min(100, backlog));
    const level = Number(this.getAttribute("confidence"));
    this.confidence = LEVELS.includes(level) ? level : 85;
    this.variant = 0;
    const select = root.querySelector("select")!;
    select.value = String(this.confidence);
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action } = button.dataset;
      if (action === "history") {
        this.variant = (this.variant + 1) % HISTORIES;
      } else {
        this.backlog = Math.max(
          10,
          Math.min(100, this.backlog + (action === "more" ? 5 : -5)),
        );
      }
      this.render();
    });
    select.addEventListener("change", () => {
      this.confidence = Number(select.value);
      this.render();
    });
  }

  history() {
    if (this.variant === 0) return this.first;
    const next = random(100 + this.variant);
    return this.first.map(() => POOL[Math.floor(next() * POOL.length)]);
  }

  render() {
    const root = this.shadowRoot!;
    const history = this.history();
    const weeks = weeksNeeded(history, this.backlog);
    const cut = weeks[Math.ceil((this.confidence / 100) * TRIALS) - 1];
    const total = history.reduce((a, b) => a + b, 0);
    const average = Math.ceil((this.backlog * history.length) / total);
    const share = Math.round(
      (weeks.filter(w => w <= average).length / TRIALS) * 100,
    );

    const top = Math.max(...history);
    const past = root.querySelector(".history")!;
    past.setAttribute(
      "aria-label",
      `Items finished in each of the last 12 weeks: ${history.join(", ")}.`,
    );
    past.innerHTML = history
      .map((value, i) => {
        const height = (value / top) * 52;
        const x = i * 26.6 + 2;
        return `<rect class="past" x="${x}" y="${66 - height}" width="21" height="${height}"/><text x="${x + 10.5}" y="${62 - height}">${value}</text>`;
      })
      .join("");

    const low = weeks[0];
    const high = weeks[TRIALS - 1];
    const counts = new Array<number>(high - low + 1).fill(0);
    for (const w of weeks) counts[w - low]++;
    const peak = Math.max(...counts);
    const step = 316 / counts.length;
    const center = (w: number) => 2 + (w - low + 0.5) * step;
    const columns = counts
      .map((count, i) => {
        const height = (count / peak) * 84;
        const kind = low + i <= cut ? "in" : "out";
        return `<rect class="${kind}" x="${2 + i * step + step * 0.1}" y="${100 - height}" width="${step * 0.8}" height="${height}"/>`;
      })
      .join("");
    const forecast = root.querySelector(".forecast")!;
    forecast.setAttribute(
      "aria-label",
      `Weeks needed in ${TRIALS} trials, from ${low} to ${high}. The cut is at ${cut} weeks.`,
    );
    const ends = [low, high]
      .filter(w => Math.abs(center(w) - center(cut)) > 40)
      .map(w => `<text x="${center(w)}" y="113">${w}</text>`)
      .join("");
    const x = Math.max(24, Math.min(296, center(cut)));
    forecast.innerHTML = `<line class="axis" x1="0" x2="320" y1="100.5" y2="100.5"/>${columns}${ends}<text x="${x}" y="113">▲ ${cut} wk</text>`;

    root.querySelector(".history-title")!.textContent =
      `Finished per week (history ${this.variant + 1} of ${HISTORIES})`;
    root.querySelector(".forecast-title")!.textContent =
      `Weeks to finish ${this.backlog} items`;
    root.querySelector(".readout")!.textContent =
      `At least ${this.confidence}% of trials finished ${this.backlog} items within ${cut} weeks. Dividing by the average of ${(total / history.length).toFixed(1)} a week gives ${average} weeks, and ${share}% of trials met that.`;

    const buttons = root.querySelectorAll("button");
    buttons[1].setAttribute("aria-disabled", String(this.backlog <= 10));
    buttons[2].setAttribute("aria-disabled", String(this.backlog >= 100));
  }
}

customElements.define("gr-throughput-forecast", ThroughputForecast);
