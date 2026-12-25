/**
 * <gr-dialog-leak> — a simulation of a dialog that registers a listener, a
 * timer, and a subscription. Each round opens and closes it; the boxes choose
 * which cleanups run. A dialog stays while any reference to it remains. The
 * sizes are invented and the browser's own memory is not measured.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const ROUNDS = 8;
const DIALOG_KB = 400;
const RECORD_KB = 50;
const CACHE_LIMIT = 3;
const START_ROUNDS = 3;
const MAX_KB = ROUNDS * (DIALOG_KB + RECORD_KB);

const HOLDERS = [
  {
    key: "listener",
    letter: "L",
    box: "remove resize listener",
    name: "the resize listener",
  },
  { key: "timer", letter: "T", box: "clear timer", name: "the timer" },
  {
    key: "subscription",
    letter: "S",
    box: "unsubscribe",
    name: "the subscription",
  },
] as const;

const mb = (kb: number) => (kb / 1000).toFixed(2);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); margin: 0; }
  .key { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; margin: 0 0 0.5rem; }
  .key span { display: inline-flex; gap: 0.4rem; align-items: center; }
  i { width: 10px; height: 10px; box-sizing: border-box; }
  .dialogs { background: var(--series-1); }
  .cache { border: 2px solid var(--series-2); }
  ol { display: grid; grid-template-columns: repeat(${ROUNDS}, minmax(0, 1fr)); gap: 0.25rem; margin: 0; padding: 0; list-style: none; text-align: center; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-rows: 1.5rem 10rem 1.5rem 3rem; min-width: 0; }
  .total { color: var(--text); }
  .bar { display: flex; flex-direction: column; justify-content: flex-end; border-bottom: 1px solid var(--border-strong); padding-inline: 12%; }
  .bar i { width: 100%; }
  .held { overflow-wrap: anywhere; line-height: 1.3; padding-top: 0.25rem; color: var(--text); }
  .readout { margin: 0.75rem 0 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="open">open and close</button>
    <button type="button" data-action="reset">reset</button>
    ${HOLDERS.map(h => `<label><input type="checkbox" name="${h.key}"> ${h.box}</label>`).join("")}
    <label><input type="checkbox" name="bound"> bound the cache</label>
  </div>
  <p class="key">
    <span><i class="dialogs"></i>dialogs that stayed, MB</span>
    <span><i class="cache"></i>cache, MB</span>
  </p>
  <ol aria-label="Memory kept after each round, in megabytes"></ol>
  <p class="readout" role="status"></p>`;

/** What one finished round left behind. */
type Round = { holders: string[]; dialogsKb: number; cacheKb: number };

class DialogLeak extends HTMLElement {
  declare rounds: Round[];
  declare list: HTMLOListElement;
  declare readout: HTMLElement;
  declare open: HTMLButtonElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.list = root.querySelector("ol")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.open = root.querySelector<HTMLButtonElement>('[data-action="open"]')!;
    this.reset();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "open") this.run();
      else this.reset();
    });
    root.addEventListener("change", event => {
      const input = event.target as HTMLInputElement;
      if (input.name === "bound") {
        const last = this.rounds.at(-1);
        if (input.checked && last) {
          last.cacheKb = Math.min(last.cacheKb, CACHE_LIMIT * RECORD_KB);
        }
        this.render(
          input.checked
            ? `The cache now keeps ${CACHE_LIMIT} records and drops the older ones.`
            : "The cache has no limit again. Dropped records do not come back.",
        );
        return;
      }
      this.render(
        this.rounds.length < ROUNDS
          ? "The next round uses this setting. Dialogs already kept stay."
          : "All rounds have run, and dialogs already kept stay. Reset to start again.",
      );
    });
  }

  checked(name: string) {
    return this.shadowRoot!.querySelector<HTMLInputElement>(
      `input[name="${name}"]`,
    )!.checked;
  }

  reset() {
    // The opening rounds run with no cleanup, so the boxes go back to empty.
    for (const box of this.shadowRoot!.querySelectorAll("input")) {
      box.checked = false;
    }
    this.rounds = [];
    while (this.rounds.length < START_ROUNDS) this.run();
    this.render(
      `${START_ROUNDS} rounds have run. Tick a box, then open and close again.`,
    );
  }

  run() {
    const held = HOLDERS.filter(h => !this.checked(h.key));
    const before = this.rounds.at(-1);
    const cached = (before?.cacheKb ?? 0) + RECORD_KB;
    const round: Round = {
      holders: held.map(h => h.letter),
      dialogsKb: (before?.dialogsKb ?? 0) + (held.length ? DIALOG_KB : 0),
      cacheKb: this.checked("bound")
        ? Math.min(cached, CACHE_LIMIT * RECORD_KB)
        : cached,
    };
    this.rounds.push(round);
    const fate = held.length
      ? `the closed dialog stayed, held by ${held.map(h => h.name).join(" and ")}`
      : "the closed dialog was freed";
    const end = this.rounds.length === ROUNDS ? " Reset to start again." : "";
    this.render(
      `Round ${this.rounds.length}: ${fate}. ${mb(round.dialogsKb + round.cacheKb)} MB stays above the start.${end}`,
    );
  }

  render(message: string) {
    this.list.innerHTML = Array.from({ length: ROUNDS }, (_, i) => {
      const round = this.rounds[i];
      if (!round) {
        return `<li><span class="total"></span><span class="bar"></span><span>${i + 1}</span><span class="held"></span></li>`;
      }
      const height = (kb: number) => `height: ${(kb / MAX_KB) * 100}%`;
      const held = round.holders.join("") || "freed";
      return `<li><span class="total">${mb(round.dialogsKb + round.cacheKb)}</span><span class="bar"><i class="cache" style="${height(round.cacheKb)}"></i><i class="dialogs" style="${height(round.dialogsKb)}"></i></span><span>${i + 1}</span><span class="held">${held}</span></li>`;
    }).join("");
    this.readout.textContent = message;
    this.open.setAttribute(
      "aria-disabled",
      String(this.rounds.length >= ROUNDS),
    );
  }
}

customElements.define("gr-dialog-leak", DialogLeak);
