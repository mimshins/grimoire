/**
 * <gr-outbox-crash-lanes> — one order, written three ways: a dual write that
 * commits and then publishes, a dual write that publishes and then commits, and
 * a transactional outbox whose relay publishes after the commit. The reader
 * picks where a process crashes and steps all three lanes together. Each lane
 * lists its steps, then the database, the outbox row, what was published, and
 * a verdict in words: consistent, message lost, phantom message, or duplicate.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; every lane reserves a row for each step it can ever show
 * and the readout reserves its tallest message, so the figure never shifts.
 */
const LANES = [
  "commit-first;dual write: commit, then publish;update order|commit|publish",
  "publish-first;dual write: publish, then commit;update order|publish|commit",
  "outbox;outbox: one commit, then a relay;update order|insert outbox row|commit|relay: publish|relay: mark sent",
].map(spec => {
  const [name, title, steps] = spec.split(";");
  return { name, title, steps: ["begin", ...steps.split("|")] };
});
type Lane = (typeof LANES)[number];
type Row = { label: string; kind: "ok" | "crash" | "skip" };
type Action = "reset" | "step" | "end";
/** What one lane's database and broker hold. */
type LaneState = {
  /** Whether a transaction is open. */
  open: boolean;
  order: string;
  outbox: string;
  published: number;
};

const CRASHES = [
  ["none", "none", "no crash"],
  ["before", "before commit", "a crash just before the commit"],
  ["after", "after commit", "a crash just after the commit"],
  ["published", "after publish", "a crash just after the first publish"],
];
const VERDICTS = {
  ok: "consistent",
  lost: "message lost",
  phantom: "phantom message",
  dup: "duplicate, harmless if consumers deduplicate",
};

function script(lane: Lane, crash: string): Row[] {
  const { steps } = lane;
  const ok = (label: string): Row => ({ label, kind: "ok" });
  if (crash === "none") return steps.map(ok);
  const commit = steps.indexOf("commit");
  const publish = steps.findIndex(step => step.includes("publish"));
  const at =
    ({ before: commit, after: commit + 1 } as Record<string, number>)[crash] ??
    publish + 1;
  const done = steps.slice(0, at).map(ok);
  const rest = steps.slice(at);
  const relayRuns = lane.name === "outbox" && at > commit;
  if (relayRuns && crash === "published") {
    const redo = ["relay restarts", "relay: publish again", ...rest].map(ok);
    return [...done, { label: "✕ relay crashes", kind: "crash" }, ...redo];
  }
  const crashRow: Row = { label: "✕ service crashes", kind: "crash" };
  const after = rest.map((label): Row => ({
    label,
    kind: relayRuns ? "ok" : "skip",
  }));
  return [...done, crashRow, ...after];
}

function simulate(rows: Row[]) {
  const s = { open: false, order: "none", outbox: "none", published: 0 };
  const settle = (to: { order: string; outbox: string }) => {
    for (const key of ["order", "outbox"] as const)
      if (s[key] === "uncommitted") s[key] = to[key];
    s.open = false;
  };
  for (const { label, kind } of rows.filter(r => r.kind !== "skip")) {
    if (label === "begin") s.open = true;
    else if (label === "update order") s.order = "uncommitted";
    else if (label === "insert outbox row") s.outbox = "uncommitted";
    else if (label === "commit") settle({ order: "saved", outbox: "unsent" });
    else if (label.includes("publish")) s.published += 1;
    else if (label === "relay: mark sent") s.outbox = "sent";
    else if (kind === "crash" && s.open)
      settle({ order: "rolled back", outbox: "rolled back" });
  }
  return s;
}

function verdict(s: LaneState) {
  const saved = s.order === "saved";
  if (saved && s.published === 0) return "lost";
  if (!saved && s.published > 0) return "phantom";
  return s.published > 1 ? "dup" : "ok";
}

const runnable = (rows: Row[]) =>
  rows.filter(row => row.kind !== "skip").length;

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
  .lanes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem; }
  .lane { display: flex; flex-direction: column; border: 1px solid var(--border); padding: 0.6rem 0.7rem; min-width: 0; }
  h4 { margin: 0 0 0.5rem; font: 600 0.6875rem/1.4 var(--font-mono); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text); min-height: 2.8em; }
  ol { flex: 1; list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 0.5rem; align-items: center; height: 1.55rem; white-space: nowrap; overflow: hidden; }
  .mark { flex: none; box-sizing: border-box; width: 10px; height: 10px; border: 1px solid var(--border-strong); }
  li.ok, li.crash { color: var(--text); }
  li.ok .mark { background: var(--series-1); border-color: var(--series-1); }
  li.crash { font-weight: 600; }
  li.crash .mark { border: 2px solid var(--critical); }
  li.skip, li.todo { color: var(--muted); }
  li.skip { text-decoration: line-through; }
  li.skip .mark { border-style: dashed; }
  li.blank { visibility: hidden; }
  dl { margin: 0.6rem 0 0; padding-top: 0.5rem; border-top: 1px solid var(--border); display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.15rem 0.6rem; }
  dt { color: var(--muted); }
  dd { margin: 0; color: var(--text); }
  .verdict { margin: 0.5rem 0 0; display: flex; gap: 0.45rem; align-items: baseline; min-height: 4.5em; color: var(--text); font-weight: 600; }
  .verdict .mark { position: relative; top: 1px; }
  .verdict.lost .mark, .verdict.phantom .mark { background: var(--critical); border-color: var(--critical); }
  .verdict.dup .mark { background: var(--attention); border-color: var(--attention); }
  .verdict.wait { color: var(--muted); font-weight: 400; }
  @media (max-width: 40rem) { .lanes { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 7.5em; } h4 { min-height: 0; } }
  @media print { .controls { display: none; } }
