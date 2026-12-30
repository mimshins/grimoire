/**
 * <gr-snowflake-ids> — two workers hand out Snowflake-style ids from a tiny
 * layout (time, 2 worker bits, 2 sequence bits). Issue ids, let time pass, set
 * one clock back, and restart it to see waits, refusals, and repeated ids. The
 * table states every field and every fault in text.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and the table always has eight rows, so the figure never
 * shifts.
 */
const ROWS = 8;
const SEQUENCE = 4;
const BACK = 3;
const END = 60;
const WORKER = { A: 1, B: 2 };

type Name = keyof typeof WORKER;
type Entry = {
  name: Name;
  time: number;
  seq: number;
  id: number;
  /** What the table's check column says. */
  note: string;
  fault: boolean;
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .clocks { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.25rem 1.5rem; margin: 0 0 0.8rem; color: var(--text); }
  .clocks p { margin: 0; min-height: 3em; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.15rem 0.25rem; text-align: right; border-bottom: 1px solid var(--border); white-space: nowrap; overflow: hidden; }
  th { font-weight: 500; color: var(--muted); }
  th:last-child, td:last-child { width: 38%; text-align: left; padding-left: 0.75rem; }
  td { height: 1.5em; color: var(--text); }
  tr.fault td { border-bottom: 2px solid var(--critical); font-weight: 600; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="A">id on A</button>
    <button type="button" data-action="B">id on B</button>
    <button type="button" data-action="tick">+1 ms</button>
    <button type="button" data-action="back">A's clock −${BACK} ms</button>
    <button type="button" data-action="restart">restart A</button>
    <label>if behind
      <select>
        <option value="refuse">refuse</option>
        <option value="ignore">carry on</option>
      </select>
    </label>
    <button type="button" data-action="reset">start over</button>
  </div>
  <div class="clocks"><p></p><p></p></div>
  <p class="readout" role="status"></p>
  <table>
    <thead><tr><th>#</th><th>on</th><th>time</th><th>seq</th><th>id</th><th>check</th></tr></thead>
    <tbody></tbody>
  </table>`;

const bits = (value: number, width: number) =>
  value.toString(2).padStart(width, "0");

class SnowflakeIds extends HTMLElement {
  declare parts: {
    clocks: NodeListOf<HTMLElement>;
    readout: HTMLElement;
    body: HTMLTableSectionElement;
    select: HTMLSelectElement;
    tick: HTMLButtonElement;
    back: HTMLButtonElement;
  };
  declare now: number;
  /** How far each worker's clock is from the true time, in ms. */
  declare offset: Record<Name, number>;
  /** The time and sequence of each worker's last id. */
  declare state: Record<Name, { last: number; seq: number }>;
  declare log: Entry[];
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      clocks: root.querySelectorAll<HTMLElement>(".clocks p"),
      readout: root.querySelector<HTMLElement>(".readout")!,
      body: root.querySelector("tbody")!,
      select: root.querySelector("select")!,
      tick: root.querySelector<HTMLButtonElement>('[data-action="tick"]')!,
      back: root.querySelector<HTMLButtonElement>('[data-action="back"]')!,
    };
    this.reset();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.act(button.dataset.action);
    });
    this.parts.select.addEventListener("change", () => {
      this.message =
        this.parts.select.value === "refuse"
          ? "A worker whose clock is behind its last id now refuses to issue."
          : "A worker whose clock is behind now uses the clock reading anyway.";
      this.render();
    });
  }

  reset() {
    this.now = 10;
    this.offset = { A: 0, B: 0 };
    this.state = { A: { last: -1, seq: 0 }, B: { last: -1, seq: 0 } };
    this.log = [];
    this.issue("A");
    this.issue("B");
    this.issue("A");
    this.message =
      "Each id is time, then worker (A = 1, B = 2), then sequence. Issue more, or set A's clock back.";
    this.render();
  }

  clock(name: Name) {
    return this.now + this.offset[name];
  }

  issue(name: Name) {
    const state = this.state[name];
    let time = this.clock(name);
    if (time < state.last && this.parts.select.value === "refuse") {
      this.message = `${name} refuses: its clock reads ${time}, but it already issued an id at ${state.last}. It waits ${state.last - time} ms.`;
      return;
    }
    let waited = "";
    if (time === state.last) {
      state.seq = (state.seq + 1) % SEQUENCE;
      if (state.seq === 0) {
        this.now++;
        time++;
        waited = ` All ${SEQUENCE} sequence numbers of that millisecond were used, so ${name} waited for the next one.`;
      }
    } else {
      state.seq = 0;
    }
    state.last = time;
    const id = time * 16 + WORKER[name] * 4 + state.seq;
    const same = this.log.findIndex(entry => entry.id === id);
    const top = this.log.reduce(
      (best, entry, i) => (best < 0 || entry.id > this.log[best].id ? i : best),
      -1,
    );
    let note = "ok";
    let verdict = "";
    if (same >= 0) {
      note = `repeats #${same + 1}`;
      verdict = ` It repeats id #${same + 1}: two rows now share a key.`;
    } else if (top >= 0 && id < this.log[top].id) {
      note = `below #${top + 1}`;
      verdict = ` It is unique, but sorts before the older id #${top + 1}.`;
    }
    this.log.push({ name, time, seq: state.seq, id, note, fault: same >= 0 });
    this.message = `#${this.log.length} on ${name}: ${bits(time, 6)} ${bits(WORKER[name], 2)} ${bits(state.seq, 2)} = ${id}.${waited}${verdict}`;
  }

  act(action: string | undefined): void {
    if (action === "reset") return this.reset();
    if (action === "A" || action === "B") {
      if (this.clock(action) >= END) {
        this.message = "The toy layout is out of time. Start over.";
      } else {
        this.issue(action);
      }
    } else if (action === "tick") {
      this.now++;
      this.message = "One millisecond passes on both workers.";
    } else if (action === "back") {
      this.offset.A -= BACK;
      this.message = `A's clock is set back ${BACK} ms, as a time correction might do.`;
    } else {
      this.state.A = { last: -1, seq: 0 };
      this.message =
        "A restarts. It no longer remembers the time or sequence of its last id.";
    }
    this.render();
  }

  render() {
    const { clocks, body, readout, tick, back } = this.parts;
    (["A", "B"] as const).forEach((name, i) => {
      const { last } = this.state[name];
      const memory =
        last < 0 ? "remembers no id" : `last issued at time ${last}`;
      clocks[i].textContent =
        `Worker ${name}: clock ${this.clock(name)}, ${memory}`;
    });
    const first = Math.max(0, this.log.length - ROWS);
    body.innerHTML = Array.from({ length: ROWS }, (_, row) => {
      const entry = this.log[first + row];
      if (!entry) return `<tr>${"<td></td>".repeat(6)}</tr>`;
      const cells = [
        first + row + 1,
        entry.name,
        entry.time,
        entry.seq,
        entry.id,
        entry.note,
      ];
      return `<tr class="${entry.fault ? "fault" : ""}">${cells.map(cell => `<td>${cell}</td>`).join("")}</tr>`;
    }).join("");
    readout.textContent = this.message;
    tick.setAttribute("aria-disabled", String(this.now >= END));
    back.setAttribute("aria-disabled", String(this.clock("A") < BACK));
  }
}

customElements.define("gr-snowflake-ids", SnowflakeIds);
