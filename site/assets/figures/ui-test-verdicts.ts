/**
 * <gr-ui-test-verdicts> — one small form, one change at a time, and six kinds of
 * test judging it. Each verdict is computed from what that kind of test can
 * observe. It is a model: no real test runner and no screenshot is involved.
 * The same rules feed scripts/experiments/testing-user-interfaces.ts.
 *
 * Attributes: `change` (the id of the change selected at the start).
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Form = {
  buttonClass: string;
  buttonText: string;
  labelLinked: boolean;
  buttonFirst: boolean;
  handler: boolean;
  covered: boolean;
  textVisible: boolean;
};

export const BASE: Form = {
  buttonClass: "btn-primary",
  buttonText: "Subscribe",
  labelLinked: true,
  buttonFirst: false,
  handler: true,
  covered: false,
  textVisible: true,
};

export type Change = {
  id: string;
  name: string;
  /** Whether a user is worse off. */
  bug: boolean;
  effect: string;
  form: Form;
};

const change = (
  id: string,
  name: string,
  bug: boolean,
  effect: string,
  patch: Partial<Form>,
): Change => ({ id, name, bug, effect, form: { ...BASE, ...patch } });

export const CHANGES: Change[] = [
  change("none", "No change", false, "The form is as before.", {}),
  change(
    "class",
    "Rename a CSS class",
    false,
    "The class and its stylesheet rule have a new name, so nothing looks different.",
    { buttonClass: "button" },
  ),
  change(
    "text",
    "Reword the button",
    false,
    "The team chose new words for the button on purpose.",
    { buttonText: "Sign up" },
  ),
  change(
    "move",
    "Move the button",
    false,
    "The team moved the button above the field on purpose.",
    { buttonFirst: true },
  ),
  change(
    "label",
    "Unlink the label",
    true,
    "The label no longer names the field for a screen reader.",
    { labelLinked: false },
  ),
  change(
    "click",
    "Lose the click handler",
    true,
    "Pressing the button does nothing.",
    { handler: false },
  ),
  change(
    "cover",
    "Cover the button",
    true,
    "A style rule puts an invisible layer over the button, which takes every mouse click.",
    { covered: true },
  ),
  change(
    "ink",
    "Hide the button text",
    true,
    "A style rule paints the button text in the color of the button.",
    { textVisible: false },
  ),
];

const isEmail = (text: string) => /^[^@\s]+@[^@\s]+$/.test(text);

/** Stylesheets and event listeners are not part of serialized markup. */
const markup = (form: Form) =>
  JSON.stringify([
    form.buttonClass,
    form.buttonText,
    form.labelLinked,
    form.buttonFirst,
  ]);

/** What a screenshot of the resting form records. */
const pixels = (form: Form) =>
  JSON.stringify([form.buttonText, form.buttonFirst, form.textVisible]);

const byRole = (form: Form) =>
  form.labelLinked && form.buttonText === BASE.buttonText && form.handler;

export const TESTS: { name: string; passes: (form: Form) => boolean }[] = [
  {
    name: "Logic test of the email rule",
    passes: () => isEmail("ada@example.com") && !isEmail("ada"),
  },
  {
    name: "Snapshot of the markup",
    passes: form => markup(form) === markup(BASE),
  },
  {
    name: "Component test by CSS class",
    passes: form => form.buttonClass === BASE.buttonClass && form.handler,
  },
  { name: "Component test by role and name", passes: byRole },
  {
    name: "Real-browser test by role and name",
    passes: form => byRole(form) && !form.covered,
  },
  {
    name: "Screenshot comparison",
    passes: form => pixels(form) === pixels(BASE),
  },
];

export type Verdict = "caught" | "false alarm" | "missed" | "quiet";

export const judge = (passes: boolean, bug: boolean): Verdict =>
  passes ? (bug ? "missed" : "quiet") : bug ? "caught" : "false alarm";

const TEXT: Record<Verdict, string> = {
  caught: "✕ FAILS: catches the bug",
  "false alarm": "! FAILS: false alarm",
  missed: "○ PASSES: misses the bug",
  quiet: "✓ PASSES: nothing is wrong",
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 14rem) minmax(0, 1fr); gap: 1.25rem; align-items: start; }
  .form { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.75rem; border: 1px solid var(--border-strong); background: var(--surface-2); }
  .form.first .button-row { order: -1; }
  .field { display: block; height: 1.9rem; border: 1px solid var(--border-strong); background: var(--surface); }
  .button-row { position: relative; display: block; }
  .button { display: block; padding: 0.35rem; text-align: center; color: var(--surface); background: var(--text); }
  .button.blank { color: var(--text); }
  .cover { position: absolute; inset: -3px; border: 1px dashed var(--accent); display: none; }
  .covered .cover { display: block; }
  .effect { margin: 0.6rem 0 0; min-height: 7.5em; color: var(--text); }
  .readout { margin: 0 0 0.75rem; min-height: 4.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { padding: 0.35rem 0; border-top: 1px solid var(--border); }
  li span { display: block; }
  li .name { color: var(--text); }
  li.alarm .verdict, li.missed .verdict { color: var(--text); font-weight: 700; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .effect { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Change <select></select></label>
  </div>
  <div class="stage">
    <div>
      <div class="form" role="img">
        <span class="label">Email</span>
        <span class="field"></span>
        <span class="button-row"><span class="button"></span><span class="cover"></span></span>
      </div>
      <p class="effect"></p>
    </div>
    <div>
      <p class="readout" role="status"></p>
      <ul aria-label="Verdict of each test"></ul>
    </div>
  </div>`;

class UiTestVerdicts extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = root.querySelector("select")!;
    select.append(...CHANGES.map(item => new Option(item.name, item.id)));
    const asked = this.getAttribute("change");
    select.value = CHANGES.some(item => item.id === asked) ? asked! : "none";
    const rows = TESTS.map(test => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = test.name;
      const verdict = document.createElement("span");
      verdict.className = "verdict";
      row.append(name, verdict);
      return row;
    });
    root.querySelector("ul")!.append(...rows);
    select.addEventListener("change", () => this.render(rows));
    this.render(rows);
  }

  render(rows: HTMLLIElement[]) {
    const root = this.shadowRoot!;
    const { form, bug, effect, name } =
      CHANGES[root.querySelector("select")!.selectedIndex]!;
    const view = root.querySelector(".form")!;
    view.classList.toggle("first", form.buttonFirst);
    view.classList.toggle("covered", form.covered);
    view.setAttribute("aria-label", `Sketch of the form. ${effect}`);
    const button = root.querySelector(".button")!;
    button.textContent = form.buttonText;
    button.classList.toggle("blank", !form.textVisible);
    root.querySelector(".effect")!.textContent = effect;

    const verdicts = TESTS.map(test => judge(test.passes(form), bug));
    for (const [i, verdict] of verdicts.entries()) {
      const row = rows[i]!;
      row.className = verdict === "false alarm" ? "alarm" : verdict;
      row.lastElementChild!.textContent = TEXT[verdict];
    }
    const count = (verdict: Verdict) =>
      verdicts.filter(item => item === verdict).length;
    root.querySelector(".readout")!.textContent =
      name === CHANGES[0]!.name
        ? "Nothing changed, and all six tests pass. Pick a change."
        : bug
          ? `This change is a bug. ${count("caught")} of 6 tests ${count("caught") === 1 ? "catches" : "catch"} it and ${count("missed")} miss it.`
          : `This change harms nobody. ${count("false alarm")} of 6 tests fail anyway.`;
  }
}

customElements.define("gr-ui-test-verdicts", UiTestVerdicts);
