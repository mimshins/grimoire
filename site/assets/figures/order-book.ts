/**
 * <gr-order-book> — a limit order book for one stock. Send limit and market
 * orders and watch price-time priority decide who trades. A queue reads from
 * left (oldest) to right, and every effect is also written out in text.
 *
 * Authoring contract for interactive figures: docs/figures.md. Seven price rows
 * of four slots and five trade rows are always drawn, so nothing shifts.
 */
type Side = "buy" | "sell";
type Order = { id: number; side: Side; price: number; qty: number };

/** Prices are whole cents. Highest first, as the rows are drawn. */
const PRICES = [1003, 1002, 1001, 1000, 999, 998, 997];
const QUANTITIES = [100, 200, 300, 500];
const SLOTS = 4;
/** The largest quantity over the smallest resting one. */
const TRADE_ROWS = 5;
const START: Order[] = [
  { id: 1, side: "buy", price: 999, qty: 300 },
  { id: 2, side: "sell", price: 1001, qty: 200 },
  { id: 3, side: "sell", price: 1002, qty: 300 },
  { id: 4, side: "buy", price: 999, qty: 100 },
  { id: 5, side: "sell", price: 1001, qty: 100 },
];

const money = (cents: number) => (cents / 100).toFixed(2);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: flex-end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-grid; gap: 0.2rem; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .row { display: grid; grid-template-columns: 3rem repeat(${SLOTS}, minmax(0, 1fr)) 2.6rem; gap: 0.25rem; align-items: stretch; height: 2.9rem; margin-bottom: 0.2rem; font-variant-numeric: tabular-nums; }
  .price, .side { align-self: center; line-height: 1.25; }
  .price { color: var(--text); }
  .slot { display: grid; align-content: center; justify-items: center; line-height: 1.25; border: 1px dashed var(--border); overflow: hidden; }
  .slot b { font-weight: 600; color: var(--text); }
  .slot.buy { border: 1px solid var(--series-1); background: var(--surface-2); }
  .slot.sell { border: 1px solid var(--series-2); background: var(--surface-2); }
  .readout { margin: 0.9rem 0; min-height: 6em; color: var(--text); }
  .tape-title { margin: 0 0 0.3rem; }
  ol { list-style: none; margin: 0; padding: 0; min-height: 7.5em; font-variant-numeric: tabular-nums; }
  li { white-space: nowrap; }
  @media print { .controls { display: none; } }
`);

const options = (values: [string, string][], chosen: string) =>
  values
    .map(
      ([value, text]) =>
        `<option value="${value}"${value === chosen ? " selected" : ""}>${text}</option>`,
    )
    .join("");

const TEMPLATE = `
  <form class="controls" aria-label="Figure controls">
    <label>side<select name="side">${options(
      [
        ["buy", "buy"],
        ["sell", "sell"],
      ],
      "buy",
    )}</select></label>
    <label>type<select name="type">${options(
      [
        ["limit", "limit"],
        ["market", "market"],
      ],
      "limit",
    )}</select></label>
    <label>limit price<select name="price">${options(
      PRICES.map(price => [String(price), money(price)]),
      "1002",
    )}</select></label>
    <label>shares<select name="qty">${options(
      QUANTITIES.map(qty => [String(qty), String(qty)]),
      "500",
    )}</select></label>
    <button type="submit">send order</button>
    <button type="button" data-action="reset">reset</button>
  </form>
  <div class="book" role="group" aria-label="Order book"></div>
  <p class="readout" role="status"></p>
  <p class="tape-title">Trades made by the last order</p>
  <ol></ol>`;

class OrderBook extends HTMLElement {
  declare form: HTMLFormElement;
  declare book: HTMLElement;
  declare readout: HTMLElement;
  declare tape: HTMLOListElement;
  /** Resting orders, oldest first. */
  declare resting: Order[];
  declare trades: string[];
  declare nextId: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.form = root.querySelector("form")!;
    this.book = root.querySelector<HTMLElement>(".book")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.tape = root.querySelector("ol")!;
    this.reset();

    this.form.addEventListener("submit", event => {
      event.preventDefault();
      this.send();
    });
    this.form.addEventListener("change", () => this.render());
    root
      .querySelector('[data-action="reset"]')!
      .addEventListener("click", () => this.reset());
  }

  reset() {
    this.form.reset();
    this.resting = START.map(order => ({ ...order }));
    this.trades = [];
    this.nextId = START.length + 1;
    this.message =
      "Five orders are waiting. Send the preset buy and see which sellers trade first.";
    this.render();
  }

  field(name: string) {
    return this.form.elements.namedItem(name) as HTMLSelectElement;
  }

  send() {
    const side = this.field("side").value as Side;
    const market = this.field("type").value === "market";
    const limit = Number(this.field("price").value);
    const asked = Number(this.field("qty").value);
    const id = this.nextId++;
    const better = side === "buy" ? 1 : -1;
    // Best price first. The sort is stable, so equal prices keep arrival order.
    const queue = this.resting
      .filter(
        order =>
          order.side !== side &&
          (market || (limit - order.price) * better >= 0),
      )
      .toSorted((a, b) => (a.price - b.price) * better);

    let left = asked;
    this.trades = [];
    for (const order of queue) {
      if (left === 0) break;
      const qty = Math.min(left, order.qty);
      left -= qty;
      order.qty -= qty;
      this.trades.push(`${qty} at ${money(order.price)} with #${order.id}`);
    }
    this.resting = this.resting.filter(order => order.qty > 0);

    const what = `Order #${id}, ${side} ${asked} ${market ? "at market" : `at limit ${money(limit)}`}`;
    const done = `traded ${asked - left} shares`;
    if (left === 0) {
      this.message = `${what}, ${done}. Nothing is left to wait.`;
    } else if (market) {
      this.message = `${what}, ${done}. The other ${left} are canceled, because a market order never waits.`;
    } else if (
      this.resting.filter(order => order.price === limit).length >= SLOTS
    ) {
      this.message = `${what}, ${done}. This figure holds ${SLOTS} orders per price, so the other ${left} are canceled.`;
    } else {
      this.resting.push({ id, side, price: limit, qty: left });
      this.message = `${what}, ${done}. The other ${left} wait at the back of the queue at ${money(limit)}.`;
    }
    this.render();
  }

  render() {
    this.field("price").setAttribute(
      "aria-disabled",
      String(this.field("type").value === "market"),
    );
    const bestSell = Math.min(
      ...this.resting.filter(o => o.side === "sell").map(o => o.price),
    );
    const bestBuy = Math.max(
      ...this.resting.filter(o => o.side === "buy").map(o => o.price),
    );
    this.book.innerHTML = PRICES.map(price => {
      const queue = this.resting.filter(order => order.price === price);
      const slots = Array.from({ length: SLOTS }, (_, i) => {
        const order = queue[i];
        return order
          ? `<span class="slot ${order.side}"><b>#${order.id}</b>${order.qty}</span>`
          : `<span class="slot"></span>`;
      }).join("");
      const best = price === bestSell || price === bestBuy ? "best<br>" : "";
      const side = queue.length ? `${best}${queue[0].side}` : "";
      return `<div class="row"><span class="price">${money(price)}</span>${slots}<span class="side">${side}</span></div>`;
    }).join("");
    this.readout.textContent = this.message;
    this.tape.innerHTML = Array.from(
      { length: TRADE_ROWS },
      (_, i) => `<li>${this.trades[i] ?? (i === 0 ? "none" : "&nbsp;")}</li>`,
    ).join("");
  }
}

customElements.define("gr-order-book", OrderBook);
