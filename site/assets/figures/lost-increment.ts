/**
 * <gr-lost-increment> — two threads each add one to a shared counter twice,
 * taking turns one operation at a time. The reader steps through that fixed
 * schedule under no protection, a mutex, or a compare-and-swap loop. Each
 * thread has a lane and each step a column; the middle lane is the counter. A
 * dashed cell was refused, a filled cell overwrote the other thread's
 * increment, and the readout says the same in a sentence.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; the timeline always has a column for the longest
 * schedule and the readout reserves its tallest message, so nothing shifts.
 */
const NAMES = ["A", "B"];
const ROUNDS = 2;
const EXPECTED = NAMES.length * ROUNDS;
type Mode = "none" | "mutex" | "cas";
type Kind = "ok" | "lost" | "refused";
type Step = {
  /** Index of the thread that ran. */
  t: number;
  op: string;
  kind: Kind;
  text: string;
  counter: number;
  holder: number | null;
  next: string[];
  local: (number | null)[];
};

const OPS: Record<Mode, string> = { none: "RW", mutex: "LRWU", cas: "RC" };
const LABELS: Record<Mode, string> = {
  none: "none",
  mutex: "mutex",
  cas: "compare-and-swap",
};
const ENDINGS: Record<Mode, string> = {
  none: "The missing increments were overwritten by stale writes.",
  mutex: "Nothing was lost: only the lock holder ever touched the counter.",
  cas: "Nothing was lost: each refused swap was retried from a fresh read.",
};

function trace(mode: Mode) {
  const ops = OPS[mode];
  const total = ops.length * ROUNDS;
  const [at, local, asleep, steps]: [
    number[],
    (number | null)[],
    boolean[],
    Step[],
  ] = [[0, 0], [null, null], [false, false], []];
  let counter = 0;
  let holder: number | null = null;
  for (let turn = 0; at[0] < total || at[1] < total; turn++) {
    const t = turn % 2;
    if (at[t] >= total || asleep[t]) continue;
    const me = NAMES[t];
    const other = NAMES[1 - t];
    const op = ops[at[t] % ops.length];
    const seen = local[t];
    let kind: Kind = "ok";
    let text;
    if (op === "R") {
      local[t] = counter;
      text = `${me} reads the counter and keeps ${counter} as its local value.`;
    } else if (op === "W") {
      kind = counter === seen ? "ok" : "lost";
      counter = seen! + 1;
      text =
        kind === "lost"
          ? `${me} writes ${counter}, computed from the ${seen} it read earlier. ${other}'s increment is overwritten.`
          : `${me} writes ${counter}: its local value plus one.`;
    } else if (op === "L") {
      kind = holder === null ? "ok" : "refused";
      if (kind === "ok") holder = t;
      else asleep[t] = true;
      text =
        kind === "ok"
          ? `${me} takes the lock. Until ${me} releases it, ${other} cannot enter.`
          : `${me} asks for the lock, but ${other} holds it. ${me} sleeps until it is released.`;
    } else if (op === "U") {
      holder = null;
      text = `${me} releases the lock.${asleep[1 - t] ? ` ${other} wakes up.` : ""}`;
      asleep[1 - t] = false;
    } else {
      kind = counter === seen ? "ok" : "refused";
      text =
        kind === "ok"
          ? `${me} compare-and-swaps ${seen} to ${seen! + 1}. The counter is still ${seen}, so the write happens.`
          : `${me} compare-and-swaps ${seen} to ${seen! + 1}, but the counter is now ${counter}. Nothing is written; ${me} must read again.`;
      if (kind === "ok") counter = seen! + 1;
      else at[t] -= 2;
    }
    if (op !== "L" || kind === "ok") at[t]++;
    const next = at.map((done, i) => {
      if (done >= total) return "done";
      if (asleep[i]) return "asleep until unlock";
      const todo = ops[done % ops.length];
      if (todo === "R") return "next: read";
      if (todo === "L") return "next: take the lock";
      if (todo === "U") return "next: release the lock";
      return `next: ${todo === "W" ? "write" : "swap " + local[i] + " to"} ${local[i]! + 1}`;
    });
    steps.push({ t, op, kind, text, counter, holder, next, local: [...local] });
  }
  return steps;
}

