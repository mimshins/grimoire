/**
 * <gr-bulkhead-pools> — twelve worker slots shared by calls to three
 * dependencies, A, B, and C. Make one dependency slow and step time forward:
 * in one shared pool its calls end up in most of the slots; with a pool or a
 * cap per dependency they fill only their own share. The letter in each slot
 * and the table carry the meaning; color only reinforces it.
 *
 * Deterministic: every step, two calls to each dependency arrive; a healthy
 * call holds a slot for one step and a slow call for ten. Waiting calls take
 * free slots oldest first; each dependency may keep four calls waiting, and
 * the rest are refused.
 *
 * Attributes: `slow` (none, A, B, or C), `mode` (shared, pools, or caps).
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Dep = "A" | "B" | "C";
type Mode = "shared" | "pools" | "caps";
type Slot = { dep: Dep; left: number };
type Tally = Record<Dep, number>;

const DEPS: Dep[] = ["A", "B", "C"];
const SLOTS = 12;
const ARRIVALS = 2;
const QUEUE = 4;
const SLOW = 10;
const WINDOW = 10;
const MODES: Record<
  Mode,
  { pool: (i: number) => Dep | null; cap: number; label: string }
> = {
  shared: {
    pool: () => null,
    cap: SLOTS,
    label: "one shared pool of 12 slots",
  },
  pools: {
    pool: i => DEPS[Math.floor(i / 4)],
    cap: 4,
    label: "three pools of 4",
  },
  caps: {
    pool: () => null,
    cap: 6,
    label: "12 shared slots, at most 6 per dependency",
  },
};
const color = (dep: Dep) => `var(--series-${DEPS.indexOf(dep) + 1})`;
const slotX = (i: number) => 8 + i * 26 + Math.floor(i / 4) * 12;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  svg { display: block; width: 100%; max-width: 32rem; height: auto; margin: 0 auto 1rem; shape-rendering: crispEdges; }
  .slot { stroke: var(--border-strong); stroke-width: 1; }
  .slot--free { fill: var(--well); }
  .group { fill: var(--muted); font: 11px var(--font-mono); text-anchor: middle; }
  .letter { fill: var(--text); font: 600 12px var(--font-mono); text-anchor: middle; }
  .left { fill: var(--muted); font: 10px var(--font-mono); text-anchor: middle; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  table { border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.15rem 0.6rem 0.15rem 0; text-align: left; white-space: nowrap; }
  th { color: var(--muted); font-weight: 400; }
  td { color: var(--text); min-width: 3ch; }
  td:first-child { min-width: 8ch; }
  .swatch { display: inline-block; width: 8px; height: 8px; margin-right: 0.4rem; background: var(--c); }
  .box { display: inline-block; width: 8px; height: 8px; margin-right: 3px; border: 1px solid var(--border-strong); }
  .box--on { background: var(--c); border-color: var(--c); }
  .note { margin: 0.4rem 0 0; color: var(--muted); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>slow dependency <select data-control="slow">
      <option value="none">none</option><option value="A">A</option>
      <option value="B">B</option><option value="C">C</option>
    </select></label>
    <label>isolation <select data-control="mode">
      <option value="shared">one shared pool</option>
      <option value="pools">three pools of 4</option>
      <option value="caps">cap of 6 each</option>
    </select></label>
    <button type="button" data-action="1">step</button>
    <button type="button" data-action="10">10 steps</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <svg viewBox="0 0 348 78" role="img"></svg>
  <p class="readout" role="status"></p>
  <table>
    <thead><tr><th>calls to</th><th>waiting</th><th>held</th><th>served</th><th>refused</th></tr></thead>
    <tbody></tbody>
  </table>
  <p class="note">Held counts slots now. Served and refused count the last 10 steps, out of 20 calls asked of each dependency.</p>`;

class BulkheadPools extends HTMLElement {
  declare parts: {
    slow: HTMLSelectElement;
    mode: HTMLSelectElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    rows: HTMLTableSectionElement;
  };
  declare slow: Dep | "none";
  declare mode: Mode;
  /** Steps taken since the run started. */
  declare t: number;
  declare slots: (Slot | null)[];
  declare queue: Dep[];
  declare history: { served: Tally; refused: Tally }[];
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      slow: root.querySelector<HTMLSelectElement>('[data-control="slow"]')!,
      mode: root.querySelector<HTMLSelectElement>('[data-control="mode"]')!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      rows: root.querySelector("tbody")!,
    };
    const slow = this.getAttribute("slow") ?? "none";
    const mode = this.getAttribute("mode") ?? "shared";
    this.slow = DEPS.includes(slow as Dep) ? (slow as Dep) : "none";
    this.mode = Object.hasOwn(MODES, mode) ? (mode as Mode) : "shared";
    this.parts.slow.value = this.slow;
    this.parts.mode.value = this.mode;
    this.reset(
      "Every slot is free. Step forward, then make one dependency slow.",
    );

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const action = button.dataset.action;
      if (action === "reset") {
        this.reset("Reset: every slot is free and nothing is waiting.");
        return;
      }
      for (let i = 0; i < Number(action); i++) this.step();
      this.message = this.describe();
      this.render();
    });
    root.addEventListener("change", event => {
      const control = (event.target as HTMLSelectElement).dataset.control;
      if (control === "slow") {
        this.slow = (event.target as HTMLSelectElement).value as Dep | "none";
        this.message =
          this.slow === "none"
            ? "Every dependency is healthy again: new calls hold a slot for one step."
            : `Dependency ${this.slow} is now slow: each new call to it holds a slot for ${SLOW} steps. Step forward to watch the slots.`;
        this.render();
      } else {
        this.mode = (event.target as HTMLSelectElement).value as Mode;
        this.reset(
          `Isolation is now ${MODES[this.mode].label}. The run starts over.`,
        );
      }
    });
  }

  reset(message: string) {
    this.t = 0;
    this.slots = Array.from({ length: SLOTS }, () => null);
    this.queue = [];
    this.history = [];
    this.message = message;
    this.render();
  }

  held(dep: Dep) {
    return this.slots.filter(slot => slot?.dep === dep).length;
  }

  step() {
    this.t += 1;
    const served = { A: 0, B: 0, C: 0 };
    const refused = { A: 0, B: 0, C: 0 };
    this.slots = this.slots.map(slot => {
      if (!slot) return null;
      if (slot.left > 1) return { dep: slot.dep, left: slot.left - 1 };
      served[slot.dep] += 1;
      return null;
    });
    for (let k = 0; k < ARRIVALS; k++) this.queue.push(...DEPS);
    const { pool, cap } = MODES[this.mode];
    const waiting: Dep[] = [];
    for (const dep of this.queue) {
      const free = this.slots.findIndex(
        (slot, i) => !slot && (pool(i) ?? dep) === dep,
      );
      if (free >= 0 && this.held(dep) < cap) {
        this.slots[free] = { dep, left: dep === this.slow ? SLOW : 1 };
      } else waiting.push(dep);
    }
    this.queue = [];
    for (const dep of waiting) {
      if (this.queue.filter(d => d === dep).length < QUEUE)
        this.queue.push(dep);
      else refused[dep] += 1;
    }
    this.history = [...this.history, { served, refused }].slice(-WINDOW);
  }

  describe() {
    const free = this.slots.filter(slot => !slot).length;
    const held = DEPS.map(dep => `${dep} ${this.held(dep)}`).join(", ");
    const last = this.history.at(-1)!.refused;
    const away = DEPS.filter(dep => last[dep] > 0).map(
      dep => `${dep} ${last[dep]}`,
    );
    const tail = away.length
      ? `Refused this step: ${away.join(", ")}.`
      : "No call was refused this step.";
    return `Step ${this.t}: slots held by A, B, C — ${held}; ${free} free. ${tail}`;
  }

  render() {
    const { pool } = MODES[this.mode];
    const groups =
      this.mode === "pools"
        ? DEPS.map(
            (dep, g) =>
              `<text class="group" x="${slotX(g * 4) + 50}" y="10">pool ${dep}</text>`,
          ).join("")
        : `<text class="group" x="174" y="10">${MODES[this.mode].label}</text>`;
    const slots = this.slots
      .map((slot, i) => {
        const x = slotX(i);
        const fill = slot ? `style="fill: ${color(slot.dep)}"` : "";
        const owner = pool(i);
        const letter = slot ? slot.dep : owner ? owner.toLowerCase() : "·";
        return `<rect class="slot${slot ? "" : " slot--free"}" x="${x}" y="17" width="22" height="22" ${fill}/><text class="letter" x="${x + 11}" y="55">${letter}</text><text class="left" x="${x + 11}" y="71">${slot ? slot.left : ""}</text>`;
      })
      .join("");
    const { svg, readout, rows } = this.parts;
    svg.innerHTML = groups + slots;
    svg.setAttribute(
      "aria-label",
      `Twelve worker slots after step ${this.t}: ${DEPS.map(dep => `${this.held(dep)} held by ${dep}`).join(", ")}.`,
    );
    readout.textContent = this.message;
    const sum = (key: "served" | "refused", dep: Dep) =>
      this.history.reduce((total, step) => total + step[key][dep], 0);
    rows.innerHTML = DEPS.map(dep => {
      const waiting = this.queue.filter(d => d === dep).length;
      const boxes = Array.from(
        { length: QUEUE },
        (_, i) => `<span class="box${i < waiting ? " box--on" : ""}"></span>`,
      ).join("");
      const name = dep === this.slow ? `${dep} (slow)` : dep;
      return `<tr style="--c: ${color(dep)}"><td><span class="swatch"></span>${name}</td><td aria-label="${waiting} waiting">${boxes}</td><td>${this.held(dep)}</td><td>${sum("served", dep)}</td><td>${sum("refused", dep)}</td></tr>`;
    }).join("");
  }
}

customElements.define("gr-bulkhead-pools", BulkheadPools);
