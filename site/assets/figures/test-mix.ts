/**
 * <gr-test-mix> — pick how many tests a service has at each level and see which
 * planted bugs the suite catches, how long a run takes, and how often it fails
 * a correct change. Every bug, count, time, and rate is invented for the
 * exercise and matches scripts/experiments/testing-strategy.ts. Each row states
 * its result in text, so color only reinforces it.
 *
 * Attributes: `unit`, `integration`, `e2e` (initial amount: none, few, many).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const LEVELS = [
  {
    id: "unit",
    label: "unit",
    tests: [0, 40, 400],
    seconds: 0.01,
    flake: 0.00001,
  },
  {
    id: "integration",
    label: "integration",
    tests: [0, 10, 80],
    seconds: 1,
    flake: 0.0005,
  },
  {
    id: "e2e",
    label: "end-to-end",
    tests: [0, 5, 40],
    seconds: 30,
    flake: 0.005,
  },
];
const AMOUNTS = ["none", "few", "many"];
/** Smallest amount (1 few, 2 many) at which each level sees the bug, 0 if never. */
const BUGS: [string, number[]][] = [
  ["Total ignores the quantity", [1, 1, 1]],
  ["Free shipping starts above 50, not at 50", [2, 0, 0]],
  ["A discount applies twice", [2, 0, 0]],
  ["A query reads the wrong column", [0, 1, 1]],
  ["A failed payment leaves an order", [0, 2, 0]],
  ["A double click makes two orders", [0, 2, 0]],
  ["The pay button sends nothing", [0, 0, 1]],
  ["The page reads a renamed field", [0, 0, 1]],
  ["Refund screen breaks on gift cards", [0, 0, 2]],
  ["The shipping rule was misunderstood", [0, 0, 0]],
];

const duration = (seconds: number) => {
  const whole = Math.round(seconds);
  return whole < 60
    ? `${whole} s`
    : `${Math.floor(whole / 60)} min ${whole % 60} s`;
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); gap: 0.6rem 1rem; }
  li { border-left: 3px solid var(--series-1); padding-left: 0.6rem; min-height: 3em; }
  li span { display: block; }
  .bug { color: var(--text); }
  li.escaped { border-left: 3px dashed var(--series-2); }
  li.escaped .result { text-decoration: underline; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${LEVELS.map(
      level =>
        `<label>${level.label} tests <select data-level="${level.id}">${AMOUNTS.map(
          (amount, i) => `<option value="${amount}">${level.tests[i]}</option>`,
        ).join("")}</select></label>`,
    ).join("")}
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Planted bugs">${BUGS.map(
    ([bug]) =>
      `<li><span class="bug">${bug}</span><span class="result"></span></li>`,
  ).join("")}</ul>`;

class TestMix extends HTMLElement {
  declare selects: HTMLSelectElement[];
  declare readout: HTMLElement;
  declare rows: HTMLLIElement[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.selects = [...root.querySelectorAll("select")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.rows = [...root.querySelectorAll("li")];

    const fallback = ["many", "none", "none"];
    this.selects.forEach((select, i) => {
      const asked = this.getAttribute(LEVELS[i].id) ?? "";
      select.value = AMOUNTS.includes(asked) ? asked : fallback[i];
    });
    this.render();
    root.addEventListener("change", () => this.render());
  }

  render() {
    const mix = this.selects.map(select => AMOUNTS.indexOf(select.value));
    let caught = 0;
    BUGS.forEach(([, need], i) => {
      const by = LEVELS.filter(
        (_, level) => need[level] > 0 && mix[level] >= need[level],
      ).map(level => level.label);
      if (by.length > 0) caught++;
      const row = this.rows[i];
      row.classList.toggle("escaped", by.length === 0);
      row.querySelector(".result")!.textContent =
        by.length > 0 ? `caught: ${by.join(", ")}` : "escapes";
    });
    const seconds = LEVELS.reduce(
      (sum, level, i) => sum + level.tests[mix[i]] * level.seconds,
      0,
    );
    const green = LEVELS.reduce(
      (p, level, i) => p * (1 - level.flake) ** level.tests[mix[i]],
      1,
    );
    this.readout.textContent = `This suite catches ${caught} of ${BUGS.length} bugs. One run takes ${duration(seconds)}, and it fails a correct change ${((1 - green) * 100).toFixed(1)}% of the time.`;
  }
}

customElements.define("gr-test-mix", TestMix);
