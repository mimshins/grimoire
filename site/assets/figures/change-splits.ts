/**
 * <gr-change-splits> — one small program cut two ways, by processing step and
 * by hidden decision. Pick a change and see which modules each cut must edit.
 * State is written as a word and a thick outline; color only reinforces it.
 *
 * Authoring contract for interactive figures: docs/figures.md. The control sits
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
type Module = [name: string, knows: string];
type Split = { title: string; modules: Module[] };
/** For each split: module name → why it must be edited. */
type Change = {
  label: string;
  edits: [Record<string, string>, Record<string, string>];
};

const SPLITS: [Split, Split] = [
  {
    title: "Split by step",
    modules: [
      ["read-loans", "the CSV file"],
      ["find-overdue", "CSV columns, due rule"],
      ["add-fines", "CSV columns, due rule, rate"],
      ["send-emails", "CSV columns, email"],
    ],
  },
  {
    title: "Split by decision",
    modules: [
      ["loan-store", "where and how loans are kept"],
      ["fine-policy", "due rule, rate"],
      ["messages", "wording, channel"],
      ["run", "order of the work"],
    ],
  },
];

const CHANGES: Change[] = [
  {
    label: "Loans move to a database",
    edits: [
      {
        "read-loans": "reads the new source",
        "find-overdue": "reads rows by column",
        "add-fines": "reads rows by column",
        "send-emails": "reads rows by column",
      },
      { "loan-store": "reads the new source" },
    ],
  },
  {
    label: "Allow three days of grace",
    edits: [
      {
        "find-overdue": "decides who is late",
        "add-fines": "counts the days to charge",
      },
      { "fine-policy": "owns the due rule" },
    ],
  },
  {
    label: "Send texts, not emails",
    edits: [
      { "send-emails": "uses the phone column" },
      {
        "loan-store": "returns a phone number",
        messages: "sends a text",
      },
    ],
  },
  {
    label: "Remind a day before due",
    edits: [
      {
        "find-overdue": "also picks tomorrow's",
        "send-emails": "needs a second wording",
      },
      {
        "fine-policy": "says what is due soon",
        messages: "needs a second wording",
        run: "adds the second send",
      },
    ],
  },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-grid; gap: 0.3rem; width: min(100%, 20rem); }
  select { width: 100%; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.25rem; }
  h4 { margin: 0 0 0.5rem; font: 600 0.75rem var(--font-mono); color: var(--text); text-transform: uppercase; letter-spacing: 0.06em; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  li { display: grid; grid-template-rows: auto 3em 3em; padding: calc(0.5rem + 1px) calc(0.6rem + 1px); border: 1px solid var(--border); }
  li.edit { padding: 0.5rem 0.6rem; border: 2px solid var(--accent); background: var(--surface-2); }
  b { display: flex; justify-content: space-between; gap: 0.5rem; color: var(--text); font-weight: 600; }
  .state { flex: none; font-weight: 400; color: var(--muted); }
  .edit .state { color: var(--text); font-weight: 700; }
  .why { color: var(--text); }
  .count { margin: 0.6rem 0 0; color: var(--text); font-variant-numeric: tabular-nums; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Change<select>${CHANGES.map(
      (change, i) => `<option value="${i}">${change.label}</option>`,
    ).join("")}</select></label>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">${SPLITS.map(
    split => `
    <section>
      <h4>${split.title}</h4>
      <ul>${split.modules
        .map(
          ([name, knows]) =>
            `<li><b>${name}<span class="state"></span></b><span>knows ${knows}</span><span class="why"></span></li>`,
        )
        .join("")}</ul>
      <p class="count"></p>
    </section>`,
  ).join("")}
  </div>`;

class ChangeSplits extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = root.querySelector("select")!;
    select.addEventListener("change", () => this.render(Number(select.value)));
    this.render(Number(select.value));
  }

  render(index: number) {
    const root = this.shadowRoot!;
    const change = CHANGES[index] ?? CHANGES[0];
    const sections = root.querySelectorAll("section");
    const counts = SPLITS.map((split, side) => {
      const items = sections[side].querySelectorAll("li");
      let edited = 0;
      split.modules.forEach(([name], i) => {
        const why = change.edits[side][name];
        const item = items[i];
        if (why) edited++;
        item.classList.toggle("edit", Boolean(why));
        item.querySelector(".state")!.textContent = why ? "EDIT" : "same";
        item.querySelector(".why")!.textContent = why ?? "";
      });
      sections[side].querySelector(".count")!.textContent =
        `${edited} of ${split.modules.length} modules to edit`;
      return edited;
    });
    root.querySelector(".readout")!.textContent =
      `${change.label}: the step split edits ${counts[0]} of 4 modules, and the decision split edits ${counts[1]} of 4.`;
  }
}

customElements.define("gr-change-splits", ChangeSplits);
