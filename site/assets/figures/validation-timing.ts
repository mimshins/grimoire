/**
 * <gr-validation-timing> — one email field and three moments to check it. The
 * reader types (or has an address typed) and compares which rule showed an
 * error before the address could be right.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every line that
 * changes has a reserved height, so the figure never shifts.
 */
const COMPLETE = /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)*\.[^@\s.]{2,}$/;
const GOOD = "ana@example.org";
const NO_DOT = "ana@example";
const RULES = ["On each key", "On leaving the field", "On submit"];

function problem(value: string) {
  if (value === "") return "Enter your email address";
  if (!value.includes("@")) return "The address needs an @";
  return "The address needs an ending, like .org";
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: inherit; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); padding: 0.35rem 0.7rem; min-height: 2rem; cursor: pointer; }
  button[aria-disabled="true"] { color: var(--muted); border-style: dashed; cursor: default; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: block; color: var(--text); font-weight: 600; margin-bottom: 0.3rem; }
  input { box-sizing: border-box; width: 100%; max-width: 24rem; font: 1rem var(--font-mono); color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); padding: 0.45rem 0.6rem; }
  ul { list-style: none; margin: 1rem 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 0.75rem; }
  li { border: 1px solid var(--border); padding: 0.6rem; }
  li.shown { border: 2px solid var(--warning); padding: calc(0.6rem - 1px); }
  h4 { margin: 0 0 0.4rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  li p { margin: 0; }
  .message { min-height: 4.5em; color: var(--text); }
  .count { margin-top: 0.4rem; min-height: 3em; }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-act="good">Type ${GOOD}</button>
    <button type="button" data-act="nodot">Type ${NO_DOT}</button>
    <button type="button" data-act="leave">Leave the field</button>
    <button type="button" data-act="submit">Submit</button>
    <button type="button" data-act="reset">Reset</button>
  </div>
  <form novalidate>
    <label for="email">Email</label>
    <input id="email" type="text" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false">
  </form>
  <ul>${RULES.map(name => `<li><h4>${name}</h4><p class="message"></p><p class="count"></p></li>`).join("")}</ul>
  <p class="readout" role="status"></p>`;

class ValidationTiming extends HTMLElement {
  private input!: HTMLInputElement;
  private typed = 0;
  private left = false;
  private submitted = false;
  private counts = [0, 0, 0];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.input = root.querySelector("input")!;
    this.input.addEventListener("input", () => {
      this.key();
      this.draw("You typed.");
    });
    this.input.addEventListener("blur", () => this.leave());
    root.querySelector("form")!.addEventListener("submit", event => {
      event.preventDefault();
      this.submit();
    });
    root.querySelector(".controls")!.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const act = button.dataset["act"];
      if (act === "good") this.type(GOOD);
      else if (act === "nodot") this.type(NO_DOT);
      else if (act === "leave") this.leave();
      else if (act === "submit") this.submit();
      else {
        this.clear();
        this.draw("Reset.");
      }
    });
    this.draw("");
  }

  private clear() {
    this.input.value = "";
    this.typed = 0;
    this.left = this.submitted = false;
    this.counts = [0, 0, 0];
  }

  /** Whether each rule has an error on screen for the current value. */
  private shown() {
    const bad = !COMPLETE.test(this.input.value);
    return [this.typed > 0 && bad, this.left && bad, this.submitted && bad];
  }

  private key() {
    this.typed += 1;
    this.shown().forEach((on, i) => {
      if (on) this.counts[i]! += 1;
    });
  }

  private type(text: string) {
    this.clear();
    for (const character of text) {
      this.input.value += character;
      this.key();
    }
    this.draw(`Typed ${text}, one key at a time.`);
  }

  private leave() {
    // An empty field that was only passed through gets no message.
    if (this.input.value === "" || this.left) return;
    this.left = true;
    this.draw("You left the field.");
  }

  private submit() {
    this.submitted = true;
    this.draw("You submitted.");
  }

  private draw(what: string) {
    const root = this.shadowRoot!;
    const value = this.input.value;
    const shown = this.shown();
    root.querySelectorAll("li").forEach((card, i) => {
      card.classList.toggle("shown", shown[i]!);
      card.querySelector(".message")!.textContent = shown[i]
        ? `✕ Error: ${problem(value)}`
        : "No message";
      card.querySelector(".count")!.textContent =
        `Keys typed under an error: ${this.counts[i]}`;
    });
    const disable = (act: string, off: boolean) =>
      root
        .querySelector(`[data-act="${act}"]`)!
        .setAttribute("aria-disabled", String(off));
    disable("leave", value === "" || this.left);
    disable("reset", value === "" && !this.submitted && this.typed === 0);
    const [a, b, c] = this.counts;
    const on = shown.filter(Boolean).length;
    let text =
      "Nothing typed yet. Have an address typed for you, or type your own.";
    if (what) {
      const state = COMPLETE.test(value)
        ? "The address is complete."
        : "The address is not complete.";
      text = `${what} ${state} Rules showing an error now: ${on} of 3. Keys typed under an error: ${a} on each key, ${b} on leaving, ${c} on submit.`;
    }
    root.querySelector(".readout")!.textContent = text;
  }
}

customElements.define("gr-validation-timing", ValidationTiming);
