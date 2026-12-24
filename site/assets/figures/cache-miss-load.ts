/**
 * <gr-cache-miss-load> — what a cache's hit rate means for the system behind
 * it. The reader moves the hit rate and sees how many requests per second miss
 * and reach the database, against what the database can serve.
 *
 * Bar length is the primary encoding, the mark on the lower bar is the
 * database's capacity, and the readout states every number in a sentence;
 * color only reinforces the words "within capacity" and "over capacity".
 *
 * Attributes: `rate` (requests per second), `capacity` (requests per second
 * the database can serve), `hit` (initial hit rate, in percent).
 * Authoring contract for interactive figures: docs/figures.md. Both bars and
 * the readout have a reserved size, so moving the slider shifts nothing.
 */
const number = (value: number) => Math.round(value).toLocaleString("en-US");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  input { flex: 1 1 10rem; max-width: 24rem; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { min-width: 3.5em; font-weight: 600; font-variant-numeric: tabular-nums; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .row { margin-bottom: 0.9rem; }
  .head { display: flex; justify-content: space-between; gap: 1rem; margin-bottom: 0.3rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .head span:first-child { color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.6875rem; }
  .head span:last-child { color: var(--text); font-weight: 600; text-align: right; }
  .track { position: relative; height: 1.25rem; background: var(--chart-cell); }
  .fill { height: 100%; width: 0; background: var(--series-1); }
  .fill--db { background: var(--series-2); }
  .over .fill--db { background: var(--critical); }
  .limit { position: absolute; top: -0.3rem; bottom: -0.3rem; width: 2px; margin-left: -1px; background: var(--text); }
  .scale { position: relative; height: 1.5rem; margin-top: 0.35rem; color: var(--text); }
  .scale span { position: absolute; white-space: nowrap; transform: translateX(-0.3em); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } .head { flex-direction: column; gap: 0; } .head span:last-child { text-align: left; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label for="hit">hit rate</label>
    <input id="hit" type="range" min="0" max="100" step="1">
    <output for="hit"></output>
  </div>
  <p class="readout" role="status"></p>
  <div class="row">
    <div class="head"><span>answered by the cache</span><span data-value="cache"></span></div>
    <div class="track"><div class="fill" data-fill="cache"></div></div>
  </div>
  <div class="row" data-row="database">
    <div class="head"><span>reaches the database</span><span data-value="database"></span></div>
    <div class="track"><div class="fill fill--db" data-fill="database"></div><div class="limit"></div></div>
    <div class="scale"><span></span></div>
  </div>`;

class CacheMissLoad extends HTMLElement {
  /** Requests per second. */
  declare rate: number;
  /** Requests per second the database can serve. */
  declare capacity: number;
  declare parts: {
    input: HTMLInputElement;
    output: HTMLOutputElement;
    readout: HTMLElement;
    row: HTMLElement;
    cacheValue: HTMLElement;
    cacheFill: HTMLElement;
    databaseValue: HTMLElement;
    databaseFill: HTMLElement;
  };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const read = (name: string, fallback: number) => {
      const value = Number(this.getAttribute(name));
      return Number.isFinite(value) && value > 0 ? value : fallback;
    };
    this.rate = read("rate", 5000);
    this.capacity = Math.min(read("capacity", 800), this.rate);
    this.parts = {
      input: root.querySelector("input")!,
      output: root.querySelector("output")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      row: root.querySelector<HTMLElement>('[data-row="database"]')!,
      cacheValue: root.querySelector<HTMLElement>('[data-value="cache"]')!,
      cacheFill: root.querySelector<HTMLElement>('[data-fill="cache"]')!,
      databaseValue: root.querySelector<HTMLElement>(
        '[data-value="database"]',
      )!,
      databaseFill: root.querySelector<HTMLElement>('[data-fill="database"]')!,
    };

    const mark = (this.capacity / this.rate) * 100;
    const label = root.querySelector<HTMLElement>(".scale span")!;
    root.querySelector<HTMLElement>(".limit")!.style.left = `${mark}%`;
    label.style.left = `${mark}%`;
    label.textContent = `▴ capacity ${number(this.capacity)}/s`;

    this.parts.input.value = String(Math.min(100, read("hit", 90)));
    this.parts.input.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const {
      input,
      output,
      readout,
      row,
      cacheValue,
      cacheFill,
      databaseValue,
      databaseFill,
    } = this.parts;
    const hit = Number(input.value);
    const misses = (this.rate * (100 - hit)) / 100;
    const over = misses > this.capacity;
    const load = misses / this.capacity;
    const verdict = over
      ? `${load.toFixed(1)} times the ${number(this.capacity)} it can serve. The database is over capacity.`
      : `${Math.round(load * 100)}% of the ${number(this.capacity)} it can serve. The database is within capacity.`;

    output.textContent = `${hit}%`;
    input.setAttribute("aria-valuetext", `${hit}% hit rate`);
    readout.textContent = `With a hit rate of ${hit}%, ${number(misses)} of every ${number(this.rate)} requests per second miss the cache and reach the database: ${verdict} Each point of hit rate is worth ${number(this.rate / 100)} requests per second.`;
    row.classList.toggle("over", over);
    cacheValue.textContent = `${number(this.rate - misses)}/s`;
    cacheFill.style.width = `${hit}%`;
    databaseValue.textContent = `${number(misses)}/s · ${over ? "over capacity" : "within capacity"}`;
    databaseFill.style.width = `${100 - hit}%`;
  }
}

customElements.define("gr-cache-miss-load", CacheMissLoad);
