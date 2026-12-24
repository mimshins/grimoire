/**
 * <gr-isr-acks> — one Kafka partition as three replica log rows. The reader
 * sets acks, min.insync.replicas, and unclean leader election, produces
 * records, stalls followers, and crashes the leader, then reads what the
 * producer was told and which records survived. A record below the high
 * watermark has a solid border, one above it a dashed border; color only
 * reinforces it.
 *
 * Deterministic, and every step runs to completion: a stalled follower leaves
 * the ISR at once and the election is instant. Attributes: `acks` (0, 1, all)
 * and `min-isr` (1, 2). Authoring contract: docs/figures.md.
 */
const NAMES = ["A", "B", "C"];
const SLOTS = 8;
const START = 2;
const ACKS = ["0", "1", "all"];
const WAITS = ["no reply", "the leader's own append", "every in-sync replica"];
const STANDING = ["out of sync", "eligible", "in sync"];
const INTRO = `Leader A and followers B and C all hold offsets 0 and 1, both below the high watermark. Produce a record, then crash the leader.`;
const OFFLINE = `A crashed and it was the whole ISR. With unclean election off nobody is elected: the partition is offline until A returns. Nothing is lost yet, and nothing can be written or read.`;

const names = (set: Set<number>) =>
  NAMES.filter((_, i) => set.has(i)).join(", ") || "none";
const repeat = (count: number, cell: () => string) =>
  Array.from({ length: count }, cell).join("");
const radio = (name: string, v: string | number) =>
  `<label><input type="radio" name="${name}" value="${v}"> ${v}</label>`;
const check = (value: string | number, text: string) =>
  `<label><input type="checkbox" name="flag" value="${value}"> ${text}</label>`;
