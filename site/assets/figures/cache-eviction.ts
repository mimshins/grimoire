/**
 * <gr-cache-eviction> — a three-entry cache fed a fixed sequence of 24
 * requests, replayed under LRU, LFU, or FIFO. The reader steps through the
 * requests and sees each hit or miss, which entry is evicted and why, and the
 * hit count of all three policies at the same point.
 *
 * A filled request cell is a hit and a hollow one is a miss; the readout says
 * the same in a sentence, so color only reinforces. Attribute: `policy`
 * (`lru`, `lfu`, or `fifo`), the policy shown first.
 * Authoring contract for interactive figures: docs/figures.md. Every row and
 * cell exists from the start and is updated in place, so the figure never
 * shifts and focus stays on the control that was used.
 */
const SEQUENCE = [..."ABACABDABEFGABABHCHCHCHC"];
const CAPACITY = 3;
const PHASES = [
  "1–8 · A and B are popular",
  "9–16 · E, F, G pass through",
  "17–24 · H and C take over",
];
type Slot = { key: string; used: number; uses: number; loaded: number };
type Policy = "lru" | "lfu" | "fifo";
type Request = {
  step: number;
  key: string;
  hit: boolean;
  evicted: Slot | null;
  index: number;
};
type Run = {
  slots: (Slot | null)[];
  /** Whether each request so far was a hit. */
  hits: boolean[];
  last: Request | null;
};

const POLICIES: Record<
  Policy,
  {
    name: string;
    /** Table column that the policy ranks entries by. */
    column: string;
    /** The entry with the lowest rank is evicted. */
    rank: (slot: Slot) => number;
    hit: (key: string, slot: Slot) => string;
    why: (slot: Slot) => string;
  }
> = {
  lru: {
    name: "LRU",
    column: "used",
    rank: slot => slot.used,
    hit: key => `LRU marks ${key} as the most recently used entry.`,
    why: slot => `the entry unused for longest (since request ${slot.used})`,
  },
  lfu: {
    name: "LFU",
    column: "uses",
    rank: slot => slot.uses * 100 + slot.used,
    hit: (key, slot) => `LFU raises the use count of ${key} to ${slot.uses}.`,
    why: slot => `the entry with the fewest uses (${slot.uses})`,
  },
  fifo: {
    name: "FIFO",
    column: "loaded",
    rank: slot => slot.loaded,
    hit: key => `FIFO records nothing: a hit does not make ${key} any younger.`,
    why: slot => `the oldest entry (loaded by request ${slot.loaded})`,
  },
};

function victim(slots: Slot[], policy: Policy) {
  const { rank } = POLICIES[policy];
  return slots.reduce(
    (best, slot, i) => (rank(slot) < rank(slots[best]) ? i : best),
    0,
  );
}

function simulate(policy: Policy, steps: number) {
  const slots = Array.from({ length: CAPACITY }, (): Slot | null => null);
  const hits: boolean[] = [];
  let last: Request | null = null;
  for (let step = 1; step <= steps; step++) {
    const key = SEQUENCE[step - 1];
    let index = slots.findIndex(slot => slot?.key === key);
    const hit = index !== -1;
    let evicted: Slot | null = null;
    if (hit) {
      slots[index] = {
        ...slots[index]!,
        used: step,
        uses: slots[index]!.uses + 1,
      };
    } else {
      index = slots.indexOf(null);
      if (index === -1) {
        index = victim(slots as Slot[], policy);
        evicted = slots[index];
      }
      slots[index] = { key, used: step, uses: 1, loaded: step };
    }
    hits.push(hit);
    last = { step, key, hit, evicted, index };
  }
  return { slots, hits, last };
}

