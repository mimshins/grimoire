/**
 * <gr-context-budget> — a toy agent request. Each item is loaded always, on
 * demand, or never, and the figure shows the request size at turn 1 and at a
 * later turn. All sizes are invented; caching and the lookup steps are ignored.
 *
 * Authoring contract: docs/figures.md.
 */
type Mode = "always" | "demand" | "out";

const WINDOW = 128_000;
const PER_TURN = 2_000;
const MAX_TURN = 30;

// name, full size, index line while on demand, size once loaded, first turn that needs it
const ITEMS = [
  ["instructions", 3_000, 200, 3_000, 1],
  ["tool definitions", 55_000, 500, 3_000, 2],
  ["project notes", 4_000, 100, 4_000, 2],
  ["review runbook", 8_000, 100, 8_000, 12],
  ["API reference", 30_000, 200, 2_000, 6],
  ["old chat logs", 10_000, 100, 0, Infinity],
] as const;

const MODES: Record<Mode, string> = {
  always: "always",
  demand: "on demand",
  out: "left out",
};

const format = (value: number) => value.toLocaleString("en-US");

function cost(item: number, mode: Mode, turn: number): number {
  const [, full, index, loaded, need] = ITEMS[item];
  if (mode === "always") return full;
  if (mode === "out") return 0;
  return index + (turn >= need ? loaded : 0);
}

function request(modes: Mode[], turn: number): number {
  return ITEMS.reduce(
    (sum, _, i) => sum + cost(i, modes[i], turn),
    PER_TURN * (turn - 1),
  );
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 0; cursor: pointer; }
  button[aria-pressed="true"] { background: var(--surface); border-color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  input { accent-color: var(--accent); max-width: 9rem; }
  output { display: inline-block; min-width: 2ch; color: var(--text); }
  table { display: table; width: 100%; margin: 0; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.2rem 0.1rem; border: 0; border-bottom: 1px solid var(--border); text-align: right; font-weight: 400; background: none; overflow-wrap: anywhere; }
  th:first-child, td:first-child { width: 34%; text-align: left; }
  th:nth-child(2), td:nth-child(2) { width: 24%; text-align: left; white-space: nowrap; }
  thead th { color: var(--text); font-weight: 600; }
  tr.picked td:first-child { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }
  tfoot td { color: var(--text); font-weight: 600; }
  .meter { margin-top: 0.8rem; }
  .meter p { margin: 0 0 0.2rem; min-height: 3em; color: var(--text); }
  .track { height: 0.9rem; border: 1px solid var(--border-strong); }
  .fill { height: 100%; background: var(--series-1); }
  .fill.over { background: var(--series-2); }
  .readout { margin: 0.8rem 0 0; min-height: 10.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>item <select>${ITEMS.map(([name], i) => `<option value="${i}">${name}</option>`).join("")}</select></label>
    ${Object.entries(MODES)
      .map(
        ([mode, label]) =>
          `<button type="button" data-mode="${mode}">${label}</button>`,
      )
      .join("")}
    <label>turn <input type="range" min="1" max="${MAX_TURN}" step="1"> <output></output></label>
    <button type="button" data-reset>reset</button>
  </div>
  <table>
    <thead><tr><th>item</th><th>loaded</th><th>turn 1</th><th class="later"></th></tr></thead>
    <tbody></tbody>
    <tfoot></tfoot>
  </table>
  <div class="meter"><p></p><div class="track" aria-hidden="true"><div class="fill"></div></div></div>
  <div class="meter"><p></p><div class="track" aria-hidden="true"><div class="fill"></div></div></div>
  <p class="readout" role="status"></p>`;

class ContextBudget extends HTMLElement {
  declare modes: Mode[];
  declare turn: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.reset();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      if (button.dataset.mode) {
        const item = Number(root.querySelector("select")!.value);
        this.modes[item] = button.dataset.mode as Mode;
      } else {
        this.reset();
      }
      this.render();
    });
    root
      .querySelector("select")!
      .addEventListener("change", () => this.render());
    root.querySelector("input")!.addEventListener("input", event => {
      this.turn = Number((event.target as HTMLInputElement).value);
      this.render();
    });
    this.render();
  }

  reset() {
    this.modes = ITEMS.map(() => "always");
    this.turn = 20;
    this.shadowRoot!.querySelector("select")!.value = "1";
  }

  render() {
    const root = this.shadowRoot!;
    const { modes, turn } = this;
    const picked = Number(root.querySelector("select")!.value);
    root.querySelector("input")!.value = String(turn);
    root.querySelector("output")!.textContent = String(turn);
    root.querySelector(".later")!.textContent = `turn ${turn}`;
    for (const button of root.querySelectorAll<HTMLElement>("[data-mode]")) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.mode === modes[picked]),
      );
    }

    const row = (
      name: string,
      mode: string,
      first: number,
      later: number,
      mark = "",
    ) =>
      `<tr class="${mark}"><td>${name}</td><td>${mode}</td><td>${format(first)}</td><td>${format(later)}</td></tr>`;
    root.querySelector("tbody")!.innerHTML =
      ITEMS.map(([name], i) =>
        row(
          name,
          MODES[modes[i]],
          cost(i, modes[i], 1),
          cost(i, modes[i], turn),
          i === picked ? "picked" : "",
        ),
      ).join("") + row("history", "grows", 0, PER_TURN * (turn - 1));
    const first = request(modes, 1);
    const later = request(modes, turn);
    root.querySelector("tfoot")!.innerHTML = row("request", "", first, later);

    const meters = root.querySelectorAll(".meter");
    [
      [1, first],
      [turn, later],
    ].forEach(([at, size], i) => {
      const over = size - WINDOW;
      meters[i].querySelector("p")!.textContent =
        `Turn ${at}: ${format(size)} of ${format(WINDOW)} tokens` +
        (over > 0 ? `, over by ${format(over)}` : "");
      const fill = meters[i].querySelector<HTMLElement>(".fill")!;
      fill.style.width = `${Math.min(100, (size / WINDOW) * 100)}%`;
      fill.classList.toggle("over", over > 0);
    });

    let total = 0;
    let failsAt = 0;
    for (let k = 1; k <= turn && !failsAt; k++) {
      const size = request(modes, k);
      if (size > WINDOW) failsAt = k;
      else total += size;
    }
    const missing = ITEMS.filter(
      ([, , , , need], i) => modes[i] === "out" && need <= turn,
    ).map(([name, , , , need]) => `${name} from turn ${need}`);
    root.querySelector(".readout")!.textContent =
      (failsAt
        ? `The request no longer fits at turn ${failsAt}, so the task stops there.`
        : `Turns 1 to ${turn} read ${format(total)} input tokens in total.`) +
      (missing.length
        ? ` The agent needs, and lacks: ${missing.join(", ")}.`
        : " Nothing the task needs is missing.");
  }
}

customElements.define("gr-context-budget", ContextBudget);
