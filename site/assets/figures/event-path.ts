/**
 * <gr-event-path> — real DOM events through three nested elements. Each element
 * has a capture and a bubble listener. The reader picks one listener to call
 * stopPropagation or preventDefault, clicks, and reads the order the browser
 * actually used. Nothing is simulated.
 *
 * Authoring contract for interactive figures: docs/figures.md. The log has a
 * row for every possible listener, so the figure never shifts.
 */
const NODES = ["card", "row", "checkbox"] as const;
type Node = (typeof NODES)[number];

const LISTENERS = [
  "card, capture",
  "row, capture",
  "checkbox, capture",
  "checkbox, bubble",
  "row, bubble",
  "card, bubble",
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 0; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  input { accent-color: var(--accent); }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); gap: 1.25rem; align-items: start; }
  .box { border: 1px solid var(--border-strong); padding: 0.75rem; cursor: pointer; }
  .box .box { margin-top: 0.5rem; background: var(--surface-2); }
  .name { display: inline-block; pointer-events: none; color: var(--text); }
  .target { display: flex; gap: 0.5rem; align-items: center; margin-top: 0.5rem; pointer-events: none; }
  .target input { width: 1.25rem; height: 1.25rem; margin: 0; pointer-events: auto; }
  p { margin: 0; }
  ol { margin: 0.35rem 0; padding: 0; list-style: none; }
  li { min-height: 1.5em; border-bottom: 1px solid var(--border); color: var(--text); }
  .result { min-height: 3em; }
  .readout { margin-top: 0.9rem; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .result { min-height: 4.5em; } .readout { min-height: 6em; } }
  @media print { .controls { display: none; } }
`);

const options = ["nowhere", ...LISTENERS]
  .map(name => `<option>${name}</option>`)
  .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-click="card">click the card</button>
    <button type="button" data-click="row">click the row</button>
    <label>stopPropagation in <select data-pick="stop">${options}</select></label>
    <label>preventDefault in <select data-pick="prevent">${options}</select></label>
    <label><input type="checkbox" data-capture checked> capture listeners</label>
  </div>
  <div class="stage">
    <div class="box" data-node="card"><span class="name">card</span>
      <div class="box" data-node="row"><span class="name">row</span>
        <div class="target"><input type="checkbox" data-node="checkbox" aria-label="checkbox, the innermost element"><span class="name">checkbox</span></div>
      </div>
    </div>
    <div>
      <p class="from"></p>
      <ol aria-label="Listeners that ran, in order">${"<li></li>".repeat(LISTENERS.length)}</ol>
      <p class="result"></p>
    </div>
  </div>
  <p class="readout" role="status"></p>`;

class EventPath extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const one = <T extends Element>(selector: string) =>
      root.querySelector<T>(selector)!;
    const stop = one<HTMLSelectElement>('[data-pick="stop"]');
    const prevent = one<HTMLSelectElement>('[data-pick="prevent"]');
    const capture = one<HTMLInputElement>("[data-capture]");
    const tick = one<HTMLInputElement>('input[data-node="checkbox"]');
    const from = one<HTMLElement>(".from");
    const result = one<HTMLElement>(".result");
    const readout = one<HTMLElement>(".readout");
    const rows = root.querySelectorAll("li");

    const show = (target: string, lines: string[]) => {
      from.textContent = `event.target: ${target}`;
      rows.forEach((row, i) => {
        row.textContent = `${i + 1}. ${lines[i] ?? "—"}`;
      });
    };
    const reset = () => {
      show("none yet", []);
      result.textContent = "Default action: none yet.";
      readout.textContent =
        "Click the checkbox, the row, or the card to see which listeners run.";
    };

    let current: Event | undefined;
    let lines: string[] = [];
    const finish = (event: Event, target: Node) => {
      show(target, lines);
      const box = tick.checked ? "ticked" : "not ticked";
      result.textContent =
        target !== "checkbox"
          ? `Default action: a click on the ${target} has none.`
          : event.defaultPrevented
            ? `Default action canceled: the box stays ${box}.`
            : `Default action ran: the box is now ${box}.`;
      const count =
        lines.length === 1 ? "1 listener" : `${lines.length} listeners`;
      readout.textContent = `The click on the ${target} reached ${count}.`;
    };

    const listen = (node: Node, phase: "capture" | "bubble") => {
      const name = `${node}, ${phase}`;
      one(`[data-node="${node}"]`).addEventListener(
        "click",
        event => {
          if (phase === "capture" && !capture.checked) return;
          const target = (event.target as HTMLElement).dataset.node as Node;
          if (current !== event) {
            current = event;
            lines = [];
            // A task, not a microtask: it runs after the whole dispatch and
            // after a canceled checkbox has been restored.
            setTimeout(finish, 0, event, target);
          }
          let line = `${node} (${phase})`;
          if (prevent.value === name) {
            event.preventDefault();
            line += " prevents";
          }
          if (stop.value === name) {
            event.stopPropagation();
            line += " stops";
          }
          lines.push(line);
        },
        { capture: phase === "capture" },
      );
    };
    for (const node of NODES) {
      listen(node, "capture");
      listen(node, "bubble");
    }

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (button)
        one<HTMLElement>(`[data-node="${button.dataset.click}"]`).click();
    });
    root.addEventListener("change", event => {
      if (event.target !== tick) reset();
    });
    reset();
  }
}

customElements.define("gr-event-path", EventPath);