function describe(policy: Policy, { slots, last }: Run) {
  if (!last) {
    return `An empty cache with room for ${CAPACITY} entries, and ${SEQUENCE.length} requests waiting. Step through them.`;
  }
  const { name, hit, why } = POLICIES[policy];
  const lead = `Request ${last.step} asks for ${last.key}:`;
  if (last.hit) return `${lead} a hit. ${hit(last.key, slots[last.index]!)}`;
  if (!last.evicted)
    return `${lead} a miss. ${last.key} is loaded into an empty slot.`;
  return `${lead} a miss, and the cache is full. ${name} evicts ${last.evicted.key}, ${why(last.evicted)}, and loads ${last.key} in its place.`;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .policy { display: inline-flex; gap: 0.75rem; align-items: center; }
  label { display: inline-flex; gap: 0.35rem; align-items: center; cursor: pointer; color: var(--text); }
  input { accent-color: var(--accent); margin: 0; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: 1.75rem; align-items: start; }
  .label { margin: 0 0 0.3rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.6875rem; }
  .cells { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 3px; margin-bottom: 0.8rem; }
  .cell { display: grid; place-items: center; aspect-ratio: 1; border: 1px solid var(--border); color: var(--muted); font-weight: 600; }
  .cell--miss { border-color: var(--border-strong); color: var(--text); }
  .cell--hit { border-color: var(--series-1); background: var(--series-1); color: var(--surface); }
  .cell--now, .now th { outline: 2px solid var(--text); outline-offset: 1px; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; font-variant-numeric: tabular-nums; margin-bottom: 1rem; }
  .col-key { width: 1.6rem; } .col-used { width: 4.9rem; } .col-uses { width: 2.9rem; } .col-loaded { width: 3.9rem; }
  th, td { padding: 0.25rem 0; text-align: left; font-weight: 400; white-space: nowrap; border-bottom: 1px solid var(--border); height: 1.5rem; }
  thead th { color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.6875rem; }
  tbody th { text-align: center; font-weight: 600; color: var(--text); border: 1px solid var(--border-strong); }
  td.out { padding-left: 0.6rem; }
  [data-rank="used"] .used, [data-rank="uses"] .uses, [data-rank="loaded"] .loaded { color: var(--text); font-weight: 600; }
  [data-rank="used"] th.used, [data-rank="uses"] th.uses, [data-rank="loaded"] th.loaded { text-decoration: underline; text-underline-offset: 3px; }
  .out { color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.2rem; font-variant-numeric: tabular-nums; }
  li { color: var(--muted); white-space: pre; }
  li.on { color: var(--text); font-weight: 600; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); gap: 1rem; } .cells { max-width: 15rem; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="step">step ▸</button>
    <button type="button" data-action="back">◂ back</button>
    <button type="button" data-action="reset">reset</button>
    <span class="policy" role="radiogroup" aria-label="Eviction policy">
      ${Object.entries(POLICIES)
        .map(
          ([id, { name }]) =>
            `<label><input type="radio" name="policy" value="${id}"> ${name}</label>`,
        )
        .join("")}
    </span>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <div class="requests">
      ${PHASES.map(
        phase =>
          `<p class="label">${phase}</p><div class="cells">${'<span class="cell"></span>'.repeat(8)}</div>`,
      ).join("")}
    </div>
    <div>
      <table>
        <colgroup><col class="col-key"><col><col class="col-used"><col class="col-uses"><col class="col-loaded"></colgroup>
        <thead><tr><th scope="col" colspan="2">In the cache</th><th scope="col" class="used">last used</th><th scope="col" class="uses">uses</th><th scope="col" class="loaded">loaded</th></tr></thead>
        <tbody>${'<tr><th scope="row"></th><td class="out"></td><td class="used"></td><td class="uses"></td><td class="loaded"></td></tr>'.repeat(CAPACITY)}</tbody>
      </table>
      <p class="label">Hits so far</p>
      <ul>${"<li></li>".repeat(Object.keys(POLICIES).length)}</ul>
    </div>
  </div>`;

class CacheEviction extends HTMLElement {
  declare parts: {
    step: HTMLButtonElement;
    back: HTMLButtonElement;
    reset: HTMLButtonElement;
    readout: HTMLElement;
    cells: HTMLElement[];
    table: HTMLTableElement;
    rows: HTMLTableRowElement[];
    scores: HTMLLIElement[];
  };
  declare policy: Policy;
  /** How many requests of the sequence have run. */
  declare steps: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      step: root.querySelector<HTMLButtonElement>('[data-action="step"]')!,
      back: root.querySelector<HTMLButtonElement>('[data-action="back"]')!,
      reset: root.querySelector<HTMLButtonElement>('[data-action="reset"]')!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      cells: [...root.querySelectorAll<HTMLElement>(".cell")],
      table: root.querySelector("table")!,
      rows: [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")],
      scores: [...root.querySelectorAll("li")],
    };
    this.parts.cells.forEach((cell, i) => (cell.textContent = SEQUENCE[i]));

    const initial = this.getAttribute("policy");
    this.policy = Object.hasOwn(POLICIES, initial!)
      ? (initial as Policy)
      : "lru";
    this.steps = 0;
    root.querySelector<HTMLInputElement>(
      `input[value="${this.policy}"]`,
    )!.checked = true;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action } = button.dataset;
      this.steps =
        action === "reset" ? 0 : this.steps + (action === "step" ? 1 : -1);
      this.render();
    });
    root.addEventListener("change", event => {
      this.policy = (event.target as HTMLInputElement).value as Policy;
      this.render(`Replayed under ${POLICIES[this.policy].name}. `);
    });
  }

  render(prefix = "") {
    const { step, back, reset, readout, cells, table, rows, scores } =
      this.parts;
    const run = simulate(this.policy, this.steps);
    const full = run.slots.every(Boolean);
    const next = full ? victim(run.slots as Slot[], this.policy) : -1;

    readout.textContent = prefix + describe(this.policy, run);
    cells.forEach((cell, i) => {
      const state =
        i >= this.steps ? "" : run.hits[i] ? " cell--hit" : " cell--miss";
      cell.className = `cell${state}${i === this.steps - 1 ? " cell--now" : ""}`;
    });
    table.dataset.rank = POLICIES[this.policy].column;
    rows.forEach((row, i) => {
      const slot = run.slots[i];
      const [key, out, used, uses, loaded] = row.children;
      row.className = run.last?.index === i ? "now" : "";
      key.textContent = slot?.key ?? "·";
      out.textContent = !slot ? "empty" : i === next ? "◂ out" : "";
      used.textContent = slot ? `#${slot.used}` : "";
      uses.textContent = slot ? `${slot.uses}×` : "";
      loaded.textContent = slot ? `#${slot.loaded}` : "";
    });
    Object.entries(POLICIES).forEach(([id, { name }], i) => {
      const hits = simulate(id as Policy, this.steps).hits.filter(
        Boolean,
      ).length;
      const share = this.steps ? Math.round((hits / this.steps) * 100) : 0;
      scores[i].className = id === this.policy ? "on" : "";
      scores[i].textContent =
        `${id === this.policy ? "▸" : " "} ${name.padEnd(4)} ${hits} of ${this.steps} · ${share}%`;
    });
    step.setAttribute("aria-disabled", String(this.steps >= SEQUENCE.length));
    back.setAttribute("aria-disabled", String(this.steps <= 0));
    reset.setAttribute("aria-disabled", String(this.steps <= 0));
  }
}

customElements.define("gr-cache-eviction", CacheEviction);
