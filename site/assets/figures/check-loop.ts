/**
 * <gr-check-loop> — choose which checks run in an agent's loop, then see which
 * planted bugs get through and how long a passing round takes. Bugs, times, and
 * what each check catches are invented for teaching. Text states every result.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const CHECKS = [
  { id: "lint", name: "lint", seconds: 3 },
  { id: "types", name: "types", seconds: 10 },
  { id: "unit", name: "unit tests", seconds: 30 },
  { id: "logs", name: "logs", seconds: 40 },
  { id: "shot", name: "screenshot", seconds: 60 },
  { id: "browser", name: "browser test", seconds: 90 },
  { id: "review", name: "fresh reviewer", seconds: 240 },
];

const BUGS = [
  { name: "Promise nobody awaits", catchers: ["lint"] },
  { name: "Text passed as a number", catchers: ["types", "browser"] },
  { name: "Off by one at the limit", catchers: ["unit", "review"] },
  { name: "Server error the page hides", catchers: ["logs"] },
  { name: "Button covers the price", catchers: ["shot"] },
  { name: "Button does nothing", catchers: ["browser"] },
  { name: "Code special-cases the test input", catchers: ["review"] },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button[aria-pressed="true"] { border-color: var(--accent); }
  .mark { display: inline-block; width: 3ch; margin-right: 1ch; }
  .readout { margin: 0 0 0.75rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0.75rem; padding: 0.35rem 0; border-top: 1px solid var(--border); min-height: 3em; align-items: center; }
  .result { color: var(--text); font-variant-numeric: tabular-nums; }
  li.through .result { font-weight: 600; text-decoration: underline; }
  @media print { .controls { display: none; } }
`);

class CheckLoop extends HTMLElement {
  declare on: Set<string>;
  declare buttons: HTMLButtonElement[];
  declare readout: HTMLElement;
  declare list: HTMLElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Checks in the loop">
        ${CHECKS.map(check => `<button type="button" data-id="${check.id}"><span class="mark" aria-hidden="true"></span>${check.name} ${check.seconds} s</button>`).join("")}
      </div>
      <p class="readout" role="status"></p>
      <ul aria-label="Planted bugs">${BUGS.map(bug => `<li><span>${bug.name}</span><span class="result"></span></li>`).join("")}</ul>`;
    this.buttons = [...root.querySelectorAll("button")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.list = root.querySelector("ul")!;
    this.on = new Set(["types", "unit"]);
    root.addEventListener("click", event => {
      const id = (event.target as Element).closest("button")?.dataset.id;
      if (!id) return;
      if (!this.on.delete(id)) this.on.add(id);
      this.render();
    });
    this.render();
  }

  render() {
    for (const button of this.buttons) {
      const pressed = this.on.has(button.dataset.id!);
      button.setAttribute("aria-pressed", String(pressed));
      button.querySelector(".mark")!.textContent = pressed ? "[x]" : "[ ]";
    }
    const active = CHECKS.filter(check => this.on.has(check.id));
    let through = 0;
    BUGS.forEach((bug, i) => {
      // Checks run cheapest first, and the round stops at the first failure.
      let elapsed = 0;
      const catcher = active.find(check => {
        elapsed += check.seconds;
        return bug.catchers.includes(check.id);
      });
      if (!catcher) through++;
      const row = this.list.children[i];
      row.className = catcher ? "" : "through";
      row.lastElementChild!.textContent = catcher
        ? `caught by ${catcher.name} after ${elapsed} s`
        : "gets through";
    });
    const total = active.reduce((sum, check) => sum + check.seconds, 0);
    this.readout.textContent = active.length
      ? `With ${active.length} of ${CHECKS.length} checks, ${through} of ${BUGS.length} planted bugs ${through === 1 ? "gets" : "get"} through. A round in which everything passes takes ${total} s.`
      : `With no checks, all ${BUGS.length} planted bugs get through, and the agent stops when the work looks done.`;
  }
}

customElements.define("gr-check-loop", CheckLoop);
