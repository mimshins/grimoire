/**
 * <gr-blocked-pile> — who is in the pile of messages a filter blocked. The
 * reader sets how common abuse is, the catch rate, and the false alarm rate,
 * and sees what share of the blocked messages were innocent. Shape (filled or
 * hollow) carries the meaning, and the counts are stated in text.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const MESSAGES = 1_000_000;

type Key = "abuse" | "catch" | "alarm";

// Values are percentages, so that the markup and the labels stay the same.
const CHOICES: Record<
  Key,
  { label: string; initial: number; options: [number, string][] }
> = {
  abuse: {
    label: "abusive",
    initial: 0.1,
    options: [
      [0.01, "1 in 10,000"],
      [0.1, "1 in 1,000"],
      [1, "1 in 100"],
      [10, "1 in 10"],
      [50, "1 in 2"],
    ],
  },
  catch: {
    label: "catch rate",
    initial: 95,
    options: [50, 69, 90, 95, 99].map(v => [v, `${v}%`]),
  },
  alarm: {
    label: "false alarms",
    initial: 1,
    options: [0.01, 0.1, 1, 5, 11].map(v => [v, `${v}%`]),
  },
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  p { margin: 0 0 0.5rem; }
  .readout { color: var(--text); min-height: 7.5em; }
  .grid { display: grid; grid-template-columns: repeat(20, minmax(0, 1fr)); gap: 3px; max-width: 26rem; margin-bottom: 0.75rem; }
  .cell { aspect-ratio: 1; box-sizing: border-box; background: var(--series-1); }
  .cell.innocent { background: none; border: 1px solid var(--series-2); }
  .legend { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; }
  .legend span { display: inline-flex; gap: 0.4rem; align-items: center; }
  .legend .cell { width: 9px; }
  table { width: 100%; max-width: 26rem; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.15rem 0.25rem; border-bottom: 1px solid var(--border); text-align: right; font-weight: 400; }
  th:first-child { text-align: left; }
  thead th { color: var(--muted); }
  td { color: var(--text); }
  @media print { .controls { display: none; } }
`);

const select = (key: Key) =>
  `<label>${CHOICES[key].label} <select data-key="${key}">${CHOICES[key].options
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("")}</select></label>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${select("abuse")}${select("catch")}${select("alarm")}
  </div>
  <p class="readout" role="status"></p>
  <p>The blocked pile, as 100 squares:</p>
  <div class="grid" aria-hidden="true">${'<i class="cell"></i>'.repeat(100)}</div>
  <p class="legend">
    <span><i class="cell"></i>abusive</span>
    <span><i class="cell innocent"></i>innocent</span>
  </p>
  <table>
    <thead><tr><th scope="col">of 1,000,000</th><th scope="col">blocked</th><th scope="col">passed</th></tr></thead>
    <tbody>
      <tr><th scope="row">abusive</th><td></td><td></td></tr>
      <tr><th scope="row">innocent</th><td></td><td></td></tr>
    </tbody>
  </table>`;

const count = (n: number) => Math.round(n).toLocaleString("en-US");

class BlockedPile extends HTMLElement {
  declare values: Record<Key, number>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    this.values = { abuse: 0, catch: 0, alarm: 0 };
    for (const element of root.querySelectorAll("select")) {
      const key = element.dataset.key as Key;
      const { options, initial } = CHOICES[key];
      const asked = Number(this.getAttribute(key));
      this.values[key] = options.some(([value]) => value === asked)
        ? asked
        : initial;
      element.value = String(this.values[key]);
      element.addEventListener("change", () => {
        this.values[key] = Number(element.value);
        this.render();
      });
    }
    this.render();
  }

  render() {
    const abusive = (MESSAGES * this.values.abuse) / 100;
    const caught = (abusive * this.values.catch) / 100;
    const innocent = MESSAGES - abusive;
    const falseBlocks = (innocent * this.values.alarm) / 100;
    const blocked = caught + falseBlocks;
    const share = (falseBlocks / blocked) * 100;
    const root = this.shadowRoot!;
    // Never round a mixed pile to "all" or "none" innocent.
    const percent =
      share > 99.9
        ? "more than 99.9%"
        : share < 0.1
          ? "less than 0.1%"
          : `${share.toFixed(1)}%`;

    root.querySelector(".readout")!.textContent =
      `The filter blocks ${count(blocked)} of 1,000,000 messages. ` +
      `${count(falseBlocks)} of them, or ${percent}, are innocent. ` +
      `${count(abusive - caught)} abusive messages get through.`;

    const abusiveCells = Math.round(100 - share);
    root.querySelectorAll(".grid .cell").forEach((cell, i) => {
      cell.classList.toggle("innocent", i >= abusiveCells);
    });

    const cells = root.querySelectorAll("td");
    [caught, abusive - caught, falseBlocks, innocent - falseBlocks].forEach(
      (value, i) => (cells[i].textContent = count(value)),
    );
  }
}

customElements.define("gr-blocked-pile", BlockedPile);
