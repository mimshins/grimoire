/**
 * <gr-toolbar-focus> — a toolbar of five buttons between two fields, operated
 * with drawn keys. Three ways to wire the toolbar change how many key presses
 * cross it, and deleting the focused button shows where focus goes. The focus
 * is simulated, so the figure behaves the same on a phone and in every browser.
 *
 * Attributes: `mode` (`all`, `roving`, or `broken`).
 */
const ITEMS = ["Bold", "Italic", "Link", "List", "Quote"];
const MODES = {
  all: "every button in Tab order",
  roving: "one Tab stop + arrows",
  broken: "one Tab stop, no arrows",
};
type Mode = keyof typeof MODES;
/** An item's index, or one of the places outside the toolbar. */
type Place = number | "search" | "editor" | "body";

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); height: 2rem; min-width: 2.5rem; padding: 0 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; min-width: 0; max-width: 100%; }
  input { accent-color: var(--accent); }
  .stage { display: grid; gap: 0.6rem; }
  .bar { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 0.35rem; padding: 0.35rem; border: 1px solid var(--border-strong); }
  .place { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 4.6em; padding: 0.2rem 0; text-align: center; border: 1px solid var(--border); color: var(--text); overflow: hidden; }
  .wide { min-height: 3.4em; }
  .gone { border-style: dashed; color: var(--muted); }
  .on { outline: 3px solid var(--accent); outline-offset: -3px; }
  .note { color: var(--text-2); }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media (min-width: 34rem) { .readout { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-key="tab">Tab</button>
    <button type="button" data-key="left" aria-label="Left arrow">←</button>
    <button type="button" data-key="right" aria-label="Right arrow">→</button>
    <button type="button" data-key="delete">Delete item</button>
    <button type="button" data-key="reset">Reset</button>
    <label><input type="checkbox" checked> move focus after delete</label>
    <label>toolbar <select></select></label>
  </div>
  <div class="stage">
    <div class="place wide" data-place="search"></div>
    <div class="bar"></div>
    <div class="place wide" data-place="editor"></div>
    <div class="place wide" data-place="body"></div>
  </div>
  <p class="readout" role="status"></p>`;

class ToolbarFocus extends HTMLElement {
  declare root: ShadowRoot;
  declare mode: Mode;
  declare focusAt: Place;
  /** The item that holds the toolbar's one Tab stop, if any item does. */
  declare stop: number | null;
  declare alive: boolean[];
  declare presses: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    this.root = this.attachShadow({ mode: "open" });
    this.root.adoptedStyleSheets = [styles];
    this.root.innerHTML = TEMPLATE;
    const asked = this.getAttribute("mode") ?? "";
    this.mode = Object.hasOwn(MODES, asked) ? (asked as Mode) : "all";
    const select = this.root.querySelector("select")!;
    for (const [value, text] of Object.entries(MODES)) {
      select.add(new Option(text, value));
    }
    select.value = this.mode;
    select.addEventListener("change", () => {
      this.mode = select.value as Mode;
      this.reset();
    });
    this.root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const key = button.dataset.key;
      if (key === "reset") return this.reset();
      this.presses++;
      if (key === "tab") this.tab();
      else if (key === "delete") this.drop();
      else this.arrow(key === "left" ? -1 : 1);
      this.render();
    });
    this.reset();
  }

  reset() {
    this.focusAt = "search";
    this.stop = 0;
    this.alive = ITEMS.map(() => true);
    this.presses = 0;
    this.message = "Press Tab until focus reaches the editor.";
    this.render();
  }

  /** The items Tab can reach, in source order. */
  stops() {
    return ITEMS.flatMap((_, i) =>
      this.alive[i] && (this.mode === "all" || this.stop === i) ? [i] : [],
    );
  }

  tab() {
    const order: Place[] = ["search", ...this.stops(), "editor"];
    // From the body, this figure restarts at the top: the worst case.
    const next = order[(order.indexOf(this.focusAt) + 1) % order.length];
    this.focusAt = next;
    this.message = `Tab: focus is on ${this.name(next)}.`;
    if (next === "editor" && this.stops().length === 0) {
      this.message += " The toolbar has no Tab stop left, so Tab skipped it.";
    }
  }

  /** The next item that still exists, wrapping around. */
  step(from: number, by: 1 | -1) {
    for (let n = 1; n <= ITEMS.length; n++) {
      const i = (from + by * n + ITEMS.length * n) % ITEMS.length;
      if (this.alive[i]) return i;
    }
    return null;
  }

  arrow(by: 1 | -1) {
    if (typeof this.focusAt !== "number" || this.mode !== "roving") {
      const why =
        typeof this.focusAt !== "number"
          ? "focus is not in the toolbar"
          : "no script listens for arrows";
      this.message = `Arrow: nothing moved, because ${why}.`;
      return;
    }
    this.focusAt = this.stop = this.step(this.focusAt, by)!;
    this.message = `Arrow: focus and the Tab stop moved to ${this.name(this.focusAt)}.`;
  }

  drop() {
    const at = this.focusAt as number;
    this.alive[at] = false;
    const move = this.root.querySelector("input")!.checked;
    if (!move) {
      this.focusAt = "body";
      if (this.stop === at) this.stop = null;
      this.message = `${ITEMS[at]} is gone and nobody moved focus, so it fell to the page body.`;
      return;
    }
    const later = ITEMS.findIndex((_, i) => i > at && this.alive[i]);
    const next = later >= 0 ? later : this.alive.lastIndexOf(true);
    this.focusAt = next >= 0 ? next : "editor";
    if (this.stop === at) this.stop = next >= 0 ? next : null;
    this.message = `${ITEMS[at]} is gone. The script moved focus to ${this.name(this.focusAt)}.`;
  }

  name(place: Place) {
    if (typeof place === "number") return ITEMS[place];
    return { search: "Search", editor: "the editor", body: "the page body" }[
      place
    ];
  }

  render() {
    const stops = this.stops();
    this.root.querySelector(".bar")!.innerHTML = ITEMS.map((item, i) => {
      if (!this.alive[i]) {
        return `<div class="place gone"><span>gone</span></div>`;
      }
      const on = this.focusAt === i;
      return `<div class="place${on ? " on" : ""}"><span>${item}</span><span class="note">${stops.includes(i) ? "0" : "−1"}</span><span>${on ? "focus" : "\u00a0"}</span></div>`;
    }).join("");
    const places = { search: "Search field", editor: "Editor", body: "body" };
    for (const [place, label] of Object.entries(places)) {
      const box = this.root.querySelector(`[data-place="${place}"]`)!;
      const on = this.focusAt === place;
      box.textContent = on ? `${label} · focus` : label;
      box.classList.toggle("on", on);
    }
    this.root
      .querySelector('[data-key="delete"]')!
      .setAttribute("aria-disabled", String(typeof this.focusAt !== "number"));
    this.root.querySelector(".readout")!.textContent =
      `Key presses: ${this.presses}. ${this.message}`;
  }
}

customElements.define("gr-toolbar-focus", ToolbarFocus);