const TRACES = Object.fromEntries(
  Object.keys(OPS).map(mode => [mode, trace(mode as Mode)]),
);
const COLUMNS = Math.max(...Object.values(TRACES).map(steps => steps.length));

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
  .lanes { display: grid; grid-template-columns: 1.1rem repeat(${COLUMNS}, minmax(0, 1fr)); gap: 3px 2px; align-items: center; font-size: 0.6875rem; line-height: 1; text-align: center; }
  .lanes b { font-weight: 500; text-align: left; color: var(--muted); }
  .lanes span { box-sizing: border-box; height: 1.5rem; display: grid; place-items: center; border: 1px solid transparent; }
  .lanes .num { height: 1rem; color: var(--muted); font-size: 0.5625rem; }
  .lanes .num.now { color: var(--text); font-weight: 700; border-bottom: 2px solid var(--accent); }
  .lanes .cell { color: var(--muted); border-bottom-color: var(--chart-grid); }
  .cell.ok, .cell.refused, .cell.lost { color: var(--text); font-weight: 600; border-color: var(--c); }
  .cell.refused { border: 1px dashed var(--text-2); }
  .cell.lost { color: var(--surface); background: var(--critical); border-color: var(--critical); }
  .value { color: var(--muted); }
  .value.changed { color: var(--text); font-weight: 700; }
  .key { margin: 0.8rem 0 1rem; color: var(--muted); font-size: 0.6875rem; }
  .state { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.75rem; }
  .state div { display: grid; align-content: start; min-height: 5.6em; padding: 0.5rem 0.6rem; border: 1px solid var(--border); }
  .state b { font-weight: 500; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  .state span { color: var(--text); }
  @media (max-width: 34rem) {
    .readout { min-height: 9em; }
    .lanes { gap: 3px 1px; }
    .state { grid-template-columns: minmax(0, 1fr); gap: 0.4rem; }
    .state div { min-height: 0; grid-template-columns: 5.2rem minmax(0, 1fr); column-gap: 0.5rem; }
    .state b { grid-row: span 2; }
  }
  @media print { .controls { display: none; } }
`);

const row = (label: string, name: string, style = "") =>
  `<b>${label}</b>` +
  Array.from(
    { length: COLUMNS },
    (_, i) =>
      `<span class="${name}"${style}>${name === "num" ? i + 1 : ""}</span>`,
  ).join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <fieldset>
      <legend>protection:</legend>
      ${Object.entries(LABELS)
        .map(
          ([value, text], i) =>
            `<label><input type="radio" name="protection" value="${value}"${i ? "" : " checked"}> ${text}</label>`,
        )
        .join("")}
    </fieldset>
    <button type="button" data-action="step">step</button>
    <button type="button" data-action="end">run to end</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="lanes" role="img" aria-label="Timeline of the schedule: one row per thread, one column per step, and the counter between them.">
    ${row("", "num")}
    ${row("A", "cell a", ' style="--c: var(--series-1)"')}
    ${row("n", "value")}
    ${row("B", "cell b", ' style="--c: var(--series-2)"')}
  </div>
  <p class="key">R read · W write · L lock · U unlock · C compare-and-swap · n is the counter after each step · dashed: refused · filled: overwrote an increment</p>
  <div class="state">
    <div><b>thread A</b><span data-part="local0"></span><span data-part="next0"></span></div>
    <div><b>shared</b><span data-part="counter"></span><span data-part="lock"></span></div>
    <div><b>thread B</b><span data-part="local1"></span><span data-part="next1"></span></div>
  </div>`;

class LostIncrement extends HTMLElement {
  declare parts: Record<string, HTMLElement>;
  declare buttons: Record<string, HTMLButtonElement>;
  /** The cells of each thread's lane. */
  declare lanes: HTMLElement[][];
  declare nums: HTMLElement[];
  declare values: HTMLElement[];
  declare readout: HTMLElement;
  declare mode: Mode;
  /** Number of steps that have run. */
  declare at: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const all = <E extends Element = HTMLElement>(selector: string) => [
      ...root.querySelectorAll<E>(selector),
    ];
    this.parts = Object.fromEntries(
      all("[data-part]").map(node => [node.dataset.part!, node]),
    );
    this.buttons = Object.fromEntries(
      all<HTMLButtonElement>("button").map(node => [
        node.dataset.action!,
        node,
      ]),
    );
    this.lanes = [all(".cell.a"), all(".cell.b")];
    this.nums = all(".num");
    this.values = all(".value");
    this.readout = root.querySelector<HTMLElement>(".readout")!;

    this.mode = "none";
    this.at = 0;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action } = button.dataset;
      const last = TRACES[this.mode].length;
      this.at = action === "step" ? this.at + 1 : action === "end" ? last : 0;
      this.render();
    });
    root.addEventListener("change", event => {
      this.mode = (event.target as HTMLInputElement).value as Mode;
      this.at = 0;
      this.render();
    });
  }

  render() {
    const steps = TRACES[this.mode];
    const last = this.at ? steps[this.at - 1] : null;
    const ended = this.at === steps.length;
    for (let i = 0; i < COLUMNS; i++) {
      const step = steps[i];
      const ran = i < this.at;
      this.nums[i].className = `num${ran && i === this.at - 1 ? " now" : ""}`;
      this.values[i].className =
        `value${ran && step.counter !== (steps[i - 1]?.counter ?? 0) ? " changed" : ""}`;
      this.values[i].textContent = ran ? String(step.counter) : "";
      this.lanes.forEach((lane, t) => {
        const mine = step?.t === t;
        lane[i].className =
          `cell ${"ab"[t]}${mine ? ` ${ran ? step.kind : "planned"}` : ""}`;
        lane[i].textContent = mine ? step.op : "";
      });
    }
    const counter = last?.counter ?? 0;
    const holder = last?.holder ?? null;
    NAMES.forEach((_name, t) => {
      const local = last?.local[t] ?? null;
      this.parts[`local${t}`].textContent =
        `local value: ${local === null ? "none yet" : local}`;
      this.parts[`next${t}`].textContent =
        last?.next[t] ??
        `next: ${this.mode === "mutex" ? "take the lock" : "read"}`;
    });
    this.parts.counter.textContent = `counter: ${counter} (should end at ${EXPECTED})`;
    this.parts.lock.textContent =
      this.mode !== "mutex"
        ? "lock: not used"
        : `lock: ${holder === null ? "free" : `held by ${NAMES[holder]}`}`;
    const ending = ended
      ? ` Finished: the counter is ${counter}, expected ${EXPECTED}. ${ENDINGS[this.mode]}`
      : "";
    this.readout.textContent = last
      ? `Step ${this.at} of ${steps.length}. ${last.text}${ending}`
      : `Protection: ${LABELS[this.mode]}. A and B each add one to the counter twice, taking turns; ${steps.length} steps. Press step.`;
    this.buttons.step.setAttribute("aria-disabled", String(ended));
    this.buttons.end.setAttribute("aria-disabled", String(ended));
    this.buttons.reset.setAttribute("aria-disabled", String(this.at === 0));
  }
}

customElements.define("gr-lost-increment", LostIncrement);
