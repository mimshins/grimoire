/**
 * <gr-loop-stepper> — predict what one click prints, then step a model of the
 * browser's event loop. The only free choice is where the browser puts the
 * frame among the two timer tasks, and a dropdown makes that choice.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
const CODE = `button.onclick = () => {
  setTimeout(() => {
    log("t1");
    Promise.resolve()
      .then(() => log("t1 then"));
  });
  setTimeout(() => log("t2"));
  requestAnimationFrame(
    () => log("frame"));
  Promise.resolve()
    .then(() => log("p1"))
    .then(() => log("p2"));
  log("click");
};`;

const LINES = ["click", "p1", "p2", "t1", "t1 then", "t2", "frame"];

type State = {
  running: string;
  micro: string[];
  tasks: string[];
  frame: string[];
  printed: string[];
  text: string;
};

/** Every state of the run. `frameAt` is the number of timers before the frame. */
function run(frameAt: number): State[] {
  let state: State = {
    running: "nothing",
    micro: [],
    tasks: ["click"],
    frame: [],
    printed: [],
    text: "The user clicked, so one task waits. Guess the order, then press step.",
  };
  const states = [state];
  const step = (next: Partial<State>, line: string) => {
    state = { ...state, ...next, printed: [...state.printed, line] };
    states.push(state);
  };

  step(
    {
      running: "task: click handler",
      tasks: ["t1", "t2"],
      micro: ["p1"],
      frame: ["frame"],
      text: "The click task queues two timers, one frame callback, and one microtask. Then it prints click.",
    },
    "click",
  );
  step(
    {
      running: "microtask: p1",
      micro: ["p2"],
      text: "The stack is empty, so microtasks run first. p1 queues p2.",
    },
    "p1",
  );
  step(
    {
      running: "microtask: p2",
      micro: [],
      text: "A microtask queued by a microtask runs in the same checkpoint. p2 goes before any task.",
    },
    "p2",
  );

  const frame = () =>
    step(
      {
        running: "rendering: frame callback",
        frame: [],
        text: "A rendering opportunity came. The frame callback runs, and then the browser draws.",
      },
      "frame",
    );
  if (frameAt === 0) frame();
  step(
    {
      running: "task: timer t1",
      tasks: ["t2"],
      micro: ["t1 then"],
      text: "One timer task runs. It queues a microtask.",
    },
    "t1",
  );
  step(
    {
      running: "microtask: t1 then",
      micro: [],
      text: "The microtask runs before the next task, so it goes ahead of t2.",
    },
    "t1 then",
  );
  if (frameAt === 1) frame();
  step(
    {
      running: "task: timer t2",
      tasks: [],
      text: "The second timer task runs.",
    },
    "t2",
  );
  if (frameAt === 2) frame();
  return states;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; gap: 0.6rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .row { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.25rem; }
  pre { margin: 0; font: inherit; color: var(--text); overflow-x: auto; }
  dl { margin: 0 0 0.75rem; }
  dt { color: var(--muted); }
  dd { margin: 0 0 0.35rem; min-height: 1.5em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font: inherit; }
  th, td { text-align: left; padding: 0.1rem 0.3rem; border: 0; border-bottom: 1px solid var(--border); background: none; white-space: nowrap; }
  th { color: var(--muted); font-weight: 500; }
  th:first-child { width: 2rem; }
  td { color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 6em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <div class="row">
      <button type="button" data-action="step">step</button>
      <button type="button" data-action="reset">reset</button>
      <label>frame comes
        <select>
          <option value="0">before t1</option>
          <option value="1">between t1 and t2</option>
          <option value="2">after t2</option>
        </select>
      </label>
    </div>
    <div class="row" role="group" aria-label="Your guess, in order">
      <span>guess:</span>
      ${LINES.map(line => `<button type="button" data-guess="${line}">${line}</button>`).join("")}
    </div>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <pre></pre>
    <div>
      <dl>
        <dt>running now</dt><dd data-part="running"></dd>
        <dt>microtask queue</dt><dd data-part="micro"></dd>
        <dt>waiting tasks</dt><dd data-part="tasks"></dd>
        <dt>frame callbacks</dt><dd data-part="frame"></dd>
      </dl>
      <table>
        <thead><tr><th>#</th><th>guess</th><th>printed</th></tr></thead>
        <tbody>${LINES.map((_, i) => `<tr><th scope="row">${i + 1}</th><td></td><td></td></tr>`).join("")}</tbody>
      </table>
    </div>
  </div>`;

class LoopStepper extends HTMLElement {
  declare root: ShadowRoot;
  declare states: State[];
  declare at: number;
  declare guess: string[];

  connectedCallback() {
    if (this.shadowRoot) return;
    this.root = this.attachShadow({ mode: "open" });
    this.root.adoptedStyleSheets = [styles];
    this.root.innerHTML = TEMPLATE;
    this.root.querySelector("pre")!.textContent = CODE;
    this.states = run(0);
    this.at = 0;
    this.guess = [];

    this.root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action, guess } = button.dataset;
      if (action === "step") this.at++;
      if (action === "reset") {
        this.at = 0;
        this.guess = [];
      }
      if (guess) this.guess.push(guess);
      this.render(
        guess
          ? `Your guess for line ${this.guess.length} is ${guess}.`
          : undefined,
      );
    });
    this.root.querySelector("select")!.addEventListener("change", event => {
      this.states = run(Number((event.target as HTMLSelectElement).value));
      this.at = 0;
      this.render(
        "The run starts again with the frame in its new place. Press step.",
      );
    });
    this.render();
  }

  render(message?: string) {
    const state = this.states[this.at];
    const done = this.at === this.states.length - 1;
    let text = message ?? state.text;
    if (done && !message && this.guess.length > 0) {
      const right = this.guess.filter((g, i) => g === state.printed[i]).length;
      text += ` Your guess was right on ${right} of ${LINES.length} lines.`;
    }
    this.root.querySelector(".readout")!.textContent = text;
    for (const cell of this.root.querySelectorAll<HTMLElement>("dd")) {
      const value = state[cell.dataset.part as "micro" | "running"];
      cell.textContent = Array.isArray(value)
        ? value.join(", ") || "empty"
        : value;
    }
    this.root.querySelectorAll("tbody tr").forEach((row, i) => {
      const [guessed, printed] = row.querySelectorAll("td");
      const line = state.printed[i];
      guessed.textContent = this.guess[i] ?? "";
      // A word, not a color, says whether the guess held.
      const miss = line && this.guess[i] && this.guess[i] !== line;
      printed.textContent = line ? `${line}${miss ? " (miss)" : ""}` : "";
    });
    for (const button of this.root.querySelectorAll("button")) {
      const { action, guess } = button.dataset;
      const off =
        action === "step"
          ? done
          : action === "reset"
            ? this.at === 0 && this.guess.length === 0
            : this.guess.includes(guess!);
      button.setAttribute("aria-disabled", String(off));
    }
  }
}

customElements.define("gr-loop-stepper", LoopStepper);
