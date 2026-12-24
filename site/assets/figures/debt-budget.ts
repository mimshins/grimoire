/**
 * <gr-debt-budget> — choose which files to clean up with a fixed budget of
 * hours and see the extra work each choice removes in one year. The files and
 * numbers are invented givens, matching `scripts/experiments/technical-debt.ts`.
 *
 * Authoring contract for interactive figures: docs/figures.md. The table always
 * has the same rows, so the figure never shifts.
 */
const FILES = [
  { name: "checkout", changes: 48, extra: 2, fix: 40 },
  { name: "pricing", changes: 20, extra: 3, fix: 40 },
  { name: "search", changes: 30, extra: 1, fix: 20 },
  { name: "reports", changes: 4, extra: 4, fix: 30 },
  { name: "tax rules", changes: 1, extra: 6, fix: 60 },
  { name: "old importer", changes: 0, extra: 8, fix: 50 },
];
const BUDGET = 80;

type File = (typeof FILES)[number];

const sum = (files: File[], of: (f: File) => number) =>
  files.reduce((total, f) => total + of(f), 0);
const interest = (f: File) => f.changes * f.extra;
const TOTAL = sum(FILES, interest);

function inOrder(rank: (f: File) => number) {
  const picked: File[] = [];
  for (const f of FILES.toSorted((a, b) => rank(b) - rank(a))) {
    if (sum(picked, p => p.fix) + f.fix <= BUDGET) picked.push(f);
  }
  return picked;
}

function bestSet() {
  return FILES.reduce<File[][]>(
    (sets, f) => sets.concat(sets.map(set => [...set, f])),
    [[]],
  )
    .filter(set => sum(set, f => f.fix) <= BUDGET)
    .reduce((a, b) => (sum(b, interest) > sum(a, interest) ? b : a));
}

const PRESETS = {
  worst: { label: "worst code first", pick: () => inOrder(f => f.extra) },
  busy: { label: "most changed first", pick: () => inOrder(f => f.changes) },
  best: { label: "best set", pick: bestSet },
  none: { label: "clear", pick: (): File[] => [] },
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-direction: column; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); height: 2rem; padding: 0 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 -3px 0 var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 0 0 0.9rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.25rem 0.3rem; text-align: right; border-bottom: 1px solid var(--border); white-space: nowrap; font-weight: 400; }
  th:first-child, td:first-child { text-align: left; width: 31%; }
  th:last-child, td:last-child { width: 30%; }
  th { color: var(--muted); }
  tr.on td { color: var(--text); font-weight: 600; }
  .meter { height: 10px; background: var(--chart-grid); margin-bottom: 0.3rem; }
  .fill { height: 100%; background: var(--series-1); }
  .fill.spent { background: var(--series-2); }
  p { margin: 0 0 0.6rem; color: var(--text); font-variant-numeric: tabular-nums; }
  .readout { margin: 0; min-height: 6em; }
  @media (min-width: 34rem) { .readout { min-height: 3em; } }
  @media (max-width: 30rem) { table { font-size: 0.625rem; } th, td { padding-inline: 0.1rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls">
    <div class="group" role="group" aria-label="Files to fix">
      <span>fix:</span>${FILES.map((f, i) => `<button type="button" data-file="${i}">${f.name}</button>`).join("")}
    </div>
    <div class="group" role="group" aria-label="Ready-made plans">
      <span>plan:</span>${Object.entries(PRESETS)
        .map(
          ([id, p]) =>
            `<button type="button" data-plan="${id}">${p.label}</button>`,
        )
        .join("")}
    </div>
  </div>
  <table aria-label="Files, their yearly extra work, and your choice">
    <thead><tr></tr></thead>
    <tbody></tbody>
  </table>
  <p class="spent-text"></p>
  <div class="meter" aria-hidden="true"><div class="fill spent"></div></div>
  <p class="saved-text"></p>
  <div class="meter" aria-hidden="true"><div class="fill saved"></div></div>
  <p class="readout" role="status"></p>`;

class DebtBudget extends HTMLElement {
  picked = new Set<File>();

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.querySelector("thead tr")!.innerHTML = [
      "file",
      "uses",
      "+h",
      "fix h",
      "this year",
    ]
      .map(h => `<th scope="col">${h}</th>`)
      .join("");
    this.render("Nothing is fixed yet. Choose files or a plan.");

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { file, plan } = button.dataset;
      if (plan) {
        const preset = PRESETS[plan as keyof typeof PRESETS];
        this.picked = new Set(preset.pick());
        this.render(
          plan === "none"
            ? "Cleared. Nothing is fixed."
            : `Plan "${preset.label}" fixes ${[...this.picked].map(f => f.name).join(" and ")}.`,
        );
      } else {
        const f = FILES[Number(file)];
        const added = !this.picked.delete(f);
        if (added) this.picked.add(f);
        this.render(
          added
            ? `Fixing ${f.name} costs ${f.fix} h and removes ${interest(f)} h a year.`
            : `${f.name} is left alone and keeps costing ${interest(f)} h a year.`,
        );
      }
    });
  }

  render(message: string) {
    const root = this.shadowRoot!;
    const picked = [...this.picked];
    const spent = sum(picked, f => f.fix);
    const saved = sum(picked, interest);
    root.querySelector("tbody")!.innerHTML = FILES.map(f => {
      const on = this.picked.has(f);
      return `<tr class="${on ? "on" : ""}"><td>${f.name}</td><td>${f.changes}</td><td>${f.extra}</td><td>${f.fix}</td><td>${on ? "saves" : "pays"} ${interest(f)} h</td></tr>`;
    }).join("");
    for (const button of root.querySelectorAll<HTMLElement>("[data-file]")) {
      const f = FILES[Number(button.dataset.file)];
      const on = this.picked.has(f);
      button.setAttribute("aria-pressed", String(on));
      button.setAttribute(
        "aria-disabled",
        String(!on && spent + f.fix > BUDGET),
      );
    }
    root.querySelector(".spent-text")!.textContent =
      `Budget used: ${spent} of ${BUDGET} h.`;
    root.querySelector(".saved-text")!.textContent =
      `Saved a year: ${saved} of ${TOTAL} h.`;
    root.querySelector<HTMLElement>(".fill.spent")!.style.width =
      `${(spent / BUDGET) * 100}%`;
    root.querySelector<HTMLElement>(".fill.saved")!.style.width =
      `${(saved / TOTAL) * 100}%`;
    root.querySelector(".readout")!.textContent = message;
  }
}

customElements.define("gr-debt-budget", DebtBudget);
