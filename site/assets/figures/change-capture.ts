/**
 * <gr-change-capture> — a source table, the change stream a capture method
 * produces from it, and a consumer's copy. Insert, update, or delete rows,
 * switch between polling an updated_at column and reading the log, and pause
 * the consumer. Every difference between source and copy is stated in text.
 *
 * Contract: docs/figures.md. Every list has a fixed number of rows and the
 * readouts reserve their tallest message, so the figure never changes size.
 */
type Method = "log" | "poll";
type Kind = "insert" | "update" | "delete";
type SourceRow = { v: number; t: number };
/** One entry of the stream; a `version` of null is a delete. */
type ChangeEvent = { id: number; version: number | null; text: string };

const MAX_ID = 6;
const EVENT_ROWS = 8;
const CELLS = 12;
const POLL_EVERY = 3;
const MAX_CLOCK = 30;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); } button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; } input { accent-color: var(--accent); margin: 0; }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1rem 1.5rem; }
  .cap { margin: 0 0 0.35rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.08em; font-size: 0.6875rem; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 0.15rem 0.4rem 0.15rem 0; border-bottom: 1px solid var(--border); white-space: nowrap; font-weight: 400; color: var(--text); }
  th, tr.empty td, li.blank { color: var(--muted); }
  ol { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); }
  li { border-bottom: 1px solid var(--border); padding: 0.15rem 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text); }
  .mark { display: inline-block; width: 8px; height: 8px; margin-right: 0.4rem; border: 1px solid var(--border-strong); }
  .bad .mark, .unread .mark, .cell.on { background: var(--attention); border-color: var(--attention); } tr.empty .mark { visibility: hidden; }
  .group { display: inline-flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; }
  .meter { display: flex; flex-wrap: wrap; gap: 0.25rem 0.75rem; align-items: center; margin: 1rem 0 0.5rem; min-height: 3.5em; color: var(--text); }
  .cells { display: inline-flex; gap: 3px; } .cell { width: 10px; height: 10px; border: 1px solid var(--border-strong); }
  .clock { margin: 0.75rem 0 0; color: var(--text); min-height: 1.5em; } .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .clock { min-height: 3em; } .meter { min-height: 5.5em; } .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const ROW = (id: number) =>
  `<tr><td>row ${id}</td><td></td><td></td><td><span class="mark"></span><span></span></td></tr>`;
