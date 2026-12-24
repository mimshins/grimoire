/**
 * <gr-composite-index-scan> — eighteen entries of a three-column index, in
 * index order. The reader picks the column order and a filter per column, and
 * sees which run of entries the database must read: a seek plus a short range,
 * or the whole index. Position is the primary encoding (the entries read are
 * one boxed run); the marks and words on each row say match or wasted, and
 * the readout states the counts in text.
 *
 * Attributes: `index` (column order, e.g. "seller,day,status") and `where`
 * (the filter on seller, status, day, e.g. "eq,eq,ge"; each `any`, `eq`, `ge`).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and the list always shows all eighteen rows, so the
 * figure never shifts.
 */
type Column = "seller" | "status" | "day";
type Row = { seller: string; status: string; day: number };
type TestKind = "eq" | "ge";
type Filter = TestKind | "any";
/** A filter's label and predicate; the predicate takes its column's value. */
type Test = [label: string, passes: (value: never) => boolean];

const COLUMNS: Column[] = ["seller", "status", "day"];
const ORDERS: Column[][] = [
  ["seller", "status", "day"],
  ["seller", "day", "status"],
  ["day", "seller", "status"],
];
const TESTS: Record<Column, Partial<Record<TestKind, Test>>> = {
  seller: {
    eq: ["= B", (value: string) => value === "B"],
    ge: ["≥ B", (value: string) => value >= "B"],
  },
  status: { eq: ["= returned", (value: string) => value === "returned"] },
  day: {
    eq: ["= 21", (value: number) => value === 21],
    ge: ["≥ 21", (value: number) => value >= 21],
  },
};
const ROWS: Row[] = (
  [
    ["A", "paid", 4],
    ["A", "paid", 9],
    ["A", "paid", 15],
    ["A", "returned", 22],
    ["A", "paid", 27],
    ["B", "paid", 3],
    ["B", "paid", 7],
    ["B", "returned", 12],
    ["B", "paid", 14],
    ["B", "returned", 21],
    ["B", "paid", 22],
    ["B", "returned", 26],
    ["B", "paid", 29],
    ["C", "paid", 5],
    ["C", "paid", 11],
    ["C", "paid", 18],
    ["C", "paid", 23],
    ["C", "returned", 24],
  ] satisfies [string, string, number][]
).map(([seller, status, day]) => ({ seller, status, day }));

const show = (column: Column, value: string | number) =>
  column === "day" ? String(value).padStart(2, "0") : (value as string);
const list = (parts: string[]) =>
  parts.length < 2
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.45rem 1.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: flex; flex-wrap: wrap; gap: 0.2rem 0.8rem; align-items: center; }
  .group--wide { flex-basis: 100%; }
  .name { color: var(--text); font-weight: 600; }
  label { display: inline-flex; gap: 0.35rem; align-items: center; cursor: pointer; white-space: nowrap; }
  input { margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 1.75rem; align-items: start; }
  .listing { justify-self: start; }
  ol { list-style: none; margin: 0; padding: 0; font-variant-numeric: tabular-nums; }
  .head, ol li { display: grid; grid-template-columns: 1.5ch 8.5ch 8.5ch 8.5ch 8ch; column-gap: 0.5ch; padding-inline: 0.3em; border: solid transparent; border-width: 0 1px; line-height: 1.45; }
  .head { color: var(--text); font-weight: 600; border-bottom: 1px solid var(--border-strong); margin-bottom: 0.2rem; }
  ol li { color: var(--muted); border-width: 1px; margin-top: -1px; }
  ol li.read { color: var(--text); border-inline-color: var(--text); }
  ol li.first { border-top-color: var(--text); }
  ol li.last { border-bottom-color: var(--text); }
  .seek { color: var(--text); }
  .note { display: flex; gap: 0.45em; align-items: center; }
  .mark { flex: none; width: 8px; height: 8px; box-sizing: border-box; }
  li.match .mark { background: var(--series-1); }
  li.miss .mark { border: 2px solid var(--series-2); }
  .panel { display: grid; gap: 0.9rem; align-content: start; }
  .readout { margin: 0; min-height: 10.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; font-variant-numeric: tabular-nums; }
  @container (max-width: 36rem) { .stage { grid-template-columns: minmax(0, 1fr); gap: 1rem; } .panel { order: -1; } .panel ul { order: -1; } .readout { min-height: 12em; } }
  @container (max-width: 17.5rem) { .listing { font-size: 0.65rem; } }
  @media print { .controls { display: none; } }
