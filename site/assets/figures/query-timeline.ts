/**
 * <gr-query-timeline> — the N+1 cost model on one request's timeline. The reader
 * sets the number of items, the round-trip time per query, and the loading
 * strategy, and sees every query as a cell and as a segment on a fixed time
 * axis. The model: queries run one after another and cost one round trip each.
 *
 * Attributes: `items` (1–200), `latency` (ms: 0.2, 0.5, 1, 2 or 5), `strategy`
 * (`n1`, `join`, `in`, `loader`). Authoring contract: docs/figures.md. The
 * controls sit in one bar at the top; the cell grid, the axis, and the readout
 * are sized for the largest state, so nothing shifts.
 */
type Strategy = {
  id: string;
  name: string;
  /** Queries sent for a list of `n` items. */
  count: (n: number) => number;
  how: (n: number) => string;
};

const STRATEGIES: Strategy[] = [
  {
    id: "n1",
    name: "N+1",
    count: n => n + 1,
    how: n => `one query for the list, then one per item (${n})`,
  },
  {
    id: "join",
    name: "join",
    count: () => 1,
    how: () => "one query; each row carries an item and its related data",
  },
  {
    id: "in",
    name: "batched IN",
    count: () => 2,
    how: n => `the list, then one query with WHERE id IN (${n} ids)`,
  },
  {
    id: "loader",
    name: "DataLoader",
    count: () => 2,
    how: () => "the list, then one batch of all the load() calls in one tick",
  },
];
const LATENCIES = [0.2, 0.5, 1, 2, 5];
const MAX_ITEMS = 200;
const AXIS_MS = 1100;
const TICKS = [0, 250, 500, 750, 1000];
const COLUMNS = 34;
const CELLS = COLUMNS * Math.ceil((MAX_ITEMS + 1) / COLUMNS);

const ms = (value: number) =>
  `${Number(value.toFixed(1)).toLocaleString("en-US")} ms`;
const plural = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "query" : "queries"}`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 0.6rem 1.25rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.1rem 0.5rem; }
  label span, label output { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  label output { color: var(--text); font-variant-numeric: tabular-nums; }
  input { grid-column: 1 / -1; width: 100%; margin: 0; accent-color: var(--accent); }
  .group { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 0.4rem; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); background: var(--well); box-shadow: inset 0 -2px 0 var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .lane-head { display: flex; justify-content: space-between; gap: 1rem; white-space: nowrap; color: var(--text); font-variant-numeric: tabular-nums; margin-bottom: 0.35rem; }
  .cells { display: grid; grid-template-columns: repeat(${COLUMNS}, minmax(0, 1fr)); gap: 2px; margin-bottom: 1.1rem; }
  .cell { aspect-ratio: 1; background: var(--chart-cell); }
  .cell.list { background: var(--series-1); }
  .cell.item { background: var(--series-2); }
  .cell.join { background: var(--series-3); }
  .track { position: relative; height: 22px; background: var(--chart-cell); overflow: hidden; }
  .seg { position: absolute; top: 0; bottom: 0; min-width: 2px; display: none; }
  .seg.list { background: var(--series-1); }
  .seg.item { background: var(--series-2); }
  .seg.join { background: var(--series-3); }
  .axis { position: relative; height: 1.6em; border-top: 1px solid var(--border-strong); margin-bottom: 1rem; }
  .tick { position: absolute; top: 0; transform: translateX(-50%); padding-top: 0.2rem; color: var(--muted); font-variant-numeric: tabular-nums; }
  .tick:first-child { transform: none; }
  ul { list-style: none; margin: 0; padding: 0.6rem 0 0; border-top: 1px solid var(--border); display: grid; gap: 0.2rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 2ch minmax(0, 1fr) 12ch 10ch; gap: 0.5rem; white-space: nowrap; }
  li > span { overflow: hidden; text-overflow: ellipsis; }
  li .num { text-align: right; }
  li.on { color: var(--text); font-weight: 700; }
  @media (max-width: 34rem) { .readout { min-height: 9em; } li { grid-template-columns: 2ch minmax(0, 1fr) 11ch 9ch; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label><span>items in the list (N)</span><output data-out="items"></output>
      <input type="range" data-input="items" min="1" max="${MAX_ITEMS}" step="1"></label>
    <label><span>round trip</span><output data-out="latency"></output>
      <input type="range" data-input="latency" min="0" max="${LATENCIES.length - 1}" step="1"></label>
    <div class="group" role="group" aria-label="Loading strategy">
      ${STRATEGIES.map(s => `<button type="button" data-strategy="${s.id}" aria-pressed="false">${s.name}</button>`).join("")}
    </div>
  </div>
  <p class="readout" role="status"></p>
  <div class="lane-head"><span>Queries sent</span><span data-out="count"></span></div>
  <div class="cells" aria-hidden="true">${'<span class="cell"></span>'.repeat(CELLS)}</div>
  <div class="lane-head"><span>Time, in sequence</span><span data-out="total"></span></div>
  <div class="track" aria-hidden="true">${'<span class="seg"></span>'.repeat(MAX_ITEMS + 1)}</div>
  <div class="axis" aria-hidden="true">${TICKS.map(t => `<span class="tick" style="left: ${(t / AXIS_MS) * 100}%">${t.toLocaleString("en-US")}${t ? "" : " ms"}</span>`).join("")}</div>
  <ul aria-label="Every strategy at these settings">
    ${STRATEGIES.map(s => `<li data-row="${s.id}"><span class="mark"></span><span>${s.name}</span><span class="num"></span><span class="num"></span></li>`).join("")}
  </ul>`;

