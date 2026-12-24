/**
 * <gr-order-saga> — a five-step order saga run one action at a time: pick the
 * step that fails and the coordination mode, then step. Forward steps fill the
 * top row, compensations the bottom row in reverse; a failure after the pivot
 * is retried. Contract: docs/figures.md; every part has a reserved size.
 */
const PIVOT = 2;
const ROWS = 6;
const KEYS = ["svc", "act", "cmd", "ok", "bad", "undo", "undoCmd", "undoEvent"];
type Step = Record<"svc" | "act" | "cmd" | "ok" | "bad", string> &
  Partial<Record<"undo" | "undoCmd" | "undoEvent", string>>;
type Kind = "do" | "fail" | "retry" | "undo";
type Action = {
  type: Kind;
  /** Index into STEPS. */
  i: number;
  said: string | undefined;
  again: boolean | undefined;
};
type Mode = "orch" | "chor";

const STEPS = [
  "Order|create order|CreateOrder|OrderCreated||reject order|RejectOrder|OrderRejected",
  "Inventory|reserve stock|ReserveStock|StockReserved|OutOfStock|release stock|ReleaseStock|StockReleased",
  "Payment|charge card|ChargeCard|CardCharged|CardDeclined",
  "Delivery|book delivery|BookDelivery|DeliveryBooked|BookingFailed",
  "Order|confirm order|ConfirmOrder|OrderConfirmed|",
].map(
  row => Object.fromEntries(row.split("|").map((v, n) => [KEYS[n], v])) as Step,
);
const KINDS = ["can undo", "can undo", "pivot", "retry", "retry"];
const FAILS: Record<string, number> = {
  none: -1,
  stock: 1,
  card: 2,
  delivery: 3,
};
const FINAL: Record<number, string> = {
  "-1": "order CONFIRMED: stock reserved, card charged, delivery booked.",
  1: "order REJECTED: no stock, so nothing was reserved or charged.",
  2: "order REJECTED: card declined, stock released, nothing to refund.",
  3: "order CONFIRMED: delivery booked on the second try, no refund needed.",
};
const MODES: Record<Mode, string> = {
  orch: "Orchestration: a coordinator sends each service a command and waits for its reply.",
  chor: "Choreography: no coordinator; each service reacts to the event before it and publishes its own.",
};
const TEXT: Record<Kind, (s: Step, a: Action) => string> = {
  do: (s, a) =>
    `${s.svc} committed "${s.act}"${a.again ? " on the retry" : ""}.`,
  fail: s =>
    `"${s.act}" failed, so its own change rolled back. The saga turns back and undoes what committed, newest first.`,
  retry: s =>
    `"${s.act}" got no answer after the pivot. The saga cannot turn back, so it sends the step again; the first try may have worked, so the step must be idempotent.`,
  undo: s =>
    `${s.svc} ran the compensation "${s.undo}": a new transaction, not a rollback.`,
};

function plan(fail: number) {
  const out: Action[] = [];
  const add = (type: Kind, i: number, said?: string, again?: boolean) =>
    out.push({ type, i, said, again });
  for (let i = 0; i < STEPS.length; i++) {
    if (i === fail && i <= PIVOT) {
      add("fail", i, STEPS[i].bad);
      for (let j = i - 1; j >= 0; j--) add("undo", j, STEPS[j].undoEvent);
      return out;
    }
    if (i === fail) add("retry", i, STEPS[i - 1].ok);
    add("do", i, STEPS[i].ok, i === fail);
  }
  return out;
}

