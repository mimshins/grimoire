/**
 * <gr-hop-search> — one multi-hop question answered twice, side by side: with a
 * single search, and by a model that searches again. Step forward and watch what
 * each side has read and what it has cost. The documents are invented, and the
 * costs are the givens of scripts/experiments/agentic-search.ts.
 *
 * Attributes: none. Authoring contract: docs/figures.md. Every row is always in
 * the layout and only its visibility changes, so the figure never shifts.
 */
type Row = { from: number; text: string };

const ONE_SHOT: Row[] = [
  { from: 1, text: "Search: the whole question" },
  { from: 1, text: "Read: Password reset (names “courier”)" },
  { from: 1, text: "Read: On-call handbook (no names)" },
  { from: 1, text: "Read: Password policy (no names)" },
  { from: 2, text: "Answer: courier sends it. On call: not found." },
];

const AGENTIC: Row[] = [
  { from: 1, text: "Search: the whole question" },
  { from: 1, text: "Read: the same three pages" },
  { from: 2, text: "Search: “courier owner”" },
  { from: 2, text: "Read: Courier runbook (team Falcon)" },
  { from: 3, text: "Search: “Falcon on call”" },
  { from: 3, text: "Read: Falcon rota (Dana, this week)" },
  { from: 4, text: "Answer: Dana, with all three pages cited." },
];

/** Searches, input tokens and seconds after each step. */
const ONE_COST = [
  [0, 0, 0],
  [1, 0, 0.3],
  [1, 3500, 3.8],
  [1, 3500, 3.8],
  [1, 3500, 3.8],
];
const AGENT_COST = [
  [0, 0, 0],
  [1, 2000, 1.8],
  [2, 5600, 3.6],
  [3, 10_800, 5.4],
  [3, 17_600, 8.9],
];

const MESSAGES = [
  "Question: who is on call for the service that sends password reset email? Press Next step.",
  "Both sides run the same first search. It finds the service name, “courier”, but no owner.",
  "One-shot must answer now. The agent has read “courier”, so it searches for that new word.",
  "The runbook named team Falcon. That word was in neither the question nor the first results.",
  "Each link in the chain has a page behind it, so the agent stops and answers.",
];
const LAST = MESSAGES.length - 1;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .count { font-variant-numeric: tabular-nums; }
  .say { display: grid; margin-bottom: 0.9rem; color: var(--text); }
  .say > * { grid-area: 1 / 1; margin: 0; }
  .say > [aria-hidden] { visibility: hidden; }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; }
  section { display: flex; flex-direction: column; border: 1px solid var(--border); padding: 0.6rem 0.75rem; }
  h3 { margin: 0 0 0.5rem; font: 600 0.75rem var(--font-mono); color: var(--text); text-transform: uppercase; letter-spacing: 0.05em; }
  ol { list-style: none; margin: 0 0 0.75rem; padding: 0; display: grid; gap: 0.35rem; }
  li { border-left: 2px solid var(--border-strong); padding-left: 0.5rem; }
  li.search { border-left-color: var(--series-2); color: var(--text); }
  li.answer { border-left-color: var(--series-1); color: var(--text); }
  li.pending { visibility: hidden; }
  dl { display: grid; grid-template-columns: 1fr auto; gap: 0.1rem 0.5rem; margin: auto 0 0; padding-top: 0.5rem; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  dd { margin: 0; text-align: right; color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const column = (title: string, rows: Row[]) => `
  <section aria-label="${title}">
    <h3>${title}</h3>
    <ol>${rows
      .map(({ text }) => {
        const kind = text.split(":")[0].toLowerCase();
        return `<li class="${kind}">${text}</li>`;
      })
      .join("")}</ol>
    <dl><dt>searches</dt><dd></dd><dt>input tokens</dt><dd></dd><dt>seconds</dt><dd></dd></dl>
  </section>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-move="-1">← back</button>
    <button type="button" data-move="1">next step →</button>
    <button type="button" data-move="0">reset</button>
    <span class="count"></span>
  </div>
  <div class="say">
    <p role="status"></p>
    ${MESSAGES.map(text => `<p aria-hidden="true">${text}</p>`).join("")}
  </div>
  <div class="stage">${column("One-shot", ONE_SHOT)}${column("Agentic", AGENTIC)}</div>`;

class HopSearch extends HTMLElement {
  declare step: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.step = 0;
    this.render();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const move = Number(button.dataset.move);
      this.step = move === 0 ? 0 : this.step + move;
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const { step } = this;
    const sides = [
      [ONE_SHOT, ONE_COST],
      [AGENTIC, AGENT_COST],
    ] as const;
    for (const [i, section] of [
      ...root.querySelectorAll("section"),
    ].entries()) {
      const [rows, cost] = sides[i];
      for (const [j, item] of section.querySelectorAll("li").entries()) {
        item.classList.toggle("pending", rows[j].from > step);
      }
      for (const [j, cell] of section.querySelectorAll("dd").entries()) {
        cell.textContent = cost[step][j].toLocaleString("en-US");
      }
    }
    root.querySelector('[role="status"]')!.textContent = MESSAGES[step];
    root.querySelector(".count")!.textContent = `step ${step} of ${LAST}`;
    const off = [step === 0, step === LAST, step === 0];
    for (const [i, button] of root.querySelectorAll("button").entries()) {
      button.setAttribute("aria-disabled", String(off[i]));
    }
  }
}

customElements.define("gr-hop-search", HopSearch);
