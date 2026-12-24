/**
 * <gr-account-events> — a bank account stored as a stream of events. The reader
 * issues commands (deposit, withdraw, close) that append events or are refused,
 * drags a slider to replay the stream up to event k, takes snapshots that cut
 * the replay short, and switches between two read models built from the same
 * events. Every row of the log states in text whether the replay read it, took
 * it from a snapshot, or has not reached it; color only reinforces that.
 *
 * Authoring contract: docs/figures.md. The log always has twelve rows and each
 * read model six, so every part has a reserved size and nothing shifts.
 */
type EventType = "opened" | "deposited" | "withdrew" | "closed";
type AccountEvent = [type: EventType, amount: number];
type Command = "deposit" | "withdraw" | "close";
type State = { status: string; balance: number };

const MAX = 12;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"];
const SEED: AccountEvent[] = [
  ["opened", 0],
  ["deposited", 100],
  ["withdrew", 40],
  ["deposited", 250],
  ["withdrew", 80],
  ["deposited", 60],
];
const COMMANDS: Record<Command, AccountEvent> = {
  deposit: ["deposited", 50],
  withdraw: ["withdrew", 100],
  close: ["closed", 0],
};
const month = (i: number) => MONTHS[Math.floor(i / 2)];
const label = ([type, amount]: AccountEvent) =>
  `${type[0].toUpperCase()}${type.slice(1)}${amount ? ` ${amount}` : ""}`;

