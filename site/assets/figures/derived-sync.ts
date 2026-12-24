/**
 * <gr-derived-sync> — one product's price in a source database and three derived
 * stores. Pick a sync method and a failure, then step through a day: the price
 * goes $20 → $25 → $30, failures strike at the $30 write (or the nightly job),
 * and the failed part is back at step 3. Each store is labeled current, behind,
 * or wrong in text; outline style and color only repeat it.
 * Attributes: `method` (dual, cdc, nightly), `failure` (none, write, stall,
 * crash). Contract: docs/figures.md — one control bar, a fixed aspect ratio, and
 * reserved readout and list heights, so nothing shifts.
 */
type Method = "dual" | "cdc" | "nightly";
type Failure = "none" | "write" | "stall" | "crash";
type State = "current" | "wrong" | "behind";
type Store = { value: number; state: State; note: string };
type StoryStep = string | ((f: Failure) => string | undefined);

const METHODS: [Method, string, string][] = [
  ["dual", "dual writes", "application writes each"],
  ["cdc", "change data capture", "change log, one consumer each"],
  ["nightly", "nightly rebuild", "nightly job copies the source"],
];
const FAILURES: [Failure, string][] = [
  ["none", "none"],
  ["write", "search write fails"],
  ["stall", "pipeline stalls"],
  ["crash", "app crashes mid-write"],
];
const STORES = ["Cache", "Search index", "Analytics"];
const TIMES = ["start", "09:00", "10:00", "10:30", "02:00"];
const DB = [20, 25, 30, 30, 30];
const LAST = DB.length - 1;

function copies(method: Method, failure: Failure, step: number) {
  const at = (value: number, state: State, note: string) => ({
    value,
    state,
    note,
  });
  return STORES.map((_, i) => {
    const db = DB[step];
    const search = i === 1;
    if (step === 0) return at(20, "current", "Matches the source");
    if (method === "dual") {
      if (step >= 2 && failure === "crash")
        return at(25, "wrong", "The app died before writing it; no retry");
      if (step >= 2 && failure === "write" && search)
        return at(25, "wrong", "Its write failed; nothing re-sends it");
      return at(db, "current", "Written by the request itself");
    }
    if (method === "cdc") {
      if (step === 2 && failure === "stall")
        return at(25, "behind", "Consumer stopped after change #1 of 2");
      if (step === 2 && failure === "write" && search)
        return at(25, "behind", "Consumer will retry change #2");
      return at(db, "current", `Applied change #${Math.min(step, 2)}`);
    }
    if (step < LAST) return at(20, "behind", "Next rebuild at 02:00");
    if (failure === "stall")
      return at(20, "behind", "The job did not run; next rebuild tomorrow");
    if (failure === "write" && search)
      return at(20, "behind", "Its load failed; next rebuild tomorrow");
    return at(30, "current", "Rebuilt from the source at 02:00");
  });
}

