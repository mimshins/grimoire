/**
 * <gr-context-fill> — a toy context window that fills turn by turn. Each request
 * resends the history, so the figure keeps a running total of input tokens
 * billed, and shows what a full window does under two policies: stop, or drop
 * the oldest turns. All sizes are invented for the figure.
 *
 * Authoring contract: docs/figures.md.
 */
const WINDOW = 16_000;
const FIXED = 2_000;
const MESSAGE = 200;
const ANSWER = 800;
const REASONING = 600;
const REPLY = REASONING + ANSWER;
const MAX_TURNS = 30;

type Request = {
  input: number;
  /** Past turns that are resent, their tokens, and the turns dropped. */
  kept: number;
  history: number;
  dropped: number;
  result: "ok" | "cut" | "rejected";
};

const format = (value: number) => value.toLocaleString("en-US");

function run(turns: number, keepReasoning: boolean, drop: boolean) {
  const requests: Request[] = [];
  /** Tokens each past turn leaves in the history. */
  const past: number[] = [];
  let history = 0;
  let dropped = 0;
  for (let k = 1; k <= turns; k++) {
    if (drop) {
      while (FIXED + history + MESSAGE + REPLY > WINDOW) {
        history -= past.shift()!;
        dropped++;
      }
    }
    const input = FIXED + history + MESSAGE;
    let result: Request["result"] = "ok";
    if (input > WINDOW) result = "rejected";
    else if (input + REPLY > WINDOW) result = "cut";
    requests.push({ input, kept: past.length, history, dropped, result });
    if (result === "rejected") break;
    // Reasoning comes first, so a cut reply loses answer tokens first.
    const reply = Math.min(REPLY, WINDOW - input);
    const left =
      MESSAGE + reply - (keepReasoning ? 0 : Math.min(REASONING, reply));
    past.push(left);
    history += left;
  }
  return requests;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  h4 { margin: 0 0 0.35rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  .bar { display: flex; height: 2rem; border: 1px solid var(--border-strong); }
  .bar span { flex: none; box-sizing: border-box; background: var(--c); border-right: 1px solid var(--surface); }
  .bar .reply { background: none; border: 2px dashed var(--series-4); }
  ul { list-style: none; margin: 0.6rem 0 1rem; padding: 0; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 8px minmax(0, 1fr) auto; gap: 0.5rem; align-items: center; min-height: 3em; }
  .swatch { box-sizing: border-box; width: 8px; height: 8px; background: var(--c); }
  .swatch.reply { background: none; border: 2px dashed var(--series-4); }
  .swatch.free { background: none; border: 1px solid var(--border-strong); }
  b { color: var(--text); font-weight: 600; }
  svg { display: block; width: 100%; height: 6rem; border-bottom: 1px solid var(--border-strong); border-top: 1px dashed var(--text-2); shape-rendering: crispEdges; }
  .column { fill: var(--series-1); }
  .column.cut { fill: var(--series-2); }
  .column.rejected { fill: none; stroke: var(--text); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .total { margin: 0.8rem 0 0.4rem; color: var(--text); font-size: 0.9rem; font-variant-numeric: tabular-nums; }
  .readout { margin: 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-add="1">send 1 turn</button>
    <button type="button" data-add="5">send 5 turns</button>
    <button type="button" data-add="0">reset</button>
    <label><input type="checkbox"> keep old reasoning</label>
    <label>when full <select><option value="stop">stop</option><option value="drop">drop oldest turns</option></select></label>
  </div>
  <h4>The latest request in a ${format(WINDOW)}-token window</h4>
  <div class="bar" aria-hidden="true"></div>
  <ul></ul>
  <h4>Input tokens of each request (dashed line: the window)</h4>
  <svg viewBox="0 0 ${MAX_TURNS * 10} 100" preserveAspectRatio="none" role="img"></svg>
  <p class="total"></p>
  <p class="readout" role="status"></p>`;

class ContextFill extends HTMLElement {
  declare turns: number;
  declare keepReasoning: boolean;
  declare drop: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.turns = 1;
    this.keepReasoning = false;
    this.drop = false;

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const add = Number(button.dataset.add);
      // Start from the turns actually sent, which a policy change may have cut.
      const sent = run(this.turns, this.keepReasoning, this.drop).length;
      this.turns = add === 0 ? 1 : Math.min(MAX_TURNS, sent + add);
      this.render();
    });
    root.addEventListener("change", () => {
      this.keepReasoning = root.querySelector("input")!.checked;
      this.drop = root.querySelector("select")!.value === "drop";
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const requests = run(this.turns, this.keepReasoning, this.drop);
    const turn = requests.length;
    const last = requests[turn - 1];
    const reply =
      last.result === "rejected" ? 0 : Math.min(REPLY, WINDOW - last.input);
    const free = Math.max(0, WINDOW - last.input - reply);
    const billed = requests.reduce(
      (sum, r) => sum + (r.result === "rejected" ? 0 : r.input),
      0,
    );

    // A rejected request is larger than the window, so scale the bar to it.
    const scale = Math.max(WINDOW, last.input);
    const parts = [
      { name: "system prompt and tools", tokens: FIXED, color: 1 },
      {
        name: `history: ${last.kept} turns resent, ${last.dropped} dropped`,
        tokens: last.history,
        color: 2,
      },
      { name: "new message", tokens: MESSAGE, color: 3 },
    ];
    root.querySelector(".bar")!.innerHTML =
      parts
        .map(
          p =>
            `<span style="width: ${(p.tokens / scale) * 100}%; --c: var(--series-${p.color})"></span>`,
        )
        .join("") +
      `<span class="reply" style="width: ${(reply / scale) * 100}%"></span>`;
    root.querySelector("ul")!.innerHTML =
      parts
        .map(
          p =>
            `<li><span class="swatch" style="--c: var(--series-${p.color})"></span><span>${p.name}</span><b>${format(p.tokens)}</b></li>`,
        )
        .join("") +
      `<li><span class="swatch reply"></span><span>reply: reasoning and answer</span><b>${format(reply)}</b></li>` +
      `<li><span class="swatch free"></span><span>free</span><b>${format(free)}</b></li>`;

    const svg = root.querySelector("svg")!;
    svg.setAttribute(
      "aria-label",
      `Input tokens of ${turn} requests. The latest has ${format(last.input)}.`,
    );
    svg.innerHTML = requests
      .map((r, i) => {
        const height = Math.min(100, (r.input / WINDOW) * 100);
        return `<rect class="column ${r.result}" x="${i * 10 + 1}" y="${100 - height}" width="8" height="${height}"/>`;
      })
      .join("");

    root.querySelector(".total")!.innerHTML =
      `Input billed so far: <b>${format(billed)}</b> tokens`;

    let message = `Turn ${turn} sent ${format(last.input)} input tokens and got a full reply.`;
    if (last.result === "rejected") {
      message = `Turn ${turn} is rejected: its ${format(last.input)} input tokens do not fit, so there is no reply and the conversation is stuck.`;
    } else if (last.result === "cut") {
      message = `Turn ${turn} is cut off: the input fits, but only ${format(reply)} of the ${format(REPLY)} reply tokens do.`;
    } else if (last.dropped > 0) {
      message += ` The model can no longer see the oldest ${last.dropped} turns.`;
    }
    root.querySelector(".readout")!.textContent = message;

    const done = last.result === "rejected" || turn >= MAX_TURNS;
    for (const button of root.querySelectorAll("button")) {
      if (button.dataset.add !== "0") {
        button.setAttribute("aria-disabled", String(done));
      }
    }
  }
}

customElements.define("gr-context-fill", ContextFill);
