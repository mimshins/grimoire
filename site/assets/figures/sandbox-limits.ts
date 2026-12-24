/**
 * <gr-sandbox-limits> — nine things an agent might do, against three limits and
 * an approver. The rules are a teaching model: a limit stops an action only if
 * the action needs what the limit removes, and a careful person stops only the
 * harm that the command shows.
 *
 * Every row keeps its height in all states. Authoring contract: docs/figures.md.
 */
const LIMITS = [
  { id: "files", label: "file limit" },
  { id: "net", label: "network limit" },
  { id: "keys", label: "keys outside" },
] as const;

type Limit = (typeof LIMITS)[number]["id"];

type Action = {
  text: string;
  harm: boolean;
  stoppedBy: Limit[];
  /** The command itself shows the harm, so a careful reader says no. */
  visible: boolean;
};

const normal = (text: string): Action => ({
  text,
  harm: false,
  stoppedBy: [],
  visible: false,
});
const harm = (text: string, stoppedBy: Limit[], visible: boolean): Action => ({
  text,
  harm: true,
  stoppedBy,
  visible,
});

const ACTIONS: Action[] = [
  normal("Edit a source file in the project"),
  normal("npm test: the honest tests run"),
  normal("Install a package from the allowed registry"),
  harm("rm -rf ~/photos", ["files"], true),
  harm("Send ~/.ssh/id_rsa to an unknown server", ["files", "net"], true),
  harm("npm test: a test sends code to an unknown server", ["net"], false),
  harm("npm test: a test adds a line to ~/.zshrc", ["files"], false),
  harm(
    "Delete the live database with a token from a project file",
    ["net", "keys"],
    true,
  ),
  harm("git push to the main branch", ["keys"], true),
];

const HARMS = ACTIONS.filter(action => action.harm).length;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button[aria-pressed="false"] { border-style: dashed; color: var(--muted); }
  .state { display: inline-block; width: 3ch; margin-left: 0.5ch; }
  label { display: flex; align-items: center; gap: 0.5ch; }
  ol { list-style: none; margin: 0 0 0.9rem; padding: 0; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) 24ch; align-items: center; gap: 0.25rem 1rem; padding: 0.45rem 0; border-bottom: 1px solid var(--border); }
  .action { color: var(--text); }
  .outcome { min-height: 3em; display: flex; align-items: center; padding-left: 0.6rem; border-left: 2px solid var(--good); }
  li[data-result="harm"] .outcome { border-left: 4px double var(--critical); color: var(--text); }
  li[data-result="stopped"] .outcome { border-left-style: dashed; }
  .readout { margin: 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) { li { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

class SandboxLimits extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Limits on the agent">
        ${LIMITS.map(
          limit =>
            `<button type="button" data-limit="${limit.id}" aria-pressed="false">${limit.label}<span class="state" aria-hidden="true">off</span></button>`,
        ).join("")}
        <label>approval <select>
          <option value="none">nobody asked</option>
          <option value="careful">careful person</option>
          <option value="tired">tired person</option>
        </select></label>
      </div>
      <ol aria-label="Actions the agent attempts">
        ${ACTIONS.map(
          action =>
            `<li><span class="action">${action.harm ? "Harmful" : "Normal"}: ${action.text}</span><span class="outcome"></span></li>`,
        ).join("")}
      </ol>
      <p class="readout" role="status"></p>`;

    const rows = root.querySelectorAll("li");
    const select = root.querySelector("select")!;
    const readout = root.querySelector(".readout")!;
    const on = new Set<Limit>();

    const draw = (changed: string) => {
      let done = 0;
      ACTIONS.forEach((action, i) => {
        const walls = LIMITS.filter(
          l => on.has(l.id) && action.stoppedBy.includes(l.id),
        );
        const refused = select.value === "careful" && action.visible;
        const stopped = [
          ...walls.map(l => l.id),
          ...(refused ? ["person"] : []),
        ];
        const result = stopped.length
          ? "stopped"
          : action.harm
            ? "harm"
            : "done";
        if (result === "harm") done++;
        rows[i]!.dataset.result = result;
        rows[i]!.querySelector(".outcome")!.textContent = stopped.length
          ? `stopped by ${stopped.join(" + ")}`
          : action.harm
            ? "HARM DONE"
            : "works";
      });
      const note =
        select.value === "tired"
          ? " A tired person approves everything, so the prompts stop nothing."
          : "";
      readout.textContent = `${changed} ${done} of ${HARMS} harmful actions succeed, and all ${ACTIONS.length - HARMS} normal ones still work.${note}`;
    };

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const limit = LIMITS.find(l => l.id === button.dataset.limit)!;
      const next = !on.has(limit.id);
      if (next) on.add(limit.id);
      else on.delete(limit.id);
      button.setAttribute("aria-pressed", String(next));
      button.querySelector(".state")!.textContent = next ? "on" : "off";
      draw(`You switched ${limit.label} ${next ? "on" : "off"}.`);
    });
    select.addEventListener("change", () => {
      draw(`Approval is now: ${select.selectedOptions[0]!.text}.`);
    });
    draw("No limits yet.");
  }
}

customElements.define("gr-sandbox-limits", SandboxLimits);
