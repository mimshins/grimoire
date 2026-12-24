/**
 * <gr-cache-race> — one product price, cached and edited at the same moment.
 * The reader picks who removes the cached copy (nothing but the TTL, a bare
 * delete, a delete with a lease, or that plus a deleter fed by the change log)
 * and what goes wrong (a slow reader, or a writer that crashes before the
 * delete), then steps through the fixed schedule.
 *
 * Attributes: `strategy`, `scenario`, `step` (contract: docs/figures.md). The
 * list always has eight rows, the longest run, so the figure never shifts.
 */
const ROWS = 8;
const STRATEGIES = {
  ttl: "TTL only (solution 1)",
  delete: "delete, no lease",
  lease: "delete + lease (solution 2)",
  log: "+ change log (solution 3)",
};
const SCENARIOS = { slow: "slow reader", crash: "writer crashes" };

type Strategy = keyof typeof STRATEGIES;
type Scenario = keyof typeof SCENARIOS;
/** The cached entry: a price, or the lease a missing reader left. */
type Cache = { price?: number; lease?: true } | null;
type Frame = {
  db: number;
  cache: Cache;
  who?: string;
  text?: string;
  say?: string;
};

function schedule(strategy: Strategy, scenario: Scenario) {
  const leased = strategy === "lease" || strategy === "log";
  const state: { db: number; cache: Cache } = {
    db: 10,
    cache: scenario === "crash" ? { price: 10 } : null,
  };
  const frames: Frame[] = [{ ...state }];
  const add = (who: string, text: string, say: string) =>
    frames.push({ ...state, who, text, say });
  const stale = () =>
    state.cache?.price !== undefined && state.cache.price !== state.db;
  const commit = () => {
    state.db = 12;
    add(
      "writer",
      "commits price 12",
      "The writer's transaction commits. The database now says 12; nothing has touched the cache yet.",
    );
  };
  const next = () => {
    if (state.cache?.price !== undefined) {
      const old = stale();
      add(
        "shopper",
        `cache hit: sees ${state.cache.price}${old ? ", stale" : ""}`,
        old
          ? `A new shopper gets ${state.cache.price} from the cache. The real price is ${state.db}.`
          : `A new shopper gets ${state.db} from the cache, which is correct.`,
      );
    } else {
      state.cache = { price: state.db };
      add(
        "shopper",
        `miss: reads ${state.db}, stores it`,
        `A new shopper misses, ${leased ? "takes a new lease, " : ""}reads ${state.db} from the database and stores it.`,
      );
    }
  };
  const logDelete = () => {
    state.cache = null;
    add(
      "log reader",
      "sees the commit: DEL",
      "The process that reads the database's change log sees the committed update and deletes the key. It does not depend on the writer being alive.",
    );
  };

  if (scenario === "slow") {
    if (leased) state.cache = { lease: true };
    add(
      "reader",
      leased ? "miss: takes lease T1" : "miss",
      leased
        ? "The reader finds nothing and leaves a lease, a one-time token T1, under the key."
        : "The reader finds nothing under the key, so it will ask the database.",
    );
    add(
      "reader",
      "reads 10 from database",
      "The reader gets 10 from the database, then stalls before it can store it.",
    );
    commit();
    if (strategy === "ttl") {
      add(
        "writer",
        "leaves the cache alone",
        "In solution 1 the writer's job ends at the commit. Only the lifetime removes copies.",
      );
    } else {
      state.cache = null;
      add(
        "writer",
        leased ? "DEL: lease T1 gone" : "DEL: nothing there",
        leased
          ? "The writer deletes the key, which also destroys lease T1."
          : "The writer deletes the key. It is already empty, so the delete removes nothing.",
      );
    }
    if (leased) {
      add(
        "reader",
        "store 10 if T1: refused",
        "The late reader asks to store 10 only if T1 is still there. It is not, so the old price is thrown away.",
      );
      if (strategy === "log") logDelete();
    } else {
      state.cache = { price: 10 };
      add(
        "reader",
        "stores 10",
        "The late reader stores 10, after the writer has finished. Nothing will delete it again.",
      );
    }
    next();
  } else {
    commit();
    add(
      "writer",
      strategy === "ttl" ? "stops" : "crashes before DEL",
      strategy === "ttl"
        ? "The writer stops here. In solution 1 it had nothing left to do, so a crash changes nothing."
        : "The writer's process dies between the commit and the delete. No one is left to retry.",
    );
    next();
    if (strategy === "log") {
      logDelete();
      next();
    }
  }
  if (stale()) {
    state.cache = null;
    add(
      "cache",
      "TTL ends: copy expires",
      "Later the lifetime runs out, and the cache drops the old copy.",
    );
    next();
  }
  return frames;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; color: var(--muted); }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.75rem; margin: 0 0 1rem; }
  dl div { border: 1px solid var(--border-strong); padding: 0.5rem 0.6rem; }
  dt { font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  dd { margin: 0; color: var(--text); min-height: 3em; }
  dd.bad { color: var(--critical); font-weight: 600; }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 1.4rem 6rem minmax(0, 1fr); gap: 0 0.5rem; align-items: center; min-height: 3.2em; border-bottom: 1px solid var(--border); }
  li span:first-child { text-align: right; color: var(--muted); }
  li.now { color: var(--text); font-weight: 600; }
  @media (max-width: 34rem) { dl { grid-template-columns: minmax(0, 1fr); } dd { min-height: 1.5em; } .readout { min-height: 9em; } li { grid-template-columns: 1.2rem 4.8rem minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const options = (entries: Record<string, string>) =>
  Object.entries(entries)
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("");
const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>design: <select name="strategy">${options(STRATEGIES)}</select></label>
    <label>fault: <select name="scenario">${options(SCENARIOS)}</select></label>
    <button type="button" data-action="step">step</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <dl>
    <div><dt>database</dt><dd></dd></div>
    <div><dt>cache, key price:42</dt><dd></dd></div>
    <div><dt>do they agree?</dt><dd></dd></div>
  </dl>
  <ol aria-label="Steps so far">${"<li><span></span><span></span><span></span></li>".repeat(ROWS)}</ol>`;

class CacheRace extends HTMLElement {
  declare parts: {
    strategy: HTMLSelectElement;
    scenario: HTMLSelectElement;
    step: HTMLButtonElement;
    readout: HTMLElement;
    values: HTMLElement[];
    rows: HTMLLIElement[];
  };
  declare frames: Frame[];
  /** Index of the frame on screen. */
  declare at: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      strategy: root.querySelector<HTMLSelectElement>('[name="strategy"]')!,
      scenario: root.querySelector<HTMLSelectElement>('[name="scenario"]')!,
      step: root.querySelector<HTMLButtonElement>('[data-action="step"]')!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      values: [...root.querySelectorAll("dd")],
      rows: [...root.querySelectorAll("li")],
    };
    const { strategy, scenario } = this.parts;
    const wanted = this.getAttribute("strategy");
    strategy.value = Object.hasOwn(STRATEGIES, wanted!) ? wanted! : "delete";
    const fault = this.getAttribute("scenario");
    scenario.value = Object.hasOwn(SCENARIOS, fault!) ? fault! : "slow";
    this.restart(Number(this.getAttribute("step") ?? 0));

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "reset") return this.restart();
      this.at++;
      this.render();
    });
    root.addEventListener("change", () => this.restart());
  }

  restart(at = 0) {
    const { strategy, scenario } = this.parts;
    this.frames = schedule(
      strategy.value as Strategy,
      scenario.value as Scenario,
    );
    const last = this.frames.length - 1;
    this.at = Math.max(0, Math.min(last, Math.trunc(at) || 0));
    this.render();
  }

  render() {
    const frame = this.frames[this.at];
    const { readout, values, rows, step } = this.parts;
    const { db, cache } = frame;
    const old = cache?.price !== undefined && cache.price !== db;
    values[0].textContent = `price ${db}`;
    values[1].textContent = !cache
      ? "empty"
      : cache.lease
        ? "lease T1, no price"
        : `price ${cache.price}`;
    values[2].textContent = old
      ? `no: shoppers see ${cache.price}`
      : cache?.price === undefined
        ? "nothing cached to disagree"
        : "yes";
    values[2].className = old ? "bad" : "";
    rows.forEach((row, i) => {
      const shown = i < this.at ? this.frames[i + 1] : null;
      row.className = i === this.at - 1 ? "now" : "";
      row.children[0].textContent = String(i + 1);
      row.children[1].textContent = shown ? shown.who! : "";
      row.children[2].textContent = shown ? shown.text! : "";
    });
    const done = this.at === this.frames.length - 1;
    readout.textContent = this.at
      ? frame.say!
      : "The price is 10 and is about to become 12. Press step.";
    step.setAttribute("aria-disabled", String(done));
  }
}

customElements.define("gr-cache-race", CacheRace);
