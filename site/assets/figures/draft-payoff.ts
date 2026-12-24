/**
 * <gr-draft-payoff> — does an AI draft save time? Set the error rate, the time
 * to check a draft, the time to do the task by hand, the share of errors the
 * checker notices, and what an unnoticed error costs later. Two bars compare
 * minutes per task, and a grid of 100 drafts shows the wrong ones that get
 * through. The arithmetic is `scripts/experiments/ai-interfaces.ts`.
 *
 * Attributes: `errors`, `check`, `hand`, `noticed`, `miss` (initial values,
 * each one of the options below).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const CONTROLS = [
  {
    key: "errors",
    label: "drafts wrong",
    unit: "%",
    options: [5, 10, 20, 30, 40],
    initial: 20,
  },
  {
    key: "check",
    label: "check",
    unit: " min",
    options: [0.5, 1, 1.5, 2, 3, 5],
    initial: 2,
  },
  {
    key: "hand",
    label: "by hand",
    unit: " min",
    options: [3, 6, 15, 30],
    initial: 6,
  },
  {
    key: "noticed",
    label: "errors noticed",
    unit: "%",
    options: [0, 20, 40, 60, 80, 100],
    initial: 60,
  },
  {
    key: "miss",
    label: "missed error",
    unit: " min",
    options: [0, 10, 30, 120, 600],
    initial: 30,
  },
] as const;

type Key = (typeof CONTROLS)[number]["key"];

const show = (value: number) => String(Math.round(value * 100) / 100);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .rows { display: grid; gap: 0.6rem; font-variant-numeric: tabular-nums; }
  .name { display: flex; justify-content: space-between; gap: 0.5rem; }
  .bar { display: flex; height: 14px; border: 1px solid var(--border); }
  .bar span { flex: none; }
  .hand, .check { background: var(--series-1); }
  .redo { box-sizing: border-box; border-block: 2px solid var(--series-1); }
  .late { background: var(--series-2); }
  .key { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; margin: 0.6rem 0 0; }
  .key span { display: inline-flex; gap: 0.35rem; align-items: center; }
  .key i { box-sizing: border-box; width: 14px; height: 10px; }
  .drafts { display: grid; grid-template-columns: repeat(20, minmax(0, 1fr)); gap: 3px; max-width: 24rem; margin: 1rem 0 0.4rem; }
  .drafts i { box-sizing: border-box; aspect-ratio: 1; border: 1px solid var(--border-strong); }
  .drafts i.caught { border: 3px solid var(--text); }
  .drafts i.missed, .key i.missed { border-color: var(--series-2); background: var(--series-2); }
  .key i.ok, .key i.caught, .key i.missed { width: 10px; border: 1px solid var(--border-strong); }
  .key i.caught { border: 3px solid var(--text); }
  .key i.missed { border-color: var(--series-2); }
  .key i.redo { border: 2px solid var(--series-1); }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } .bar span, .drafts i, .key i { print-color-adjust: exact; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${CONTROLS.map(
      control =>
        `<label>${control.label} <select name="${control.key}">${control.options.map(value => `<option value="${value}">${value}${control.unit}</option>`).join("")}</select></label>`,
    ).join("")}
  </div>
  <div class="rows">
    <div>
      <div class="name"><span>By hand</span><span data-out="hand"></span></div>
      <div class="bar" aria-hidden="true"><span class="hand"></span></div>
    </div>
    <div>
      <div class="name"><span>With the draft</span><span data-out="draft"></span></div>
      <div class="bar" aria-hidden="true"><span class="check"></span><span class="redo"></span><span class="late"></span></div>
    </div>
  </div>
  <p class="key">
    <span><i class="check"></i>check</span>
    <span><i class="redo"></i>redo noticed errors</span>
    <span><i class="late"></i>pay later for missed ones</span>
  </p>
  <div class="drafts" role="img">${"<i></i>".repeat(100)}</div>
  <p class="key">
    <span><i class="ok"></i>right draft</span>
    <span><i class="caught"></i>wrong, noticed</span>
    <span><i class="missed"></i>wrong, gets through</span>
  </p>
  <p class="readout" role="status"></p>`;

class DraftPayoff extends HTMLElement {
  declare values: Record<Key, number>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.values = {} as Record<Key, number>;
    for (const control of CONTROLS) {
      const asked = Number(this.getAttribute(control.key) ?? Number.NaN);
      const value = (control.options as readonly number[]).includes(asked)
        ? asked
        : control.initial;
      this.values[control.key] = value;
      root.querySelector<HTMLSelectElement>(
        `select[name="${control.key}"]`,
      )!.value = String(value);
    }
    this.render();
    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      this.values[select.name as Key] = Number(select.value);
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const { errors, check, hand, noticed, miss } = this.values;
    // Every option pair gives a whole number of drafts out of 100.
    const caught = Math.round((errors * noticed) / 100);
    const missed = errors - caught;
    const redo = (caught / 100) * hand;
    const late = (missed / 100) * miss;
    const desk = check + redo;
    const total = desk + late;
    const scale = Math.max(hand, total);
    const width = (selector: string, minutes: number) => {
      root.querySelector<HTMLElement>(`.bar .${selector}`)!.style.width =
        `${(minutes / scale) * 100}%`;
    };
    width("hand", hand);
    width("check", check);
    width("redo", redo);
    width("late", late);
    root.querySelector('[data-out="hand"]')!.textContent = `${hand} min`;
    root.querySelector('[data-out="draft"]')!.textContent =
      `${show(total)} min`;
    root.querySelectorAll(".drafts i").forEach((cell, i) => {
      cell.className = i < missed ? "missed" : i < errors ? "caught" : "";
    });
    root
      .querySelector(".drafts")!
      .setAttribute(
        "aria-label",
        `Of 100 drafts, ${errors} are wrong. Noticed: ${caught}. Passed on: ${missed}.`,
      );
    const gap = Math.round((hand - total) * 100) / 100;
    const verdict =
      gap > 0
        ? `The draft saves ${show(gap)} min per task.`
        : gap < 0
          ? `The draft loses ${show(-gap)} min per task.`
          : "The draft breaks even.";
    const limit = Math.round((hand - redo - late) * 100) / 100;
    const even =
      limit > 0
        ? `It breaks even at ${show(limit)} min of checking.`
        : "No check time can make it pay at these error numbers.";
    root.querySelector(".readout")!.textContent =
      `${verdict} At the desk it looks like ${show(desk)} min, and ${show(late)} min arrives later. ${missed} of 100 results ${missed === 1 ? "is" : "are"} wrong. ${even}`;
  }
}

customElements.define("gr-draft-payoff", DraftPayoff);
