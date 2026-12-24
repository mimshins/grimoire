/**
 * <gr-crash-resume> — one toy agent run of six tool calls. Pick the step and
 * the moment of a crash, then compare three ways to recover by counting what
 * ran twice. It assumes the agent asks for the same calls after the crash.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every step has a
 * row in every state and the readout reserves its height, so nothing moves.
 */
type Kind = "read" | "set" | "add";
type Step = { text: string; kind: Kind; done: string };

const STEPS: readonly Step[] = [
  { text: "Read the order", kind: "read", done: "read" },
  { text: "Check the policy", kind: "read", done: "read" },
  { text: "Mark as returned", kind: "set", done: "marked" },
  { text: "Refund the money", kind: "add", done: "refund" },
  { text: "Email the customer", kind: "add", done: "email" },
  { text: "Close the ticket", kind: "set", done: "closed" },
];

const MODES = [
  ["restart", "Restart"],
  ["checkpoint", "Checkpoint"],
  ["keys", "Checkpoint + keys"],
] as const;
type Mode = (typeof MODES)[number][0];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .readout { margin: 0 0 0.9rem; min-height: 3em; color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) 3.5rem 9.5rem; gap: 0.5rem; align-items: center; min-height: 3.4em; padding: 0.15rem 0.4rem; border: 1px solid transparent; border-bottom-color: var(--border); }
  li.crash { border: 1px dashed var(--text); }
  .name { color: var(--text); }
  .tag { display: block; color: var(--muted); min-height: 1.5em; }
  .calls { display: flex; gap: 0.25rem; }
  .call { width: 0.8rem; height: 0.8rem; border: 1px solid var(--series-1); background: var(--series-1); }
  .call.again { background: transparent; }
  li.twice .effect { color: var(--text); font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
  @media (max-width: 30rem) { li { grid-template-columns: minmax(0, 1fr) 2.25rem 6.75rem; gap: 0.35rem; padding-inline: 0.2rem; } .readout { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Recovery method and crash point">
    ${MODES.map(([mode, text]) => `<button type="button" data-mode="${mode}" aria-pressed="false">${text}</button>`).join("")}
    <label>crash at step <select data-at>${STEPS.map((_, i) => `<option value="${i}">${i + 1}</option>`).join("")}</select></label>
    <label>crash <select data-when>
      <option value="after">after the tool acts</option>
      <option value="before">before the tool acts</option>
    </select></label>
  </div>
  <p class="readout" role="status"></p>
  <ol>
    ${STEPS.map(
      (step, i) =>
        `<li><span><span class="name">${i + 1}. ${step.text}</span><span class="tag"></span></span><span class="calls" aria-hidden="true"></span><span class="effect"></span></li>`,
    ).join("")}
  </ol>`;

class CrashResume extends HTMLElement {
  #mode: Mode = "checkpoint";
  #at = 3;
  #after = true;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    for (const button of root.querySelectorAll("button")) {
      button.addEventListener("click", () => {
        this.#mode = button.dataset["mode"] as Mode;
        this.#draw();
      });
    }
    const at = root.querySelector<HTMLSelectElement>("[data-at]")!;
    const when = root.querySelector<HTMLSelectElement>("[data-when]")!;
    at.value = String(this.#at);
    at.addEventListener("change", () => {
      this.#at = Number(at.value);
      this.#draw();
    });
    when.addEventListener("change", () => {
      this.#after = when.value === "after";
      this.#draw();
    });
    this.#draw();
  }

  #draw() {
    const root = this.shadowRoot!;
    for (const button of root.querySelectorAll("button")) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset["mode"] === this.#mode),
      );
    }

    // The crash hits one step. The first attempt ran every step before it, and
    // that step too if the tool had already acted.
    const firstRuns = this.#after ? this.#at + 1 : this.#at;
    const resumeFrom = this.#mode === "restart" ? 0 : this.#at;
    let calls = 0;
    const doubled: string[] = [];
    root.querySelectorAll("li").forEach((row, i) => {
      const step = STEPS[i]!;
      const runs = Number(i < firstRuns) + Number(i >= resumeFrom);
      // A key lets the receiver drop the second request for the same step.
      const effects = this.#mode === "keys" ? 1 : runs;
      const twice = step.kind === "add" && effects > 1;
      calls += runs;
      if (twice) doubled.push(step.done);

      row.classList.toggle("crash", i === this.#at);
      row.classList.toggle("twice", twice);
      row.querySelector(".tag")!.textContent =
        i === this.#at ? "crash here" : "";
      row.querySelector(".calls")!.innerHTML =
        `<span class="call"></span>` +
        (runs > 1 ? `<span class="call again"></span>` : "");

      let effect = step.done;
      if (step.kind === "add") {
        effect = `${effects} ${step.done}${effects > 1 ? "s" : ""}`;
        if (runs > effects) effect += ", repeat dropped";
      } else if (runs > 1) {
        effect =
          step.kind === "read" ? "read again, harmless" : "set again, same";
      }
      row.querySelector(".effect")!.textContent = effect;
    });

    root.querySelector(".readout")!.textContent =
      `${calls} tool calls for a ${STEPS.length}-step job. ` +
      (doubled.length
        ? `The customer gets a second ${doubled.join(" and a second ")}.`
        : "Nothing happened twice that the customer can notice.");
  }
}

customElements.define("gr-crash-resume", CrashResume);
