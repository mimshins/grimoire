/**
 * <gr-late-click> — a toy page that changes between the moment an agent looks
 * and the moment its click arrives. The reader picks the change and how the
 * agent names its target (a screen point or an element reference), and sees
 * what the click hits. A toy: real tools differ in how they issue references.
 *
 * Authoring contract for interactive figures: docs/figures.md. Both pages have
 * a fixed number of slots, so the figure never shifts.
 */
type Item = {
  ref: string;
  label: string;
};

const TARGET: Item = { ref: "e2", label: "Send report" };
const BEFORE: Item[] = [
  { ref: "e1", label: "Delete report" },
  TARGET,
  { ref: "e3", label: "Archive report" },
];
/** The slot the agent's screenshot shows the target in. */
const SLOT = BEFORE.indexOf(TARGET);
const SLOTS = 4;

type Change = {
  name: string;
  /** Rows on the page when the click arrives. */
  rows: (Item | string)[];
  covered?: boolean;
};

const CHANGES: Record<string, Change> = {
  none: { name: "nothing changes", rows: BEFORE },
  banner: {
    name: "a banner loads above",
    rows: ["Notice: new terms", ...BEFORE],
  },
  sort: { name: "the list re-sorts", rows: [BEFORE[2]!, BEFORE[0]!, TARGET] },
  redraw: {
    name: "the page redraws",
    rows: BEFORE.map((item, i) => ({ ...item, ref: `e${i + 7}` })),
  },
  dialog: { name: "a consent dialog opens", rows: BEFORE, covered: true },
  relabel: {
    name: "a row is reused",
    rows: [
      { ref: "e1", label: "Send report" },
      { ref: "e2", label: "Delete report" },
      BEFORE[2]!,
    ],
  },
};

function outcome(change: Change, by: string): [hit: number, sentence: string] {
  if (by === "point") {
    if (change.covered)
      return [
        SLOT,
        "Wrong click, no error: the point is now on the dialog, so the click accepts the terms.",
      ];
    const row = change.rows[SLOT];
    const label = typeof row === "object" ? row.label : "";
    return [
      SLOT,
      label === TARGET.label
        ? "Right click: Send report is still under the point."
        : `Wrong click, no error: the point is now on ${label}.`,
    ];
  }
  const at = change.rows.findIndex(
    row => typeof row === "object" && row.ref === TARGET.ref,
  );
  if (at < 0)
    return [
      -1,
      "No click, clear error: element e2 no longer exists, so the agent must look again.",
    ];
  if (change.covered)
    return [
      -1,
      "No click, clear error: the dialog covers e2, and this tool checks for that before it clicks.",
    ];
  const { label } = change.rows[at] as Item;
  return [
    at,
    label === TARGET.label
      ? at === SLOT
        ? "Right click: e2 is still Send report."
        : "Right click: the reference followed Send report to its new place."
      : `Wrong click, no error: e2 is now ${label}. Only reading the label again would catch it.`,
  ];
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; max-width: 100%; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 1rem; }
  h4 { margin: 0 0 0.4rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0.4rem; border: 1px solid var(--border-strong); display: grid; grid-template-rows: repeat(${SLOTS}, 2.75rem); gap: 0.35rem; }
  li { display: grid; grid-template-columns: 2.2rem minmax(0, 1fr) 2.6rem; align-items: center; padding: 0 0.4rem; border: 1px solid var(--border); background: var(--surface-2); color: var(--text); overflow: hidden; }
  li.empty { background: none; border-style: dashed; }
  li.note { background: none; }
  li.note span:nth-child(2) { color: var(--muted); }
  li.cover { border: 2px solid var(--warning); }
  li.hit { outline: 2px solid var(--text); outline-offset: -2px; }
  .ref { color: var(--muted); }
  .mark { text-align: right; font-weight: 600; }
  .readout { margin: 0.9rem 0 0; min-height: 4.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const options = Object.entries(CHANGES)
  .map(([key, change]) => `<option value="${key}">${change.name}</option>`)
  .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Then <select data-control="change">${options}</select></label>
    <label>Click by <select data-control="by">
      <option value="point">screen point</option>
      <option value="ref">element reference</option>
    </select></label>
  </div>
  <div class="stage">
    <div><h4>1. What the agent saw</h4><ol data-page="before"></ol></div>
    <div><h4>2. When the click arrives</h4><ol data-page="after"></ol></div>
  </div>
  <p class="readout" role="status"></p>`;

function draw(
  rows: (Item | string)[],
  by: string,
  mark: number,
  word: string,
  covered = false,
) {
  return Array.from({ length: SLOTS }, (_, i) => {
    const row = rows[i];
    const dialog = covered && i === SLOT;
    const note = typeof row === "string";
    let kind = !row ? "empty" : note ? "note" : "";
    if (dialog) kind = "cover";
    if (i === mark) kind += " hit";
    const ref = by === "ref" && typeof row === "object" ? row.ref : "";
    let text = !row ? "" : note ? row : row.label;
    if (dialog) text = "Dialog: Accept all";
    return `<li class="${kind}"><span class="ref">${dialog ? "" : ref}</span><span>${text}</span><span class="mark">${i === mark ? word : ""}</span></li>`;
  }).join("");
}

class LateClick extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = (name: string) =>
      root.querySelector<HTMLSelectElement>(`[data-control="${name}"]`)!;
    const changeSelect = select("change");
    const bySelect = select("by");
    const before = root.querySelector('[data-page="before"]')!;
    const after = root.querySelector('[data-page="after"]')!;
    const readout = root.querySelector(".readout")!;

    const asked = this.getAttribute("change") ?? "";
    changeSelect.value = Object.hasOwn(CHANGES, asked) ? asked : "banner";

    const render = () => {
      const change = CHANGES[changeSelect.value]!;
      const by = bySelect.value;
      const [hit, sentence] = outcome(change, by);
      before.innerHTML = draw(BEFORE, by, SLOT, by === "ref" ? "e2" : "+");
      after.innerHTML = draw(change.rows, by, hit, "click", change.covered);
      readout.textContent = sentence;
    };
    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-late-click", LateClick);