class QueryTimeline extends HTMLElement {
  declare parts: {
    items: HTMLInputElement;
    latency: HTMLInputElement;
    itemsOut: HTMLElement;
    latencyOut: HTMLElement;
    count: HTMLElement;
    total: HTMLElement;
    readout: HTMLElement;
    buttons: HTMLButtonElement[];
    cells: HTMLElement[];
    segs: HTMLElement[];
    rows: HTMLLIElement[];
  };
  declare strategy: Strategy;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const $ = <E extends Element = HTMLElement>(selector: string) =>
      root.querySelector<E>(selector)!;
    this.parts = {
      items: $<HTMLInputElement>('[data-input="items"]'),
      latency: $<HTMLInputElement>('[data-input="latency"]'),
      itemsOut: $('[data-out="items"]'),
      latencyOut: $('[data-out="latency"]'),
      count: $('[data-out="count"]'),
      total: $('[data-out="total"]'),
      readout: $(".readout"),
      buttons: [...root.querySelectorAll("button")],
      cells: [...root.querySelectorAll<HTMLElement>(".cell")],
      segs: [...root.querySelectorAll<HTMLElement>(".seg")],
      rows: [...root.querySelectorAll("li")],
    };

    const items = Number(this.getAttribute("items") ?? 10);
    const latency = Number(this.getAttribute("latency") ?? 1);
    const wanted = LATENCIES.indexOf(latency);
    this.parts.items.value = String(
      Number.isFinite(items)
        ? Math.max(1, Math.min(MAX_ITEMS, Math.round(items)))
        : 10,
    );
    this.parts.latency.value = String(wanted >= 0 ? wanted : 2);
    const asked = STRATEGIES.find(s => s.id === this.getAttribute("strategy"));
    this.strategy = asked ?? STRATEGIES[0];
    this.render("Set the list size, the round trip, and the strategy.");

    root.addEventListener("input", event => {
      const { items: itemsInput } = this.parts;
      const lead =
        event.target === itemsInput
          ? `Items set to ${itemsInput.value}.`
          : `Round trip set to ${ms(this.latency())}.`;
      this.render(lead);
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.strategy = STRATEGIES.find(s => s.id === button.dataset.strategy)!;
      this.render(`Strategy set to ${this.strategy.name}.`);
    });
  }

  latency() {
    return LATENCIES[Number(this.parts.latency.value)];
  }

  render(lead: string) {
    const p = this.parts;
    const n = Number(p.items.value);
    const latency = this.latency();
    const s = this.strategy;
    const queries = s.count(n);
    const total = queries * latency;
    const kind = (i: number) =>
      s.id === "join" ? "join" : i === 0 ? "list" : "item";

    p.itemsOut.textContent = String(n);
    p.items.setAttribute("aria-valuetext", `${n} items`);
    p.latencyOut.textContent = ms(latency);
    p.latency.setAttribute("aria-valuetext", ms(latency));
    p.buttons.forEach(b =>
      b.setAttribute("aria-pressed", String(b.dataset.strategy === s.id)),
    );

    p.cells.forEach((cell, i) => {
      cell.className = i < queries ? `cell ${kind(i)}` : "cell";
    });
    const width = (latency / AXIS_MS) * 100;
    p.segs.forEach((seg, i) => {
      if (i >= queries) {
        seg.style.display = "none";
        return;
      }
      seg.className = `seg ${kind(i)}`;
      seg.style.display = "block";
      seg.style.left = `${i * width}%`;
      seg.style.width = `${width}%`;
    });
    p.count.textContent = plural(queries);
    p.total.textContent = `total ${ms(total)}`;

    STRATEGIES.forEach((other, i) => {
      const row = p.rows[i];
      const [mark, , count, time] = row.children;
      const q = other.count(n);
      row.className = other === s ? "on" : "";
      mark.textContent = other === s ? "▸" : "";
      count.textContent = plural(q);
      time.textContent = ms(q * latency);
    });

    const worst = STRATEGIES[0].count(n) * latency;
    const compare =
      s.id === "n1"
        ? `A batched IN would take ${ms(2 * latency)}.`
        : total < worst
          ? `N+1 would take ${ms(worst)}, ${Number((worst / total).toFixed(1))}× as long.`
          : "At this size N+1 costs the same.";
    p.readout.textContent = `${lead} ${s.name}: ${s.how(n)} — ${plural(queries)}, ${ms(total)}. ${compare}`;
  }
}

customElements.define("gr-query-timeline", QueryTimeline);