function messages(
  a: Action,
  prev: Action | undefined,
  orchestrated: boolean,
): [number, string] {
  const s = STEPS[a.i];
  const cmd = a.type === "undo" ? s.undoCmd : s.cmd;
  if (orchestrated && a.type === "retry")
    return [1, `→ ${s.svc}: ${cmd} · no reply, timed out`];
  if (orchestrated) return [2, `→ ${s.svc}: ${cmd} · ← ${a.said}`];
  if (a.type === "retry")
    return [1, `${s.svc} crashes before its ack; broker redelivers ${a.said}`];
  const again = a.again ? " again" : "";
  const heard = prev ? `hears ${prev.said}${again}` : "takes the request";
  return [1, `${s.svc} ${heard}, publishes ${a.said}`];
}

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
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .cap { margin: 0.6rem 0 0.3rem; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  .cap .phone { display: none; }
  .board { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); grid-template-rows: auto 5.6rem 5.6rem; grid-auto-flow: column; gap: 0.35rem; }
  .kind { align-self: center; font-size: 0.6875rem; color: var(--muted); } .kind--pivot { color: var(--text); font-weight: 600; }
  .cell { box-sizing: border-box; padding: 0.3rem 0.35rem; border: 1px dashed var(--border); font-size: 0.6875rem; line-height: 1.3; color: var(--muted); overflow-wrap: anywhere; }
  .cell b { display: block; font-weight: 500; letter-spacing: 0.04em; text-transform: uppercase; font-size: 0.625rem; }
  .cell span { display: block; min-height: 2.6em; color: var(--text-2); }
  .cell i { display: flex; gap: 0.3rem; align-items: center; font-style: normal; }
  .cell i::before { content: ""; flex: none; box-sizing: border-box; width: 8px; height: 8px; border: 1px solid var(--border-strong); }
  .cell--done, .cell--ran { border-style: solid; border-color: var(--border-strong); color: var(--text); }
  .cell--done i::before { background: var(--series-1); border-color: var(--series-1); }
  .cell--ran i::before { background: var(--series-2); border-color: var(--series-2); }
  .cell--failed { border: 2px solid var(--critical); color: var(--text); font-weight: 600; }
  .cell--na { border-color: transparent; }
  .cell--na i::before { border-style: dashed; }
  .cell--last { outline: 2px solid var(--text); outline-offset: 2px; }
  ol { list-style: none; margin: 0.4rem 0 0; padding: 0; }
  li { display: grid; grid-template-columns: 1.6rem minmax(0, 1fr) 3.4rem; gap: 0.5rem; align-items: center; height: 1.9rem; border-top: 1px solid var(--border); color: var(--text); }
  li.empty { color: var(--muted); }
  li span:last-child { text-align: right; font-variant-numeric: tabular-nums; }
  .tally { margin-top: 0.6rem; padding-top: 0.6rem; border-top: 1px solid var(--border); min-height: 3em; color: var(--text); font-variant-numeric: tabular-nums; }
  @media (max-width: 34rem) {
    .readout { min-height: 7.5em; }
    .board { grid-template-columns: 4.2rem minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: none; grid-auto-rows: 4.4rem; grid-auto-flow: row; }
    .cell span { min-height: 0; }
    .cap .wide { display: none; } .cap .phone { display: inline; }
    li { height: 3.3rem; }
    .tally { min-height: 4.5em; }
  }
  @media print { .controls { display: none; } }
