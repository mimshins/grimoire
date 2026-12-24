/**
 * <gr-delivery-outcomes> — five messages handed from a broker to one consumer.
 * For each message the reader chooses whether the consumer acknowledges before
 * or after processing, where it crashes, and whether it skips message ids it
 * has seen, then delivers it. The ledger shows the consumer's two steps on the
 * first delivery, the redelivery if the broker never got an acknowledgement,
 * and the outcome: processed once, lost, or processed twice. Step names and
 * outcomes are text; color only reinforces the crash and the work done.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; the ledger always has five rows of fixed-size cells and
 * the readout reserves its tallest message, so the figure never shifts.
 */
type Setting = { ackFirst: boolean; crash: string; dedupe: boolean };

const ROWS = 5;
const START = [
  { ackFirst: true, crash: "between", dedupe: false },
  { ackFirst: false, crash: "between", dedupe: false },
];
const OUTCOMES = ["lost", "processed once", "processed twice"];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  fieldset { display: flex; flex-wrap: wrap; gap: 0.3rem 0.8rem; margin: 0; padding: 0; border: 0; }
  legend { float: left; padding: 0; margin-right: 0.8rem; color: var(--muted); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  .head, li.row { display: grid; grid-template-columns: 2rem 8.7rem 8.7rem minmax(0, 1fr); gap: 0.3rem 0.9rem; align-items: center; }
  .head { margin-bottom: 0.4rem; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  li.row { height: 2.3rem; border-top: 1px solid var(--border); }
  .id { color: var(--text); font-weight: 600; }
  .try { display: grid; grid-template-columns: 1fr 1fr; gap: 0.3rem; }
  .cell { box-sizing: border-box; height: 1.6rem; display: grid; place-items: center; font-size: 0.6875rem; border: 1px dashed var(--border); color: var(--text); white-space: nowrap; }
  .cell--done { border: 1px solid var(--border-strong); }
  .cell--crash { border: 2px solid var(--critical); font-weight: 600; }
  .out { display: flex; gap: 0.5rem; align-items: center; color: var(--text); white-space: nowrap; }
  .run { flex: none; box-sizing: border-box; width: 9px; height: 9px; border: 1px solid var(--border-strong); }
  .run--on { background: var(--series-1); border-color: var(--series-1); }
  .row--empty .id, .row--empty .out { color: var(--muted); font-weight: 400; }
  .tally { display: flex; flex-wrap: wrap; gap: 0.2rem 1.4rem; margin-top: 0.9rem; padding-top: 0.8rem; border-top: 1px solid var(--border); color: var(--text); font-variant-numeric: tabular-nums; }
  @media (max-width: 34rem) {
    .readout { min-height: 12em; }
    .head, li.row { grid-template-columns: 1.6rem minmax(0, 1fr) minmax(0, 1fr); gap: 0.3rem 0.5rem; }
    .head span:last-child { display: none; }
    li.row { height: 4.3rem; align-content: center; }
    .out { grid-column: 2 / -1; }
  }
  @media print { .controls { display: none; } }
`);

const radio = (name: string, value: string, text: string, checked: boolean) =>
  `<label><input type="radio" name="${name}" value="${value}"${checked ? " checked" : ""}> ${text}</label>`;
const ROW = `<li class="row"><span class="id"></span>${'<span class="try"><span class="cell"></span><span class="cell"></span></span>'.repeat(2)}<span class="out"><span class="run"></span><span class="run"></span><span class="word"></span></span></li>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="send">deliver next</button>
    <fieldset>
      <legend>acknowledge:</legend>
      ${radio("ack", "first", "before processing", true)}
      ${radio("ack", "last", "after processing", false)}
    </fieldset>
    <fieldset>
      <legend>crash:</legend>
      ${radio("crash", "between", "between the steps", true)}
      ${radio("crash", "before", "before both", false)}
      ${radio("crash", "none", "never", false)}
    </fieldset>
    <label><input type="checkbox"> skip duplicates</label>
    <button type="button" data-action="clear">clear</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="head" aria-hidden="true"><span>msg</span><span>delivery 1</span><span>delivery 2</span><span>outcome</span></div>
  <ol aria-label="Messages and their outcomes">${ROW.repeat(ROWS)}</ol>
  <ul class="tally" aria-label="Totals">${OUTCOMES.map(() => "<li></li>").join("")}</ul>`;

function play({ ackFirst, crash, dedupe }: Setting) {
  const steps = ackFirst ? ["ack", "process"] : ["process", "ack"];
  const first =
    crash === "none"
      ? steps
      : crash === "before"
        ? ["crash", ""]
        : [steps[0], "crash"];
  const redelivered = !first.includes("ack");
  const ran = first.includes("process");
  const second = !redelivered
    ? ["", ""]
    : ran && dedupe
      ? ["skip", "ack"]
      : steps;
  const runs = Number(ran) + Number(second.includes("process"));
  return { first, second, redelivered, runs };
}

function explain(id: string, setting: Setting) {
  const { first, second, runs } = play(setting);
  if (setting.crash === "none") {
    return `${id}: ${first.join(", then ")}, and no crash. Processed once — either order works while nothing fails.`;
  }
  if (first[0] === "crash") {
    return `${id}: the consumer crashed before either step. No acknowledgement reached the broker, so it delivered ${id} again: processed once.`;
  }
  if (runs === 0) {
    return `${id}: acknowledged, then crashed before processing. The broker had already removed ${id}, so nothing delivers it again: lost. Acknowledging first is at-most-once.`;
  }
  if (second[0] === "skip") {
    return `${id}: processed, then crashed before acknowledging. The broker delivered ${id} again; the consumer recognized its id, skipped the work, and acknowledged. Delivered twice, processed once.`;
  }
  return `${id}: processed, then crashed before acknowledging. The broker never heard back, so it delivered ${id} again and the work ran twice. Acknowledging last is at-least-once.`;
}

function armed({ ackFirst, dedupe }: Setting) {
  if (ackFirst) {
    return `Next message: acknowledge before processing — at-most-once.${dedupe ? " Skipping duplicates changes nothing here: this order never produces one." : ""}`;
  }
  return `Next message: acknowledge after processing — at-least-once${dedupe ? ", and the consumer skips any id it has already processed" : ""}.`;
}

class DeliveryOutcomes extends HTMLElement {
  declare parts: {
    send: HTMLButtonElement;
    clear: HTMLButtonElement;
    readout: HTMLElement;
    rows: HTMLLIElement[];
    tally: HTMLLIElement[];
  };
  /** What the next message will be delivered with. */
  declare setting: Setting;
  /** The setting each delivered message got. */
  declare sent: Setting[];
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      send: root.querySelector<HTMLButtonElement>('[data-action="send"]')!,
      clear: root.querySelector<HTMLButtonElement>('[data-action="clear"]')!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      rows: [...root.querySelectorAll<HTMLLIElement>("li.row")],
      tally: [...root.querySelectorAll<HTMLLIElement>(".tally li")],
    };
    this.setting = { ackFirst: true, crash: "between", dedupe: false };
    this.sent = START.map(setting => ({ ...setting }));
    this.message =
      "m1 was acknowledged before processing and m2 after it; the consumer crashed between the two steps both times. Choose a setting and deliver the next message.";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "clear") {
        this.sent = [];
        this.message = "Ledger cleared. Choose a setting and deliver m1.";
      } else {
        this.sent.push({ ...this.setting });
        this.message = explain(`m${this.sent.length}`, this.setting);
        if (this.sent.length === ROWS) {
          this.message += " That was the last message; clear to go again.";
        }
      }
      this.render();
    });
    root.addEventListener("change", event => {
      const input = event.target as HTMLInputElement;
      if (input.name === "ack") this.setting.ackFirst = input.value === "first";
      else if (input.name === "crash") this.setting.crash = input.value;
      else this.setting.dedupe = input.checked;
      this.message = armed(this.setting);
      this.render();
    });
  }

  render() {
    const { send, clear, readout, rows, tally } = this.parts;
    const totals = [0, 0, 0];
    rows.forEach((row, i) => {
      const setting = this.sent[i];
      const result = setting ? play(setting) : null;
      const steps = result ? [...result.first, ...result.second] : [];
      row.classList.toggle("row--empty", !result);
      row.querySelector(".id")!.textContent = `m${i + 1}`;
      row.querySelectorAll(".cell").forEach((cell, n) => {
        const step = steps[n] ?? "";
        cell.textContent = step === "crash" ? "✕ crash" : step;
        cell.className = `cell${step === "crash" ? " cell--crash" : step ? " cell--done" : ""}`;
      });
      row.querySelectorAll(".run").forEach((mark, n) => {
        mark.className = `run${result && n < result.runs ? " run--on" : ""}`;
      });
      let word = "not delivered yet";
      if (result) {
        totals[result.runs]++;
        word = OUTCOMES[result.runs];
        if (result.second[0] === "skip") word += ", repeat skipped";
      }
      row.querySelector(".word")!.textContent = word;
    });
    tally.forEach((item, n) => {
      item.textContent = `${OUTCOMES[n]}: ${totals[n]}`;
    });
    readout.textContent = this.message;
    send.setAttribute("aria-disabled", String(this.sent.length >= ROWS));
    clear.setAttribute("aria-disabled", String(this.sent.length === 0));
  }
}

customElements.define("gr-delivery-outcomes", DeliveryOutcomes);