`);

const radio = (name: string, value: string | number, text: string) =>
  `<label><input type="radio" name="${name}" value="${value}">${text}</label>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <div class="group group--wide" role="radiogroup" aria-label="Column order of the index">
      <span class="name">index on</span>
      ${ORDERS.map((order, i) => radio("order", i, `(${order.join(", ")})`)).join("")}
    </div>
    ${COLUMNS.map(
      column => `
    <div class="group" role="radiogroup" aria-label="Filter on ${column}">
      <span class="name">${column}</span>
      ${radio(column, "any", "any")}
      ${Object.entries(TESTS[column])
        .map(([kind, [text]]) => radio(column, kind, text))
        .join("")}
    </div>`,
    ).join("")}
  </div>
  <div class="stage">
    <div class="listing">
      <div class="head" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div>
      <ol aria-label="Index entries, in index order">
        ${ROWS.map(() => `<li><span class="seek"></span><span></span><span></span><span></span><span class="note"><span class="mark"></span><span></span></span></li>`).join("")}
      </ol>
    </div>
    <div class="panel">
      <p class="readout" role="status"></p>
      <ul aria-label="Cost of the scan"><li></li><li></li><li></li></ul>
    </div>
  </div>`;

class CompositeIndexScan extends HTMLElement {
  declare parts: {
    head: HTMLSpanElement[];
    rows: HTMLLIElement[];
    readout: HTMLElement;
    stats: HTMLLIElement[];
  };
  /** Index into `ORDERS`. */
  declare order: number;
  declare where: Record<Column, Filter>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      head: [...root.querySelectorAll<HTMLSpanElement>(".head span")],
      rows: [...root.querySelectorAll<HTMLLIElement>("ol li")],
      readout: root.querySelector<HTMLElement>(".readout")!,
      stats: [...root.querySelectorAll<HTMLLIElement>("ul li")],
    };

    const wanted = (this.getAttribute("index") ?? "").replaceAll(" ", "");
    this.order = Math.max(
      0,
      ORDERS.findIndex(order => order.join(",") === wanted),
    );
    const kinds = (this.getAttribute("where") ?? "").split(",");
    this.where = Object.fromEntries(
      COLUMNS.map((column, i) => {
        const kind = (kinds[i] ?? "").trim();
        return [
          column,
          Object.hasOwn(TESTS[column], kind) ? kind : "any",
        ] as const;
      }),
    ) as Record<Column, Filter>;
    for (const input of root.querySelectorAll("input")) {
      const state =
        input.name === "order" ? this.order : this.where[input.name as Column];
      input.checked = input.value === String(state);
    }
    this.render();

    root.addEventListener("change", event => {
      const { name, value } = event.target as HTMLInputElement;
      if (name === "order") this.order = Number(value);
      else this.where[name as Column] = value as Filter;
      this.render();
    });
  }

  render() {
    const columns = ORDERS[this.order];
    const sorted = [...ROWS].toSorted((a, b) => {
      for (const column of columns) {
        if (a[column] !== b[column]) return a[column] < b[column] ? -1 : 1;
      }
      return 0;
    });
    const bounds: Column[] = [];
    const checks: Column[] = [];
    let open = true;
    for (const column of columns) {
      const kind = this.where[column];
      if (kind === "any") open = false;
      else if (open) bounds.push(column);
      else checks.push(column);
      if (kind === "ge") open = false;
    }
    const passes = (row: Row, tested: Column[]) =>
      tested.every(column =>
        (
          TESTS[column][this.where[column] as TestKind]![1] as (
            value: string | number,
          ) => boolean
        )(row[column]),
      );
    const read = sorted.filter(row => passes(row, bounds));
    const matches = read.filter(row => passes(row, checks));
    const text = (tested: Column[]) =>
      list(
        tested.map(
          column =>
            `${column} ${TESTS[column][this.where[column] as TestKind]![0]}`,
        ),
      );
    const name = `(${columns.join(", ")})`;
    const entries = (count: number) =>
      `${count} ${count === 1 ? "entry" : "entries"}`;
    const found = `${matches.length} match`;

    let message;
    if (bounds.length + checks.length === 0) {
      message = `No filter: the query reads all ${ROWS.length} entries, in ${name} order.`;
    } else if (bounds.length === 0) {
      message = `Full scan: all ${ROWS.length} entries read, ${found}. The index is sorted by ${columns[0]} first and the query does not fix it, so entries with ${text(checks)} are scattered through the index.`;
    } else {
      const ranged = this.where[bounds.at(-1)!] === "ge";
      const why = ranged
        ? `inside a range of ${bounds.at(-1)} values, entries are not sorted by ${checks[0]}`
        : `entries are sorted by ${columns[bounds.length]} before ${checks[0]}, and the query does not fix ${columns[bounds.length]}`;
      const rest = checks.length
        ? `The filter on ${text(checks)} cannot narrow the run: ${why}. Every entry read is checked against it.`
        : "Every entry read is a match: nothing is wasted.";
      message = `Seek to ${text(bounds)}, then read forward: ${entries(read.length)} read, ${found}. ${rest}`;
    }

    const { head, rows, readout, stats } = this.parts;
    columns.forEach((column, i) => (head[i + 1].textContent = column));
    sorted.forEach((row, i) => {
      const item = rows[i];
      const at = read.indexOf(row);
      const hit = matches.includes(row);
      item.className =
        at < 0
          ? ""
          : `read ${hit ? "match" : "miss"}${at === 0 ? " first" : ""}${at === read.length - 1 ? " last" : ""}`;
      const cells = item.children;
      cells[0].textContent = at === 0 && bounds.length ? "▸" : "";
      columns.forEach(
        (column, c) => (cells[c + 1].textContent = show(column, row[column])),
      );
      cells[4].lastElementChild!.textContent =
        at < 0 ? "" : hit ? "match" : "wasted";
    });
    readout.textContent = message;
    stats[0].textContent = `entries read: ${read.length} of ${ROWS.length}`;
    stats[1].textContent = `matches: ${matches.length}`;
    stats[2].textContent = `read but wasted: ${read.length - matches.length}`;
  }
}

customElements.define("gr-composite-index-scan", CompositeIndexScan);
