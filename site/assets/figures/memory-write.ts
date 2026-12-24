/**
 * <gr-memory-write> — one stored fact and a new statement that contradicts it.
 * Pick a write policy, apply the statement, and ask a question: the store shows
 * what survived and which lines search hands to the model. The writer is fixed
 * to read both statements as a new home, so the short trip shows a misreading.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every row and the
 * readout have a reserved size, so the figure never shifts.
 */
type Policy = "add" | "overwrite" | "end";
type Row = { text: string; dates: string; recalled: boolean };

const SAID = {
  move: "“I moved to Porto.”",
  trip: "“I'm in Porto this week.”",
};
type Said = keyof typeof SAID;
const HOME: Record<Said, string> = { move: "Porto", trip: "Lisbon" };
const POLICIES: Record<Policy, string> = {
  add: "add only",
  overwrite: "overwrite",
  end: "end old",
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 0.25em; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  select { flex: 1; max-width: 100%; }
  .policies { display: flex; flex-wrap: wrap; gap: 0.35rem; }
  .apply { min-width: 6.5rem; }
  h4 { margin: 0 0 0.4rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  ul { list-style: none; margin: 0 0 1rem; padding: 0; display: grid; gap: 0.4rem; }
  li { border: 1px solid var(--border-strong); padding: 0.4rem 0.6rem; min-height: 4.6em; }
  li b { display: block; color: var(--text); font-weight: 600; }
  li.recalled { border-color: var(--accent); border-left-width: 4px; }
  li.empty { border-style: dashed; color: var(--muted); }
  .readout { margin: 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>the user says <select data-field="said">${Object.entries(SAID)
      .map(([value, text]) => `<option value="${value}">${text}</option>`)
      .join("")}</select></label>
    <span class="policies" role="group" aria-label="Write policy">${Object.entries(
      POLICIES,
    )
      .map(
        ([value, text]) =>
          `<button type="button" data-policy="${value}">${text}</button>`,
      )
      .join("")}</span>
    <button type="button" class="apply" data-action="apply"></button>
    <label>ask <select data-field="ask">
      <option value="now">home now?</option>
      <option value="before">home before March?</option>
    </select></label>
  </div>
  <h4>The store</h4>
  <ul></ul>
  <p class="readout" role="status"></p>`;

class MemoryWrite extends HTMLElement {
  declare policy: Policy;
  declare said: Said;
  declare ask: "now" | "before";
  declare applied: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.policy = "add";
    this.said = "move";
    this.ask = "now";
    this.applied = false;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const policy = button.dataset.policy as Policy | undefined;
      if (policy) this.policy = policy;
      else this.applied = !this.applied;
      this.render();
    });
    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      if (select.dataset.field === "said") this.said = select.value as Said;
      else this.ask = select.value as "now" | "before";
      this.render();
    });
  }

  rows(): Row[] {
    const old = { text: "Lives in Lisbon", dates: "from 5 January" };
    if (!this.applied) return [{ ...old, recalled: true }];
    const next = { text: "Lives in Porto", dates: "from 10 March" };
    if (this.policy === "overwrite") return [{ ...next, recalled: true }];
    if (this.policy === "add")
      return [
        { ...old, recalled: true },
        { ...next, recalled: true },
      ];
    return [
      {
        ...old,
        dates: "from 5 January until 10 March",
        recalled: this.ask === "before",
      },
      { ...next, recalled: this.ask === "now" },
    ];
  }

  answer() {
    if (!this.applied) {
      return "Nothing new is written yet. Search recalls Lisbon, which answers both questions.";
    }
    const truth = this.ask === "now" ? HOME[this.said] : "Lisbon";
    if (this.policy === "add") {
      return `Both lines are recalled and they disagree. The right answer is ${truth}, and the model has only the dates to choose with.`;
    }
    if (this.policy === "overwrite" && this.ask === "before") {
      return "Wrong or unknown: the store holds only Porto. Lisbon was erased, so no later step can bring it back.";
    }
    const got = this.ask === "now" ? "Porto" : "Lisbon";
    const verdict = got === truth ? "Right" : "Wrong";
    let repair = "";
    if (got !== truth) {
      repair =
        this.policy === "end"
          ? " The Lisbon line survives, so a correction can reopen it."
          : " The Lisbon line is gone, so a correction must come from the user.";
    }
    return `${verdict}: the agent answers ${got}, and the truth is ${truth}.${repair}`;
  }

  render() {
    const root = this.shadowRoot!;
    const rows = this.rows().map(
      row =>
        `<li class="${row.recalled ? "recalled" : ""}"><b>${row.text}</b>${row.dates}${row.recalled ? " · recalled" : " · not recalled"}</li>`,
    );
    if (rows.length < 2) rows.push(`<li class="empty">no second memory</li>`);
    root.querySelector("ul")!.innerHTML = rows.join("");
    root.querySelector(".readout")!.textContent = this.answer();
    for (const button of root.querySelectorAll<HTMLElement>("[data-policy]")) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.policy === this.policy),
      );
    }
    root.querySelector(".apply")!.textContent = this.applied ? "undo" : "apply";
  }
}

customElements.define("gr-memory-write", MemoryWrite);
