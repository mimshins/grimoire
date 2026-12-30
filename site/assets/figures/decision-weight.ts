/**
 * <gr-decision-weight> — how much written process a decision deserves. Pick how
 * long undoing it takes, how many teams it touches, and whether there is more
 * than one sensible design. The grid marks the cell and the panel below says
 * what to write, who comments, who decides, and how long to wait.
 *
 * The levels are a rule of thumb of the entry, not a measured result.
 *
 * Attributes: `reversal` (0–3), `teams` (0–2), the starting choices.
 */
const UNDO = ["minutes", "days", "weeks", "never"];
const UNDO_LONG = [
  "takes minutes (a flag or a revert)",
  "takes days (a code change and a deploy)",
  "takes weeks (moving data or callers)",
  "is not possible (published or destroyed)",
];
const TEAMS = ["1", "2–3", "4+"];
/** Base level for each [undo][teams] cell. */
const GRID = [
  [0, 1, 2],
  [1, 2, 2],
  [2, 2, 3],
  [3, 3, 3],
];
const LEVELS = [
  {
    name: "Just do it",
    write: "The pull request description",
    comments: "The code reviewer",
    decides: "The author",
    wait: "No extra wait",
  },
  {
    name: "Short record",
    write: "A decision record, about a page",
    comments: "Your team, and any team it touches",
    decides: "The author or a tech lead",
    wait: "About a day",
  },
  {
    name: "Mini design doc",
    write: "One to three pages, then a record",
    comments: "Each affected team",
    decides: "One named person",
    wait: "A few working days",
  },
  {
    name: "Full design doc",
    write: "A design doc, then records",
    comments: "Affected teams and specialists",
    decides: "Named approvers",
    wait: "A week or more, with a deadline",
  },
];

/** A decision with only one sensible design needs one level less. */
function level(undo: number, teams: number, open: boolean) {
  const base = GRID[undo][teams];
  if (open) return base;
  const floor = teams > 0 || undo >= 2 ? 1 : 0;
  return Math.max(floor, base - 1);
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 0 0 1rem; }
  caption { text-align: left; margin-bottom: 0.4rem; }
  th, td { border: 1px solid var(--border); padding: 0.3rem; text-align: center; font-weight: 400; }
  td { color: var(--text); font-variant-numeric: tabular-nums; }
  td[data-on] { outline: 3px solid var(--accent); outline-offset: -3px; background: var(--surface-2); font-weight: 700; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  .panels { display: grid; }
  dl { grid-area: 1 / 1; display: grid; grid-template-columns: 6rem minmax(0, 1fr); gap: 0.3rem 0.75rem; align-content: start; margin: 0; visibility: hidden; }
  dl[data-on] { visibility: visible; }
  dt { color: var(--muted); }
  dd { margin: 0; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const options = (labels: string[]) =>
  labels.map((text, i) => `<option value="${i}">${text}</option>`).join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Undo takes <select name="undo">${options(UNDO)}</select></label>
    <label>Teams <select name="teams">${options(TEAMS)}</select></label>
    <label><input type="checkbox" name="open" checked> several sensible designs</label>
  </div>
  <table>
    <caption>Level by time to undo (rows) and teams affected (columns)</caption>
    <thead><tr><th scope="col">undo</th>${TEAMS.map(t => `<th scope="col">${t}</th>`).join("")}</tr></thead>
    <tbody>${UNDO.map(u => `<tr><th scope="row">${u}</th>${"<td></td>".repeat(TEAMS.length)}</tr>`).join("")}</tbody>
  </table>
  <p class="readout" role="status"></p>
  <div class="panels">${LEVELS.map(
    l =>
      `<dl><dt>Write</dt><dd>${l.write}</dd><dt>Comments</dt><dd>${l.comments}</dd><dt>Decides</dt><dd>${l.decides}</dd><dt>Wait</dt><dd>${l.wait}</dd></dl>`,
  ).join("")}</div>`;

/** A whole number from 0 to `max`, or the fallback. */
function choice(value: string | null, max: number, fallback: number) {
  const n = value === null ? Number.NaN : Math.round(Number(value));
  return Number.isNaN(n) ? fallback : Math.min(max, Math.max(0, n));
}

class DecisionWeight extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const undo = root.querySelector<HTMLSelectElement>('[name="undo"]')!;
    const teams = root.querySelector<HTMLSelectElement>('[name="teams"]')!;
    const open = root.querySelector<HTMLInputElement>('[name="open"]')!;
    const cells = root.querySelectorAll("td");
    const panels = root.querySelectorAll("dl");
    const readout = root.querySelector<HTMLElement>(".readout")!;

    undo.value = String(choice(this.getAttribute("reversal"), 3, 1));
    teams.value = String(choice(this.getAttribute("teams"), 2, 1));

    const render = () => {
      const u = Number(undo.value);
      const t = Number(teams.value);
      const chosen = level(u, t, open.checked);
      cells.forEach((cell, i) => {
        const row = Math.floor(i / TEAMS.length);
        const column = i % TEAMS.length;
        cell.textContent = String(level(row, column, open.checked));
        cell.toggleAttribute("data-on", row === u && column === t);
      });
      panels.forEach((panel, i) =>
        panel.toggleAttribute("data-on", i === chosen),
      );
      readout.textContent = `Level ${chosen}, ${LEVELS[chosen].name.toLowerCase()}: undoing ${UNDO_LONG[u]}, teams affected: ${TEAMS[t]}, and ${open.checked ? "several designs are sensible" : "one design is obvious"}.`;
    };
    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-decision-weight", DecisionWeight);