const EVENTS: Record<Method, StoryStep[]> = {
  dual: [
    "The application wrote $25 to the database, then to each derived store.",
    f =>
      (
        {
          none: "The application wrote $30 to the database, then to each store in turn.",
          write:
            "The database, cache, and analytics copy took $30. The write to the search index failed, and nothing will retry it.",
          crash:
            "The database committed $30, then the application crashed before it wrote any derived store.",
        } as Partial<Record<Failure, string>>
      )[f],
    f =>
      f === "none"
        ? "Nothing to catch up: the request already wrote every copy."
        : "The failure is over, but the lost writes were never queued anywhere. The copies stay wrong.",
    f =>
      f === "none"
        ? "No rebuild runs, and none is needed."
        : "No rebuild runs. The copies stay wrong until this product is written again, or someone repairs them by hand.",
  ],
  cdc: [
    "The database committed $25. The change entered its log, and each consumer applied it.",
    f =>
      ({
        none: "The database committed $30, and each consumer applied change #2 within moments.",
        write:
          "The search index rejected change #2. Its consumer keeps its position in the log and retries.",
        stall:
          "The pipeline stalled. Change #2 is in the database's log, but no consumer has read it yet.",
        crash:
          "The application crashed right after committing $30. The change was already in the database's log, so every consumer applied it.",
      })[f],
    f =>
      (
        {
          write:
            "The search index is back. Its consumer resumed at change #2 and caught up.",
          stall:
            "The pipeline restarted from its saved position, and every store caught up.",
        } as Partial<Record<Failure, string>>
      )[f] ?? "Nothing to catch up: the log delivered every change.",
    "No rebuild runs, and none is needed: the log already delivered every change.",
  ],
  nightly: [
    "The database holds $25. The derived stores keep $20 until tonight's job.",
    f =>
      `The database holds $30; the derived stores still show $20.${f === "crash" ? " The crash changes nothing: by day only the database is written." : ""}`,
    "The derived stores are still most of a day behind the source.",
    f =>
      (
        {
          write:
            "The job loaded the cache and analytics copy, but the search index load failed. It tries again tomorrow night.",
          stall:
            "The job did not run. Every derived store waits for tomorrow night.",
        } as Partial<Record<Failure, string>>
      )[f] ??
      "The job copied the database into every derived store. All of them show $30.",
  ],
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 0.6rem 1.25rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.1rem; }
  .buttons { display: flex; gap: 0.5rem; }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; width: 100%; }
  button:hover:not([aria-disabled="true"]), select:hover { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; margin-inline: auto; shape-rendering: crispEdges; }
  .box { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; }
  .box--source, .box--current { stroke: var(--series-1); stroke-width: 2; }
  .box--behind { stroke: var(--attention); stroke-width: 2; stroke-dasharray: 5 3; }
  .box--wrong { stroke: var(--critical); stroke-width: 3; }
  .edge { stroke: var(--border-strong); stroke-width: 1.5; }
  .edge--behind { stroke: var(--attention); stroke-dasharray: 5 3; }
  .edge--wrong { stroke: var(--critical); stroke-dasharray: 2 3; }
  .name { fill: var(--text-2); font: 600 10px var(--font-mono); text-anchor: middle; letter-spacing: 0.04em; }
  .value { fill: var(--text); font: 600 16px var(--font-mono); text-anchor: middle; }
  .tag { fill: var(--text); font: 600 10px var(--font-mono); text-anchor: middle; letter-spacing: 0.06em; }
  .via { fill: var(--text-2); font: 10px var(--font-mono); text-anchor: middle; }
  ul { list-style: none; margin: 0.9rem 0 0; padding: 0; display: grid; gap: 0.25rem; }
  li { min-height: 1.5em; } li b { color: var(--text); font-weight: 600; }
  @media (max-width: 34rem) { .readout { min-height: 9em; } li { min-height: 3em; } }
  @media print { .controls { display: none; } }
`);

const option = ([id, name]: string[]) =>
  `<option value="${id}">${name}</option>`;
const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Sync method<select data-id="method">${METHODS.map(option).join("")}</select></label>
    <label>Failure<select data-id="failure">${FAILURES.map(option).join("")}</select></label>
    <div class="buttons"><button type="button" data-action="step">step</button><button type="button" data-action="reset">reset</button></div>
  </div>
  <p class="readout" role="status"></p>
  <svg viewBox="0 0 330 196" role="img"></svg>
  <ul aria-label="Each derived store's copy"></ul>`;

