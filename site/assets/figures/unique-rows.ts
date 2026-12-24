/**
 * <gr-unique-rows> — a small invented table of clinic visits without names.
 * The reader coarsens or removes three columns and sees how many people are
 * still the only one with their combination. The last column says in words how
 * many rows look alike, and whether they all share one visit reason.
 *
 * `scripts/experiments/personal-data.ts` reads ROWS from this file.
 */
const ROWS = [
  "53001 1961-03-14 F asthma",
  "53004 1964-11-02 M flu",
  "53001 1967-06-21 F fracture",
  "53004 1967-01-09 M asthma",
  "53001 1992-05-30 F flu",
  "53004 1992-09-17 M fracture",
  "53001 1995-02-08 F migraine",
  "53004 1998-12-25 M flu",
  "53703 1962-04-04 F diabetes",
  "53711 1962-08-19 M diabetes",
  "53703 1968-10-01 F diabetes",
  "53711 1969-07-23 M diabetes",
  "53703 1991-01-15 F fracture",
  "53711 1994-03-03 M asthma",
  "53703 1994-11-11 F flu",
  "53711 1997-06-06 M migraine",
];

const CONTROLS = {
  zip: {
    label: "ZIP",
    levels: [
      ["full", "all 5 digits"],
      ["prefix", "first 3 digits"],
      ["none", "removed"],
    ],
  },
  born: {
    label: "born",
    levels: [
      ["full", "full date"],
      ["year", "year"],
      ["decade", "decade"],
      ["none", "removed"],
    ],
  },
  sex: {
    label: "sex",
    levels: [
      ["full", "kept"],
      ["none", "removed"],
    ],
  },
} as const;

type Column = keyof typeof CONTROLS;
const COLUMNS = Object.keys(CONTROLS) as Column[];

function show(column: Column, value: string, level: string) {
  if (level === "none") return "—";
  if (level === "prefix") return `${value.slice(0, 3)}**`;
  if (column === "born" && level === "year") return value.slice(0, 4);
  if (level === "decade") return `${value.slice(0, 3)}0s`;
  return value;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 7.5em; color: var(--text); }
  table { display: table; width: 100%; margin: 0; table-layout: fixed; border-collapse: collapse; font: inherit; font-size: 0.6875rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.15rem 0.2rem; border: 0; border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; overflow: hidden; background: none; }
  th { color: var(--muted); font-weight: 500; }
  th:nth-child(1) { width: 15%; } th:nth-child(2) { width: 25%; } th:nth-child(3) { width: 9%; } th:nth-child(4) { width: 24%; }
  td.group { color: var(--text-2); }
  tr.alone td { color: var(--text); }
  tr.alone td.group { font-weight: 700; }
  @media (min-width: 34rem) { .readout { min-height: 4.5em; } table { font-size: 0.75rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${COLUMNS.map(
      column =>
        `<label>${CONTROLS[column].label} <select data-column="${column}">${CONTROLS[
          column
        ].levels
          .map(([value, text]) => `<option value="${value}">${text}</option>`)
          .join("")}</select></label>`,
    ).join("")}
  </div>
  <p class="readout" role="status"></p>
  <table aria-label="Invented clinic visits, without names">
    <thead><tr><th>ZIP</th><th>born</th><th>sex</th><th>reason</th><th>alike</th></tr></thead>
    <tbody>${"<tr><td></td><td></td><td></td><td></td><td class='group'></td></tr>".repeat(ROWS.length)}</tbody>
  </table>`;

class UniqueRows extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const level = Object.fromEntries(
      COLUMNS.map(column => [
        column,
        root.querySelector<HTMLSelectElement>(`[data-column="${column}"]`)!
          .value,
      ]),
    ) as Record<Column, string>;

    const rows = ROWS.map(row => {
      const [zip, born, sex, reason] = row.split(" ");
      const cells = [
        show("zip", zip, level.zip),
        show("born", born, level.born),
        show("sex", sex, level.sex),
      ];
      return { cells, reason, key: cells.join(" ") };
    });
    const groups = Map.groupBy(rows, row => row.key);

    let alone = 0;
    let exposed = 0;
    let smallest = rows.length;
    for (const group of groups.values()) {
      smallest = Math.min(smallest, group.length);
      if (group.length === 1) alone++;
      else if (group.every(row => row.reason === group[0].reason))
        exposed += group.length;
    }

    root.querySelectorAll("tbody tr").forEach((tr, i) => {
      const { cells, reason, key } = rows[i];
      const group = groups.get(key)!;
      const same = group.every(row => row.reason === reason);
      const text =
        group.length === 1
          ? "only 1"
          : `${group.length}${same ? ", same" : ""}`;
      tr.classList.toggle("alone", group.length === 1);
      [...cells, reason, text].forEach((value, column) => {
        tr.children[column].textContent = value;
      });
    });

    root.querySelector(".readout")!.textContent =
      `${alone} of ${rows.length} people are the only one with their ZIP, birth and sex. ` +
      `The smallest group has ${smallest}, so the table is ${smallest}-anonymous. ` +
      `${exposed} people are in a group where everyone has the same reason.`;
  }
}

customElements.define("gr-unique-rows", UniqueRows);
