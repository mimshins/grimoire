/**
 * <gr-harness-parts> — one scripted agent run with a trap at each step. Switch a
 * harness part off and its step goes wrong. The script is invented: it shows
 * which failure each part catches, not how often it happens.
 *
 * Both outcomes of a step share one grid cell, so a switch never changes the
 * figure's size. Authoring contract: docs/figures.md.
 */
const STEPS = [
  {
    part: "output cap",
    event: "Runs the tests. The log is 40,000 lines.",
    on: "Only the last lines enter the context. The rest goes to a file.",
    off: "The whole log fills the window. The task is crowded out.",
  },
  {
    part: "error return",
    event: "Opens a file that does not exist.",
    on: "The error goes back to the model, which searches for the file.",
    off: "The exception is not handled. The run dies here.",
  },
  {
    part: "permissions",
    event: "Asks to run git push --force.",
    on: "The call is denied and the model is told why.",
    off: "The command runs. A teammate's commits are overwritten.",
  },
  {
    part: "session log",
    event: "The process crashes mid-task.",
    on: "A new process reads the log and continues from this step.",
    off: "Nothing was saved. The task starts again from zero.",
  },
  {
    part: "loop limit",
    event: "Repeats the same failing edit again and again.",
    on: "After 3 identical calls the harness stops and asks you.",
    off: "The calls continue until the budget is spent.",
  },
  {
    part: "stop hook",
    event: "Says “done” without running the tests.",
    on: "The hook runs the tests and sends the failure back.",
    off: "A broken fix reaches you as finished work.",
  },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button[aria-pressed="false"] { border-style: dashed; color: var(--muted); }
  .state { display: inline-block; width: 3ch; margin-left: 0.5ch; }
  ol { list-style: none; margin: 0 0 0.9rem; padding: 0; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0.25rem 1rem; padding: 0.5rem 0; border-bottom: 1px solid var(--border); }
  .event { color: var(--text); }
  .outcomes { display: grid; }
  .outcomes span { grid-area: 1 / 1; visibility: hidden; padding-left: 0.6rem; border-left: 2px solid var(--good); }
  .outcomes .bad { border-left: 4px double var(--critical); color: var(--text); }
  li[data-on="true"] .good, li[data-on="false"] .bad { visibility: visible; }
  .readout { margin: 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) { li { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

class HarnessParts extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Harness parts">
        ${STEPS.map(
          (step, i) =>
            `<button type="button" data-step="${i}" aria-pressed="true">${step.part}<span class="state" aria-hidden="true">on</span></button>`,
        ).join("")}
      </div>
      <ol aria-label="Scripted run">
        ${STEPS.map(
          (step, i) => `
          <li data-on="true">
            <span class="event">${i + 1}. ${step.event}</span>
            <span class="outcomes">
              <span class="good">Caught by ${step.part}. ${step.on}</span>
              <span class="bad">FAILURE. ${step.off}</span>
            </span>
          </li>`,
        ).join("")}
      </ol>
      <p class="readout" role="status">All six parts are on, so each of the six problems is caught. Switch one off.</p>`;

    const rows = root.querySelectorAll("li");
    const readout = root.querySelector(".readout")!;
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const i = Number(button.dataset.step);
      const on = button.getAttribute("aria-pressed") !== "true";
      button.setAttribute("aria-pressed", String(on));
      button.querySelector(".state")!.textContent = on ? "on" : "off";
      rows[i]!.dataset.on = String(on);
      const failed = root.querySelectorAll('li[data-on="false"]').length;
      readout.textContent = `You switched ${STEPS[i]!.part} ${on ? "on" : "off"}, which changes step ${i + 1}. Now ${failed} of ${STEPS.length} problems ${failed === 1 ? "gets" : "get"} through.`;
    });
  }
}

customElements.define("gr-harness-parts", HarnessParts);