class DerivedSync extends HTMLElement {
  declare parts: {
    method: HTMLSelectElement;
    failure: HTMLSelectElement;
    stall: HTMLOptionElement;
    step: HTMLButtonElement;
    reset: HTMLButtonElement;
    readout: HTMLElement;
    svg: SVGSVGElement;
    list: HTMLUListElement;
  };
  declare method: Method;
  declare failure: Failure;
  declare step: number;
  /** Appended to the readout when the figure changed a choice itself. */
  declare note: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      method: root.querySelector<HTMLSelectElement>('[data-id="method"]')!,
      failure: root.querySelector<HTMLSelectElement>('[data-id="failure"]')!,
      stall: root.querySelector<HTMLOptionElement>('option[value="stall"]')!,
      step: root.querySelector<HTMLButtonElement>('[data-action="step"]')!,
      reset: root.querySelector<HTMLButtonElement>('[data-action="reset"]')!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      svg: root.querySelector("svg")!,
      list: root.querySelector("ul")!,
    };
    const pick = <T extends string>(
      list: [T, ...string[]][],
      value: string | null,
    ) => (list.some(([id]) => id === value) ? (value as T) : list[0][0]);
    this.method = pick(METHODS, this.getAttribute("method"));
    this.failure = pick(FAILURES, this.getAttribute("failure"));
    Object.assign(this, { step: 0, note: "" });
    this.render();

    root.addEventListener("change", event => {
      this[(event.target as HTMLSelectElement).dataset.id as "method"] = (
        event.target as HTMLSelectElement
      ).value as Method;
      this.note = "";
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.step = button.dataset.action === "step" ? this.step + 1 : 0;
      this.note = "";
      this.render();
    });
  }

  fixFailure() {
    if (this.method === "dual" && this.failure === "stall") {
      this.failure = "none";
      this.note =
        " Dual writes have no pipeline to stall, so the failure is set to none.";
    }
  }

  message(stores: Store[]) {
    if (this.step === 0)
      return `Start: the database and every derived store hold $20. Press step to run the day.${this.note}`;
    const entry = EVENTS[this.method][this.step - 1];
    const event = typeof entry === "string" ? entry : entry(this.failure);
    const count = (state: State) =>
      stores.filter(store => store.state === state).length;
    return `${TIMES[this.step]} — ${event} Current: ${count("current")}, behind: ${count("behind")}, wrong: ${count("wrong")}.${this.note}`;
  }

  render() {
    const { method, failure, stall, step, reset, readout, svg, list } =
      this.parts;
    this.fixFailure();
    const stores = copies(this.method, this.failure, this.step);
    const via = METHODS.find(([id]) => id === this.method)![2];
    const boxes = stores
      .map((store, i) => {
        const x = 5 + i * 110;
        return `<line class="edge edge--${store.state}" x1="165" y1="104" x2="${x + 50}" y2="132"/>
          <rect class="box box--${store.state}" x="${x}" y="132" width="100" height="60"/>
          <text class="name" x="${x + 50}" y="147">${STORES[i].toUpperCase()}</text>
          <text class="value" x="${x + 50}" y="168">$${store.value}</text>
          <text class="tag" x="${x + 50}" y="184">${store.state.toUpperCase()}</text>`;
      })
      .join("");
    svg.innerHTML = `<line class="edge" x1="165" y1="58" x2="165" y2="80"/>
      <rect class="box box--source" x="105" y="4" width="120" height="54"/>
      <text class="name" x="165" y="19">SOURCE DATABASE</text>
      <text class="value" x="165" y="40">$${DB[this.step]}</text>
      <text class="via" x="165" y="52">system of record</text>
      <rect class="box" x="45" y="80" width="240" height="24"/>
      <text class="via" x="165" y="95">${via}</text>${boxes}`;
    readout.textContent = this.message(stores);
    list.innerHTML = stores
      .map(
        (s, i) =>
          `<li><b>${STORES[i]}: $${s.value}, ${s.state}.</b> ${s.note}.</li>`,
      )
      .join("");
    svg.setAttribute(
      "aria-label",
      `Source $${DB[this.step]}. ${list.textContent}`,
    );
    method.value = this.method;
    failure.value = this.failure;
    stall.disabled = this.method === "dual";
    stall.setAttribute("aria-disabled", String(this.method === "dual"));
    step.setAttribute("aria-disabled", String(this.step >= LAST));
    reset.setAttribute("aria-disabled", String(this.step === 0));
  }
}

customElements.define("gr-derived-sync", DerivedSync);
