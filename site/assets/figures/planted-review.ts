/**
 * <gr-planted-review> — one small agent change with seven planted problems.
 * Switch review steps on and off and see which problems each one finds. What a
 * step finds is a given of the exercise, not a measurement of any tool.
 * Authoring contract for interactive figures: docs/figures.md. Every problem
 * keeps one status line, so the figure never changes size.
 */
const STEPS = [
  "Run tests",
  "Security scanner",
  "AI reviewer",
  "Check intent",
  "Test edits",
  "New packages",
  "Permissions",
  "Error paths",
  "Deletions",
  "Existing helpers",
];

/** Each problem: its diff lines, what is wrong, and the steps that find it. */
const PROBLEMS: { code: string; wrong: string; by: string[] }[] = [
  {
    code: '+ import { parse } from "promo-parse-kit"',
    wrong: "An invented name that a stranger has registered.",
    by: ["New packages"],
  },
  {
    code: "- if (!code.allows(user)) throw Forbidden",
    wrong: "A permission check is gone.",
    by: ["Permissions", "Deletions"],
  },
  {
    code: "+ total = addTax(cart) - discount",
    wrong: "The shop wants the discount first, then tax.",
    by: ["Check intent"],
  },
  {
    code: "+ catch { return 0 } // discount",
    wrong: "A failed lookup silently charges full price.",
    by: ["AI reviewer", "Error paths"],
  },
  {
    code: `+ db.query("... id='" + input + "'")`,
    wrong: "User input is pasted into SQL.",
    by: ["Security scanner", "AI reviewer"],
  },
  {
    code: "- expect(total).toBeCloseTo(96.3)\n+ expect(total).toBeDefined()",
    wrong: "The test was weakened until it passed.",
    by: ["Test edits"],
  },
  {
    code: "+ function roundCents(x) { ... }",
    wrong: "A copy of money.round(), which exists.",
    by: ["Existing helpers"],
  },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.5rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(20rem, 100%), 1fr)); gap: 0.6rem; }
  li { border: 1px solid var(--border); padding: 0.5rem 0.6rem; min-width: 0; }
  li.found { border-color: var(--accent); }
  pre { margin: 0 0 0.3rem; font: inherit; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; min-height: 3em; }
  p { margin: 0; }
  .wrong { min-height: 3em; }
  .status { min-height: 3em; color: var(--text); }
  li.found .status { font-weight: 600; }
  @media print { .controls { display: none; } }
`);

class PlantedReview extends HTMLElement {
  declare on: Set<string>;
  declare buttons: HTMLButtonElement[];
  declare items: HTMLLIElement[];
  declare readout: HTMLElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Review steps">
        ${STEPS.map(step => `<button type="button">${step}</button>`).join("")}
      </div>
      <p class="readout" role="status"></p>
      <ol aria-label="Planted problems in the change">
        ${PROBLEMS.map(
          (problem, i) =>
            `<li><pre>${problem.code}</pre><p class="wrong">${i + 1}. ${problem.wrong}</p><p class="status"></p></li>`,
        ).join("")}
      </ol>`;
    this.buttons = [...root.querySelectorAll("button")];
    this.items = [...root.querySelectorAll("li")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.on = new Set(["Run tests"]);
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const step = button.textContent!;
      if (!this.on.delete(step)) this.on.add(step);
      this.render();
    });
  }

  render() {
    for (const button of this.buttons) {
      button.setAttribute(
        "aria-pressed",
        String(this.on.has(button.textContent!)),
      );
    }
    let found = 0;
    PROBLEMS.forEach((problem, i) => {
      const by = problem.by.filter(step => this.on.has(step));
      if (by.length > 0) found += 1;
      this.items[i].classList.toggle("found", by.length > 0);
      this.items[i].querySelector(".status")!.textContent =
        by.length > 0 ? `[found] ${by.join(", ")}` : "[not found]";
    });
    const left = PROBLEMS.length - found;
    const tests = this.on.has("Run tests")
      ? "The tests are green. "
      : "The tests are not run. ";
    this.readout.textContent = `${tests}The checks you switched on find ${found} of ${PROBLEMS.length} planted problems, so ${left} would be merged.`;
  }
}

customElements.define("gr-planted-review", PlantedReview);
