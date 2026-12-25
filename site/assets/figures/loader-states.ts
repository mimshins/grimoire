/**
 * <gr-loader-states> — one loader built twice: from three booleans and from a
 * state machine. The reader fires events in any order; only the boolean version
 * can show several panels at once. The transitions match
 * `scripts/experiments/client-state.ts`.
 */
const PANELS = ["Spinner", "Rows", "Error"] as const;
type Flags = [loading: boolean, data: boolean, error: boolean];
type State = "idle" | "loading" | "success" | "failure";
type EventName = "load" | "data" | "error" | "cancel";

const LABELS: Record<EventName, string> = {
  load: "Load",
  data: "Response: data",
  error: "Response: error",
  cancel: "Cancel",
};

const BOOLEANS: Record<EventName, (f: Flags) => Flags> = {
  load: ([, d, e]) => [true, d, e],
  data: ([, , e]) => [false, true, e],
  error: ([, d]) => [false, d, true],
  cancel: ([, d, e]) => [false, d, e],
};

const MACHINE: Record<State, Partial<Record<EventName, State>>> = {
  idle: { load: "loading" },
  loading: { data: "success", error: "failure", cancel: "idle" },
  success: { load: "loading" },
  failure: { load: "loading" },
};

const PANELS_OF: Record<State, Flags> = {
  idle: [false, false, false],
  loading: [true, false, false],
  success: [false, true, false],
  failure: [false, false, true],
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
  section { border: 1px solid var(--border); padding: 0.75rem; }
  h4 { margin: 0 0 0.5rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  ul { list-style: none; margin: 0 0 0.5rem; padding: 0; display: grid; gap: 0.3rem; }
  li { display: flex; justify-content: space-between; gap: 0.5rem; padding: 0.25rem 0.5rem; border: 1px dashed var(--border); color: var(--muted); }
  li.on { border: 1px solid var(--border-strong); background: var(--surface-2); color: var(--text); font-weight: 600; }
  p { margin: 0; }
  .detail { min-height: 4.5em; }
  .verdict { min-height: 3em; color: var(--text); font-weight: 600; }
  .readout { margin: 1rem 0 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const column = (title: string) => `
  <section aria-label="${title}">
    <h4>${title}</h4>
    <ul>${PANELS.map(() => "<li></li>").join("")}</ul>
    <p class="detail"></p>
    <p class="verdict"></p>
  </section>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Events">
    ${Object.entries(LABELS)
      .map(
        ([name, label]) =>
          `<button type="button" data-event="${name}">${label}</button>`,
      )
      .join("")}
    <button type="button" data-event="reset">Reset</button>
  </div>
  <div class="stage">${column("Three booleans")}${column("State machine")}</div>
  <p class="readout" role="status"></p>`;

class LoaderStates extends HTMLElement {
  declare flags: Flags;
  declare state: State;
  /** The impossible boolean combinations reached so far. */
  declare found: Set<string>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.reset();
    this.render("Both loaders are idle. Fire events in any order.");
    root.addEventListener("click", event => {
      const name = (event.target as Element).closest("button")?.dataset.event;
      if (!name) return;
      if (name === "reset") {
        this.reset();
        this.render("Both loaders are idle again.");
        return;
      }
      this.fire(name as EventName);
    });
  }

  reset() {
    this.flags = [false, false, false];
    this.state = "idle";
    this.found = new Set();
  }

  fire(name: EventName) {
    this.flags = BOOLEANS[name](this.flags);
    if (this.flags.filter(Boolean).length > 1)
      this.found.add(this.flags.join());
    const next = MACHINE[this.state][name];
    const machine = next
      ? `The machine moved from ${this.state} to ${next}.`
      : `The machine ignored it, because ${this.state} has no move for it.`;
    this.state = next ?? this.state;
    const shown = PANELS.filter((_, i) => this.flags[i]).join(" and ");
    this.render(
      `Event "${LABELS[name]}". The booleans show ${shown || "no panel"}. ${machine}`,
    );
  }

  render(message: string) {
    const root = this.shadowRoot!;
    const [left, right] = root.querySelectorAll("section");
    const [loading, data, error] = this.flags;
    this.column(
      left!,
      this.flags,
      `isLoading: ${loading}\nhasData: ${data}\nhasError: ${error}`,
    );
    left!.querySelector(".verdict")!.textContent =
      `${this.flags.filter(Boolean).length > 1 ? "Impossible screen." : "Possible screen."} Bad combinations found: ${this.found.size} of 4.`;
    this.column(right!, PANELS_OF[this.state], `state: ${this.state}`);
    right!.querySelector(".verdict")!.textContent = "At most one panel.";
    root.querySelector(".readout")!.textContent = message;
  }

  column(section: Element, shown: Flags, detail: string) {
    section.querySelectorAll("li").forEach((item, i) => {
      item.className = shown[i] ? "on" : "";
      item.textContent = "";
      item.append(
        Object.assign(document.createElement("span"), {
          textContent: PANELS[i],
        }),
        Object.assign(document.createElement("span"), {
          textContent: shown[i] ? "shown" : "hidden",
        }),
      );
    });
    const line = section.querySelector<HTMLElement>(".detail")!;
    line.style.whiteSpace = "pre-line";
    line.textContent = detail;
  }
}

customElements.define("gr-loader-states", LoaderStates);
