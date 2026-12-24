/**
 * <gr-dynamodb-access-patterns> — ten orders in a DynamoDB table, drawn as its
 * item collections, beside a global secondary index that holds the same orders
 * keyed by status. The reader picks an access pattern and sees the operation
 * that serves it, the items it reads, the items it returns, and the read units
 * it is charged. Position is the primary encoding (the items read sit in one
 * row, or in every row); the square in each cell says returned or discarded,
 * and the readout and the ledger state every count in text.
 *
 * Attribute: `pattern` (the pattern shown first: get, list, scan, or index).
 * The capacity rules are DynamoDB's documented ones; the same numbers come out
 * of scripts/experiments/dynamodb.ts. Authoring contract for interactive
 * figures: docs/figures.md. The controls sit in a bar at the top, and both
 * grids always show every item, so the figure never shifts.
 */
const ITEM_KB = 2;
const READ_KB = 4;
const SLOTS = 4;
const ITEMS = [
  ["ada", "11-03", "sent"],
  ["ada", "11-09", "late"],
  ["ada", "11-14", "open"],
  ["ada", "11-17", "open"],
  ["bo", "11-05", "late"],
  ["bo", "11-12", "sent"],
  ["bo", "11-16", "open"],
  ["cy", "11-08", "sent"],
  ["cy", "11-15", "late"],
  ["di", "11-11", "sent"],
].map(([customer, date, status]) => ({ customer, date, status }));

type Item = (typeof ITEMS)[number];
type Store = {
  name: string;
  title: string;
  keys: string;
  /** The item field that is the partition key. */
  group: "customer" | "status";
  /** The item field each cell shows under the date. */
  shows: "customer" | "status";
};
type Pattern = {
  key: string;
  label: string;
  operation: string;
  store: string;
  /** Whether the operation reads the item. */
  read: (item: Item) => boolean;
  /** Whether an item that was read is returned. */
  keep: (item: Item) => boolean;
  say: string;
};

const STORES: Store[] = [
  {
    name: "table",
    title: "table: orders",
    keys: "partition key customer, sort key date",
    group: "customer",
    shows: "status",
  },
  {
    name: "index",
    title: "global index: by-status",
    keys: "partition key status, sort key date",
    group: "status",
    shows: "customer",
  },
];

