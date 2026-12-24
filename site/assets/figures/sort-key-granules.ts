/**
 * <gr-sort-key-granules> — a toy sorted table with a sparse index. The reader
 * picks the sort key and a filter and sees which granules the index cannot rule
 * out. "read" and "skip" are written in each box; the border only reinforces it.
 *
 * The model keeps the first row's key of every granule plus the last row's key,
 * and knows the few values each column can take. `scripts/experiments/
 * clickhouse.ts` checks the same rule.
 */
const GRANULE = 8;
const TENANTS = ["A", "B", "C", "D"];
const STATUSES = ["err", "ok"];

type Row = {
  tenant: number;
  day: number;
  status: number;
  id: number;
};
type Column = keyof Row;

const ROWS: Row[] = Array.from({ length: 128 }, (_, n) => {
  const tenant = Math.floor(n / 32);
  const day = (Math.floor(n / 4) % 8) + 1;
  const status = (tenant * 7 + day * 3 + (n % 4) * 5) % 11 === 0 ? 0 : 1;
  return { tenant, day, status, id: (n * 53) % 128 };
});

const DOMAIN: Record<Column, number[]> = {
  tenant: [0, 1, 2, 3],
  day: [1, 2, 3, 4, 5, 6, 7, 8],
  status: [0, 1],
  id: Array.from({ length: 128 }, (_, i) => i),
};

const KEYS: Column[][] = [
  ["tenant", "day"],
  ["day", "tenant"],
  ["status", "tenant", "day"],
  ["id", "tenant", "day"],
];

const FILTERS: { name: string; where: Partial<Row> }[] = [
  { name: "tenant = B", where: { tenant: 1 } },
  { name: "day = 3", where: { day: 3 } },
  { name: "tenant = B and day = 3", where: { tenant: 1, day: 3 } },
  { name: "status = err", where: { status: 0 } },
];

const show = (column: Column, value: number) =>
  column === "tenant"
    ? TENANTS[value]
    : column === "status"
      ? STATUSES[value]
      : column === "day"
        ? `d${value}`
        : `#${value}`;

const compare = (a: number[], b: number[]) => {
  const i = a.findIndex((value, at) => value !== b[at]);
  return i < 0 ? 0 : a[i] - b[i];
};

function select(key: Column[], where: Partial<Row>) {
  const rows = ROWS.toSorted((a, b) =>
    compare(
      key.map(column => a[column]),
      key.map(column => b[column]),
    ),
  );
  // Every key tuple a matching row could have.
  const wanted = key.reduce<number[][]>(
    (tuples, column) =>
      tuples.flatMap(tuple =>
        (column in where ? [where[column]!] : DOMAIN[column]).map(value => [
          ...tuple,
          value,
        ]),
      ),
    [[]],
  );
  const mark = (row: Row) => key.map(column => row[column]);
  return Array.from({ length: rows.length / GRANULE }, (_, g) => {
    const slice = rows.slice(g * GRANULE, (g + 1) * GRANULE);
    const low = mark(slice[0]);
    const high = mark(rows[(g + 1) * GRANULE] ?? rows.at(-1)!);
    return {
      low,
      read: wanted.some(
        tuple => compare(tuple, low) >= 0 && compare(tuple, high) <= 0,
      ),
      hits: slice.map(row =>
        Object.entries(where).every(
          ([column, value]) => row[column as Column] === value,
        ),
      ),
    };
  });
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.4rem; }
  li { padding: 0.35rem 0.4rem; border: 2px solid var(--accent); background: var(--surface-2); color: var(--text); }
  li.skip { border: 2px dashed var(--border-strong); background: none; color: var(--muted); }
  .mark { display: block; white-space: nowrap; overflow: hidden; }
  .rows { display: grid; grid-template-columns: repeat(8, 1fr); gap: 2px; margin: 0.25rem 0; }
  .rows span { height: 10px; box-shadow: inset 0 0 0 1px var(--border-strong); }
  .rows span.hit { background: var(--series-2); box-shadow: none; }
  .verdict { display: block; font-weight: 600; }
  @media (max-width: 34rem) { ol { grid-template-columns: repeat(2, minmax(0, 1fr)); } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>sort key <select name="key"></select></label>
    <label>filter <select name="filter"></select></label>
  </div>
  <p class="readout" role="status"></p>
  <ol aria-label="Granules in disk order"></ol>`;

class SortKeyGranules extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const [keyBox, filterBox] = root.querySelectorAll("select");
    keyBox.append(
      ...KEYS.map((key, i) => new Option(`(${key.join(", ")})`, String(i))),
    );
    filterBox.append(
      ...FILTERS.map((filter, i) => new Option(filter.name, String(i))),
    );
    const readout = root.querySelector(".readout")!;
    const list = root.querySelector("ol")!;

    const render = () => {
      const key = KEYS[Number(keyBox.value)];
      const filter = FILTERS[Number(filterBox.value)];
      const granules = select(key, filter.where);
      const read = granules.filter(granule => granule.read);
      const matching = granules.flatMap(g => g.hits).filter(Boolean).length;
      readout.textContent = `Sorted by (${key.join(", ")}), filter ${filter.name}: the server reads ${read.length} of ${granules.length} granules, ${read.length * GRANULE} rows, to find ${matching} matching rows.`;
      list.innerHTML = granules
        .map(
          ({ low, read: isRead, hits }, g) =>
            `<li class="${isRead ? "" : "skip"}"><span class="mark">${g}: ${low.map((value, i) => show(key[i], value)).join(" ")}</span><span class="rows" role="img" aria-label="${hits.filter(Boolean).length} matching rows">${hits.map(hit => `<span class="${hit ? "hit" : ""}"></span>`).join("")}</span><span class="verdict">${isRead ? "read" : "skip"}</span></li>`,
        )
        .join("");
    };
    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-sort-key-granules", SortKeyGranules);
