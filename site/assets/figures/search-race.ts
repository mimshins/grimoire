/**
 * <gr-search-race> — a search box that sends one request per keystroke. The
 * reader picks how long each request takes and what the page does with an
 * answer, then steps through the events. The network is simulated, so the same
 * choices always give the same screen.
 */
const QUERIES = ["c", "ca", "cat"];
/** When each query is typed, in milliseconds. */
const TYPED = [0, 100, 200];
const LATENCIES = [50, 150, 300, 600];
const DEFAULTS = [600, 150, 300];
const END = TYPED[2]! + LATENCIES.at(-1)!;
const RESULTS = [
  "chair, cup, cat bed",
  "camera, candle, cat bed",
  "cat bed, cat food, cat tree",
];
const POLICIES = {
  all: "show every answer",
  latest: "ignore old answers",
  newer: "never go backwards",
  abort: "abort old requests",
};
type Policy = keyof typeof POLICIES;
type Event = { at: number; request: number; kind: "type" | "answer" };

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 0; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .screen { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 0.3rem 0.75rem; align-items: baseline; }
  input { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); border-radius: 0; padding: 0.25rem 0.5rem; width: 100%; max-width: 12rem; box-sizing: border-box; }
  .shown { color: var(--text); min-height: 3em; }
  ol { list-style: none; margin: 1rem 0; padding: 0; display: grid; gap: 0.7rem; }
  .row { display: flex; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; min-height: 3em; align-content: start; }
  .state { color: var(--text); }
  .lane { position: relative; height: 10px; border-bottom: 1px solid var(--border); }
  .bar { position: absolute; top: 1px; height: 7px; box-sizing: border-box; border: 1px solid var(--series-1); }
  .bar.done { background: var(--series-1); }
  .bar.dropped { border: 1px dashed var(--border-strong); background: none; }
  .now { position: absolute; top: -2px; width: 2px; height: 14px; background: var(--text); }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media (max-width: 30rem) { .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const latencySelect = (i: number) =>
  `<label>“${QUERIES[i]}” takes <select data-latency="${i}">${LATENCIES.map(ms => `<option value="${ms}"${ms === DEFAULTS[i] ? " selected" : ""}>${ms} ms</option>`).join("")}</select></label>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="step">next event</button>
    <button type="button" data-action="run">run to end</button>
    <button type="button" data-action="reset">reset</button>
    <label>page does <select data-policy>${Object.entries(POLICIES)
      .map(([value, text]) => `<option value="${value}">${text}</option>`)
      .join("")}</select></label>
    ${QUERIES.map((_, i) => latencySelect(i)).join("")}
  </div>
  <div class="screen">
    <label for="box">Search box</label><input id="box" readonly>
    <span>On screen</span><span class="shown"></span>
  </div>
  <ol aria-label="Requests">${QUERIES.map(q => `<li><div class="row"><span>request “${q}” <span class="times"></span></span><span class="state"></span></div><div class="lane" aria-hidden="true"><span class="bar"></span><span class="now"></span></div></li>`).join("")}</ol>
  <p class="readout" role="status"></p>`;

class SearchRace extends HTMLElement {
  declare latency: number[];
  declare policy: Policy;
  /** How many events have happened. */
  declare done: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = this.getAttribute("policy") ?? "";
    this.policy = Object.hasOwn(POLICIES, asked) ? (asked as Policy) : "all";
    root.querySelector<HTMLSelectElement>("[data-policy]")!.value = this.policy;
    this.latency = [...DEFAULTS];
    this.done = 0;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const total = this.events().length;
      const action = button.dataset.action;
      this.done =
        action === "step" ? this.done + 1 : action === "run" ? total : 0;
      this.render();
    });
    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      const index = select.dataset.latency;
      if (index === undefined) this.policy = select.value as Policy;
      else this.latency[Number(index)] = Number(select.value);
      this.done = 0;
      this.render();
    });
  }

  /** Every keystroke and every answer that reaches the page, in time order. */
  events(): Event[] {
    const events: Event[] = TYPED.map((at, request) => ({
      at,
      request,
      kind: "type",
    }));
    TYPED.forEach((at, request) => {
      const arrives = at + this.latency[request]!;
      if (this.abortedAt(request) === undefined) {
        events.push({ at: arrives, request, kind: "answer" });
      }
    });
    return events.toSorted((a, b) => a.at - b.at);
  }

  /** When the next keystroke cancels this request, if it is still waiting. */
  abortedAt(request: number) {
    const next = TYPED[request + 1];
    const waiting =
      next !== undefined && TYPED[request]! + this.latency[request]! > next;
    return this.policy === "abort" && waiting ? next : undefined;
  }

  render() {
    const events = this.events();
    const states = QUERIES.map(() => "not sent");
    let typed = -1;
    let shown = -1;
    let now = 0;
    let message = "Press “next event” to type the first letter.";
    for (const { at, request, kind } of events.slice(0, this.done)) {
      now = at;
      const name = `“${QUERIES[request]}”`;
      if (kind === "type") {
        typed = request;
        states[request] = "waiting";
        message = `${at} ms: the user has typed ${name}, and the page sends a request.`;
        if (request > 0 && this.abortedAt(request - 1) !== undefined) {
          states[request - 1] = "aborted";
          message += ` It aborts the request for “${QUERIES[request - 1]}”.`;
        }
        continue;
      }
      const old =
        (this.policy === "latest" && request < typed) ||
        (this.policy === "newer" && request < shown);
      if (old) {
        states[request] = "ignored";
        message = `${at} ms: the answer for ${name} arrives late, and the page ignores it.`;
        continue;
      }
      if (shown >= 0) states[shown] = "replaced";
      states[request] = "on screen";
      const back = request < shown;
      shown = request;
      message = `${at} ms: the answer for ${name} arrives and goes on screen${back ? ", over a newer one" : ""}.`;
    }
    const finished = this.done >= events.length;
    if (finished) {
      message +=
        shown === typed
          ? ` Finished: the results match the box.`
          : ` Finished: WRONG. The box says “${QUERIES[typed]}” and the results are for “${QUERIES[shown]}”.`;
    }

    const root = this.shadowRoot!;
    root.querySelector("input")!.value = typed < 0 ? "" : QUERIES[typed]!;
    root.querySelector(".shown")!.textContent =
      shown < 0
        ? "no results yet"
        : `results for “${QUERIES[shown]}”: ${RESULTS[shown]}`;
    root.querySelectorAll("li").forEach((row, i) => {
      const sent = TYPED[i]!;
      const stop = this.abortedAt(i) ?? sent + this.latency[i]!;
      row.querySelector(".times")!.textContent = `${sent}–${stop} ms`;
      row.querySelector(".state")!.textContent = states[i]!;
      const bar = row.querySelector<HTMLElement>(".bar")!;
      bar.style.left = `${(sent / END) * 100}%`;
      bar.style.width = `${((stop - sent) / END) * 100}%`;
      const dropped = states[i] === "ignored" || states[i] === "aborted";
      const arrived = states[i] === "on screen" || states[i] === "replaced";
      bar.classList.toggle("done", arrived);
      bar.classList.toggle("dropped", dropped);
      row.querySelector<HTMLElement>(".now")!.style.left =
        `calc(${(now / END) * 100}% - 1px)`;
    });
    root.querySelector(".readout")!.textContent = message;
    for (const button of root.querySelectorAll("button")) {
      const reset = button.dataset.action === "reset";
      button.setAttribute(
        "aria-disabled",
        String(reset ? this.done === 0 : finished),
      );
    }
  }
}

customElements.define("gr-search-race", SearchRace);
