/**
 * <gr-page-drift> — two clients page through the same list, newest first: one
 * by offset, one by cursor. The reader inserts or deletes a row between page
 * fetches and sees which rows the offset client receives twice or never. A
 * row's position in the list is the primary encoding; each client's column
 * says in a word what that row is to it, and the readout states the outcome.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; the list always shows twelve slots and the readout
 * reserves its tallest message, so the figure never shifts.
 */
const PAGE = 3;
const SLOTS = 12;
const START = 9;
const WRITES = 3;
const CLIENTS = ["offset", "cursor"] as const;
const WORDS = {
  read: "read",
  twice: "read ×2",
  next: "next",
  again: "again",
  missed: "missed",
  new: "new",
};

type Kind = (typeof CLIENTS)[number];
type Reader = {
  /** Ids this client has received, repeats included. */
  got: number[];
  done: boolean;
  /** The ids on the list at the first fetch. */
  base: Set<number> | null;
};
type Offset = Reader & { at: number };
type Cursor = Reader & { after: number | null };

const ids = (list: number[]) =>
  list.length === 0
    ? "nothing"
    : `${list.length === 1 ? "id" : "ids"} ${list.join(", ")}`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 21rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { height: 1.7rem; padding: 0 0.4rem; text-align: left; white-space: nowrap; overflow: hidden; border-bottom: 1px solid var(--border); }
  th { font-weight: 500; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  th:first-child, td:first-child { width: 2.4rem; color: var(--muted); }
  th:nth-child(2), td:nth-child(2) { width: 3.4rem; color: var(--text); }
  tr.empty td:nth-child(2) { color: var(--muted); }
  .offset { --c: var(--series-1); }
  .cursor { --c: var(--series-2); }
  .mark { display: inline-block; box-sizing: border-box; width: 9px; height: 9px; margin-right: 0.45rem; border: 2px solid transparent; }
  [data-state="read"] .mark, [data-state="twice"] .mark, .client .mark { background: var(--c); border-color: var(--c); }
  [data-state="next"] .mark, [data-state="again"] .mark { border-color: var(--c); }
  [data-state="missed"] .mark { border: 2px dashed var(--critical); }
  [data-state="again"], [data-state="twice"], [data-state="missed"] { color: var(--text); font-weight: 600; }
  [data-state="new"] { color: var(--muted); }
  .client { margin: 0 0 1rem; }
  .client p { margin: 0; min-height: 1.5em; }
  .client .name { color: var(--text); font-weight: 600; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 12em; } }
  @media print { .controls { display: none; } }
