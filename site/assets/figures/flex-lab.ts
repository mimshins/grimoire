/**
 * <gr-flex-lab> — one real flex row beside the arithmetic of the algorithm that
 * sizes it. The reader changes an item's basis, grow, shrink, and minimum
 * width. The row is laid out by the browser at a fixed 600 CSS pixels and only
 * scaled to fit, so the numbers never depend on the screen.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const WIDTH = 600;
const WORLD = 780;
const NAMES = ["A", "B", "C"];
/** Width of the one unbreakable thing inside each item. */
const CONTENT = [180, 60, 90];

type Setting = {
  basis: string;
  grow: string;
  shrink: string;
  min: string;
};

const CHOICES: Record<keyof Setting, string[]> = {
  basis: ["auto", "0", "100", "200", "300", "400"],
  grow: ["0", "1", "2", "3"],
  shrink: ["0", "1", "2", "3"],
  min: ["auto", "0", "250"],
};
const LABELS: Record<keyof Setting, string> = {
  basis: "basis",
  grow: "grow",
  shrink: "shrink",
  min: "min-width",
};
const KEYS = Object.keys(CHOICES) as (keyof Setting)[];

const fmt = (value: number) => String(Math.round(value * 10) / 10);

/** The CSS flex algorithm for one line, with minimum sizes and no maximums. */
function solve(settings: Setting[]) {
  const items = settings.map((s, i) => {
    const basis = s.basis === "auto" ? CONTENT[i] : Number(s.basis);
    const min = s.min === "auto" ? CONTENT[i] : Number(s.min);
    return { basis, min, grow: Number(s.grow), shrink: Number(s.shrink) };
  });
  const size = items.map(item => Math.max(item.basis, item.min));
  const wanted = size.reduce((a, b) => a + b, 0);
  const growing = wanted < WIDTH;
  const frozen = items.map(
    (item, i) =>
      (growing ? item.grow : item.shrink) === 0 ||
      (!growing && item.basis < size[i]),
  );
  const early = NAMES.filter((_, i) => frozen[i]).join(", ");
  const steps = [
    `${growing ? "Grow" : "Shrink"}: items ask for ${wanted} of ${WIDTH} px.${early ? ` Frozen at once: ${early}.` : ""}`,
  ];
  while (frozen.includes(false)) {
    const free =
      WIDTH -
      items.reduce(
        (sum, item, i) => sum + (frozen[i] ? size[i] : item.basis),
        0,
      );
    const weights = items.map((item, i) => {
      if (frozen[i]) return 0;
      return growing ? item.grow : item.shrink * item.basis;
    });
    const total = weights.reduce((a, b) => a + b, 0);
    const violated: number[] = [];
    const parts: string[] = [];
    items.forEach((item, i) => {
      if (frozen[i]) return;
      const share = total ? (free * weights[i]) / total : 0;
      const target = item.basis + share;
      size[i] = Math.max(target, item.min);
      parts.push(
        `${NAMES[i]} ${item.basis}${share < 0 ? "−" : "+"}${fmt(Math.abs(share))}`,
      );
      if (size[i] > target) violated.push(i);
    });
    const who = violated.map(i => `${NAMES[i]} at ${size[i]}`).join(", ");
    steps.push(
      `Round ${steps.length}: ${parts.join(", ")}.${who ? ` Below minimum, freeze ${who}.` : " No minimum is broken."}`,
    );
    if (!violated.length) break;
    for (const i of violated) frozen[i] = true;
  }
  return { items, size, growing, wanted, steps };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.35rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .view { position: relative; overflow: hidden; aspect-ratio: ${WORLD} / 130; }
  .world { position: absolute; top: 0; left: 0; width: ${WORLD}px; height: 130px; transform-origin: 0 0; }
  .edge { position: absolute; top: 0; left: 0; width: ${WIDTH}px; height: 130px; border: 2px solid var(--border-strong); box-sizing: border-box; }
  .row { position: absolute; top: 22px; left: 0; display: flex; width: ${WIDTH}px; height: 86px; }
  .item { flex: 0 0 0; background: var(--surface-2); outline: 2px solid var(--accent); outline-offset: -2px; }
  .content { height: 58px; margin-top: 14px; border: 2px dashed var(--text-2); box-sizing: border-box; color: var(--text); font: 600 32px/54px var(--font-mono); padding-left: 8px; white-space: nowrap; }
  table { width: 100%; margin: 0.9rem 0; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.2rem 0.3rem; text-align: right; border-bottom: 1px solid var(--border); font-weight: 400; }
  th:first-child { text-align: left; }
  thead th { color: var(--muted); }
  td { color: var(--text); }
  ol { list-style: none; margin: 0 0 0.9rem; padding: 0; }
  li { min-height: 4.5em; }
  .readout { margin: 0; min-height: 4.5em; color: var(--text); }
  @media (min-width: 40rem) { li { min-height: 3em; } .readout { min-height: 3em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>item <select data-key="item">${NAMES.map(n => `<option>${n}</option>`).join("")}</select></label>
    ${KEYS.map(key => `<label>${LABELS[key]} <select data-key="${key}">${CHOICES[key].map(v => `<option>${v}</option>`).join("")}</select></label>`).join("")}
  </div>
  <div class="view" role="img">
    <div class="world">
      <div class="row">${NAMES.map((n, i) => `<div class="item"><div class="content" style="width: ${CONTENT[i]}px">${n}</div></div>`).join("")}</div>
      <div class="edge"></div>
    </div>
  </div>
  <table>
    <thead><tr><th scope="col">item</th><th scope="col">basis</th><th scope="col">min</th><th scope="col">by hand</th><th scope="col">browser</th></tr></thead>
    <tbody>${NAMES.map(n => `<tr><th scope="row">${n}</th><td></td><td></td><td></td><td></td></tr>`).join("")}</tbody>
  </table>
  <ol aria-label="Steps of the algorithm"><li></li><li></li><li></li><li></li></ol>
  <p class="readout" role="status"></p>`;

class FlexLab extends HTMLElement {
  declare settings: Setting[];
  declare selected: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.settings = ["200", "300", "400"].map(basis => ({
      basis,
      grow: "1",
      shrink: "1",
      min: "auto",
    }));
    this.selected = 0;

    const view = root.querySelector<HTMLElement>(".view")!;
    const world = root.querySelector<HTMLElement>(".world")!;
    new ResizeObserver(() => {
      world.style.transform = `scale(${Math.min(1, view.clientWidth / WORLD)})`;
    }).observe(view);

    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      const key = select.dataset.key as keyof Setting | "item";
      if (key === "item") this.selected = select.selectedIndex;
      else this.settings[this.selected][key] = select.value;
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    for (const key of KEYS) {
      root.querySelector<HTMLSelectElement>(`[data-key="${key}"]`)!.value =
        this.settings[this.selected][key];
    }

    const { items, size, growing, wanted, steps } = solve(this.settings);
    const boxes = root.querySelectorAll<HTMLElement>(".item");
    const rows = root.querySelectorAll("tbody tr");
    boxes.forEach((box, i) => {
      const { grow, shrink, basis, min } = this.settings[i];
      box.style.flex = `${grow} ${shrink} ${basis === "auto" ? "auto" : `${basis}px`}`;
      box.style.minWidth = min === "auto" ? "auto" : `${min}px`;
    });
    const measured = [...boxes].map(box =>
      Number.parseFloat(getComputedStyle(box).width),
    );
    rows.forEach((row, i) => {
      const cells = row.querySelectorAll("td");
      const values = [items[i].basis, items[i].min, size[i], measured[i]];
      cells.forEach((cell, c) => (cell.textContent = fmt(values[c])));
    });
    root.querySelectorAll("li").forEach((line, i) => {
      line.textContent = steps[i] ?? "";
    });

    const total = size.reduce((a, b) => a + b, 0);
    const over = total - WIDTH;
    let outcome = "The items fill the row exactly.";
    if (over > 0.5) outcome = `The items overflow the row by ${fmt(over)} px.`;
    else if (over < -0.5) outcome = `${fmt(-over)} px of the row stays empty.`;
    root.querySelector(".readout")!.textContent =
      `The items ask for ${wanted} px of ${WIDTH}, so the row uses the ${growing ? "grow" : "shrink"} factors. ${outcome}`;
    root
      .querySelector(".view")!
      .setAttribute(
        "aria-label",
        `A ${WIDTH} pixel flex row. ${NAMES.map((n, i) => `${n} is ${fmt(measured[i])} pixels wide`).join(", ")}.`,
      );
  }
}

customElements.define("gr-flex-lab", FlexLab);
