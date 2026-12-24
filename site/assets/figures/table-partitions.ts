/**
 * <gr-table-partitions> — a table partitioned by month. Pick a WHERE clause to
 * see which partitions the query scans and when the rest were pruned, then
 * remove January with DELETE, DETACH or DROP and compare the work left behind.
 * The pruning outcomes are those of PostgreSQL 18.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every cell and
 * every ledger row exists in every state, so the figure never shifts.
 */
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const ALL = MONTHS.map((_, i) => i);

const QUERIES = [
  {
    label: "one month",
    sql: "created_at >= '2026-12-01'",
    scan: [11],
    when: "The others were pruned while planning: the bound is a constant.",
  },
  {
    label: "a date range",
    sql: "created_at >= '2026-10-15' AND created_at < '2026-12-01'",
    scan: [9, 10],
    when: "The others were pruned while planning: both bounds are constants.",
  },
  {
    label: "last 7 days",
    sql: "created_at >= now() - interval '7 days'",
    scan: [11],
    when: "The others were pruned as execution started, once now() had a value. They are still locked.",
  },
  {
    label: "tenant only",
    sql: "tenant_id = 7",
    scan: ALL,
    when: "Nothing was pruned: the clause never mentions the partition key.",
  },
  {
    label: "tenant and month",
    sql: "tenant_id = 7 AND created_at >= '2026-12-01'",
    scan: [11],
    when: "The date condition prunes; the tenant condition filters inside the partition.",
  },
  {
    label: "function on the key",
    sql: "date_trunc('month', created_at) = '2026-12-01'",
    scan: ALL,
    when: "Nothing was pruned: the bounds describe created_at, not a function of it.",
  },
  {
    label: "OR with another column",
    sql: "created_at >= '2026-12-01' OR tenant_id = 7",
    scan: ALL,
    when: "Nothing was pruned: a row in any month can match the second half.",
  },
  {
    label: "primary key, no date",
    sql: "id = 5012",
    scan: ALL,
    when: "Nothing was pruned: id alone does not say which month holds the row.",
  },
];

const ACTIONS = {
  none: {
    jan: "10M rows",
    ledger: ["—", "—", "—", "—"],
    message: "",
  },
  delete: {
    jan: "10M dead",
    ledger: [
      "10,000,000",
      "10,000,000, until VACUUM",
      "ROW EXCLUSIVE, like any write",
      "gone from queries, still on disk",
    ],
    message: "DELETE marked every January row dead.",
  },
  detach: {
    jan: "detached",
    ledger: ["0", "0", "SHARE UPDATE EXCLUSIVE", "kept, as a standalone table"],
    message: "DETACH CONCURRENTLY took January out of the table.",
  },
  drop: {
    jan: "dropped",
    ledger: ["0", "0", "ACCESS EXCLUSIVE, briefly", "gone, files released"],
    message: "DROP TABLE removed January.",
  },
};

const LEDGER = [
  "rows visited",
  "dead rows left",
  "lock on parent",
  "January data",
];

type Action = keyof typeof ACTIONS;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  select { max-width: 100%; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  code { display: block; font: inherit; color: var(--text); min-height: 3em; overflow-wrap: anywhere; }
  ol { list-style: none; margin: 0.5rem 0 1rem; padding: 0; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 0.5rem; }
  li { border: 1px dashed var(--border); padding: 0.4rem 0.25rem; text-align: center; color: var(--muted); }
  li b { display: block; font-weight: 600; }
  li span { display: block; font-size: 0.6875rem; white-space: nowrap; }
  li.scan { border: 2px solid var(--series-1); padding: calc(0.4rem - 1px) calc(0.25rem - 1px); color: var(--text); }
  li.changed b { text-decoration: underline; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  dl { margin: 0; display: grid; grid-template-columns: 9rem minmax(0, 1fr); gap: 0.25rem 0.75rem; border-top: 1px solid var(--border); padding-top: 0.75rem; }
  dt { color: var(--muted); }
  dd { margin: 0; color: var(--text); min-height: 1.5em; }
  @media (max-width: 34rem) {
    ol { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .readout { min-height: 10.5em; }
    code { min-height: 4.5em; }
    dl { grid-template-columns: 7rem minmax(0, 1fr); }
    dd { min-height: 3em; }
  }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>WHERE <select>${QUERIES.map((q, i) => `<option value="${i}">${q.label}</option>`).join("")}</select></label>
    <button type="button" data-action="delete">DELETE Jan</button>
    <button type="button" data-action="detach">DETACH Jan</button>
    <button type="button" data-action="drop">DROP Jan</button>
    <button type="button" data-action="none">reset</button>
  </div>
  <code></code>
  <ol aria-label="Monthly partitions">${MONTHS.map(month => `<li><b>${month}</b><span></span><span></span></li>`).join("")}</ol>
  <p class="readout" role="status"></p>
  <dl>${LEDGER.map(name => `<dt>${name}</dt><dd></dd>`).join("")}</dl>`;

class TablePartitions extends HTMLElement {
  declare parts: {
    sql: HTMLElement;
    cells: NodeListOf<HTMLLIElement>;
    readout: HTMLElement;
    ledger: NodeListOf<HTMLElement>;
    buttons: NodeListOf<HTMLButtonElement>;
  };
  /** Index into QUERIES. */
  declare query: number;
  declare action: Action;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      sql: root.querySelector("code")!,
      cells: root.querySelectorAll("li"),
      readout: root.querySelector<HTMLElement>(".readout")!,
      ledger: root.querySelectorAll("dd"),
      buttons: root.querySelectorAll("button"),
    };
    this.query = 0;
    this.action = "none";
    this.render();

    root.addEventListener("change", event => {
      this.query = Number((event.target as HTMLSelectElement).value);
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.action = button.dataset.action as Action;
      this.render();
    });
  }

  render() {
    const { sql, cells, readout, ledger, buttons } = this.parts;
    const query = QUERIES[this.query];
    const action = ACTIONS[this.action];
    const removed = this.action === "detach" || this.action === "drop";
    const scanned = query.scan.filter(i => !(removed && i === 0));
    const total = removed ? 11 : 12;

    cells.forEach((cell, i) => {
      const [, rows, state] = cell.children;
      const scan = scanned.includes(i);
      cell.classList.toggle("scan", scan);
      cell.classList.toggle("changed", i === 0 && this.action !== "none");
      rows.textContent = i === 0 ? action.jan : "10M rows";
      state.textContent =
        i === 0 && removed ? "not here" : scan ? "SCAN" : "pruned";
    });

    sql.textContent = `SELECT * FROM events WHERE ${query.sql};`;
    const result = `Scans ${scanned.length} of ${total} partitions. ${query.when}`;
    readout.textContent = action.message
      ? `${action.message} ${result}`
      : result;
    ledger.forEach((cell, i) => {
      cell.textContent = action.ledger[i];
    });
    for (const button of buttons) {
      const name = button.dataset.action;
      const off =
        name === "none" ? this.action === "none" : this.action !== "none";
      button.setAttribute("aria-disabled", String(off));
    }
  }
}

customElements.define("gr-table-partitions", TablePartitions);