`);

const STATES: Partial<Record<Kind, string>> = {
  do: "done",
  fail: "failed",
  retry: "timed out",
};
const fill = (el: Element, values: (string | number)[]) =>
  [...el.children].forEach(
    (child, n) => (child.textContent = values[n] as string),
  );
const paint = (
  cell: Element,
  cls: string,
  isLast: boolean,
  values: string[],
) => {
  cell.className = `cell ${cls}${isLast ? " cell--last" : ""}`;
  fill(cell, values);
};
const radio = (name: string, value: string, text: string, checked?: boolean) =>
  `<label><input type="radio" name="${name}" value="${value}"${checked ? " checked" : ""}> ${text}</label>`;
const cell = (cls: string) =>
  `<div class="cell ${cls}"><b></b><span></span><i></i></div>`;
const kind = (k: string) =>
  `<div class="kind${k === "pivot" ? " kind--pivot" : ""}">${k}</div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <fieldset>
      <legend>fail at:</legend>
      ${Object.keys(FAILS)
        .map(n => radio("fail", n, n, n === "card"))
        .join("")}
    </fieldset>
    <fieldset>
      <legend>mode:</legend>
      ${radio("mode", "orch", "orchestration", true)}
      ${radio("mode", "chor", "choreography", false)}
    </fieldset>
    <button type="button" data-action="step">step</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <p class="cap"><span class="wide">top: forward steps, left to right · bottom: compensations, right to left</span><span class="phone">middle: steps, top down · right: compensations, bottom up</span></p>
  <div class="board">${KINDS.map(k => kind(k) + cell("fwd") + cell("back")).join("")}</div>
  <p class="cap">messages</p>
  <ol aria-label="Messages per action">${"<li><span></span><span></span><span></span></li>".repeat(ROWS)}</ol>
  <p class="tally"></p>`;

class OrderSaga extends HTMLElement {
  declare parts: {
    step: HTMLElement;
    reset: HTMLElement;
    readout: HTMLElement;
    fwd: HTMLElement[];
    back: HTMLElement[];
    rows: HTMLElement[];
    tally: HTMLElement;
  };
  /** Index of the step that fails, or -1. */
  declare fail: number;
  declare orchestrated: boolean;
  /** How many actions have run. */
  declare done: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const $ = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
    this.parts = {
      step: $('[data-action="step"]')[0],
      reset: $('[data-action="reset"]')[0],
      readout: $(".readout")[0],
      fwd: $(".fwd"),
      back: $(".back"),
      rows: $("li"),
      tally: $(".tally")[0],
    };
    this.fail = 2;
    this.orchestrated = true;
    this.done = 0;
    this.message =
      "The card step will fail. Press step to run the saga one action at a time.";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "step") this.advance();
      else this.restart("Reset. Press step to run the saga again.");
    });
    root.addEventListener("change", event => {
      const input = event.target as HTMLInputElement;
      if (input.name === "mode") {
        this.orchestrated = input.value === "orch";
        this.message = MODES[input.value as Mode];
        return this.render();
      }
      this.fail = FAILS[input.value];
      const where = this.fail < 0 ? "No step" : `The ${input.value} step`;
      this.restart(`${where} will fail. Press step to run the saga.`);
    });
  }

  restart(message: string) {
    this.done = 0;
    this.message = message;
    this.render();
  }

  advance() {
    const actions = plan(this.fail);
    const a = actions[this.done++];
    const end = this.done === actions.length ? " The saga is finished." : "";
    this.message = TEXT[a.type](STEPS[a.i], a) + end;
    this.render();
  }

  render() {
    const actions = plan(this.fail);
    const shown = actions.slice(0, this.done);
    const last = shown.at(-1);
    const { step, reset, readout, fwd, back, rows, tally } = this.parts;
    readout.textContent = this.message;

    STEPS.forEach((s, i) => {
      const mine = shown.filter(a => a.i === i && a.type !== "undo");
      const final = mine.at(-1)?.type;
      const cls = final === "do" ? "cell--done" : final ? "cell--failed" : "";
      const word =
        mine.length > 1 && final === "do" ? "done, try 2" : STATES[final!];
      const fwdLast = last?.i === i && last.type !== "undo";
      paint(fwd[i], `fwd ${cls}`, fwdLast, [s.svc, s.act, word ?? "waiting"]);
      const undone = shown.some(a => a.i === i && a.type === "undo");
      const needed = actions.some(a => a.i === i && a.type === "undo");
      const status = undone ? "ran" : needed ? "pending" : "not needed";
      const na = i === PIVOT ? "forward only" : "retried";
      const backCls = s.undo ? (undone ? "cell--ran" : "") : "cell--na";
      const backLast = last?.i === i && last.type === "undo";
      const values = [s.svc, s.undo || "no undo", s.undo ? status : na];
      paint(back[i], `back ${backCls}`, backLast, values);
    });

    let total = 0;
    rows.forEach((row, n) => {
      row.className = shown[n] ? "" : "empty";
      if (!shown[n]) return fill(row, [n + 1, "·", ""]);
      const [count, line] = messages(shown[n], shown[n - 1], this.orchestrated);
      total += count;
      fill(row, [n + 1, line, `${count} msg`]);
    });

    const ended = this.done === actions.length;
    const mode = this.orchestrated ? "orchestration" : "choreography";
    let state = this.done ? "running" : "not started";
    if (ended) state = FINAL[this.fail];
    tally.textContent = `Messages so far: ${total} (${mode}). State: ${state}`;
    step.setAttribute("aria-disabled", String(ended));
    reset.setAttribute("aria-disabled", String(this.done === 0));
  }
}

customElements.define("gr-order-saga", OrderSaga);
