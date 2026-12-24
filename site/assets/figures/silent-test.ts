/**
 * <gr-silent-test> — what a red team that found nothing can still miss. The
 * reader sets the true success rate of one attempt, the number of attempts the
 * team made, and the number an attacker makes.
 *
 * The model assumes independent attempts with one fixed rate. The bound is the
 * one-sided 95% limit after zero successes, 1 - 0.05^(1/n).
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const CONTROLS = [
  {
    name: "p",
    label: "true rate per attempt",
    options: [0.01, 0.1, 0.5, 1, 5],
    fallback: 0.5,
    unit: "%",
  },
  {
    name: "n",
    label: "your test attempts",
    options: [30, 100, 300, 1000, 3000, 10000],
    fallback: 100,
    unit: "",
  },
  {
    name: "k",
    label: "attacker attempts",
    options: [1, 10, 100, 1000, 10000],
    fallback: 1000,
    unit: "",
  },
];
const ROWS = [
  "your test sees zero successes",
  "highest rate a silent test still allows (95% limit)",
  "attacker succeeds at least once, at the true rate",
  "attacker succeeds at least once, at that highest rate",
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  .readout { margin: 0 0 0.75rem; min-height: 4.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 1fr 7ch; gap: 0.25rem 0.75rem; margin-bottom: 0.75rem; }
  .value { text-align: right; color: var(--text); font-weight: 600; }
  .track { grid-column: 1 / -1; height: 0.75rem; border: 1px solid var(--border); }
  .bar { display: block; height: 100%; background: var(--series-1); }
  li:nth-child(even) .bar { background: var(--series-2); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } li > span:first-child { min-height: 3em; } }
  @media print { .controls { display: none; } }
`);

// No share here is ever exactly 0 or 1, so never print one as if it were.
const percent = (share: number) => {
  if (share > 0.9999) return ">99.99%";
  if (share < 0.00005) return "<0.01%";
  return `${(share * 100).toFixed(share < 0.1 ? 2 : 1)}%`;
};

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${CONTROLS.map(c => `<label>${c.label} <select data-name="${c.name}">${c.options.map(o => `<option value="${o}">${o}${c.unit}</option>`).join("")}</select></label>`).join("")}
  </div>
  <p class="readout" role="status"></p>
  <ul>
    ${ROWS.map(r => `<li><span>${r}</span><span class="value"></span><span class="track" aria-hidden="true"><span class="bar"></span></span></li>`).join("")}
  </ul>`;

class SilentTest extends HTMLElement {
  declare selects: HTMLSelectElement[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.selects = [...root.querySelectorAll("select")];
    for (const [i, c] of CONTROLS.entries()) {
      const asked = Number(this.getAttribute(c.name) ?? Number.NaN);
      this.selects[i].value = String(
        c.options.includes(asked) ? asked : c.fallback,
      );
    }
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const [pct, n, k] = this.selects.map(s => Number(s.value));
    const p = pct / 100;
    const bound = 1 - 0.05 ** (1 / n);
    const shares = [
      (1 - p) ** n,
      bound,
      1 - (1 - p) ** k,
      1 - (1 - bound) ** k,
    ];
    const values = root.querySelectorAll(".value");
    const bars = root.querySelectorAll<HTMLElement>(".bar");
    for (const [i, share] of shares.entries()) {
      values[i].textContent = percent(share);
      bars[i].style.width = `${share * 100}%`;
    }
    root.querySelector(".readout")!.textContent =
      `A test of ${n} attempts finds nothing with probability ${percent(shares[0])}. An attacker with ${k} ${k === 1 ? "attempt" : "attempts"} succeeds at least once with probability ${percent(shares[2])}.`;
  }
}

customElements.define("gr-silent-test", SilentTest);
