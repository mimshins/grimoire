/**
 * <gr-event-styles> — one placed order handled as commands, thin events, or fat
 * events. Stop a service and see which consumers still finish, and how many
 * messages and callbacks the order costs.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every row exists
 * at all times and the readout has a reserved size, so the figure never shifts.
 */
const STYLES = {
  command: "commands",
  notification: "thin event",
  state: "fat event",
};
const CONSUMERS = [
  { id: "email", name: "Email", command: "SendReceipt" },
  { id: "warehouse", name: "Warehouse", command: "PickItems" },
  { id: "analytics", name: "Analytics", command: "RecordSale" },
  { id: "loyalty", name: "Loyalty", command: "AwardPoints" },
];

type Style = keyof typeof STYLES;
type Consumer = (typeof CONSUMERS)[number];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .styles { display: flex; flex-wrap: wrap; gap: 0.25rem; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 -3px 0 var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  ul { list-style: none; margin: 0 0 0.9rem; padding: 0; display: grid; gap: 0.35rem; }
  li { display: grid; grid-template-columns: 8rem minmax(0, 1fr); gap: 0.25rem 0.75rem; align-items: center; min-height: 3.6em; padding: 0.3rem 0.6rem; border: 1px solid var(--border-strong); }
  li.source { border-width: 2px; margin-bottom: 0.5rem; }
  li.down, li.stuck { border-style: dashed; border-color: var(--critical); }
  li.waiting { border-style: dashed; border-color: var(--warning); }
  li.off { border-style: dotted; color: var(--muted); }
  b { color: var(--text); font-weight: 600; }
  li.off b { color: var(--muted); }
  dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; margin: 0 0 0.9rem; }
  dl div { display: flex; flex-direction: column; justify-content: space-between; border-top: 2px solid var(--border-strong); padding-top: 0.3rem; }
  dd { margin: 0; font-size: 1.25rem; color: var(--text); font-variant-numeric: tabular-nums; }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { li { grid-template-columns: minmax(0, 1fr); min-height: 6.4em; align-content: center; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <div class="styles" role="group" aria-label="Style">
      ${Object.entries(STYLES)
        .map(
          ([id, name]) =>
            `<button type="button" data-style="${id}">${name}</button>`,
        )
        .join("")}
    </div>
    <label>down <select>
      <option value="">nothing</option>
      <option value="orders">Order service</option>
      ${CONSUMERS.slice(0, 3)
        .map(c => `<option value="${c.id}">${c.name}</option>`)
        .join("")}
    </select></label>
    <label><input type="checkbox"> add loyalty points</label>
  </div>
  <ul aria-label="Services"></ul>
  <dl>
    <div><dt>messages in</dt><dd></dd></div>
    <div><dt>deliveries</dt><dd></dd></div>
    <div><dt>callbacks</dt><dd></dd></div>
  </dl>
  <p class="readout" role="status"></p>`;

class EventStyles extends HTMLElement {
  declare style_: Style;
  /** Id of the stopped service, or "" when all run. */
  declare down: string;
  declare loyalty: boolean;
  declare buttons: NodeListOf<HTMLButtonElement>;
  declare list: HTMLUListElement;
  declare counts: NodeListOf<HTMLElement>;
  declare readout: HTMLElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.style_ = "notification";
    this.down = "";
    this.loyalty = false;
    this.buttons = root.querySelectorAll("button");
    this.list = root.querySelector("ul")!;
    this.counts = root.querySelectorAll("dd");
    this.readout = root.querySelector<HTMLElement>(".readout")!;

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.style_ = button.dataset.style as Style;
      this.render();
    });
    root.addEventListener("change", event => {
      if ((event.target as HTMLInputElement).type === "checkbox")
        this.loyalty = (event.target as HTMLInputElement).checked;
      else this.down = (event.target as HTMLSelectElement).value;
      this.render();
    });
    this.render();
  }

  row(consumer: Consumer) {
    if (consumer.id === "loyalty" && !this.loyalty) {
      return ["off", consumer.name, "not added"];
    }
    const thin = this.style_ === "notification";
    const gets =
      this.style_ === "command"
        ? consumer.command
        : thin
          ? "OrderPlaced {id}"
          : "OrderPlaced {id, lines, address}";
    if (this.down === consumer.id) {
      return ["waiting", consumer.name, `down: ${gets} waits in the broker`];
    }
    if (thin && this.down === "orders") {
      return ["stuck", consumer.name, `stuck: has ${gets}, callback fails`];
    }
    const how = thin
      ? "calls back, then acts"
      : this.style_ === "state"
        ? "saves its copy and acts"
        : "does as told";
    return ["done", consumer.name, `done: gets ${gets}, ${how}`];
  }

  render() {
    const command = this.style_ === "command";
    const thin = this.style_ === "notification";
    const active = CONSUMERS.slice(0, this.loyalty ? 4 : 3);
    const up = active.filter(c => c.id !== this.down);
    const stuck = thin && this.down === "orders" ? up.length : 0;
    const done = up.length - stuck;
    const sent = command ? active.length : 1;
    const callbacks = thin ? up.length - stuck : 0;

    const knows = command
      ? `sends ${active.length} commands, names each receiver${this.loyalty ? " (changed for Loyalty)" : ""}`
      : `publishes 1 event, names no receiver${this.loyalty ? " (unchanged)" : ""}`;
    const source = [
      this.down === "orders" ? "down" : "source",
      "Order service",
      this.down === "orders"
        ? `down after it ${knows.replace("sends", "sent").replace("publishes", "published").replace("names", "naming")}`
        : knows,
    ];
    this.list.innerHTML = [source, ...CONSUMERS.map(c => this.row(c))]
      .map(
        ([state, name, text], i) =>
          `<li class="${i === 0 ? `source ${state}` : state}"><b>${name}</b><span>${text}</span></li>`,
      )
      .join("");
    [sent, up.length, callbacks].forEach((n, i) => {
      this.counts[i].textContent = String(n);
    });
    for (const button of this.buttons) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.style === this.style_),
      );
    }

    let why;
    if (stuck) {
      why =
        "The thin event arrived, but the details live in the order service, so every consumer waits for it to return.";
    } else if (this.down === "orders") {
      why =
        "Everything a consumer needs was already in its message, so the order service is not missed.";
    } else if (this.down) {
      why =
        "The broker keeps that service's message and delivers it on recovery. Nobody else notices.";
    } else if (thin) {
      why =
        "One event, but each consumer then calls the order service for the details.";
    } else if (command) {
      why =
        "No callbacks, but the order service decides what happens and must know every receiver.";
    } else {
      why =
        "No callbacks and no receiver list. The price is a copy of order data in every consumer.";
    }
    this.readout.textContent = `${STYLES[this.style_]}: ${done} of ${active.length} consumers finished. ${why}`;
  }
}

customElements.define("gr-event-styles", EventStyles);