const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="insert">insert</button>
    <button type="button" data-action="update">update oldest</button>
    <button type="button" data-action="delete">delete newest</button>
    <button type="button" data-action="wait">wait 1 tick</button>
    <span class="group" role="radiogroup" aria-label="Capture method"><label><input type="radio" name="method" value="log" checked> read the log</label>
    <label><input type="radio" name="method" value="poll"> poll every ${POLL_EVERY} ticks</label></span>
    <label><input type="checkbox" name="pause"> pause consumer</label>
    <button type="button" data-action="reset">reset</button>
  </div>
  <div class="stage">
    <div><p class="cap">Source table and consumer copy</p>
      <table><thead><tr><th>row</th><th>source</th><th>copy</th><th>state</th></tr></thead>
      <tbody>${[1, 2, 3, 4, 5, 6].map(ROW).join("")}</tbody></table></div>
    <div><p class="cap">Change stream, newest last</p>
      <ol aria-label="Change events">${"<li></li>".repeat(EVENT_ROWS)}</ol></div>
  </div>
  <p class="clock"></p>
  <div class="meter"><span class="cells">${'<span class="cell"></span>'.repeat(CELLS)}</span><span class="retained"></span></div>
  <p class="readout" role="status"></p>`;

const METHOD_NOTE = {
  log: "Reading the log: every committed change becomes one event, in commit order.",
  poll: `Polling: every ${POLL_EVERY} ticks the consumer asks for rows whose updated_at is newer than its last poll.`,
};
const VERB = { insert: "Inserted", update: "Updated", delete: "Deleted" };
const LOG_TEXT: Record<
  Kind,
  (id: number, before: number | null, after: number | null) => string
> = {
  insert: (id, _before, after) => `insert row ${id} → v${after}`,
  update: (id, before, after) => `update row ${id} v${before} → v${after}`,
  delete: (id, before) => `delete row ${id} v${before} → gone`,
};
const PAUSE_NOTE: Record<
  `${Method}${boolean}`,
  (held: number, next: number) => string
> = {
  logtrue: () => "Paused: the source keeps every change not yet confirmed.",
  polltrue: () => "Paused: no polls run until the consumer resumes.",
  logfalse: held => `Resumed: applied ${held} waiting change(s) in order.`,
  pollfalse: (_held, next) => `Resumed: the next poll runs at t = ${next}.`,
};
const nextPoll = (clock: number) =>
  (Math.floor(clock / POLL_EVERY) + 1) * POLL_EVERY;
const show = (version: number | undefined) =>
  version === undefined ? "–" : `v${version}`;

function stateOf(source: number | undefined, copy: number | undefined) {
  if (source === undefined && copy === undefined) return "–";
  if (source === copy) return "in sync";
  if (source === undefined) return "ghost";
  return copy === undefined ? "missing" : "stale";
}

class ChangeCapture extends HTMLElement {
  declare all: <E extends Element = HTMLElement>(selector: string) => E[];
  declare method: Method;
  declare paused: boolean;
  /** The source table, by row id. */
  declare rows: Map<number, SourceRow>;
  /** The consumer's version of each row. */
  declare copy: Map<number, number>;
  /** Changes to each row since the last poll. */
  declare changes: Map<number, number>;
  declare events: ChangeEvent[];
  declare nextId: number;
  declare clock: number;
  declare lastPoll: number;
  /** How many events the consumer has applied. */
  declare consumed: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.all = <E extends Element>(selector: string) => [
      ...root.querySelectorAll<E>(selector),
    ];
    this.method = "log";
    this.paused = false;
    this.reset("Insert, update, or delete a row; watch the stream and copy.");

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = button.dataset.action;
      if (action === "reset")
        this.reset("Reset: two rows, copy in sync, t = 0.");
      else if (action === "wait") this.wait();
      else this.act(action as Kind);
    });
    root.addEventListener("change", event => {
      const input = event.target as HTMLInputElement;
      if (input.name === "pause") return this.pause(input.checked);
      this.method = input.value as Method;
      this.reset(`${METHOD_NOTE[this.method]} The scenario restarted.`);
    });
  }

  reset(message: string) {
    this.rows = new Map([1, 2].map(id => [id, { v: 1, t: 0 }]));
    this.copy = new Map([1, 2].map(id => [id, 1]));
    this.changes = new Map();
    this.events = [];
    this.nextId = 3;
    this.clock = this.lastPoll = this.consumed = 0;
    this.message = message;
    this.render();
  }

  act(kind: Kind) {
    const t = ++this.clock;
    const live = [...this.rows.keys()].toSorted((a, b) => a - b);
    const pick = { update: live[0], delete: live.at(-1)! };
    const id = kind === "insert" ? this.nextId++ : pick[kind];
    const before = this.rows.get(id)?.v ?? null;
    const after = kind === "delete" ? null : (before ?? 0) + 1;
    if (after === null) this.rows.delete(id);
    else this.rows.set(id, { v: after, t });
    this.changes.set(id, (this.changes.get(id) ?? 0) + 1);
    let message = `${VERB[kind]} row ${id} at t = ${t}.`;
    if (this.method === "log") {
      const text = LOG_TEXT[kind](id, before, after);
      this.events.push({ id, version: after, text });
      message += ` The log emitted a ${kind} event.`;
      if (this.paused) message += " The paused consumer has not read it.";
    } else if (kind === "delete") {
      message += ` No row is left for a poll to find: the copy ${this.copy.has(id) ? "keeps a ghost" : "never learns of it"}.`;
    } else {
      message += ` Its updated_at is now ${t}; the next poll sees its latest version.`;
    }
    this.message = `${message} ${this.advance()}`.trim();
    this.render();
  }

  wait() {
    this.clock++;
    const held = this.events.length - this.consumed;
    const idle = this.paused && held ? `${held} change(s) unread` : "no change";
    this.message = this.advance() || `t = ${this.clock}: ${idle}.`;
    this.render();
  }

  pause(paused: boolean) {
    const held = this.events.length - this.consumed;
    this.paused = paused;
    if (!paused) this.consume();
    this.message = PAUSE_NOTE[
      (this.method + paused) as keyof typeof PAUSE_NOTE
    ](held, nextPoll(this.clock));
    this.render();
  }

  advance() {
    const due = this.method === "poll" && this.clock % POLL_EVERY === 0;
    const note = due && !this.paused ? this.poll() : "";
    if (!this.paused) this.consume();
    return note;
  }

  poll() {
    const found = [...this.rows.keys()]
      .filter(id => this.rows.get(id)!.t > this.lastPoll)
      .toSorted((a, b) => a - b);
    for (const id of found) {
      const version = this.rows.get(id)!.v;
      const text = `poll t=${this.clock}: row ${id} = v${version}`;
      this.events.push({ id, version, text });
    }
    const collapsed = found.find(id => this.changes.get(id)! > 1);
    const times = this.changes.get(collapsed!);
    this.lastPoll = this.clock;
    this.changes.clear();
    const head = `Poll at t = ${this.clock} found ${found.length} changed row(s).`;
    const tail = ` Row ${collapsed} changed ${times} times since the last poll but arrives once, as its latest version.`;
    return collapsed ? head + tail : head;
  }

  consume() {
    for (const { id, version } of this.events.slice(this.consumed)) {
      if (version === null) this.copy.delete(id);
      else this.copy.set(id, version);
    }
    this.consumed = this.events.length;
  }

  render() {
    const [clock, retained, readout] = this.all(".clock, .retained, .readout");
    this.all("tbody tr").forEach((tr, i) => {
      const source = this.rows.get(i + 1)?.v;
      const copy = this.copy.get(i + 1);
      const state = stateOf(source, copy);
      tr.children[1].textContent = show(source);
      tr.children[2].textContent = show(copy);
      tr.children[3].lastChild!.textContent = state;
      tr.className = state === "–" ? "empty" : state === "in sync" ? "" : "bad";
    });
    const start = Math.max(0, this.events.length - EVENT_ROWS);
    this.all("li").forEach((li, i) => {
      const n = start + i;
      const event = this.events[n];
      const unread = event && n >= this.consumed;
      li.className = event ? (unread ? "unread" : "") : "blank";
      li.innerHTML = event ? `<span class="mark"></span>` : "";
      const tag = unread ? " · unread" : "";
      li.append(event ? `#${n + 1} ${event.text}${tag}` : "·");
    });
    const log = this.method === "log";
    const held = log ? this.events.length - this.consumed : 0;
    this.all(".cell").forEach((cell, i) =>
      cell.classList.toggle("on", i < held),
    );
    retained.textContent = log
      ? `The source's log holds ${held} change(s) the consumer has not read.`
      : "A poller keeps no position in the log, so the source holds nothing for it.";
    const next = log
      ? "events are emitted at commit"
      : `next poll at t = ${nextPoll(this.clock)}`;
    clock.textContent = `t = ${this.clock} · ${next}${this.paused ? " · consumer paused" : ""}`;
    readout.textContent = this.message;
    const none = this.rows.size === 0;
    const stop = { insert: this.nextId > MAX_ID, update: none, delete: none };
    const capped = this.clock >= MAX_CLOCK;
    for (const button of this.all("button")) {
      const action = button.dataset.action;
      const off =
        action !== "reset" && (capped || Boolean(stop[action as Kind]));
      button.setAttribute("aria-disabled", String(off));
    }
  }
}

customElements.define("gr-change-capture", ChangeCapture);
