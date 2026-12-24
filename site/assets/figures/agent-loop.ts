/**
 * <gr-agent-loop> — steps through a scripted agent run on a small task. Each
 * step is one model call or the tools it asked for; the message list grows, the
 * input tokens of every call add up, and a turn limit can stop the run early.
 *
 * Attributes: `limit` (initial turn limit: 2, 3, 4, 5 or 8).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; the list reserves a row for the longest run and the
 * readout its tallest message, so the figure never shifts.
 */
const PREFIX = 1000; // toy tokens: system prompt, tool definitions, task
const LIMITS = [2, 3, 4, 5, 8];

/** A tool call: its letter, what is asked, what comes back, the result size. */
type Call = [string, string, string, number];

const FIXABLE: Call[][] = [
  [["A", "run_tests()", "1 test fails in parse_date", 400]],
  [
    ["B", "read(dates.py)", "file text", 900],
    ["C", "read(dates_test.py)", "file text", 600],
  ],
  [["D", "edit(dates.py)", "saved", 100]],
  [["E", "run_tests()", "all tests pass", 200]],
  [],
];

// The stuck test: the same call with the same result, turn after turn.
const STUCK: Call[][] = Array.from({ length: 8 }, (_, i) => [
  ["ABCDEFGH"[i], "run_tests()", "TimeoutError", 300],
]);

const ROWS = 1 + 2 * 8;
const CALL_TOKENS = 100;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .readout { margin: 0 0 0.75rem; min-height: 4.5em; color: var(--text); }
  dl { display: flex; flex-wrap: wrap; gap: 0.25rem 1.5rem; margin: 0 0 0.75rem; }
  dl div { display: flex; gap: 0.5rem; }
  dt { color: var(--muted); }
  dd { margin: 0; min-width: 6ch; color: var(--text); font-weight: 600; }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr) 3rem; gap: 0.5rem; height: 1.6rem; align-items: center; border-bottom: 1px solid var(--border); }
  li span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  li span:first-child { color: var(--muted); }
  li span:last-child { text-align: right; }
  li.new span { color: var(--text); font-weight: 600; }
  li.empty span { visibility: hidden; }
  @media (max-width: 34rem) { .readout { min-height: 7.5em; } li { grid-template-columns: 3.8rem minmax(0, 1fr) 2.6rem; font-size: 0.6875rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="step">step</button>
    <button type="button" data-action="reset">reset</button>
    <label>turn limit <select data-name="limit">${LIMITS.map(n => `<option>${n}</option>`).join("")}</select></label>
    <label>the tool <select data-name="tool"><option value="fixable">test can be fixed</option><option value="stuck">test is stuck</option></select></label>
  </div>
  <p class="readout" role="status"></p>
  <dl>
    <div><dt>turns</dt><dd></dd></div>
    <div><dt>input this call</dt><dd></dd></div>
    <div><dt>input so far</dt><dd></dd></div>
  </dl>
  <ol aria-label="Messages in the loop"></ol>`;

class AgentLoop extends HTMLElement {
  declare button: HTMLButtonElement;
  declare limit: HTMLSelectElement;
  declare tool: HTMLSelectElement;
  declare readout: HTMLElement;
  declare counts: HTMLElement[];
  declare rows: HTMLLIElement[];
  /** Role, text and size of each message. */
  declare messages: [string, string, number][];
  declare added: number;
  declare turn: number;
  /** Calls from the last reply that have no result yet. */
  declare pending: Call[];
  declare last: number;
  declare total: number;
  declare done: boolean;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.button = root.querySelector<HTMLButtonElement>(
      '[data-action="step"]',
    )!;
    [this.limit, this.tool] = root.querySelectorAll("select");
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.counts = [...root.querySelectorAll("dd")];
    const list = root.querySelector("ol")!;
    list.innerHTML = "<li><span></span><span></span><span></span></li>".repeat(
      ROWS,
    );
    this.rows = [...list.querySelectorAll("li")];
    const asked = Number(this.getAttribute("limit"));
    this.limit.value = String(LIMITS.includes(asked) ? asked : 8);
    this.reset();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      if (button.dataset.action === "reset") this.reset();
      else if (!this.done) this.step();
    });
    root.addEventListener("change", () => this.reset());
  }

  reset() {
    this.messages = [["user", "Make the failing test pass", 50]];
    this.added = 0;
    this.turn = 0;
    this.pending = [];
    this.last = 0;
    this.total = 0;
    this.done = false;
    this.message = "Press step to make the first model call.";
    this.render();
  }

  step() {
    const before = this.messages.length;
    if (this.pending.length) this.runTools();
    else this.callModel();
    this.added = this.messages.length - before;
    this.render();
  }

  callModel() {
    const script = this.tool.value === "stuck" ? STUCK : FIXABLE;
    this.last = this.messages.reduce((sum, m) => sum + m[2], PREFIX - 50);
    this.total += this.last;
    this.pending = script[this.turn];
    this.turn += 1;
    if (!this.pending.length) {
      this.messages.push(["assistant", "Fixed. All tests pass.", CALL_TOKENS]);
      this.done = true;
      this.message = `Model call ${this.turn} asked for no tool, so the loop ends: done.`;
      return;
    }
    for (const [id, call] of this.pending) {
      this.messages.push([`call ${id}`, call, CALL_TOKENS]);
    }
    this.message = `Model call ${this.turn} sent ${this.last.toLocaleString("en-US")} tokens and asked for ${this.pending.length === 1 ? "1 tool call" : `${this.pending.length} tool calls`}. Step again to run ${this.pending.length === 1 ? "it" : "them"}.`;
  }

  runTools() {
    for (const [id, , result, size] of this.pending) {
      this.messages.push([`result ${id}`, result, size]);
    }
    const count = this.pending.length;
    this.pending = [];
    const stuck = this.tool.value === "stuck";
    const repeat =
      stuck && this.turn > 1
        ? ` The same call has now returned the same result ${this.turn} times.`
        : "";
    if (this.turn >= Number(this.limit.value)) {
      this.done = true;
      this.message = `Turn limit ${this.turn} reached, so the loop stops with no final answer. Every call has a result.${repeat}`;
      return;
    }
    this.message = `${count === 1 ? "1 result was" : `${count} results were`} appended. The next call sends the whole list again.${repeat}`;
  }

  render() {
    const format = (n: number) => n.toLocaleString("en-US");
    const limit = this.limit.value;
    const values = [
      `${this.turn} of ${limit}`,
      format(this.last),
      format(this.total),
    ];
    for (const [i, cell] of this.counts.entries()) {
      cell.textContent = values[i];
    }
    for (const [i, row] of this.rows.entries()) {
      const entry = this.messages[i];
      row.classList.toggle("empty", !entry);
      row.classList.toggle(
        "new",
        Boolean(entry) && i >= this.messages.length - this.added,
      );
      const [role, text, size] = entry ?? ["-", "-", 0];
      const spans = row.children;
      spans[0].textContent = role;
      spans[1].textContent = text;
      spans[2].textContent = format(size);
    }
    this.readout.textContent = this.message;
    this.button.setAttribute("aria-disabled", String(this.done));
  }
}

customElements.define("gr-agent-loop", AgentLoop);
