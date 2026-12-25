/**
 * <gr-history-stack> — the history stack of a small app. Push, replace, Back
 * and Forward change a list of entries, and the figure always says where Back
 * would go. A simulation: it never touches the real history of the page.
 *
 * Authoring contract for interactive figures: docs/figures.md. The list has a
 * row for every possible entry, so the figure never shifts.
 */
const MAX = 7;
const COLORS = ["", "red", "blue"];
const OUTSIDE = "search.example";

type Action = "open" | "push" | "replace" | "back" | "forward" | "reset";

const colorOf = (url: string) => url.split("?color=")[1] ?? "";
const withColor = (path: string, color: string) =>
  color ? `${path}?color=${color}` : path;
const isList = (url: string) => url.split("?")[0] === "/shoes";

const screenOf = (url: string) => {
  if (url === OUTSIDE) return "another website. Your app is gone";
  const color = colorOf(url) || "all colors";
  return isList(url) ? `shoe list, ${color}` : "one shoe, in detail";
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  p { margin: 0 0 0.6rem; }
  .screen { color: var(--text); min-height: 3em; }
  .readout { color: var(--text); min-height: 6em; margin: 0.9rem 0 0; }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  li { display: grid; grid-template-columns: 1.5em minmax(0, 1fr) 8.5em; gap: 0.5rem; padding: 0.15rem 0.4rem; border: 1px solid var(--border); color: var(--text); }
  li span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  li.here { border: 1px solid var(--accent); background: var(--surface-2); font-weight: 600; }
  li.empty { border-style: dashed; color: var(--muted); }
  .tag { text-align: right; }
  @media (max-width: 34rem) { .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="open">Open a shoe</button>
    <button type="button" data-action="push">Filter, push</button>
    <button type="button" data-action="replace">Filter, replace</button>
    <button type="button" data-action="back">← Back</button>
    <button type="button" data-action="forward">Forward →</button>
    <button type="button" data-action="reset">Reset</button>
  </div>
  <p class="screen"></p>
  <ol aria-label="History stack, oldest entry first"></ol>
  <p class="readout" role="status"></p>`;

class HistoryStack extends HTMLElement {
  declare stack: string[];
  declare index: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.reset();
    this.render();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.act(button.dataset.action as Action);
      this.render();
    });
  }

  reset() {
    this.stack = [OUTSIDE, "/shoes"];
    this.index = 1;
    this.message =
      "You came from a search page and are on the shoe list. Change the filter, then press Back.";
  }

  can(action: Action) {
    const url = this.stack[this.index];
    const room = this.index < MAX - 1;
    if (action === "open") return room && isList(url);
    if (action === "push") return room && isList(url);
    if (action === "replace") return isList(url);
    if (action === "back") return this.index > 0;
    if (action === "forward") return this.index < this.stack.length - 1;
    return true;
  }

  push(url: string, what: string) {
    const dropped = this.stack.length - this.index - 1;
    this.stack = [...this.stack.slice(0, this.index + 1), url];
    this.index++;
    const lost = dropped
      ? ` The ${dropped} forward ${dropped === 1 ? "entry is" : "entries are"} gone.`
      : "";
    this.message = `${what} pushed a new entry, ${url}.${lost}`;
  }

  act(action: Action) {
    if (action === "reset") return this.reset();
    const url = this.stack[this.index];
    const next = COLORS[(COLORS.indexOf(colorOf(url)) + 1) % COLORS.length];
    if (action === "open") {
      this.push(withColor("/shoes/7", colorOf(url)), "Opening a shoe");
    } else if (action === "push") {
      this.push(withColor("/shoes", next), "The filter");
    } else if (action === "replace") {
      this.stack[this.index] = withColor("/shoes", next);
      this.message = `The filter replaced the current entry with ${this.stack[this.index]}. The stack did not grow.`;
    } else {
      this.index += action === "back" ? -1 : 1;
      const now = this.stack[this.index];
      this.message = `${action === "back" ? "Back" : "Forward"} moved to ${now}. You see ${screenOf(now)}.`;
    }
  }

  render() {
    const root = this.shadowRoot!;
    const url = this.stack[this.index];
    const behind = this.stack[this.index - 1];
    root.querySelector(".screen")!.textContent =
      `Screen: ${screenOf(url)}. ${behind ? `Back would show ${screenOf(behind)}.` : "Back has nowhere to go here."}`;
    root.querySelector("ol")!.innerHTML = Array.from(
      { length: MAX },
      (_, i) => {
        const entry = this.stack[i];
        if (!entry) {
          return `<li class="empty"><span>${i + 1}</span><span>empty</span><span></span></li>`;
        }
        const here = i === this.index;
        let tag = "";
        if (here) tag = "you are here";
        else if (i === this.index - 1) tag = "Back";
        else if (i === this.index + 1) tag = "Forward";
        return `<li class="${here ? "here" : ""}"${here ? ' aria-current="true"' : ""}><span>${i + 1}</span><span>${entry}</span><span class="tag">${tag}</span></li>`;
      },
    ).join("");
    root.querySelector(".readout")!.textContent = this.message;
    for (const button of root.querySelectorAll("button")) {
      button.setAttribute(
        "aria-disabled",
        String(!this.can(button.dataset.action as Action)),
      );
    }
  }
}

customElements.define("gr-history-stack", HistoryStack);
