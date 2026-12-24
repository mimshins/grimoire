/**
 * <gr-prefix-reuse> — a prompt as a stack of six blocks. The reader moves or
 * edits a block and sees which leading blocks a prefix cache can still serve.
 * Every state is written in words, so nothing depends on color.
 *
 * No attributes. The block sizes are invented, and there is no minimum length
 * and no expiry: every sent prompt stays cached.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; there are always six rows and the readout reserves its
 * tallest message, so the figure never shifts.
 */
const BLOCKS = [
  { name: "clock", tokens: 20 },
  { name: "tools", tokens: 3000 },
  { name: "rules", tokens: 2000 },
  { name: "document", tokens: 6000 },
  { name: "history", tokens: 4000 },
  { name: "question", tokens: 100 },
];
const CLOCK = 0;
const QUESTION = 5;
const TOTAL = BLOCKS.reduce((sum, block) => sum + block.tokens, 0);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; margin-right: 0.5rem; }
  select { width: 9rem; }
  button { height: 2rem; padding: 0 0.6rem; border: 1px solid var(--border-strong); border-radius: 4px; background: var(--surface-2); color: var(--text); font: 500 0.75rem/1 var(--font-mono); cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button[aria-disabled="true"] { color: var(--muted); cursor: not-allowed; }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; }
  th, td { padding: 0.35rem 0.4rem; text-align: left; font-weight: 400; white-space: nowrap; border: 0; background: none; }
  thead th { color: var(--muted); font-size: 0.6875rem; text-transform: uppercase; }
  .block { width: 8.5rem; }
  .size { width: 4.5rem; text-align: right; }
  tbody th { color: var(--text); }
  tbody td.state { border-left: 4px solid var(--border); white-space: normal; height: 3em; }
  tbody tr.hit td.state { border-left-color: var(--series-1); color: var(--text); font-weight: 600; }
  tbody tr.selected th { text-decoration: underline; text-underline-offset: 0.25em; }
  @media (max-width: 34rem) { .block { width: 6rem; } .size { width: 3.4rem; } th, td { padding-inline: 0.2rem; } .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>block <select></select></label>
    <button type="button" data-act="up">move up</button>
    <button type="button" data-act="down">move down</button>
    <button type="button" data-act="edit">edit it</button>
    <button type="button" data-act="send">send request</button>
    <button type="button" data-act="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <table aria-label="The next request, in the order the model reads it">
    <thead><tr><th class="block">next request</th><th class="size">tokens</th><th>what happens</th></tr></thead>
    <tbody></tbody>
  </table>`;

const count = (n: number) => n.toLocaleString("en-US");

class PrefixReuse extends HTMLElement {
  declare select: HTMLSelectElement;
  declare readout: HTMLElement;
  declare rows: HTMLTableRowElement[];
  declare buttons: Record<string, HTMLButtonElement>;
  declare order: number[];
  declare versions: number[];
  declare sent: string[][];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.select = root.querySelector("select")!;
    this.select.innerHTML = BLOCKS.map(
      (block, i) => `<option value="${i}">${block.name}</option>`,
    ).join("");
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    const body = root.querySelector("tbody")!;
    body.innerHTML =
      `<tr><th scope="row"></th><td class="size"></td><td class="state"></td></tr>`.repeat(
        BLOCKS.length,
      );
    this.rows = [...body.rows];
    this.buttons = Object.fromEntries(
      [...root.querySelectorAll("button")].map(button => [
        button.dataset.act!,
        button,
      ]),
    );
    this.select.addEventListener("change", () => this.render());
    root.addEventListener("click", event => {
      const act = (event.target as Element).closest("button")?.dataset.act;
      if (act) this.act(act);
    });
    this.reset();
  }

  signature() {
    return this.order.map(id => `${id}:${this.versions[id]}`);
  }

  reset() {
    this.order = BLOCKS.map((_, i) => i);
    this.versions = BLOCKS.map(() => 1);
    this.sent = [this.signature()];
    // The next request carries a new clock reading and a new question.
    this.versions[CLOCK]++;
    this.versions[QUESTION]++;
    this.select.value = String(CLOCK);
    this.render(
      "The last request used this order. The clock moved since then, so the first block differs and nothing is reused.",
    );
  }

  /** Leading blocks that match some earlier request exactly. */
  reused() {
    const now = this.signature();
    let best = 0;
    for (const past of this.sent) {
      let n = 0;
      while (n < now.length && past[n] === now[n]) n++;
      best = Math.max(best, n);
    }
    return best;
  }

  act(act: string) {
    if (act === "reset") return this.reset();
    const id = Number(this.select.value);
    const at = this.order.indexOf(id);
    const { name } = BLOCKS[id];
    let done: string;
    if (act === "send") {
      this.sent.push(this.signature());
      this.versions[CLOCK]++;
      this.versions[QUESTION]++;
      done =
        "Sent, and this prompt is now cached. The next request has a new clock and question.";
    } else if (act === "edit") {
      this.versions[id]++;
      done = `You edited the ${name} block.`;
    } else {
      const to = act === "up" ? at - 1 : at + 1;
      if (to < 0 || to >= this.order.length) return;
      [this.order[at], this.order[to]] = [this.order[to], this.order[at]];
      done = `You moved the ${name} block ${act}.`;
    }
    this.render(done);
  }

  render(
    done = `The ${BLOCKS[Number(this.select.value)].name} block is selected.`,
  ) {
    const hits = this.reused();
    const selected = Number(this.select.value);
    let tokens = 0;
    for (const [i, row] of this.rows.entries()) {
      const id = this.order[i];
      const [name, size, state] = row.cells;
      name.textContent = BLOCKS[id].name;
      size.textContent = count(BLOCKS[id].tokens);
      state.textContent =
        i < hits
          ? "read from cache"
          : i === hits
            ? "first difference"
            : "after it, so computed";
      row.classList.toggle("hit", i < hits);
      row.classList.toggle("selected", id === selected);
      if (i < hits) tokens += BLOCKS[id].tokens;
    }
    const at = this.order.indexOf(selected);
    this.buttons.up.setAttribute("aria-disabled", String(at === 0));
    this.buttons.down.setAttribute(
      "aria-disabled",
      String(at === this.order.length - 1),
    );
    this.readout.textContent = `${done} The cache serves ${count(tokens)} of ${count(TOTAL)} tokens.`;
  }
}

customElements.define("gr-prefix-reuse", PrefixReuse);