function apply(state: State, [type, amount]: AccountEvent): State {
  if (type === "opened") return { status: "open", balance: 0 };
  if (type === "deposited")
    return { ...state, balance: state.balance + amount };
  if (type === "withdrew") return { ...state, balance: state.balance - amount };
  return { ...state, status: "closed" };
}
const EMPTY = { status: "not opened", balance: 0 };
const fold = (events: AccountEvent[]) => events.reduce(apply, EMPTY);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  select { padding-inline: 0.4rem; }
  button:hover:not([aria-disabled="true"]), select:hover { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  input { width: 7rem; accent-color: var(--accent); }
  output { display: inline-block; min-width: 5ch; color: var(--text); font-variant-numeric: tabular-nums; }
  .stage { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 1rem 1.5rem; align-items: start; }
  .cap { margin: 0 0 0.35rem; color: var(--muted); font-size: 0.6875rem; letter-spacing: 0.04em; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { height: 1.9em; padding: 0.1rem 0.4rem; border: 1px solid var(--border); text-align: left; font-weight: 400; color: var(--text); white-space: nowrap; overflow: hidden; }
  thead th { color: var(--muted); font-size: 0.6875rem; letter-spacing: 0.04em; text-transform: uppercase; }
  .n { width: 3.9rem; } .s { width: 3.3rem; } .r { width: 6rem; } td.n { white-space: pre; }
  .mark { display: inline-block; width: 8px; height: 8px; margin-right: 0.4rem; vertical-align: middle; box-shadow: inset 0 0 0 1px var(--border-strong); }
  tr.read .mark { background: var(--series-1); box-shadow: none; }
  tr.snap .mark { background: var(--series-2); box-shadow: none; }
  tr.later td, tr.empty td { color: var(--muted); }
  tr.later .mark, tr.empty .mark { box-shadow: none; }
  .facts { margin: 0 0 1rem; color: var(--text); white-space: pre; min-height: 6em; }
  .model td.v { text-align: right; }
  .readout { grid-column: 1 / -1; min-height: 4.5em; margin: 0; padding-top: 0.6rem; border-top: 1px solid var(--border); color: var(--text); }
  @container (max-width: 37rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 7.5em; } }
  @container (max-width: 24rem) { table { font-size: 0.6875rem; } th, td { padding-inline: 0.25rem; } .n { width: 3rem; } .s { width: 2.6rem; } .r { width: 4.8rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="deposit">deposit 50</button>
    <button type="button" data-action="withdraw">withdraw 100</button>
    <button type="button" data-action="close">close</button>
    <button type="button" data-action="snapshot">take snapshot</button>
    <button type="button" data-action="reset">reset</button>
    <label>replay to <input type="range" min="0" step="1" aria-label="Replay up to event"> <output></output></label>
    <label>read model <select><option value="balance">current balance</option><option value="monthly">monthly totals</option></select></label>
  </div>
  <div class="stage">
    <div>
      <p class="cap">Event log: one stream, account acct-1</p>
      <table aria-label="Event log">
        <thead><tr><th class="n"># mon</th><th>event</th><th class="s">snap</th><th class="r">replay</th></tr></thead>
        <tbody class="log"></tbody>
      </table>
    </div>
    <div>
      <p class="cap state-cap"></p>
      <p class="facts"></p>
      <p class="cap model-cap"></p>
      <table class="model" aria-label="Read model"><thead></thead><tbody></tbody></table>
    </div>
    <p class="readout" role="status"></p>
  </div>`;

class AccountEvents extends HTMLElement {
  declare parts: {
    buttons: HTMLButtonElement[];
    slider: HTMLInputElement;
    out: HTMLOutputElement;
    select: HTMLSelectElement;
    log: HTMLElement;
    stateCap: HTMLElement;
    facts: HTMLElement;
    modelCap: HTMLElement;
    modelHead: HTMLElement;
    modelBody: HTMLElement;
    readout: HTMLElement;
  };
  declare events: AccountEvent[];
  /** Event numbers a snapshot was taken at. */
  declare snapshots: Set<number>;
  /** The event the log is replayed up to. */
  declare k: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const $ = <E extends Element = HTMLElement>(selector: string) =>
      root.querySelector<E>(selector)!;
    this.parts = {
      buttons: [...root.querySelectorAll("button")],
      slider: $<HTMLInputElement>("input"),
      out: $<HTMLOutputElement>("output"),
      select: $<HTMLSelectElement>("select"),
      log: $(".log"),
      stateCap: $(".state-cap"),
      facts: $(".facts"),
      modelCap: $(".model-cap"),
      modelHead: $(".model thead"),
      modelBody: $(".model tbody"),
      readout: $(".readout"),
    };
    this.reset();
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = button.dataset.action;
      if (action === "reset") this.reset();
      else if (action === "snapshot") this.snapshot();
      else this.command(action as Command);
      this.render();
    });
    this.parts.slider.addEventListener("input", () => {
      this.k = Number(this.parts.slider.value);
      const from = this.base();
      const state = fold(this.events.slice(0, this.k));
      this.message = `Replayed to event ${this.k}: read ${this.k - from} event${this.k - from === 1 ? "" : "s"} ${from ? `after the snapshot at event ${from}` : "from the start"}. The balance then was ${state.balance}.`;
      this.render();
    });
    this.parts.select.addEventListener("change", () => {
      const name = this.parts.select.selectedOptions[0].textContent;
      this.message = `Showing the ${name} read model. It is built from the same ${this.k} events as the other one; only the fold differs.`;
      this.render();
    });
  }

  reset() {
    this.events = SEED.map(event => [...event]);
    this.snapshots = new Set();
    this.k = this.events.length;
    this.message =
      "Six events so far; the state is a fold over them. Try a command, or drag the replay slider back.";
  }

  base() {
    return Math.max(0, ...[...this.snapshots].filter(at => at <= this.k));
  }

  command(action: Command) {
    const head = fold(this.events);
    const version = this.events.length;
    const [type, amount] = COMMANDS[action];
    let refusal = "";
    if (head.status === "closed") refusal = "the account is closed";
    else if (type === "withdrew" && head.balance < amount)
      refusal = `the balance is ${head.balance}, which cannot cover ${amount}`;
    if (refusal) {
      this.message = `Command refused: ${refusal}. Nothing was appended; the stream stays at version ${version}.`;
      return;
    }
    this.events.push([type, amount]);
    this.k = this.events.length;
    const after = fold(this.events);
    this.message = `Accepted: "${label([type, amount])}" appended with expected version ${version}; the stream is now at version ${this.k} and the balance is ${after.balance}.`;
  }

  snapshot() {
    const at = this.events.length;
    this.snapshots.add(at);
    this.k = at;
    this.message = `Snapshot saved: the state after event ${at}. A replay to event ${at} or later now starts there and reads only the events after it.`;
  }

  render() {
    const { buttons, slider, out, select, log, stateCap, facts } = this.parts;
    const { modelCap, modelHead, modelBody, readout } = this.parts;
    const n = this.events.length;
    const from = this.base();
    log.innerHTML = Array.from({ length: MAX }, (_, i) => {
      const event = this.events[i];
      if (!event)
        return `<tr class="empty"><td class="n">${i + 1}</td><td>—</td><td></td><td><span class="mark"></span>empty</td></tr>`;
      const kind = i < from ? "snap" : i < this.k ? "read" : "later";
      const text = { snap: "snapshot", read: "read", later: "beyond k" }[kind];
      const snap = this.snapshots.has(i + 1) ? "taken" : "";
      return `<tr class="${kind}"><td class="n">${String(i + 1).padEnd(3)}${month(i)}</td><td>${label(event)}</td><td>${snap}</td><td><span class="mark"></span>${text}</td></tr>`;
    }).join("");

    const state = fold(this.events.slice(0, this.k));
    stateCap.textContent = `State at event ${this.k} (the fold)`;
    facts.textContent = [
      `status   ${state.status}`,
      `balance  ${state.balance}`,
      `version  ${this.k}`,
      from
        ? `read     ${this.k - from} after snapshot ${from}`
        : `read     ${this.k} from the start`,
    ].join("\n");

    const monthly = select.value === "monthly";
    modelCap.textContent = `Read model: ${monthly ? "monthly totals" : "current balance"}, as of event ${this.k}`;
    modelHead.innerHTML = monthly
      ? `<tr><th>month</th><th>in</th><th>out</th></tr>`
      : `<tr><th>account</th><th>balance</th><th>status</th></tr>`;
    const rows = monthly
      ? MONTHS.map(name => {
          const seen = this.events
            .slice(0, this.k)
            .filter((_, i) => month(i) === name);
          const sum = (type: EventType) =>
            seen.length
              ? seen.filter(e => e[0] === type).reduce((s, e) => s + e[1], 0)
              : "—";
          return [name, sum("deposited"), sum("withdrew")];
        })
      : [
          ["acct-1", state.balance, state.status],
          ...Array(5).fill(["", "", ""]),
        ];
    modelBody.innerHTML = rows
      .map(
        ([a, b, c]) =>
          `<tr><td>${a}</td><td class="v">${b}</td><td class="${monthly ? "v" : ""}">${c}</td></tr>`,
      )
      .join("");

    slider.max = String(n);
    slider.value = String(this.k);
    out.textContent = `${this.k}/${n}`;
    readout.textContent = this.message;
    for (const button of buttons) {
      const act = button.dataset.action;
      const off =
        act === "snapshot"
          ? this.snapshots.has(n)
          : act !== "reset" && n >= MAX;
      button.setAttribute("aria-disabled", String(off));
    }
  }
}

customElements.define("gr-account-events", AccountEvents);
