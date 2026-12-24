/**
 * <gr-denormalized-copies> — the same users and orders stored two ways: the
 * buyer's name once (normalized), and copied into every order (denormalized).
 * The reader reads an order or renames a user and sees which rows each shape
 * touches. A touched row carries a text tag (R or W), an out-of-date copy
 * carries the word "stale", and the readout states every count in a sentence;
 * color only reinforces them.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in one bar at the top; both panels always show every row and the readout
 * reserves its tallest message, so the figure never shifts.
 */
const USERS = [
  { id: 1, name: "Ada" },
  { id: 2, name: "Ben" },
  { id: 3, name: "Cy" },
];
const ORDERS = [
  { id: 101, user: 1, total: 40 },
  { id: 102, user: 2, total: 15 },
  { id: 103, user: 1, total: 22 },
  { id: 104, user: 1, total: 9 },
  { id: 105, user: 3, total: 61 },
  { id: 106, user: 1, total: 18 },
  { id: 107, user: 2, total: 30 },
  { id: 108, user: 1, total: 12 },
];

type User = (typeof USERS)[number];
type Order = (typeof ORDERS)[number];
type Shape = "normalized" | "copied";
/** A row was read or written. */
type Mark = "R" | "W";
type Counts = Record<Shape, Record<Mark, number>>;
/** A column's kind and its heading. */
type Column = [string, string];

const INTRO =
  "Read an order or rename a user, and compare the rows each shape has to touch.";

const ordersOf = (userId: number) =>
  ORDERS.filter(order => order.user === userId);
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover, select:hover { border-color: var(--accent); }
  button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; align-items: start; }
  .shape { border: 1px solid var(--border); padding: 0.6rem; min-width: 0; }
  .title { margin: 0 0 0.6rem; color: var(--text); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; }
  .title span { display: block; color: var(--muted); font-weight: 400; text-transform: none; letter-spacing: 0; }
  table { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; margin: 0 0 0.75rem; font-variant-numeric: tabular-nums; }
  caption { text-align: left; color: var(--muted); }
  th, td { box-sizing: border-box; }
  th { padding: 0 0.25em; font-weight: 400; color: var(--muted); text-align: left; border-bottom: 1px solid var(--border); white-space: nowrap; }
  td { padding: 0 0.25em; color: var(--text); border-block: 1px solid transparent; white-space: nowrap; overflow: hidden; }
  td:first-child { border-inline-start: 1px solid transparent; font-weight: 700; }
  td:last-child { border-inline-end: 1px solid transparent; }
  tr[data-mark="R"] td { border-color: var(--accent); }
  tr[data-mark="W"] td { border-color: var(--attention); }
  .w-tag { width: 1.6em; }
  .w-id { width: 2.5em; }
  .w-key { width: 4.8em; }
  .w-name { width: 6em; }
  .w-total { width: 3.6em; }
  th:last-child { width: auto; }
  .flag { color: var(--critical); }
  .tally { margin: 0; min-height: 3em; }
  .tally span { display: block; }
  .tally span:first-child { color: var(--text); }
  @container (max-width: 38rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 10.5em; } }
  @container (max-width: 17.5rem) { .shape { padding: 0.4rem; } .total, .w-total { display: none; } table:not(:has(.w-name)) .w-key { width: auto; } }
  @media print { .controls { display: none; } }
`);

const COLUMNS: Record<"users" | Shape, Column[]> = {
  users: [
    ["tag", ""],
    ["id", "id"],
    ["name", "name"],
  ],
  normalized: [
    ["tag", ""],
    ["id", "id"],
    ["key", "user_id"],
    ["total", "total"],
  ],
  copied: [
    ["tag", ""],
    ["id", "id"],
    ["key", "user_id"],
    ["name", "user_name"],
    ["total", "total"],
    ["flag", ""],
  ],
};

function table(
  shape: Shape,
  name: string,
  columns: Column[],
  records: { id: number }[],
) {
  const head = columns
    .map(([kind, label]) => `<th scope="col" class="w-${kind}">${label}</th>`)
    .join("");
  const cells = columns
    .map(([kind]) => `<td data-cell="${kind}" class="${kind}"></td>`)
    .join("");
  const rows = records
    .map(record => `<tr data-row="${shape}:${name}:${record.id}">${cells}</tr>`)
    .join("");
  return `<table><caption>${name}</caption><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

const panel = (shape: Shape, title: string, note: string) => `
  <section class="shape" aria-label="${title} shape">
    <p class="title">${title}<span>${note}</span></p>
    ${table(shape, "users", COLUMNS.users, USERS)}
    ${table(shape, "orders", COLUMNS[shape], ORDERS)}
    <p class="tally" data-tally="${shape}"><span></span><span></span></p>
  </section>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="read">read an order</button>
    <label>user
      <select>${USERS.map(user => `<option value="${user.id}">${user.id} (${plural(ordersOf(user.id).length, "order")})</option>`).join("")}</select>
    </label>
    <button type="button" data-action="rename">rename</button>
    <label><input type="checkbox"> stop half-way</label>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    ${panel("normalized", "Normalized", "the name is stored once")}
    ${panel("copied", "Denormalized", "the name is copied into each order")}
  </div>`;