`);

const cell = (kind: string) =>
  `<td class="${kind}"><span class="mark"></span><span></span></td>`;
const client = (kind: string) =>
  `<div class="client ${kind}"><p class="name"><span class="mark"></span>${kind} client</p><p data-part="request"></p><p data-part="summary"></p></div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="fetch">fetch next page</button>
    <button type="button" data-action="insert">+ insert at top</button>
    <button type="button" data-action="drop">− delete top row</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <table aria-label="The list on the server, newest first, and what each row is to each client">
      <thead><tr><th scope="col">pos</th><th scope="col">row</th><th scope="col">offset</th><th scope="col">cursor</th></tr></thead>
      <tbody>${Array.from({ length: SLOTS }, (_, i) => `<tr><td>${i}</td><td></td>${CLIENTS.map(cell).join("")}</tr>`).join("")}</tbody>
    </table>
    <div>${CLIENTS.map(client).join("")}</div>
  </div>`;

class PageDrift extends HTMLElement {
  declare parts: {
    readout: HTMLElement;
    rows: HTMLTableRowElement[];
    buttons: Record<string, HTMLButtonElement>;
    clients: Record<string, HTMLElement>;
  };
  declare list: number[];
  declare nextId: number;
  declare writes: { insert: number; drop: number };
  declare offset: Offset;
  declare cursor: Cursor;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      readout: root.querySelector<HTMLElement>(".readout")!,
      rows: [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")],
      buttons: Object.fromEntries(
        [...root.querySelectorAll("button")].map(button => [
          button.dataset.action!,
          button,
        ]),
      ),
      clients: Object.fromEntries(
        CLIENTS.map(kind => [
          kind,
          root.querySelector<HTMLElement>(`.client.${kind}`)!,
        ]),
      ),
    };
    this.reset();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this[button.dataset.action as "fetch" | "insert" | "drop" | "reset"]();
      this.render();
    });
    this.render();
  }

  reset() {
    this.list = Array.from({ length: START }, (_, i) => START - i);
    this.nextId = START + 1;
    this.writes = { insert: 0, drop: 0 };
    this.offset = { at: 0, got: [], done: false, base: null };
    this.cursor = { after: null, got: [], done: false, base: null };
    this.message =
      "Two clients are about to read this list, three rows per page. Fetch a page, then insert or delete a row before fetching the next one.";
  }

  page(kind: Kind) {
    if (kind === "offset") {
      return this.list.slice(this.offset.at, this.offset.at + PAGE);
    }
    const { after } = this.cursor;
    return this.list.filter(id => after === null || id < after).slice(0, PAGE);
  }

  state(kind: Kind, id: number, index: number) {
    const reader = this[kind];
    const times = reader.got.filter(seen => seen === id).length;
    const next = !reader.done && this.page(kind).includes(id);
    if (times > 0 && next) return "again";
    if (times > 0) return times > 1 ? "twice" : "read";
    if (next) return "next";
    const passed =
      reader.base !== null &&
      (reader.done ||
        (kind === "offset"
          ? index < (reader as Offset).at
          : id > (reader as Cursor).after!));
    if (!passed) return "";
    return reader.base!.has(id) ? "missed" : "new";
  }

  tally(kind: Kind) {
    const { got } = this[kind];
    return {
      twice: got.length - new Set(got).size,
      missed: this.list.filter((id, i) => this.state(kind, id, i) === "missed")
        .length,
    };
  }

  fetch() {
    const parts = [];
    for (const kind of CLIENTS) {
      const reader = this[kind];
      if (reader.done) continue;
      reader.base ??= new Set(this.list);
      const page = this.page(kind);
      const repeats = page.filter(id => reader.got.includes(id));
      reader.got.push(...page);
      let asked;
      if (kind === "offset") {
        asked = `offset ${(reader as Offset).at}`;
        (reader as Offset).at += PAGE;
        reader.done = (reader as Offset).at >= this.list.length;
      } else {
        asked =
          (reader as Cursor).after === null
            ? "the first page"
            : `rows after id ${(reader as Cursor).after}`;
        (reader as Cursor).after = page.at(-1) ?? (reader as Cursor).after;
        reader.done = !this.list.some(id => id < (reader as Cursor).after!);
      }
      const again =
        repeats.length > 0 ? ` — ${ids(repeats)} for the second time` : "";
      parts.push(
        `The ${kind} client asked for ${asked} and got ${ids(page)}${again}.`,
      );
    }
    if (this.finished()) {
      const [offset, cursor] = CLIENTS.map(kind => this.tally(kind));
      parts.push(
        `Both are finished: offset delivered ${offset.twice} twice and missed ${offset.missed}; cursor delivered ${cursor.twice} twice and missed ${cursor.missed}.`,
      );
    }
    this.message = parts.join(" ");
  }

  insert() {
    const id = this.nextId++;
    this.list.unshift(id);
    this.writes.insert++;
    this.message = `Inserted id ${id} at the top`;
    const { at, got, done, base } = this.offset;
    if (base === null) {
      this.message +=
        ". No page has been fetched yet, so both clients will start from it.";
      return;
    }
    this.message += ": every row moved down one position.";
    if (!done && got.includes(this.list[at])) {
      this.message += ` Id ${this.list[at]}, already read, is now at position ${at} — inside the offset client's next page.`;
    }
    this.message += this.anchor();
  }

  drop() {
    const id = this.list.shift();
    this.writes.drop++;
    this.message = `Deleted id ${id}`;
    const { at, got, done, base } = this.offset;
    if (base === null) {
      this.message +=
        ". No page has been fetched yet, so neither client notices.";
      return;
    }
    this.message += ": every row moved up one position.";
    const slid = done ? undefined : this.list[at - 1];
    if (slid !== undefined && !got.includes(slid) && base.has(slid)) {
      this.message += ` Id ${slid}, not yet read, is now at position ${at - 1} — above offset ${at}, where the offset client never looks.`;
    }
    this.message += this.anchor();
  }

  anchor() {
    return this.cursor.done
      ? ""
      : ` The cursor client still continues after id ${this.cursor.after}.`;
  }

  finished() {
    return this.offset.done && this.cursor.done;
  }

  render() {
    const { readout, rows, buttons, clients } = this.parts;
    readout.textContent = this.message;
    rows.forEach((row, index) => {
      const id = this.list[index];
      row.classList.toggle("empty", id === undefined);
      row.children[1].textContent = id === undefined ? "—" : `id ${id}`;
      CLIENTS.forEach((kind, column) => {
        const state = id === undefined ? "" : this.state(kind, id, index);
        const target = row.children[column + 2] as HTMLElement;
        target.dataset.state = state;
        target.lastChild!.textContent =
          WORDS[state as keyof typeof WORDS] ?? "";
      });
    });
    for (const kind of CLIENTS) {
      const { got, done } = this[kind];
      const { twice, missed } = this.tally(kind);
      const where =
        kind === "offset"
          ? `&offset=${this.offset.at}`
          : this.cursor.after === null
            ? ""
            : `&after=${this.cursor.after}`;
      const [request, summary] = clients[kind].querySelectorAll("[data-part]");
      request.textContent = done
        ? "finished"
        : `next: GET /items?limit=${PAGE}${where}`;
      summary.textContent = `${got.length} received · ${twice} twice · ${missed} missed`;
    }
    const over = this.finished();
    buttons.fetch.setAttribute("aria-disabled", String(over));
    buttons.insert.setAttribute(
      "aria-disabled",
      String(over || this.writes.insert >= WRITES),
    );
    buttons.drop.setAttribute(
      "aria-disabled",
      String(over || this.writes.drop >= WRITES),
    );
  }
}

customElements.define("gr-page-drift", PageDrift);
