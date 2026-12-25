/**
 * <gr-island-triggers> — a model of one product page under five hydration
 * strategies. It shows how much script each one loads and what happens to a
 * click on each part at a chosen moment. All sizes and speeds are givens of the
 * model, the same as in `scripts/experiments/hydration-and-islands.ts`.
 *
 * Attributes: `strategy` (full, load, idle, visible, interaction).
 */
const PAINT = 500; // ms until the server's HTML is on screen
const NETWORK = 5; // ms per KB
const CPU = 2; // ms per KB
const RUNTIME = 40; // KB
const SPAN = 3000; // ms shown on the time axis
const PARTS = [
  { name: "Menu", kb: 10, lower: false, control: true },
  { name: "Article text", kb: 60, lower: false, control: false },
  { name: "Buy button", kb: 5, lower: false, control: true },
  { name: "Gallery", kb: 30, lower: true, control: true },
  { name: "Reviews", kb: 45, lower: true, control: true },
];
const STRATEGIES = {
  full: "Full hydration",
  load: "Islands, on load",
  idle: "Islands, idle",
  visible: "Islands, visible",
  interaction: "Islands, on click",
};
type Strategy = keyof typeof STRATEGIES;
const CLICKS = [600, 1000, 1500, 2500];

/** When each part can answer a click: null without a control, Infinity if never. */
function readyTimes(strategy: Strategy, click: number, replay: boolean) {
  const full = strategy === "full";
  let arrived = PAINT;
  let done = PAINT;
  const run = (kb: number) => {
    arrived += kb * NETWORK;
    done = Math.max(arrived, done) + kb * CPU;
    return done;
  };
  if (full) {
    const all = run(PARTS.reduce((sum, part) => sum + part.kb, RUNTIME));
    return PARTS.map(part => (part.control ? all : null));
  }
  run(RUNTIME);
  const eager = PARTS.map(part =>
    part.control && (!part.lower || strategy === "load") ? run(part.kb) : null,
  );
  const booted = done;
  arrived = Math.max(arrived, booted);
  return PARTS.map((part, i) => {
    if (!part.control || eager[i] !== null) return eager[i];
    if (strategy === "idle") return run(part.kb);
    // Nothing hears an earlier click, so it cannot start the download.
    if (strategy === "interaction" && !replay && click < booted)
      return Infinity;
    const start =
      strategy === "visible" ? Math.max(click - 400, booted) : click;
    return Math.max(start, booted) + part.kb * (NETWORK + CPU);
  });
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; min-width: 0; max-width: 100%; cursor: pointer; }
  select { min-width: 0; max-width: 100%; }
  input { accent-color: var(--accent); }
  select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 9rem minmax(0, 1fr) 13rem; gap: 0 0.75rem; align-items: center; padding: 0.4rem 0; border-top: 1px solid var(--border); min-height: 3em; }
  .name { color: var(--text); }
  .kb { display: block; color: var(--muted); }
  .track { position: relative; height: 10px; border: 1px solid var(--border-strong); }
  .wait { position: absolute; inset: 0 auto 0 0; background: var(--series-2); }
  .live { position: absolute; inset: 0 0 0 auto; background: var(--series-1); }
  .click { position: absolute; top: -5px; bottom: -5px; width: 2px; background: var(--text); }
  .axis { margin: 0.4rem 0 0; color: var(--muted); }
  @media (max-width: 34rem) {
    li { grid-template-columns: minmax(0, 1fr); gap: 0.35rem; }
    .kb { display: inline; margin-left: 0.6rem; }
    .out { min-height: 1.5em; }
    .readout { min-height: 9em; }
  }
  @media print { .controls { display: none; } }
`);

const options = (entries: [string, string][]) =>
  entries
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>strategy <select name="strategy">${options(Object.entries(STRATEGIES))}</select></label>
    <label>click at <select name="click">${options(CLICKS.map(ms => [String(ms), `${ms / 1000} s`]))}</select></label>
    <label><input type="checkbox" name="replay"> replay early clicks</label>
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Parts of the page">${PARTS.map(
    part => `
    <li>
      <span class="name">${part.name}<span class="kb"></span></span>
      <span class="track" aria-hidden="true"><span class="wait"></span><span class="live"></span><span class="click"></span></span>
      <span class="out"></span>
    </li>`,
  ).join("")}
  </ul>
  <p class="axis">Time axis: 0 to ${SPAN / 1000} s. HTML is on screen at ${PAINT / 1000} s. The line marks the click.</p>`;

class IslandTriggers extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const strategy =
      root.querySelector<HTMLSelectElement>('[name="strategy"]')!;
    const click = root.querySelector<HTMLSelectElement>('[name="click"]')!;
    const replay = root.querySelector<HTMLInputElement>('[name="replay"]')!;
    const asked = this.getAttribute("strategy") ?? "";
    strategy.value = Object.hasOwn(STRATEGIES, asked) ? asked : "full";
    click.value = "1000";
    const render = () =>
      this.render(
        root,
        strategy.value as Strategy,
        Number(click.value),
        replay.checked,
      );
    root.addEventListener("change", render);
    render();
  }

  render(root: ShadowRoot, strategy: Strategy, click: number, replay: boolean) {
    const ready = readyTimes(strategy, click, replay);
    const percent = (ms: number) => `${Math.min(100, (ms / SPAN) * 100)}%`;
    let atLoad = RUNTIME;
    let later = 0;
    let atOnce = 0;
    root.querySelectorAll("li").forEach((row, i) => {
      const part = PARTS[i]!;
      const at = ready[i] ?? null;
      const shipped = strategy === "full" || part.control ? part.kb : 0;
      const deferred = part.lower && strategy !== "full" && strategy !== "load";
      if (deferred) later += shipped;
      else atLoad += shipped;
      row.querySelector(".kb")!.textContent = `${shipped} KB script`;
      row.querySelector<HTMLElement>(".track")!.style.visibility =
        at === null ? "hidden" : "visible";
      let out = "plain HTML, nothing to click";
      if (at !== null) {
        row.querySelector<HTMLElement>(".wait")!.style.width = percent(at);
        row.querySelector<HTMLElement>(".live")!.style.left = percent(at);
        row.querySelector<HTMLElement>(".click")!.style.left = percent(click);
        if (at <= click) {
          atOnce++;
          out = "click works at once";
        } else {
          out = replay ? `answers ${at - click} ms late` : "click is lost";
        }
        out += Number.isFinite(at)
          ? `, ready ${(at / 1000).toFixed(2)} s`
          : ", never loads";
      }
      row.querySelector(".out")!.textContent = out;
    });
    const extra =
      later === 0
        ? ""
        : strategy === "idle"
          ? ` and ${later} KB more when idle`
          : ` and up to ${later} KB more if the reader gets there`;
    root.querySelector(".readout")!.textContent =
      `${STRATEGIES[strategy]} loads ${atLoad} KB of script at the start${extra}, including a ${RUNTIME} KB runtime. A click at ${click / 1000} s works at once on ${atOnce} of 4 controls.`;
  }
}

customElements.define("gr-island-triggers", IslandTriggers);