const row = (cls: string, title: string, note: string) =>
  `<li class="${cls}"><span class="who"><b>${title}</b><span>${note}</span></span><span class="log">${repeat(SLOTS, () => '<span class="slot"></span>')}</span></li>`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .pick { display: inline-flex; gap: 0.6rem; align-items: center; }
  label { display: inline-flex; gap: 0.3rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); margin: 0; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"], input[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 11ch minmax(0, 1fr); gap: 1ch; align-items: center; min-height: 3em; }
  .who b { display: block; color: var(--text); }
  .who span { display: block; color: var(--muted); }
  .log { display: grid; grid-template-columns: repeat(${SLOTS}, minmax(0, 2rem)); gap: 3px; text-align: center; }
  .slot { box-sizing: border-box; height: 1.7rem; display: grid; place-items: center; border: 1px solid var(--border); color: var(--text); }
  .committed { border: 2px solid var(--series-1); background: var(--surface-2); }
  .pending { border: 2px dashed var(--series-2); }
  .told .slot { border-color: transparent; color: var(--text-2); }
  .told .bad { border-color: var(--critical); color: var(--critical); font-weight: 700; }
  .down .log { opacity: 0.45; }
  .summary { margin: 0.9rem 0 0.4rem; min-height: 3em; color: var(--muted); }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .summary { min-height: 4.5em; } .readout { min-height: 13.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span class="pick" role="radiogroup" aria-label="acks">acks ${ACKS.map(v => radio("acks", v)).join("")}</span>
    <span class="pick" role="radiogroup" aria-label="min.insync.replicas">min.insync.replicas ${radio("min", 1)}${radio("min", 2)}</span>
    ${check("unclean", "unclean election")}${check(1, "stall B")}${check(2, "stall C")}
    <button type="button" data-action="produce">produce</button>
    <button type="button" data-action="fetch">followers fetch</button>
    <button type="button" data-action="crash">crash leader</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <ol aria-label="One row per replica, then what the producer was told and what survived">
    ${repeat(3, () => row("", "", ""))}${row("told", "acked?", "to producer")}${row("told", "survives?", "the crash")}
  </ol>
  <p class="summary"></p>
  <p class="readout" role="status"></p>`;

class IsrAcks extends HTMLElement {
  declare rows: HTMLLIElement[];
  declare inputs: HTMLInputElement[];
  declare buttons: HTMLButtonElement[];
  declare summary: HTMLElement;
  declare readout: HTMLElement;
  declare acks: string;
  /** The min.insync.replicas setting. */
  declare min: number;
  declare unclean: boolean;
  /** Next offset of each replica's log. */
  declare end: number[];
  declare stalled: boolean[];
  declare isr: Set<number>;
  /** Eligible leader replicas. */
  declare elr: Set<number>;
  /** High watermark. */
  declare hw: number;
  /** Whether the producer was told each offset succeeded. */
  declare told: boolean[];
  declare refused: number;
  declare crashed: boolean;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.rows = [...root.querySelectorAll("li")];
    this.inputs = [...root.querySelectorAll("input")];
    this.buttons = [...root.querySelectorAll("button")];
    this.summary = root.querySelector<HTMLElement>(".summary")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    const acks = this.getAttribute("acks") as string;
    this.acks = ACKS.includes(acks) ? acks : "1";
    this.min = this.getAttribute("min-isr") === "2" ? 2 : 1;
    this.unclean = false;
    this.reset();
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this[button.dataset.action as "reset" | "produce" | "fetch" | "crash"]();
      this.render();
    });
    root.addEventListener("change", event => {
      this.set(event.target as HTMLInputElement);
      this.render();
    });
  }

  reset() {
    this.end = [START, START, START];
    this.stalled = [false, false, false];
    this.isr = new Set([0, 1, 2]);
    this.elr = new Set();
    this.hw = START;
    this.told = [true, true];
    this.refused = 0;
    this.crashed = false;
    this.message = INTRO;
  }

  advance() {
    if (this.isr.size < this.min) return;
    const slowest = Math.min(...[...this.isr].map(i => this.end[i]));
    this.hw = Math.max(this.hw, slowest);
  }

  produce() {
    const at = this.end[0];
    if (this.acks === "all" && this.isr.size < this.min) {
      this.refused += 1;
      this.message = `Refused with NotEnoughReplicas: the ISR is ${names(this.isr)} and min.insync.replicas is ${this.min}. Nothing was appended, and the producer knows it.`;
      return;
    }
    this.end[0] += 1;
    this.told.push(this.acks !== "0");
    if (this.acks === "all") for (const i of this.isr) this.end[i] = at + 1;
    this.advance();
    const where = this.hw > at ? "below" : "above";
    const alone =
      this.isr.size === 1 ? ", and the ISR is leader A alone: one copy" : "";
    this.message = `Offset ${at}: the producer waited for ${WAITS[ACKS.indexOf(this.acks)]}. The record is ${where} the high watermark${alone}.`;
  }

  fetch() {
    for (const i of [1, 2]) if (!this.stalled[i]) this.end[i] = this.end[0];
    this.advance();
    this.message = `The running followers copied the leader's log up to offset ${this.end[0] - 1}. The high watermark is ${this.hw}${this.isr.size < this.min ? ", held while the ISR is below min.insync.replicas" : ""}.`;
  }

  set({ name, value, checked }: HTMLInputElement) {
    if (this.crashed && value !== "unclean") {
      this.message = `The leader is down: only unclean election and reset still apply.`;
    } else if (name === "acks") {
      this.acks = value;
      this.message = `acks=${value}: the producer waits for ${WAITS[ACKS.indexOf(value)]}.`;
    } else if (name === "min") {
      this.min = Number(value);
      this.elr.clear();
      this.advance();
      this.message = `min.insync.replicas is ${value}: below that many in-sync replicas, acks=all writes are refused and the high watermark stops. The eligible set was cleared.`;
    } else if (value === "unclean") {
      this.unclean = checked;
      this.message = this.crashed
        ? this.outcome().text
        : `Unclean leader election is ${checked ? "on: an out-of-sync replica may lead as a last resort" : "off: only a replica that holds every committed record may lead"}.`;
    } else this.stall(Number(value), checked);
  }

  stall(i: number, on: boolean) {
    this.stalled[i] = on;
    if (on) this.isr.delete(i);
    else this.isr.add(i);
    if (!on) this.end[i] = this.end[0];
    if (on && this.isr.size < this.min) this.elr.add(i);
    if (this.isr.size >= this.min) this.elr.clear();
    this.advance();
    const kept = this.elr.has(i)
      ? ` The ISR is below min.insync.replicas, so the controller keeps ${NAMES[i]} as an eligible leader replica: it holds everything up to the high watermark.`
      : "";
    this.message = on
      ? `${NAMES[i]} stopped fetching and the leader dropped it from the ISR, now ${names(this.isr)}.${kept}`
      : `${NAMES[i]} caught up with the leader and rejoined the ISR, now ${names(this.isr)}.`;
  }

  crash() {
    this.crashed = true;
    this.message = this.outcome().text;
  }

  outcome() {
    const inSync = [1, 2].filter(i => this.isr.has(i));
    const eligible = [1, 2].filter(i => this.elr.has(i));
    const longest = this.end[2] > this.end[1] ? 2 : 1;
    const leader = inSync[0] ?? eligible[0] ?? (this.unclean ? longest : 0);
    if (!leader) return { leader, text: OFFLINE };
    const name = NAMES[leader];
    const how = inSync.length
      ? `The controller elected ${name} from the ISR.`
      : eligible.length
        ? `No in-sync replica is left, so the controller elected ${name}, an eligible leader replica.`
        : `No in-sync or eligible replica is left, and unclean election made ${name} leader although it was out of sync.`;
    const gone = this.told.slice(this.end[leader]);
    const lost = gone.length
      ? `Its log ends before offset ${this.end[leader]}. Records gone: ${gone.length}; acknowledged ones among them: ${gone.filter(Boolean).length}.`
      : `It holds every record: nothing was lost.`;
    return { leader, text: `A crashed. ${how} ${lost}` };
  }

  render() {
    const out = this.crashed ? this.outcome() : { leader: 0 };
    const newEnd = this.end[out.leader];
    this.rows.forEach((li, r) => {
      const [who, state] = li.querySelector(".who")!.children;
      const dead = this.crashed && r === 0;
      const elected = this.crashed && r === out.leader;
      const role = dead ? "crashed" : r === out.leader ? "leader" : "follower";
      const sync = STANDING[this.isr.has(r) ? 2 : Number(this.elr.has(r))];
      if (r < 3) {
        who.textContent = `${NAMES[r]} ${role}`;
        state.textContent = dead ? "was leader" : elected ? "elected" : sync;
        li.className = dead ? "down" : "";
      }
      li.querySelectorAll(".slot").forEach((slot, o) => {
        const has = o < this.end[r < 3 ? r : 0];
        const kept = out.leader ? (o < newEnd ? "yes" : "no") : "?";
        let text = r < 3 ? o : this.told[o] ? "yes" : "no";
        if (r === 4) text = this.crashed ? kept : "";
        const line = o < this.hw ? " committed" : " pending";
        const lost = r === 4 && kept === "no" && this.told[o];
        const mark = r < 3 ? line : lost ? " bad" : "";
        slot.textContent = has ? String(text) : "";
        slot.className = `slot${has ? mark : ""}`;
      });
    });
    this.summary.textContent = `ISR: ${names(this.isr)} · eligible: ${names(this.elr)} · high watermark: ${this.hw} · refused writes: ${this.refused}`;
    this.readout.textContent = this.message;
    for (const input of this.inputs) {
      const { name, value } = input;
      const flag =
        value === "unclean" ? this.unclean : this.stalled[value as `${number}`];
      input.checked =
        name === "flag" ? flag : String(this[name as "acks" | "min"]) === value;
      const off = this.crashed && value !== "unclean";
      input.setAttribute("aria-disabled", String(off));
    }
    const lag = [1, 2].some(i => !this.stalled[i] && this.end[i] < this.end[0]);
    const [produce, fetch, crash] = this.buttons;
    const full = this.end[0] >= SLOTS;
    produce.setAttribute("aria-disabled", String(this.crashed || full));
    fetch.setAttribute("aria-disabled", String(this.crashed || !lag));
    crash.setAttribute("aria-disabled", String(this.crashed));
  }
}

customElements.define("gr-isr-acks", IsrAcks);