`);

const START = "after";
const ROW = '<li><span class="mark"></span><span class="text"></span></li>';
const laneMarkup = (lane: Lane) => `
  <section class="lane" aria-label="${lane.title}">
    <h4>${lane.title}</h4>
    <ol>${ROW.repeat(Math.max(...CRASHES.map(([c]) => script(lane, c).length)))}</ol>
    <dl><dt>order</dt><dd data-k="order"></dd><dt>outbox</dt><dd data-k="outbox"></dd><dt>sent</dt><dd data-k="sent"></dd></dl>
    <p class="verdict" data-k="verdict"><span class="mark"></span><span></span></p>
  </section>`;

class OutboxCrashLanes extends HTMLElement {
  declare parts: {
    readout: HTMLElement;
    lanes: HTMLElement[];
    buttons: Record<Action, HTMLButtonElement>;
  };
  declare crash: string;
  /** The rows of each lane for the chosen crash point. */
  declare scripts: Row[][];
  /** Steps run so far. */
  declare k: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const radios = CRASHES.map(
      ([value, text]) =>
        `<label><input type="radio" name="crash" value="${value}"${value === START ? " checked" : ""}> ${text}</label>`,
    ).join("");
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Figure controls">
        <fieldset><legend>crash:</legend>${radios}</fieldset>
        <button type="button" data-action="step">step</button>
        <button type="button" data-action="end">run to end</button>
        <button type="button" data-action="reset">reset</button>
      </div>
      <p class="readout" role="status"></p>
      <div class="lanes">${LANES.map(laneMarkup).join("")}</div>`;
    this.parts = {
      readout: root.querySelector<HTMLElement>(".readout")!,
      lanes: [...root.querySelectorAll<HTMLElement>(".lane")],
      buttons: Object.fromEntries(
        [...root.querySelectorAll("button")].map(b => [b.dataset.action, b]),
      ),
    };
    this.setCrash(START);
    this.k = this.length();
    this.message = `Shown with ${this.crashText()}, run to the end. Reset, then step to watch each lane.`;
    this.render();

    root.addEventListener("change", event => {
      this.setCrash((event.target as HTMLInputElement).value);
      this.k = 0;
      this.message = `Crash point: ${this.crashText()}. Press step to run all three lanes.`;
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = button.dataset.action;
      const before = this.k;
      this.k = { reset: 0, step: this.k + 1, end: this.length() }[
        action as Action
      ];
      this.message =
        action === "reset"
          ? "Reset. Press step to run all three lanes."
          : this.describe(before);
      this.render();
    });
  }

  setCrash(crash: string) {
    this.crash = crash;
    this.scripts = LANES.map(lane => script(lane, crash));
  }

  crashText() {
    return CRASHES.find(([value]) => value === this.crash)![2];
  }

  length() {
    return Math.max(...this.scripts.map(runnable));
  }

  describe(before: number) {
    if (this.k >= this.length()) {
      const end = LANES.map(
        (lane, i) =>
          `${lane.name}: ${VERDICTS[verdict(simulate(this.scripts[i]))]}`,
      );
      return `Step ${this.k}, all lanes done. ${end.join("; ")}.`;
    }
    const parts = LANES.map((lane, i) => {
      const n = runnable(this.scripts[i]);
      if (before >= n) return `${lane.name} was done`;
      const last = this.scripts[i][Math.min(this.k, n) - 1];
      return last.kind === "crash"
        ? `${lane.name}: ${last.label.slice(2)}`
        : `${lane.name} ran ${last.label}`;
    });
    return `Step ${this.k}: ${parts.join("; ")}.`;
  }

  render() {
    const { readout, lanes, buttons } = this.parts;
    readout.textContent = this.message;
    LANES.forEach((lane, i) => {
      const rows = this.scripts[i];
      const n = runnable(rows);
      const ran = rows.slice(0, Math.min(this.k, n));
      const crashed = ran.some(row => row.kind === "crash");
      [...lanes[i].querySelectorAll("li")].forEach((li, r) => {
        const row = rows[r];
        let state = "blank";
        if (row && r < ran.length) state = row.kind;
        else if (row) state = row.kind === "skip" && crashed ? "skip" : "todo";
        li.className = state;
        li.querySelector(".text")!.textContent = row ? row.label : "";
      });
      const s = simulate(ran);
      const field = (key: string) =>
        lanes[i].querySelector(`[data-k="${key}"]`)!;
      field("order").textContent = s.order;
      field("outbox").textContent =
        lane.name === "outbox" ? s.outbox : "no outbox";
      field("sent").textContent =
        `${s.published} event${s.published === 1 ? "" : "s"}`;
      const done = this.k >= n;
      const v = verdict(s);
      field("verdict").className = `verdict ${done ? v : "wait"}`;
      field("verdict").lastElementChild!.textContent =
        `verdict: ${done ? VERDICTS[v] : "running"}`;
    });
    const end = this.k >= this.length();
    buttons.step.setAttribute("aria-disabled", String(end));
    buttons.end.setAttribute("aria-disabled", String(end));
    buttons.reset.setAttribute("aria-disabled", String(this.k === 0));
  }
}

customElements.define("gr-outbox-crash-lanes", OutboxCrashLanes);
