/**
 * <gr-concurrent-edit> — two people insert one letter each into the same word,
 * at the same time. Pick how the changes travel, step through the messages, and
 * compare the three copies. New letters are underlined, and the readout says
 * whether the copies agree.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Who = "ann" | "ben";
type Method = "save" | "check" | "raw" | "transform" | "ids";
type Edit = { at: number; letter: string; after: string };

const BASE = "cat";
const EDITS: Record<Who, Edit> = {
  ann: { at: 2, letter: "r", after: "a" },
  ben: { at: 3, letter: "s", after: "t" },
};
const NAMES: Record<Who, string> = { ann: "Ann", ben: "Ben" };
const METHODS: Record<Method, string> = {
  save: "save the whole text",
  check: "save with a version check",
  raw: "send positions unchanged",
  transform: "send positions, transformed",
  ids: "send character IDs",
};

const insert = (text: string, at: number, letter: string) =>
  text.slice(0, at) + letter + text.slice(at);
const own = (who: Who) => insert(BASE, EDITS[who].at, EDITS[who].letter);
/** Moves `edit` one step right when `done` put a letter before it. */
const transformed = (edit: Edit, done: Edit) =>
  done.at < edit.at ? edit.at + 1 : edit.at;

/** The three copies after `step` messages, for one method and arrival order. */
function copies(method: Method, first: Who, step: number) {
  const second: Who = first === "ann" ? "ben" : "ann";
  const a = EDITS[first];
  const b = EDITS[second];
  const screen: Record<Who, string> = { ann: own("ann"), ben: own("ben") };
  let server = step === 0 ? BASE : own(first);
  if (step >= 2) {
    if (method === "save") server = own(second);
    if (method === "raw") server = insert(server, b.at, b.letter);
    if (method === "transform")
      server = insert(server, transformed(b, a), b.letter);
    if (method === "ids") server = "carts";
  }
  if (step === 3) {
    if (method === "save" || method === "check") {
      screen.ann = server;
      screen.ben = server;
    } else if (method === "raw") {
      screen[first] = insert(own(first), b.at, b.letter);
      screen[second] = insert(own(second), a.at, a.letter);
    } else if (method === "transform") {
      screen[first] = insert(own(first), transformed(b, a), b.letter);
      screen[second] = insert(own(second), transformed(a, b), a.letter);
    } else {
      screen.ann = server;
      screen.ben = server;
    }
  }
  return { ann: screen.ann, server, ben: screen.ben };
}

function message(method: Method, who: Who) {
  const { at, letter, after } = EDITS[who];
  if (method === "save") return `sends "${own(who)}"`;
  if (method === "check") return `sends "${own(who)}", read at v7`;
  if (method === "ids") return `sends ${letter} after ${after}`;
  return `sends ${letter} at position ${at}`;
}

function explain(method: Method, first: Who, step: number) {
  const second: Who = first === "ann" ? "ben" : "ann";
  const one = NAMES[first];
  const two = NAMES[second];
  if (step === 0)
    return "Both typed one letter into “cat”. Nothing has reached the server yet.";
  if (step === 1)
    return `${one}'s change reaches the server first, and the server applies it.`;
  if (step === 2) {
    if (method === "save")
      return `${two}'s save replaces the whole text. ${one}'s letter is gone.`;
    if (method === "check")
      return `The server is at v8 and ${two} read v7, so it rejects ${two}'s save.`;
    if (method === "raw")
      return `The server inserts ${two}'s letter at the old position, without adjusting it.`;
    if (method === "transform")
      return transformed(EDITS[second], EDITS[first]) === EDITS[second].at
        ? `${one}'s letter went in after ${two}'s place, so ${two}'s position stays.`
        : `The server first moves ${two}'s position to account for ${one}'s letter.`;
    return `“After ${EDITS[second].after}” still names the right place, so nothing needs adjusting.`;
  }
  const { ann, server, ben } = copies(method, first, step);
  if (method === "save")
    return `All copies agree on “${server}”, but ${one}'s letter was lost without a word.`;
  if (method === "check")
    return `All copies agree on “${server}”. ${two} was told, and must type the letter again.`;
  if (ann === server && server === ben)
    return `All copies agree on “${server}”. Both letters survive.`;
  return `The copies disagree: Ann “${ann}”, server “${server}”, Ben “${ben}”.`;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-grid; gap: 0.25rem; max-width: 100%; }
  select { width: 17rem; max-width: 100%; }
  ul { list-style: none; margin: 0 0 0.9rem; padding: 0; display: grid; gap: 0.6rem; }
  li { display: grid; grid-template-columns: 5rem 9rem minmax(0, 1fr); gap: 0.25rem 0.75rem; align-items: center; }
  .word { display: flex; }
  .cell { width: 1.6rem; height: 1.9rem; display: grid; place-items: center; box-sizing: border-box; border: 1px solid var(--border-strong); margin-right: -1px; color: var(--text); font-size: 0.9rem; }
  .cell.new { text-decoration: underline; text-underline-offset: 3px; font-weight: 700; background: var(--surface-2); }
  .note { min-height: 3em; display: flex; align-items: center; }
  .readout { margin: 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) {
    li { grid-template-columns: 5rem minmax(0, 1fr); }
    .note { grid-column: 1 / -1; min-height: 1.5em; }
    .readout { min-height: 7.5em; }
  }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>changes travel as <select>${Object.entries(METHODS)
      .map(([value, text]) => `<option value="${value}">${text}</option>`)
      .join("")}</select></label>
    <button type="button" data-action="order"></button>
    <button type="button" data-action="step">next step</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <ul aria-label="The three copies of the word">
    ${["Ann", "Server", "Ben"]
      .map(
        name =>
          `<li><span>${name}</span><span class="word"></span><span class="note"></span></li>`,
      )
      .join("")}
  </ul>
  <p class="readout" role="status"></p>`;

class ConcurrentEdit extends HTMLElement {
  declare method: Method;
  declare first: Who;
  declare step: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = this.getAttribute("method") ?? "";
    this.method = Object.hasOwn(METHODS, asked) ? (asked as Method) : "raw";
    this.first = "ann";
    this.step = 0;
    const select = root.querySelector("select")!;
    select.value = this.method;
    select.addEventListener("change", () => {
      this.method = select.value as Method;
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = button.dataset.action;
      if (action === "step") this.step++;
      if (action === "reset") this.step = 0;
      if (action === "order") this.first = this.first === "ann" ? "ben" : "ann";
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const state = copies(this.method, this.first, this.step);
    const texts = [state.ann, state.server, state.ben];
    const notes = [
      message(this.method, "ann"),
      this.method === "check"
        ? `holds v${this.step === 0 ? 7 : 8}`
        : "keeps the shared copy",
      message(this.method, "ben"),
    ];
    root.querySelectorAll("li").forEach((row, i) => {
      row.querySelector(".word")!.replaceChildren(
        ...[...texts[i]!].map(letter => {
          const cell = document.createElement("span");
          cell.className = BASE.includes(letter) ? "cell" : "cell new";
          cell.textContent = letter;
          return cell;
        }),
      );
      row.querySelector(".note")!.textContent = notes[i]!;
    });
    root.querySelector('[data-action="order"]')!.textContent =
      `first to arrive: ${NAMES[this.first]}`;
    root
      .querySelector('[data-action="step"]')!
      .setAttribute("aria-disabled", String(this.step === 3));
    root.querySelector(".readout")!.textContent =
      `Step ${this.step} of 3. ${explain(this.method, this.first, this.step)}`;
  }
}

customElements.define("gr-concurrent-edit", ConcurrentEdit);