const all = () => true;
const PATTERNS: Pattern[] = [
  {
    key: "get",
    label: "get one order",
    operation: "GetItem",
    store: "table",
    read: item => item.customer === "ada" && item.date === "11-14",
    keep: all,
    say: "GetItem names the whole primary key, customer ada and date 11-14, so DynamoDB hashes ada to its partition and reads exactly one item.",
  },
  {
    key: "list",
    label: "ada's orders, newest first",
    operation: "Query on the table",
    store: "table",
    read: item => item.customer === "ada",
    keep: all,
    say: "Query on customer = ada reads one item collection backwards along its sort key: 11-17, 11-14, 11-09, 11-03. No other partition key is touched.",
  },
  {
    key: "scan",
    label: "late orders, no index",
    operation: "Scan with a filter",
    store: "table",
    read: all,
    keep: item => item.status === "late",
    say: "No key names a status, so only a Scan can answer. It reads all 10 items, and the filter discards 7 of them after they are read and charged.",
  },
  {
    key: "index",
    label: "late orders, index on status",
    operation: "Query on the index",
    store: "index",
    read: item => item.status === "late",
    keep: all,
    say: "The index is a second copy of the orders, keyed by status. Query on status = late reads one of its item collections and nothing in the table. A global index can only be read with eventual consistency.",
  },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.6rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { color: var(--surface); background: var(--text); border-color: var(--text); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  label.off { opacity: 0.45; cursor: not-allowed; }
  input { margin: 0; accent-color: var(--accent); }
  .stage, .panel { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.25rem 1.75rem; align-items: start; }
  .title { color: var(--text); font-weight: 600; }
  .keys { color: var(--muted); margin-bottom: 0.5rem; }
  .row { display: grid; grid-template-columns: 4.5ch repeat(${SLOTS}, minmax(0, 1fr)); gap: 0.3rem; align-items: center; margin-top: 0.3rem; }
  .pk { color: var(--text); font-weight: 600; }
  .cell { display: grid; min-width: 0; min-height: 2.7em; padding: 0.15rem 0.35rem; box-sizing: content-box; border: 1px solid var(--border); color: var(--muted); line-height: 1.35; white-space: nowrap; }
  .cell--empty { border-color: transparent; }
  .cell.read { color: var(--text); border-color: var(--text); }
  .top, .legend span { display: flex; gap: 0.4rem; align-items: center; }
  .top { justify-content: space-between; }
  .mark { flex: none; width: 8px; height: 8px; box-sizing: border-box; }
  .kept .mark { background: var(--series-1); }
  .dropped .mark { border: 2px solid var(--series-2); }
  .legend { display: flex; flex-wrap: wrap; gap: 0.2rem 1.4rem; margin: 1rem 0 0; }
  .panel { margin-top: 0.9rem; padding-top: 0.9rem; border-top: 1px solid var(--border); }
  .readout { margin: 0; min-height: 10.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; font-variant-numeric: tabular-nums; }
  @container (max-width: 36rem) { .stage, .panel { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 12em; } }
  @media print { .controls { display: none; } }
`);

const cell = (store: Store, item: Item) =>
  `<span class="cell" data-store="${store.name}" data-item="${ITEMS.indexOf(item)}"><span>${item.date}</span><span class="top"><span>${item[store.shows]}</span><span class="mark"></span></span></span>`;

const grid = (store: Store) => {
  const groups = [...new Set(ITEMS.map(item => item[store.group]))].toSorted();
  const rows = groups.map(value => {
    const items = ITEMS.filter(item => item[store.group] === value).toSorted(
      (a, b) => (a.date < b.date ? -1 : 1),
    );
    const cells = Array.from({ length: SLOTS }, (_, i) =>
      items[i]
        ? cell(store, items[i])
        : `<span class="cell cell--empty"></span>`,
    );
    return `<div class="row"><span class="pk">${value}</span>${cells.join("")}</div>`;
  });
  return `<div role="group" aria-label="${store.title}, ${store.keys}"><div class="title">${store.title}</div><div class="keys">${store.keys}</div>${rows.join("")}</div>`;
};

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${PATTERNS.map(pattern => `<button type="button" data-pattern="${pattern.key}" aria-pressed="false">${pattern.label}</button>`).join("")}
    <label><input type="checkbox"> strongly consistent read</label>
  </div>
  <div class="stage">${STORES.map(grid).join("")}</div>
  <p class="legend">
    <span class="kept"><span class="mark"></span>read and returned</span>
    <span class="dropped"><span class="mark"></span>read, then discarded</span>
    <span>each item is ${ITEM_KB} KB</span>
  </p>
  <div class="panel">
    <ul aria-label="Cost of the operation"><li></li><li></li><li></li><li></li></ul>
    <p class="readout" role="status"></p>
  </div>`;

class DynamodbAccessPatterns extends HTMLElement {
  declare parts: {
    buttons: HTMLButtonElement[];
    input: HTMLInputElement;
    cells: HTMLElement[];
    readout: HTMLElement;
    ledger: HTMLLIElement[];
  };
  declare pattern: Pattern;
  declare strong: boolean;
  /** The readout's opening sentence. */
  declare lead: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      buttons: [...root.querySelectorAll("button")],
      input: root.querySelector("input")!,
      cells: [...root.querySelectorAll<HTMLElement>(".cell[data-item]")],
      readout: root.querySelector<HTMLElement>(".readout")!,
      ledger: [...root.querySelectorAll<HTMLLIElement>("ul li")],
    };

    const wanted = this.getAttribute("pattern");
    this.pattern = PATTERNS.find(({ key }) => key === wanted) ?? PATTERNS[0];
    this.strong = false;
    this.lead = this.pattern.say;
    this.render();

    root.addEventListener("click", event => {
      const input = (event.target as Element).closest("input");
      if (input?.getAttribute("aria-disabled") === "true") {
        event.preventDefault();
        return;
      }
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.pattern = PATTERNS.find(
        ({ key }) => key === button.dataset.pattern,
      )!;
      this.lead = this.pattern.say;
      this.render();
    });
    root.addEventListener("change", event => {
      this.strong = (event.target as HTMLInputElement).checked;
      this.lead = this.strong
        ? "Strongly consistent: the partition's leader answers, and every 4 KB read costs a whole read unit instead of half."
        : "Eventually consistent: any replica answers at half a read unit per 4 KB, and the answer may miss a write acknowledged a moment ago.";
      this.render();
    });
  }

  render() {
    const { pattern } = this;
    const { buttons, input, cells, readout, ledger } = this.parts;
    const indexed = pattern.store === "index";
    const strong = this.strong && !indexed;
    const read = ITEMS.filter(pattern.read);
    const kept = read.filter(pattern.keep);
    const size = read.length * ITEM_KB;
    const charged = Math.ceil(size / READ_KB) * READ_KB;
    const units = (charged / READ_KB) * (strong ? 1 : 0.5);
    const cost = `${units} read ${units === 1 ? "unit" : "units"}`;
    const consistency = `${strong ? "strongly" : "eventually"} consistent`;

    for (const button of buttons) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.pattern === pattern.key),
      );
    }
    input.setAttribute("aria-disabled", String(indexed));
    input.parentElement!.classList.toggle("off", indexed);
    for (const item of cells) {
      const order = ITEMS[Number(item.dataset.item)];
      const touched =
        item.dataset.store === pattern.store && read.includes(order);
      const state = kept.includes(order) ? "read kept" : "read dropped";
      item.className = touched ? `cell ${state}` : "cell";
    }
    readout.textContent = `${this.lead} ${size} KB read, charged as ${charged} KB: ${cost}, ${consistency}.`;
    ledger[0].textContent = `operation: ${pattern.operation}`;
    ledger[1].textContent = `items read: ${read.length} of ${ITEMS.length}`;
    ledger[2].textContent = `items returned: ${kept.length}`;
    ledger[3].textContent = `read units: ${units} (${consistency})`;
  }
}

customElements.define("gr-dynamodb-access-patterns", DynamodbAccessPatterns);
