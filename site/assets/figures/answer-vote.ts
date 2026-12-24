/**
 * <gr-answer-vote> — several attempts at one question, combined two ways. The
 * reader changes how often one attempt is right, how the wrong answers spread,
 * how often the checker passes a wrong one, and the number of attempts. Every
 * result is a number in text, and the bars only repeat it.
 *
 * The values are exact probabilities for independent attempts, the same
 * formulas as `scripts/experiments/reasoning-models.ts`.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, there are always three rows, and the readout reserves
 * its tallest message, so the figure never shifts.
 */
const COUNTS = [1, 3, 9, 27, 81];
const RIGHT = [0.2, 0.4, 0.6, 0.8];
const WRONG = [4, 1];
const PASSES = [0, 0.1, 0.3];

/** Majority vote; a wrong attempt lands on one of `wrong` equally likely answers. */
function vote(p: number, wrong: number, n: number) {
  const fact = [1];
  for (let i = 1; i <= n; i++) fact[i] = fact[i - 1] * i;
  let total = 0;
  for (let right = 1; right <= n; right++) {
    const rest = n - right;
    // ways[used][ties]: sum of 1/(c1!…) over the wrong answers placed so far.
    let ways = Array.from({ length: rest + 1 }, () =>
      Array.from({ length: wrong + 1 }, () => 0),
    );
    ways[0][0] = 1;
    for (let answer = 0; answer < wrong; answer++) {
      const next = ways.map(row => row.map(() => 0));
      for (let used = 0; used <= rest; used++) {
        for (let ties = 0; ties <= answer; ties++) {
          for (let c = 0; c <= Math.min(right, rest - used); c++) {
            next[used + c][ties + (c === right ? 1 : 0)] +=
              ways[used][ties] / fact[c];
          }
        }
      }
      ways = next;
    }
    const share = ways[rest].reduce((sum, w, ties) => sum + w / (ties + 1), 0);
    total +=
      (fact[n] / fact[right]) * p ** right * ((1 - p) / wrong) ** rest * share;
  }
  return total;
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  .counts { display: flex; flex-wrap: wrap; gap: 0.35rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); min-width: 2.6rem; padding: 0.35rem 0.5rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 0; cursor: pointer; }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 3px; font-weight: 700; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) 4.5rem; gap: 0.2rem 0.75rem; }
  .value { text-align: right; color: var(--text); font-weight: 600; }
  .bar { grid-column: 1 / -1; height: 0.8rem; border: 1px solid var(--border-strong); }
  .bar i { display: block; height: 100%; background: var(--series-1); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } li { min-height: 4em; align-content: start; } }
  @media print { .controls { display: none; } }
`);

const options = (values: number[], label: (value: number) => string) =>
  values
    .map(value => `<option value="${value}">${label(value)}</option>`)
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>one attempt is right <select data-name="right">${options(RIGHT, v => `${v * 100}%`)}</select></label>
    <label>wrong answers <select data-name="wrong">${options(WRONG, v => (v === 1 ? "all the same" : "spread over 4"))}</select></label>
    <label>checker passes a wrong one <select data-name="passes">${options(PASSES, v => `${v * 100}%`)}</select></label>
    <div class="counts" role="group" aria-label="Number of attempts">
      <span>attempts</span>
      ${COUNTS.map(n => `<button type="button" data-count="${n}">${n}</button>`).join("")}
    </div>
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Chance of a right final answer"></ul>`;

class AnswerVote extends HTMLElement {
  declare selects: HTMLSelectElement[];
  declare buttons: HTMLButtonElement[];
  declare readout: HTMLElement;
  declare list: HTMLUListElement;
  declare count: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.selects = [...root.querySelectorAll("select")];
    this.buttons = [...root.querySelectorAll("button")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.list = root.querySelector("ul")!;

    const pick = (values: number[], name: string, fallback: number) => {
      const asked = Number(this.getAttribute(name) ?? Number.NaN);
      return values.includes(asked) ? asked : fallback;
    };
    const [right, wrong, passes] = this.selects;
    right.value = String(pick(RIGHT, "right", 0.4));
    wrong.value = String(pick(WRONG, "wrong", 4));
    passes.value = String(pick(PASSES, "passes", 0.1));
    this.count = pick(COUNTS, "attempts", 9);
    this.render();

    root.addEventListener("change", () => this.render());
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.count = Number(button.dataset.count);
      this.render();
    });
  }

  render() {
    const [p, wrong, passes] = this.selects.map(select => Number(select.value));
    const n = this.count;
    const pass = p + (1 - p) * passes;
    const voted = vote(p, wrong, n);
    const checked = (p / pass) * (1 - (1 - pass) ** n);
    for (const button of this.buttons) {
      button.setAttribute(
        "aria-pressed",
        String(Number(button.dataset.count) === n),
      );
    }
    const trend =
      n === 1
        ? "With one attempt, all three rows are the same."
        : voted > p + 0.0005
          ? "The vote beats one attempt."
          : voted < p - 0.0005
            ? "The vote is worse than one attempt, because the wrong answer outvotes the right one."
            : "The vote gains nothing, because no answer pulls ahead.";
    const limit =
      passes === 0
        ? ""
        : ` The checker caps best-of-n at ${percent(p / pass)}.`;
    this.readout.textContent = `${n} attempt${n === 1 ? "" : "s"}, about ${n}× the output tokens. ${trend}${limit}`;
    this.list.innerHTML = [
      ["One attempt", p],
      ["Majority vote (self-consistency)", voted],
      ["Best-of-n with the checker", checked],
    ]
      .map(
        ([label, share]) =>
          `<li><span>${label}</span><span class="value">${percent(share as number)}</span><span class="bar" aria-hidden="true"><i style="width: ${(share as number) * 100}%"></i></span></li>`,
      )
      .join("");
  }
}

customElements.define("gr-answer-vote", AnswerVote);
