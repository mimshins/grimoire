/**
 * <gr-row-column-reads> — one eight-order table stored twice: as two pages of
 * four whole rows, and as five column blocks of eight values. Each query
 * outlines the blocks it must read and fills the cells it needs; the readout
 * states the bytes each layout touches. The compress toggle encodes the column
 * blocks: a dictionary for status, 2-byte packing for amount, runs for month.
 *
 * The model: every value is 8 bytes plain; a row page holds 4 rows (160 B); an
 * index finds the row's page; a block is read or written whole. The numbers
 * match `scripts/experiments/oltp-vs-olap.ts`. Authoring contract:
 * docs/figures.md. The controls sit in a bar at the top, and every block and
 * cell is always drawn, so the figure never shifts.
 */
const VALUE = 8;
type Column = "id" | "customer" | "status" | "amount" | "month";
type Query = {
  label: string;
  /** Row pages the query reads. */
  pages: number[];
  columns: Column[];
  /** Indexes of the rows whose value in a column the query needs. */
  rows: (column: Column) => number[];
  verb: string;
  twice?: boolean;
  rule: string;
};

const COLUMNS: Column[] = ["id", "customer", "status", "amount", "month"];
const DATA = {
  id: [1, 2, 3, 4, 5, 6, 7, 8],
  customer: [104, 221, 104, 318, 221, 405, 104, 512],
  status: ["new", "paid", "paid", "sent", "paid", "sent", "new", "paid"],
  amount: [1250, 899, 4300, 2075, 650, 1999, 3420, 1100],
  month: ["Sep", "Sep", "Sep", "Oct", "Oct", "Oct", "Nov", "Nov"],
};
const ROWS = 8;
const PER_PAGE = 4;
const PAGE_BYTES = PER_PAGE * COLUMNS.length * VALUE;
const PLAIN = ROWS * VALUE;
const DICT = ["new", "paid", "sent"];
const RUNS: [value: string, start: number, length: number][] = [
  ["Sep", 0, 3],
  ["Oct", 3, 3],
  ["Nov", 6, 2],
];
const ENCODED = { id: 64, customer: 64, status: 32, amount: 16, month: 27 };
const OCT = [3, 4, 5];

const QUERIES: Query[] = [
  {
    label: "fetch order 6",
    pages: [1],
    columns: COLUMNS,
    rows: () => [5],
    verb: "reads",
    rule: "an index finds the page, so the row layout reads one page; the column layout needs a block from every column",
  },
  {
    label: "sum amount",
    pages: [0, 1],
    columns: ["amount"],
    rows: c => (c === "amount" ? DATA.id.map((_, i) => i) : []),
    verb: "reads",
    rule: "the row layout reads every page to reach one column; the column layout reads the amount block alone",
  },
  {
    label: "rewrite order 6",
    pages: [1],
    columns: COLUMNS,
    rows: () => [5],
    verb: "reads and rewrites",
    twice: true,
    rule: "the row layout rewrites one page in place; the column layout rewrites a whole block in every column",
  },
  {
    label: "avg amount, Oct",
    pages: [0, 1],
    columns: ["month", "amount"],
    rows: c =>
      c === "month" ? DATA.id.map((_, i) => i) : c === "amount" ? OCT : [],
    verb: "reads",
    rule: "with no index on month, the row layout reads every page; the column layout reads two blocks",
  },
];

