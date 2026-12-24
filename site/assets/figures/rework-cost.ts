/**
 * <gr-rework-cost> — a toy bill for one wrong assumption. Choose when it is
 * found and how many of six tasks rest on it, and see which artifacts must be
 * changed or redone. The minutes are invented givens, matching
 * `scripts/experiments/spec-driven-development.ts`.
 *
 * Attributes: `tasks` (how many tasks rest on the assumption at first, 1–6).
 * Authoring contract for interactive figures: docs/figures.md. Every state has
 * the same eight rows, so the figure never shifts.
 */
const TASKS = 6;
const SPEC = 5;
const PLAN = 15;
const TASK = 30;
const MOST = SPEC + PLAN + TASK * TASKS;
const STAGES = [
  { id: "spec", label: "at the spec", when: "while the spec is reviewed" },
  { id: "plan", label: "at the plan", when: "while the plan is reviewed" },
  {
    id: "code",
    label: "after the code",
    when: "after all six tasks are built",
  },
] as const;

type Stage = (typeof STAGES)[number]["id"];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); height: 2rem; padding: 0 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 -3px 0 var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  ul { list-style: none; margin: 0 0 0.9rem; padding: 0; display: grid; gap: 0.25rem; }
  li { display: grid; grid-template-columns: 4rem minmax(0, 1fr) 7.5rem; gap: 0.5rem; align-items: center; padding: 0.2rem 0.5rem; border: 1px solid var(--border); white-space: nowrap; }
  li.later { border-style: dashed; color: var(--muted); }
  li.paid { border-color: var(--text); color: var(--text); }
  .note { overflow: hidden; text-overflow: ellipsis; }
  .state { text-align: right; }
  .meter { height: 10px; background: var(--chart-grid); margin-bottom: 0.4rem; }
  .fill { height: 100%; background: var(--series-2); }
  .total { margin: 0 0 0.6rem; color: var(--text); font-variant-numeric: tabular-nums; }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media (min-width: 34rem) { .readout { min-height: 3em; } }
  @media (max-width: 24rem) { li { grid-template-columns: 3.5rem minmax(0, 1fr) 6.5rem; font-size: 0.6875rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${STAGES.map(s => `<button type="button" data-stage="${s.id}">${s.label}</button>`).join("")}
    <label>tasks that use the guess <select>${Array.from({ length: TASKS }, (_, i) => `<option>${i + 1}</option>`).join("")}</select></label>
  </div>
  <ul aria-label="Work to change"></ul>
  <div class="meter" aria-hidden="true"><div class="fill"></div></div>
  <p class="total"></p>
  <p class="readout" role="status"></p>`;

class ReworkCost extends HTMLElement {
  declare stage: Stage;
  declare uses: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = Math.round(Number(this.getAttribute("tasks"))) || 4;
    this.uses = Math.max(1, Math.min(TASKS, asked));
    this.stage = "spec";
    const select = root.querySelector("select")!;
    select.value = String(this.uses);
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.stage = button.dataset.stage as Stage;
      this.render();
    });
    select.addEventListener("change", () => {
      this.uses = Number(select.value);
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const { stage, uses } = this;
    const built = stage === "code";
    const total =
      SPEC + (stage === "spec" ? 0 : PLAN) + (built ? TASK * uses : 0);
    const row = (name: string, note: string, state: string, kind: string) =>
      `<li class="${kind}"><span>${name}</span><span class="note">${note}</span><span class="state">${state}</span></li>`;
    const tasks = Array.from({ length: TASKS }, (_, i) => {
      const used = i < uses;
      const state = !built
        ? "not built yet"
        : used
          ? `redo: ${TASK} min`
          : "kept";
      const kind = !built ? "later" : used ? "paid" : "";
      return row(`task ${i + 1}`, used ? "uses guess" : "", state, kind);
    });
    root.querySelector("ul")!.innerHTML = [
      row("spec", "", `edit: ${SPEC} min`, "paid"),
      stage === "spec"
        ? row("plan", "", "not written yet", "later")
        : row("plan", "", `revise: ${PLAN} min`, "paid"),
      ...tasks,
    ].join("");

    for (const button of root.querySelectorAll("button")) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.stage === stage),
      );
    }
    root.querySelector<HTMLElement>(".fill")!.style.width =
      `${(total / MOST) * 100}%`;
    root.querySelector(".total")!.textContent =
      `Rework: ${total} minutes, ${total / SPEC}× the price at the spec.`;
    const { when } = STAGES.find(s => s.id === stage)!;
    const what =
      stage === "spec"
        ? "only the spec changes"
        : stage === "plan"
          ? "the spec and the plan change, and no code exists yet"
          : `the spec, the plan, and ${uses} of ${TASKS} tasks change`;
    root.querySelector(".readout")!.textContent = `Found ${when}, ${what}.`;
  }
}

customElements.define("gr-rework-cost", ReworkCost);
