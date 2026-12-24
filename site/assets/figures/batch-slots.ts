/**
 * <gr-batch-slots> — eight requests on four GPU slots, one column per decode
 * step, scheduled by static and by continuous batching. The reader moves time
 * forward and changes the length of request A. The model ignores prefill and
 * memory: all requests are waiting at step 0 and every step takes equal time.
 *
 * Attributes: `long` (output tokens of request A, 4–14). Authoring contract:
 * docs/figures.md. Both grids are sized for the longest run, so nothing shifts.
 */
const NAMES = "ABCDEFGH";
const REST = [3, 5, 2, 4, 6, 2, 3];
const SLOTS = 4;
const MIN_LONG = 4;
const MAX_LONG = 14;
const COLUMNS = MAX_LONG + 6;

type Schedule = {
  /** grid[slot][step] is a request index, or -1 for an idle slot. */
  grid: number[][];
  /** Step after which each answer goes back to its caller. */
  returns: number[];
  steps: number;
};

function schedule(lengths: number[], continuous: boolean): Schedule {
  const grid = Array.from({ length: SLOTS }, () =>
    Array<number>(COLUMNS).fill(-1),
  );
  const returns: number[] = [];
  const free = Array<number>(SLOTS).fill(0);
  let groupStart = 0;
  lengths.forEach((length, request) => {
    const slot = continuous ? free.indexOf(Math.min(...free)) : request % SLOTS;
    // A static group starts only when the previous group has fully ended.
    if (!continuous && slot === 0) groupStart = Math.max(...free);
    const start = continuous ? free[slot] : groupStart;
    grid[slot].fill(request, start, start + length);
    free[slot] = start + length;
    returns[request] = start + length;
  });
  if (!continuous)
    for (let first = 0; first < lengths.length; first += SLOTS) {
      const end = Math.max(...returns.slice(first, first + SLOTS));
      returns.fill(end, first, first + SLOTS);
    }
  return { grid, returns, steps: Math.max(...free) };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 0.6rem 1.25rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.1rem 0.5rem; }
  label output { color: var(--text); font-variant-numeric: tabular-nums; }
  input { grid-column: 1 / -1; width: 100%; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  h4 { margin: 0; font: 700 0.75rem var(--font-mono); color: var(--text); }
  p { margin: 0 0 0.35rem; min-height: 3em; font-variant-numeric: tabular-nums; }
  .grid { display: grid; grid-template-columns: repeat(${COLUMNS}, minmax(0, 1fr)); gap: 2px; margin-bottom: 0.35rem; }
  .cell { box-sizing: border-box; height: 1.6rem; display: grid; place-items: center; background: var(--chart-cell); color: var(--text); overflow: hidden; }
  .cell.run { background: var(--surface-2); box-shadow: none; border: 1px solid var(--border-strong); }
  .cell.idle { border: 1px dashed var(--warning); background: transparent; }
  .cell.last { border-color: var(--accent); border-bottom-width: 4px; }
  .returned { min-height: 3em; margin-bottom: 1rem; }
  @media (max-width: 34rem) { .readout { min-height: 10.5em; } .grid { gap: 1px; } }
  @media print { .controls { display: none; } }
`);

const lane = (id: string, title: string) => `
  <section data-lane="${id}" aria-label="${title}">
    <h4>${title}</h4>
    <p data-out="summary"></p>
    <div class="grid" aria-hidden="true">${'<span class="cell"></span>'.repeat(SLOTS * COLUMNS)}</div>
    <p class="returned" data-out="returned"></p>
  </section>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label><span>step</span><output data-out="step"></output>
      <input type="range" data-input="step" min="0" max="${COLUMNS}" step="1"></label>
    <label><span>tokens in answer A</span><output data-out="long"></output>
      <input type="range" data-input="long" min="${MIN_LONG}" max="${MAX_LONG}" step="1"></label>
  </div>
  <p class="readout" role="status"></p>
  ${lane("static", "Static batching")}
  ${lane("continuous", "Continuous batching")}`;

class BatchSlots extends HTMLElement {
  declare step: HTMLInputElement;
  declare long: HTMLInputElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.step = root.querySelector<HTMLInputElement>('[data-input="step"]')!;
    this.long = root.querySelector<HTMLInputElement>('[data-input="long"]')!;
    const wanted = Math.round(Number(this.getAttribute("long") ?? 12));
    this.long.value = String(
      Number.isFinite(wanted)
        ? Math.max(MIN_LONG, Math.min(MAX_LONG, wanted))
        : 12,
    );
    this.step.value = String(COLUMNS);
    this.render();
    root.addEventListener("input", () => this.render());
  }

  render() {
    const root = this.shadowRoot!;
    const now = Number(this.step.value);
    const long = Number(this.long.value);
    root.querySelector('[data-out="step"]')!.textContent = String(now);
    root.querySelector('[data-out="long"]')!.textContent = String(long);
    const lengths = [long, ...REST];

    const told = [false, true].map(continuous => {
      const { grid, returns, steps } = schedule(lengths, continuous);
      const section = root.querySelector(
        `[data-lane="${continuous ? "continuous" : "static"}"]`,
      )!;
      let idle = 0;
      let seenIdle = 0;
      section.querySelectorAll(".cell").forEach((cell, i) => {
        const column = i % COLUMNS;
        const request = grid[Math.floor(i / COLUMNS)][column];
        const wasted = request < 0 && column < steps;
        if (wasted) idle++;
        const shown = column < now;
        if (wasted && shown) seenIdle++;
        const last =
          request >= 0 && grid[Math.floor(i / COLUMNS)][column + 1] !== request;
        cell.textContent = !shown ? "" : wasted ? "·" : (NAMES[request] ?? "");
        cell.className = !shown
          ? "cell"
          : wasted
            ? "cell idle"
            : request < 0
              ? "cell"
              : last
                ? "cell run last"
                : "cell run";
      });
      const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
      section.querySelector('[data-out="summary"]')!.textContent =
        `All done at step ${steps}. Idle slot-steps: ${idle}. Average return: step ${mean.toFixed(1)}.`;
      const back = [...NAMES].filter((_, i) => returns[i] <= now);
      section.querySelector('[data-out="returned"]')!.textContent =
        `Answers returned: ${back.join(" ") || "none yet"}`;
      return `${continuous ? "continuous" : "static"} has returned ${back.length} of 8 answers with ${seenIdle} idle slot-steps`;
    });

    root.querySelector(".readout")!.textContent =
      `At step ${now}, with ${long} tokens in answer A, ${told[0]}, and ${told[1]}.`;
  }
}

customElements.define("gr-batch-slots", BatchSlots);
