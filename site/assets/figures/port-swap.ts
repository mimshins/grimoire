/**
 * <gr-port-swap> — swap the adapter on each side of an application core and see
 * which files the running program uses, which of them the swap touched, and that
 * the calls the core sees never change. State is text first; a solid outline and
 * the words "this swap" mark what changed.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Driving = {
  name: string;
  file: string;
  wire: string;
  wiring: (cards: string) => string;
};
type Driven = { name: string; file: string; wire: string; make: string };
type Side = "driving" | "driven";

const DRIVING: Record<string, Driving> = {
  http: {
    name: "HTTP",
    file: "adapters/http.ts",
    wire: 'POST /gift-cards/GC-7/redemptions\n{"cents": 500}',
    wiring: cards => `serveHttp(new Redemption(${cards}))`,
  },
  cli: {
    name: "CLI",
    file: "adapters/cli.ts",
    wire: "$ redeem GC-7 500",
    wiring: cards => `runCli(new Redemption(${cards}), argv)`,
  },
  test: {
    name: "test",
    file: "redeem.test.ts",
    wire: "a test case:\nredeem 500 from GC-7",
    wiring: cards => `const app = new Redemption(${cards})`,
  },
};

const DRIVEN: Record<string, Driven> = {
  postgres: {
    name: "Postgres",
    file: "adapters/postgres.ts",
    wire: "SELECT … WHERE code = 'GC-7'\nUPDATE … WHERE version = 1",
    make: "new PostgresGiftCards(pool)",
  },
  memory: {
    name: "in-memory",
    file: "adapters/memory.ts",
    wire: "rows.get('GC-7')\nrows.set('GC-7', …)",
    make: "new InMemoryGiftCards(seed)",
  },
  remote: {
    name: "remote API",
    file: "adapters/ledger.ts",
    wire: 'GET /cards/GC-7\nPUT /cards/GC-7  If-Match: "1"',
    make: "new LedgerGiftCards(url)",
  },
};

const FILES = [
  "core/redeem.ts",
  ...Object.values(DRIVING).map(adapter => adapter.file),
  ...Object.values(DRIVEN).map(adapter => adapter.file),
  "main.ts",
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); container-type: inline-size; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
  .box { border: 1px solid var(--border-strong); padding: 0.6rem; }
  .core { border: 2px solid var(--accent); }
  h4 { margin: 0 0 0.5rem; font: 600 0.75rem var(--font-mono); color: var(--text); min-height: 3em; }
  pre { margin: 0; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; min-height: 7.5em; color: var(--text); }
  .wiring { margin: 0.75rem 0; min-height: 4.5em; overflow-wrap: anywhere; }
  code { font: inherit; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 0.75rem; padding: 0.15rem 0.4rem; border: 1px solid transparent; }
  li.off { color: var(--muted); }
  li.on { color: var(--text); }
  li.hit { border-color: var(--accent); }
  .readout { margin: 0.75rem 0 0; min-height: 4.5em; color: var(--text); }
  @container (max-width: 34rem) {
    .stage { grid-template-columns: minmax(0, 1fr); }
    h4 { min-height: 0; }
    pre { min-height: 6em; }
    .wiring { min-height: 6em; }
    .readout { min-height: 7.5em; }
  }
  @media print { .controls { display: none; } }
`);

const options = (set: Record<string, { name: string }>) =>
  Object.entries(set)
    .map(([key, adapter]) => `<option value="${key}">${adapter.name}</option>`)
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>driving adapter <select data-side="driving">${options(DRIVING)}</select></label>
    <label>driven adapter <select data-side="driven">${options(DRIVEN)}</select></label>
  </div>
  <div class="stage">
    <div class="box"><h4 data-part="driving-title"></h4><pre data-part="driving-wire"></pre></div>
    <div class="box core"><h4>core: redeem.ts</h4><pre>in:  redeem("GC-7", 500)
out: find("GC-7")
     save(card)</pre></div>
    <div class="box"><h4 data-part="driven-title"></h4><pre data-part="driven-wire"></pre></div>
  </div>
  <p class="wiring"></p>
  <ul aria-label="Files in the program"></ul>
  <p class="readout" role="status"></p>`;

class PortSwap extends HTMLElement {
  /** The plugged-in adapter's key, per side. */
  declare choice: Record<Side, string>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.choice = { driving: "http", driven: "postgres" };
    this.render(
      new Set(),
      "HTTP drives the core and Postgres serves it. Choose another adapter.",
    );

    root.addEventListener("change", event => {
      const { side } = (event.target as HTMLElement).dataset as { side: Side };
      const before = this.choice[side];
      const next = (event.target as HTMLSelectElement).value;
      if (next === before) return;
      this.choice[side] = next;
      const set = side === "driving" ? DRIVING : DRIVEN;
      const wiring = this.wiringFile();
      this.render(
        new Set([set[next].file, wiring]),
        `${set[before].name} out, ${set[next].name} in: ${set[next].file} is plugged in and ${wiring} names it. core/redeem.ts is unchanged and receives the same calls.`,
      );
    });
  }

  wiringFile() {
    return this.choice.driving === "test" ? "redeem.test.ts" : "main.ts";
  }

  render(hit: Set<string>, message: string) {
    const root = this.shadowRoot!;
    const driving = DRIVING[this.choice.driving];
    const driven = DRIVEN[this.choice.driven];
    const part = (name: string) => root.querySelector(`[data-part="${name}"]`)!;
    part("driving-title").textContent = `driving: ${driving.name}`;
    part("driving-wire").textContent = driving.wire;
    part("driven-title").textContent = `driven: ${driven.name}`;
    part("driven-wire").textContent = driven.wire;
    root.querySelector(".wiring")!.innerHTML =
      `wiring in ${this.wiringFile()}: <code>${driving.wiring(driven.make)}</code>`;

    const used = new Set([
      "core/redeem.ts",
      driving.file,
      driven.file,
      this.wiringFile(),
    ]);
    root.querySelector("ul")!.innerHTML = FILES.map(file => {
      const on = used.has(file);
      let status = on ? "in use" : "not plugged in";
      if (file === "core/redeem.ts") status = "in use, never edited";
      if (hit.has(file)) status = "in use — this swap";
      const kind = hit.has(file) ? "on hit" : on ? "on" : "off";
      return `<li class="${kind}"><span>${file}</span><span>${status}</span></li>`;
    }).join("");
    root.querySelector(".readout")!.textContent = message;
  }
}

customElements.define("gr-port-swap", PortSwap);
