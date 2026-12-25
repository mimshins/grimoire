/**
 * <gr-value-owner> — one name field used in three ownership modes. Type, then
 * let the parent change its value, and see which copy the field shows. The two
 * boxes state in text what the parent and the component each hold.
 *
 * Attributes: `mode` (`controlled`, `uncontrolled`, or `mixed`).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const MODES = {
  uncontrolled: "Uncontrolled",
  controlled: "Controlled",
  mixed: "Mixed (broken)",
};
type Mode = keyof typeof MODES;

const INTRO: Record<Mode, string> = {
  uncontrolled:
    "The component keeps the name. The parent only gave it a starting value.",
  controlled:
    "The parent keeps the name. The component only shows it and reports typing.",
  mixed:
    "The component keeps a copy, and refreshes it only when the parent's value changes.",
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label.mode { display: inline-flex; gap: 0.4rem; align-items: center; }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
  section { border: 1px solid var(--border-strong); padding: 0.75rem; min-width: 0; }
  h4 { margin: 0 0 0.5rem; font: 600 0.75rem var(--font-mono); color: var(--text); text-transform: uppercase; letter-spacing: 0.08em; }
  p { margin: 0; }
  .value { display: block; height: 1.5em; margin-bottom: 0.5rem; color: var(--text); white-space: pre; overflow: hidden; }
  .field { display: block; }
  input { box-sizing: border-box; width: 100%; margin-top: 0.25rem; font: 1rem var(--font-mono); padding: 0.35rem 0.5rem; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); border-radius: 4px; }
  .match { min-height: 3em; margin-top: 0.5rem; }
  .readout { margin-top: 1rem; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="reset">parent: set Ada</button>
    <button type="button" data-action="load">parent: set Grace</button>
    <button type="button" data-action="remount">remount</button>
    <label class="mode">mode <select>${Object.entries(MODES)
      .map(([value, text]) => `<option value="${value}">${text}</option>`)
      .join("")}</select></label>
  </div>
  <div class="stage">
    <section>
      <h4>Parent</h4>
      <p>value it passes down:</p>
      <span class="value" data-part="parent"></span>
    </section>
    <section>
      <h4>Name field component</h4>
      <p>its own copy:</p>
      <span class="value" data-part="copy"></span>
      <label class="field">Name on screen<input maxlength="14" autocomplete="off" spellcheck="false"></label>
      <p class="match"></p>
    </section>
  </div>
  <p class="readout" role="status"></p>`;

class ValueOwner extends HTMLElement {
  declare mode: Mode;
  /** The value the parent holds and passes down. */
  declare parent: string;
  /** The component's own state. Unused in controlled mode. */
  declare copy: string;
  /** The last value the mixed component saw from its parent. */
  declare seen: string;
  declare input: HTMLInputElement;
  declare output: Record<"parent" | "copy" | "match" | "readout", HTMLElement>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const find = (selector: string) =>
      root.querySelector<HTMLElement>(selector)!;
    this.input = root.querySelector("input")!;
    this.output = {
      parent: find('[data-part="parent"]'),
      copy: find('[data-part="copy"]'),
      match: find(".match"),
      readout: find(".readout"),
    };
    const select = root.querySelector("select")!;
    const asked = this.getAttribute("mode") ?? "";
    select.value = Object.hasOwn(MODES, asked) ? asked : "mixed";
    this.start(select.value as Mode);

    select.addEventListener("change", () => this.start(select.value as Mode));
    this.input.addEventListener("input", () => this.type());
    root.addEventListener("click", event => {
      const action = (event.target as Element).closest("button")?.dataset
        .action;
      if (action === "remount") this.remount();
      else if (action) this.set(action === "reset" ? "Ada" : "Grace");
    });
  }

  start(mode: Mode) {
    this.mode = mode;
    this.parent = this.copy = this.seen = "Ada";
    this.render(`${INTRO[mode]} Type in the box, then use a parent button.`);
  }

  type() {
    const typed = this.input.value;
    if (this.mode === "controlled") {
      this.parent = typed;
      this.render("The field reported your typing, and the parent stored it.");
    } else {
      this.copy = typed;
      this.render(
        "Only the component's copy changed. The parent's value did not.",
      );
    }
  }

  /** The parent changes its own value and passes it down again. */
  set(value: string) {
    const changed = value !== this.parent;
    this.parent = value;
    let message = `Parent passed "${value}", and the field shows it.`;
    if (this.mode === "uncontrolled") {
      message = `Parent passed "${value}". The field keeps its own copy and ignores it.`;
    } else if (this.mode === "mixed") {
      if (value !== this.seen) {
        this.copy = this.seen = value;
        message = `Parent's value changed to "${value}", so the field overwrote its copy. Any typing is gone.`;
      } else {
        message = `Parent set "${value}" again. Nothing changed for the field, so your typing stays.`;
      }
    } else if (!changed) {
      message = `Parent already holds "${value}", which is what the field shows.`;
    }
    this.render(message);
  }

  remount() {
    const lost = this.mode !== "controlled" && this.copy !== this.parent;
    this.copy = this.seen = this.parent;
    this.render(
      `A new instance started from the parent's value. ${lost ? "The typed copy is gone." : "Nothing on screen was lost."}`,
    );
  }

  render(message: string) {
    const controlled = this.mode === "controlled";
    const shown = controlled ? this.parent : this.copy;
    // Assigning an equal value could move the caret, so write only on a change.
    if (this.input.value !== shown) this.input.value = shown;
    this.output.parent.textContent = `"${this.parent}"`;
    this.output.copy.textContent = controlled ? "none" : `"${this.copy}"`;
    this.output.match.textContent =
      shown === this.parent
        ? "Screen and parent agree."
        : "Screen and parent disagree.";
    this.output.readout.textContent = message;
  }
}

customElements.define("gr-value-owner", ValueOwner);
