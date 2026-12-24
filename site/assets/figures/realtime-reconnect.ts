/**
 * <gr-realtime-reconnect> — one room, four users on two connection gateways.
 * Publish messages, drop a user's connection, and reconnect with or without a
 * last-seen cursor to see which messages are replayed and which stay lost.
 * Each message cell carries its state by shape and letter, not color.
 *
 * Authoring contract for interactive figures: docs/figures.md. The log holds at
 * most ten messages and every row exists from the start, so nothing shifts.
 */
type User = {
  name: string;
  /** The gateway holding the connection; 0 while offline. */
  gateway: number;
  /** How each held message arrived, by sequence number. */
  got: Map<number, string>;
};
type Action = "publish" | "drop" | "reconnect" | "reset";

const SLOTS = 10;
const USERS = ["Ana", "Bo", "Cal", "Dee"];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .row { display: grid; grid-template-columns: 3.5ch 6ch repeat(${SLOTS}, minmax(0, 1fr)) 3ch; gap: 3px; align-items: center; min-height: 2rem; border-bottom: 1px solid var(--border); }
  .head { min-height: 1.5rem; color: var(--muted); }
  .row b { color: var(--text); font-weight: 600; }
  .seq, .cursor { text-align: center; font-variant-numeric: tabular-nums; }
  .cell { justify-self: center; box-sizing: border-box; width: 100%; max-width: 1.15rem; aspect-ratio: 1; display: grid; place-items: center; font-weight: 600; line-height: 1; }
  .none::after { content: ""; width: 3px; height: 3px; background: var(--border-strong); }
  .log { border: 1px solid var(--text-2); }
  .live { background: var(--series-1); }
  .replay { border: 2px solid var(--series-2); color: var(--text); }
  .lost { border: 1px dashed var(--text); color: var(--text); }
  .readout { margin: 0.9rem 0 0; min-height: 6em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="publish">publish</button>
    <label>user <select>${USERS.map(name => `<option>${name}</option>`).join("")}</select></label>
    <button type="button" data-action="drop">drop</button>
    <button type="button" data-action="reconnect">reconnect</button>
    <label><input type="checkbox"> send cursor</label>
    <button type="button" data-action="reset">reset</button>
  </div>
  <div class="stage"></div>
  <p class="readout" role="status"></p>`;

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const list = (names: string[]) => (names.length ? names.join(", ") : "nobody");

/** The highest sequence number below which nothing is missing. */
function cursorOf(user: User) {
  let seq = 0;
  while (user.got.has(seq + 1)) seq++;
  return seq;
}

class RealtimeReconnect extends HTMLElement {
  declare select: HTMLSelectElement;
  declare checkbox: HTMLInputElement;
  declare stage: HTMLElement;
  declare readout: HTMLElement;
  declare buttons: Record<string, HTMLButtonElement>;
  /** Sequence number of the newest message in the log. */
  declare head: number;
  declare users: User[];
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.select = root.querySelector("select")!;
    this.checkbox = root.querySelector("input")!;
    this.stage = root.querySelector<HTMLElement>(".stage")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.buttons = Object.fromEntries(
      [...root.querySelectorAll("button")].map(
        b => [b.dataset.action!, b] as const,
      ),
    );
    this.select.value = "Bo";
    this.reset();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this[button.dataset.action as Action]();
      this.render();
    });
    this.select.addEventListener("change", () => this.render());
  }

  reset() {
    this.head = 0;
    this.users = USERS.map((name, i) => ({
      name,
      gateway: i < 2 ? 1 : 2,
      got: new Map(),
    }));
    this.publish();
    this.publish();
    this.users[1].gateway = 0;
    this.publish();
    this.publish();
    this.message =
      "Bo dropped after message 2 and has missed 3 and 4. Reconnect Bo with the cursor off, then reset and try it on.";
    this.render();
  }

  get selected() {
    return this.users.find(user => user.name === this.select.value)!;
  }

  publish() {
    const seq = ++this.head;
    const online = this.users.filter(user => user.gateway);
    for (const user of online) user.got.set(seq, "live");
    const names = online.map(user => user.name);
    const offline = this.users.filter(user => !user.gateway);
    this.message = `Message ${seq} was appended to the log, then pushed to ${list(names)}.${offline.length ? ` ${list(offline.map(user => user.name))} had no connection.` : ""}`;
  }

  drop() {
    const user = this.selected;
    user.gateway = 0;
    this.message = `${user.name} lost the connection. Messages published now are not pushed to ${user.name}.`;
  }

  reconnect() {
    const user = this.selected;
    // The balancer picks any gateway; here the less loaded one, ties to 2.
    const load = (id: number) =>
      this.users.filter(u => u.gateway === id).length;
    user.gateway = load(1) < load(2) ? 1 : 2;
    const from = cursorOf(user);
    const missing = range(this.head).filter(seq => !user.got.has(seq));
    const where = `${user.name} reconnected to gateway ${user.gateway}`;
    if (!this.checkbox.checked) {
      this.message = missing.length
        ? `${where} with no cursor. Only new messages arrive: ${missing.join(", ")} will not be sent.`
        : `${where} with no cursor. Nothing was published meanwhile, so nothing is lost.`;
      return;
    }
    for (const seq of missing) user.got.set(seq, "replay");
    const repeats = this.head - from - missing.length;
    this.message = `${where} with cursor ${from}. The log replayed ${missing.length ? missing.join(", ") : "nothing"}${repeats ? `; ${repeats} already held were dropped as duplicates` : ""}.`;
  }

  row(
    label: string,
    gateway: string,
    cell: (seq: number) => string,
    cursor: string | number,
    extra = "",
  ) {
    const cells = range(SLOTS).map(cell).join("");
    return `<div class="row ${extra}"><b>${label}</b><span>${gateway}</span>${cells}<span class="cursor">${cursor}</span></div>`;
  }

  render() {
    const published = (seq: number) => seq <= this.head;
    const header = this.row(
      "",
      "on",
      seq => `<span class="seq">${seq}</span>`,
      "cur",
      "head",
    );
    const log = this.row(
      "log",
      "stored",
      seq => `<span class="cell ${published(seq) ? "log" : "none"}"></span>`,
      this.head,
    );
    const users = this.users.map(user =>
      this.row(
        user.name,
        user.gateway ? `gw ${user.gateway}` : "off",
        seq => {
          const state = published(seq) ? (user.got.get(seq) ?? "lost") : "none";
          const mark =
            ({ replay: "R", lost: "×" } as Record<string, string>)[state] ?? "";
          const word =
            state === "none" ? "" : state === "lost" ? "not received" : state;
          return `<span class="cell ${state}"${word ? ` role="img" aria-label="${user.name}, message ${seq}: ${word}"` : ""}>${mark}</span>`;
        },
        cursorOf(user),
      ),
    );
    this.stage.innerHTML = header + log + users.join("");
    this.readout.textContent = this.message;

    const online = Boolean(this.selected.gateway);
    const set = (name: Action, disabled: boolean) =>
      this.buttons[name].setAttribute("aria-disabled", String(disabled));
    set("publish", this.head >= SLOTS);
    set("drop", !online);
    set("reconnect", online);
  }
}

customElements.define("gr-realtime-reconnect", RealtimeReconnect);
