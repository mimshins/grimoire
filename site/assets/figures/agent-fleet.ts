/**
 * <gr-agent-fleet> — several coding agents feeding one reviewer. Set the number
 * of agents, the share of their work that must be serial, and the review time
 * per change; see what each side can handle per hour and how many changes wait
 * after an 8-hour day. A fluid model with invented givens, not a measurement.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every part that
 * changes has a reserved size, so the figure never shifts.
 */
const AGENT_MINUTES = 30;
const DAY_HOURS = 8;
/** Scale of both bars, in changes per hour: above the fastest setting (18.3). */
const SCALE = 20;
/** Cells in the queue: above the longest queue (130 changes). */
const CELLS = 140;

const CONTROLS = [
  { key: "agents", label: "agents", values: [1, 2, 4, 8, 16], start: 4 },
  { key: "serial", label: "serial share %", values: [5, 20, 50], start: 20 },
  { key: "review", label: "review min", values: [5, 10, 15, 30], start: 15 },
] as const;

type Key = (typeof CONTROLS)[number]["key"];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bar { margin-bottom: 0.7rem; font-variant-numeric: tabular-nums; }
  .bar span { display: block; }
  .track { height: 10px; border: 1px solid var(--border-strong); }
  .fill { height: 100%; width: 0; background: var(--series-1); }
  .bar[data-bar="review"] .fill { background: var(--series-2); }
  p { margin: 0; }
  .queue { display: grid; grid-template-columns: repeat(28, minmax(0, 1fr)); gap: 2px; margin: 0.35rem 0 0.9rem; max-width: 28rem; }
  .queue i { aspect-ratio: 1; box-shadow: inset 0 0 0 1px var(--border); }
  .queue i.on { background: var(--series-2); box-shadow: none; }
  .readout { min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

class AgentFleet extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];

    const selects = CONTROLS.map(({ key, label, values, start }) => {
      const asked = Number(this.getAttribute(key));
      const chosen = (values as readonly number[]).includes(asked)
        ? asked
        : start;
      const options = values
        .map(v => `<option${v === chosen ? " selected" : ""}>${v}</option>`)
        .join("");
      return `<label>${label} <select data-key="${key}">${options}</select></label>`;
    }).join("");
    const bars = [
      ["agents", "agents can finish"],
      ["review", "reviewer can take"],
    ]
      .map(
        ([key, label]) =>
          `<div class="bar" data-bar="${key}"><span>${label}: <b></b></span><div class="track"><div class="fill"></div></div></div>`,
      )
      .join("");
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Figure controls">${selects}</div>
      ${bars}
      <p>waiting after ${DAY_HOURS} hours: <b class="count"></b></p>
      <div class="queue" aria-hidden="true">${"<i></i>".repeat(CELLS)}</div>
      <p class="readout" role="status"></p>`;

    root.addEventListener("change", () => this.render());
    this.render();
  }

  value(key: Key) {
    return Number(
      this.shadowRoot!.querySelector<HTMLSelectElement>(`[data-key="${key}"]`)!
        .value,
    );
  }

  rate(key: string, perHour: number) {
    const bar = this.shadowRoot!.querySelector(`[data-bar="${key}"]`)!;
    bar.querySelector("b")!.textContent = `${perHour.toFixed(1)} changes/hour`;
    bar.querySelector<HTMLElement>(".fill")!.style.width =
      `${(100 * perHour) / SCALE}%`;
  }

  render() {
    const agents = this.value("agents");
    const serial = this.value("serial") / 100;
    const review = this.value("review");
    const speedup = 1 / (serial + (1 - serial) / agents);
    const produced = (speedup * 60) / AGENT_MINUTES;
    const reviewed = 60 / review;
    const waiting = Math.max(0, Math.round(DAY_HOURS * (produced - reviewed)));
    this.rate("agents", produced);
    this.rate("review", reviewed);

    const root = this.shadowRoot!;
    root.querySelector(".count")!.textContent = `${waiting} changes`;
    root
      .querySelectorAll(".queue i")
      .forEach((cell, i) => cell.classList.toggle("on", i < waiting));

    const done = Math.min(produced, reviewed).toFixed(1);
    const limit =
      produced > reviewed + 1e-9
        ? "The reviewer is the limit, so more agents only lengthen the queue."
        : "The agents are the limit, and the reviewer keeps up.";
    root.querySelector(".readout")!.textContent =
      `${agents === 1 ? "1 agent works at the base speed" : `${agents} agents work ${speedup.toFixed(2)} times as fast as one`}. ${done} changes per hour get merged. ${limit}`;
  }
}

customElements.define("gr-agent-fleet", AgentFleet);
