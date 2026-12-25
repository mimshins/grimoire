/**
 * <gr-support-line> — move the oldest browser year a site is built for, and see
 * the share of visits it covers and the extra code every visitor downloads.
 * The traffic and the sizes are invented givens, the same as in
 * `scripts/experiments/browser-support.ts`. Each row states in words whether it
 * is supported, so color never carries meaning alone.
 *
 * Attributes: `line` (initial oldest year, 2020–2026, default 2023).
 */
// [release year, share of visits in %, extra KB needed to make up that year]
const ROWS = [
  [2026, 82, 4],
  [2025, 9, 5],
  [2024, 4, 7],
  [2023, 2.2, 9],
  [2022, 1.3, 14],
  [2021, 0.8, 18],
  [2020, 0.7, 0],
] as const;
const NEWEST = 2026;
const OLDEST = 2020;
const MAX_KB = 57;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  caption { text-align: left; margin-bottom: 0.4rem; }
  th, td { padding: 0.25rem 0.3rem; text-align: left; font-weight: 400; white-space: nowrap; }
  thead th { color: var(--muted); border-bottom: 1px solid var(--border); }
  tbody th, tbody td { border-bottom: 2px solid transparent; color: var(--text); }
  tr.last th, tr.last td { border-bottom-color: var(--accent); }
  tr.out th, tr.out td { color: var(--muted); }
  .year { width: 4.2rem; }
  .share { width: 3.6rem; text-align: right; }
  .status { width: 6rem; }
  .bar { display: block; height: 8px; background: var(--series-1); }
  tr.out .bar { background: none; box-shadow: inset 0 0 0 1px var(--border-strong); }
  dl { display: grid; grid-template-columns: 8rem minmax(0, 1fr) 4rem; gap: 0.35rem 0.6rem; margin: 1rem 0 0; align-items: center; }
  dt, dd { margin: 0; }
  dd.value { text-align: right; color: var(--text); font-variant-numeric: tabular-nums; }
  .meter { height: 8px; background: var(--surface-2); }
  .meter span { display: block; height: 100%; background: var(--series-1); }
  .meter.cost span { background: var(--series-2); }
  .readout { margin: 0.9rem 0 0; min-height: 6em; color: var(--text); }
  @media (max-width: 30rem) { .status { width: 4.6rem; } .year { width: 3.4rem; } .share { width: 3rem; } dl { grid-template-columns: 6.5rem minmax(0, 1fr) 3.5rem; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-step="-1">support one year older</button>
    <button type="button" data-step="1">drop the oldest year</button>
  </div>
  <table>
    <caption>Visits by the release year of the browser</caption>
    <thead><tr><th scope="col" class="year">year</th><th scope="col" class="share">visits</th><th scope="col"><span aria-hidden="true">share</span></th><th scope="col" class="status">status</th></tr></thead>
    <tbody></tbody>
  </table>
  <dl>
    <dt>visits supported</dt><dd class="meter"><span data-bar="share"></span></dd><dd class="value" data-value="share"></dd>
    <dt>extra code</dt><dd class="meter cost"><span data-bar="cost"></span></dd><dd class="value" data-value="cost"></dd>
  </dl>
  <p class="readout" role="status"></p>`;

class SupportLine extends HTMLElement {
  declare line: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = Math.round(Number(this.getAttribute("line"))) || 2023;
    this.line = Math.max(OLDEST, Math.min(NEWEST, asked));
    root.querySelector("tbody")!.innerHTML = ROWS.map(
      ([year, share]) =>
        `<tr data-year="${year}"><th scope="row">${year}</th><td class="share">${share}%</td><td><span class="bar" style="width: ${Math.max(2, (share / 82) * 100)}%"></span></td><td class="status"></td></tr>`,
    ).join("");
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.line += Number(button.dataset.step);
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    let share = 0;
    let kb = 0;
    for (const [year, visits, extra] of ROWS) {
      const supported = year >= this.line;
      if (supported) share += visits;
      if (year > this.line) kb += extra;
      const row = root.querySelector<HTMLElement>(`tr[data-year="${year}"]`)!;
      row.classList.toggle("out", !supported);
      row.classList.toggle("last", year === this.line);
      row.querySelector(".status")!.textContent = supported
        ? "built for"
        : "left out";
    }
    const shown = Math.round(share * 10) / 10;
    const set = (name: string, percent: number, text: string) => {
      root.querySelector<HTMLElement>(`[data-bar="${name}"]`)!.style.width =
        `${percent}%`;
      root.querySelector(`[data-value="${name}"]`)!.textContent = text;
    };
    set("share", shown, `${shown}%`);
    set("cost", (kb / MAX_KB) * 100, `${kb} KB`);
    root.querySelector(".readout")!.textContent =
      kb === 0
        ? `Building for ${this.line} and newer covers ${shown}% of visits and adds no extra code.`
        : `Building for ${this.line} and newer covers ${shown}% of visits. Every supported visitor downloads ${kb} KB of extra code, and the 82% on ${NEWEST} browsers need none of it.`;
    const [older, newer] = root.querySelectorAll("button");
    older.setAttribute("aria-disabled", String(this.line <= OLDEST));
    newer.setAttribute("aria-disabled", String(this.line >= NEWEST));
  }
}

customElements.define("gr-support-line", SupportLine);