const cents = (value: number) => (value / 100).toFixed(2);
const shown = (column: Column, i: number) =>
  column === "amount" ? cents(DATA.amount[i]) : String(DATA[column][i]);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 -2px 0 var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  svg { display: block; width: 100%; max-width: 34rem; height: auto; margin-inline: auto; shape-rendering: crispEdges; }
  text { font: 9px var(--font-mono); fill: var(--text-2); dominant-baseline: central; }
  .title { font-weight: 600; fill: var(--text); letter-spacing: 0.04em; }
  .frame { fill: none; stroke: var(--border); stroke-width: 1; stroke-dasharray: 3 2; }
  .frame.read { stroke: var(--accent); stroke-width: 2; stroke-dasharray: none; }
  .cell { fill: var(--surface); stroke: var(--chart-grid); stroke-width: 1; }
  .cell.need { fill: var(--series-1); fill-opacity: 0.28; }
  .val { text-anchor: middle; fill: var(--muted); }
  .val.on { fill: var(--text); }
  .tag { text-anchor: end; }
  .tag.read { fill: var(--text); font-weight: 600; }
  .totals { display: grid; grid-template-columns: max-content max-content; gap: 0 1rem; margin: 0.9rem 0 0.4rem; color: var(--text); font-variant-numeric: tabular-nums; }
  .readout { margin: 0; min-height: 7.5em; color: var(--text); }
  @container (max-width: 34rem) { .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${QUERIES.map((q, i) => `<button type="button" data-query="${i}" aria-pressed="false">${q.label}</button>`).join("")}
    <label><input type="checkbox"> compress columns</label>
  </div>
  <svg viewBox="-3 0 378 258" role="img"></svg>
  <div class="totals"><span>row layout</span><span data-total="row"></span><span>column layout</span><span data-total="column"></span></div>
  <p class="readout" role="status"></p>`;

class RowColumnReads extends HTMLElement {
  declare parts: {
    buttons: HTMLButtonElement[];
    svg: SVGSVGElement;
    row: HTMLElement;
    column: HTMLElement;
    readout: HTMLElement;
  };
  /** Index of the picked query in `QUERIES`. */
  declare query: number;
  declare compressed: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      buttons: [...root.querySelectorAll("button")],
      svg: root.querySelector("svg")!,
      row: root.querySelector<HTMLElement>('[data-total="row"]')!,
      column: root.querySelector<HTMLElement>('[data-total="column"]')!,
      readout: root.querySelector<HTMLElement>(".readout")!,
    };
    this.query = 0;
    this.compressed = false;
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.query = Number(button.dataset.query);
      this.render();
    });
    root.addEventListener("change", event => {
      this.compressed = (event.target as HTMLInputElement).checked;
      this.render();
    });
    this.render();
  }

  bytes(column: Column) {
    return this.compressed ? ENCODED[column] : PLAIN;
  }

  rowPanel(q: Query) {
    const cw = 36;
    const ch = 15;
    return [0, 1]
      .map(p => {
        const x = p * 191;
        const read = q.pages.includes(p);
        const cells: string[] = [];
        for (let r = 0; r < PER_PAGE; r++) {
          const i = p * PER_PAGE + r;
          COLUMNS.forEach((column, c) => {
            const need = read && q.rows(column).includes(i);
            const cx = x + c * cw;
            const cy = 36 + r * ch;
            cells.push(
              `<rect class="cell${need ? " need" : ""}" x="${cx}" y="${cy}" width="${cw}" height="${ch}"/><text class="val${read ? " on" : ""}" x="${cx + cw / 2}" y="${cy + ch / 2}">${shown(column, i)}</text>`,
            );
          });
        }
        const tag = read
          ? `${PAGE_BYTES} B ${q.twice ? "r+w" : "read"}`
          : `${PAGE_BYTES} B`;
        return `<rect class="frame${read ? " read" : ""}" x="${x - 2}" y="20" width="${5 * cw + 4}" height="${16 + PER_PAGE * ch + 2}"/>
        <text x="${x + 2}" y="28">page ${p + 1}</text><text class="tag${read ? " read" : ""}" x="${x + 5 * cw - 2}" y="28">${tag}</text>${cells.join("")}`;
      })
      .join("");
  }

  columnPanel(q: Query) {
    const left = 54;
    const cw = 31;
    return COLUMNS.map((column, c) => {
      const y = 128 + c * 26;
      const read = q.columns.includes(column);
      const needed = q.rows(column);
      const box = (i: number, span: number, text: string) => {
        const need =
          read &&
          Array.from({ length: span }, (_, k) => i + k).some(k =>
            needed.includes(k),
          );
        const x = left + i * cw;
        return `<rect class="cell${need ? " need" : ""}" x="${x}" y="${y}" width="${span * cw}" height="16"/><text class="val${read ? " on" : ""}" x="${x + (span * cw) / 2}" y="${y + 8}">${text}</text>`;
      };
      let cells;
      if (this.compressed && column === "month")
        cells = RUNS.map(([v, i, n]) => box(i, n, `${v}×${n}`));
      else if (this.compressed && column === "status")
        cells = DATA.status.map((v, i) => box(i, 1, `#${DICT.indexOf(v)}`));
      else cells = DATA.id.map((_, i) => box(i, 1, shown(column, i)));
      const tag = `${this.bytes(column)} B${read ? (q.twice ? " r+w" : " read") : ""}`;
      return `<text x="0" y="${y + 8}">${column}</text><rect class="frame${read ? " read" : ""}" x="${left - 2}" y="${y - 2}" width="${ROWS * cw + 4}" height="20"/>${cells.join("")}<text class="tag${read ? " read" : ""}" x="372" y="${y + 8}">${tag}</text>`;
    }).join("");
  }

  render() {
    const q = QUERIES[this.query];
    const factor = q.twice ? 2 : 1;
    const row = factor * q.pages.length * PAGE_BYTES;
    const column =
      factor * q.columns.reduce((total, c) => total + this.bytes(c), 0);
    const { buttons, svg, readout } = this.parts;
    svg.innerHTML = `<text class="title" x="0" y="8">ROW LAYOUT · 2 PAGES OF 4 ROWS</text>${this.rowPanel(q)}
      <text class="title" x="0" y="114">COLUMN LAYOUT · ${this.compressed ? "ENCODED" : "PLAIN"} BLOCKS</text>${this.columnPanel(q)}`;
    svg.setAttribute(
      "aria-label",
      `Query "${q.label}": the row layout touches ${row} bytes, the column layout ${column} bytes.`,
    );
    buttons.forEach((button, i) =>
      button.setAttribute("aria-pressed", String(i === this.query)),
    );
    const verb = q.twice ? "read and rewritten" : "read";
    this.parts.row.textContent = `${row} B ${verb}`;
    this.parts.column.textContent = `${column} B ${verb}`;
    const winner =
      row < column ? "The row layout wins" : "The column layout wins";
    const ratio = (Math.max(row, column) / Math.min(row, column)).toFixed(1);
    const note = this.compressed
      ? " Encoding shrinks the column blocks, not the row pages."
      : "";
    readout.textContent = `${q.label[0].toUpperCase()}${q.label.slice(1)}: ${q.rule}. ${winner} by ${ratio}×.${note}`;
  }
}

customElements.define("gr-row-column-reads", RowColumnReads);