class DenormalizedCopies extends HTMLElement {
  declare rows: HTMLTableRowElement[];
  declare tallies: HTMLElement[];
  declare readout: HTMLElement;
  declare select: HTMLSelectElement;
  declare faulty: HTMLInputElement;
  /** Times each user was renamed, by user id. */
  declare version: Map<number, number>;
  /** The buyer's name copied into each order, by order id. */
  declare copies: Map<number, string>;
  /** Index of the order the next read takes. */
  declare cursor: number;
  declare totals: Counts;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.rows = [...root.querySelectorAll<HTMLTableRowElement>("tr[data-row]")];
    this.tallies = [...root.querySelectorAll<HTMLElement>("[data-tally]")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.select = root.querySelector("select")!;
    this.faulty = root.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    )!;
    this.reset();

    root.addEventListener("click", event => {
      const action = (event.target as Element).closest("button")?.dataset
        .action;
      if (action) this[action as "read" | "rename" | "reset"]();
    });
  }

  nameOf(userId: number) {
    const { name } = USERS.find(user => user.id === userId)!;
    const version = this.version.get(userId)!;
    return version === 0 ? name : `${name}-${version + 1}`;
  }

  isStale(order: Order) {
    return this.copies.get(order.id) !== this.nameOf(order.user);
  }

  reset() {
    this.version = new Map(USERS.map(user => [user.id, 0]));
    this.copies = new Map(
      ORDERS.map(order => [order.id, this.nameOf(order.user)]),
    );
    this.cursor = 0;
    this.select.value = String(USERS[0].id);
    this.faulty.checked = false;
    this.totals = { normalized: { R: 0, W: 0 }, copied: { R: 0, W: 0 } };
    this.step({}, INTRO);
  }

  read() {
    const order = ORDERS[this.cursor];
    this.cursor = (this.cursor + 1) % ORDERS.length;
    const copy = this.copies.get(order.id);
    const truth = this.nameOf(order.user);
    const verdict = this.isStale(order)
      ? `“${copy}”, which is stale: the user row says “${truth}”`
      : `“${copy}”`;
    this.step(
      {
        [`normalized:orders:${order.id}`]: "R",
        [`normalized:users:${order.user}`]: "R",
        [`copied:orders:${order.id}`]: "R",
      },
      `Read order ${order.id} with the buyer's name. Normalized: 2 rows — the order, then user ${order.user} by its key — and it returns “${truth}”. Denormalized: 1 row, and it returns ${verdict}.`,
    );
  }

  rename() {
    const userId = Number(this.select.value);
    const owned = ordersOf(userId);
    const reached = this.faulty.checked
      ? owned.slice(0, Math.floor(owned.length / 2))
      : owned;
    this.version.set(userId, this.version.get(userId)! + 1);
    const name = this.nameOf(userId);
    const marks: Record<string, Mark> = {
      [`normalized:users:${userId}`]: "W",
      [`copied:users:${userId}`]: "W",
    };
    for (const order of reached) {
      this.copies.set(order.id, name);
      marks[`copied:orders:${order.id}`] = "W";
    }
    const missed = owned.length - reached.length;
    if (missed > 0) this.cursor = ORDERS.indexOf(owned[reached.length]);
    const outcome =
      missed > 0
        ? `Denormalized: the writer stopped after ${1 + reached.length} of ${1 + owned.length} rows, so ${plural(missed, "order")} still ${missed === 1 ? "shows" : "show"} the old name. The next read lands on one.`
        : `Denormalized: ${plural(1 + owned.length, "row")} written — the user and ${plural(owned.length, "copy", "copies")} of the name.`;
    this.step(
      marks,
      `Renamed user ${userId} to “${name}”. Normalized: 1 row written, and one row cannot stop half-way. ${outcome}`,
    );
  }

  step(marks: Record<string, Mark>, message: string) {
    const counts = { normalized: { R: 0, W: 0 }, copied: { R: 0, W: 0 } };
    for (const [key, mark] of Object.entries(marks)) {
      const shape = key.split(":")[0] as Shape;
      counts[shape][mark]++;
      this.totals[shape][mark]++;
    }
    for (const row of this.rows) {
      const [shape, name, id] = row.dataset.row!.split(":");
      const record = (
        (name === "users" ? USERS : ORDERS) as (User | Order)[]
      ).find(item => item.id === Number(id))!;
      const mark = marks[row.dataset.row!] ?? "";
      row.dataset.mark = mark;
      const values: Record<string, string | number | undefined> =
        name === "users"
          ? { id: record.id, name: this.nameOf(record.id) }
          : {
              id: record.id,
              key: (record as Order).user,
              name: this.copies.get(record.id),
              total: `$${(record as Order).total}`,
              flag:
                shape === "copied" && this.isStale(record as Order)
                  ? "stale"
                  : "",
            };
      for (const cell of row.cells) {
        const kind = cell.dataset.cell!;
        cell.textContent = String((kind === "tag" ? mark : values[kind]) ?? "");
      }
    }
    for (const tally of this.tallies) {
      const shape = tally.dataset.tally as Shape;
      const [last, total] = tally.children;
      last.textContent = `this step: ${counts[shape].R} read, ${counts[shape].W} written`;
      total.textContent = `so far: ${this.totals[shape].R} read, ${this.totals[shape].W} written`;
    }
    this.readout.textContent = message;
  }
}

customElements.define("gr-denormalized-copies", DenormalizedCopies);
