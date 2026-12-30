/**
 * <gr-breaker-timeline> — one caller sends one request per tick to a
 * dependency that goes down for a stretch. Each request is drawn as a cell: a
 * success, a failure that waited for its timeout (tall), a fast failure the
 * breaker returned without calling (hollow), or a probe. The breaker's state is
 * a trace under the timeline, its level naming the state; the tally compares
 * time spent waiting on timeouts with and without the breaker.
 *
 * The breaker trips when the failure rate over the last `window` calls reaches
 * the threshold (the window starts full of successes and must be full again
 * after a reset), stays open for a number of ticks, then lets one probe
 * through. Authoring contract for interactive figures: docs/figures.md.
 */
const TICKS = 32;
const LEFT = 70;
const CELL = 8;
const LEVELS = { closed: 82, half: 94, open: 106 };

type State = keyof typeof LEVELS;
type Kind = "ok" | "timeout" | "fast";
type Cell = {
  down: boolean;
  kind: Kind;
  state: State | null;
  probe?: boolean;
};
type Config = {
  start: number;
  length: number;
  threshold: number;
  /** Calls in the failure-rate window. */
  size: number;
  openFor: number;
  off: boolean;
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  input[type="range"] { width: 6.5rem; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { display: inline-block; min-width: 2ch; font-weight: 600; font-variant-numeric: tabular-nums; }
  label[aria-disabled="true"] { opacity: 0.45; }
  svg { display: block; width: 100%; max-width: 26rem; height: auto; shape-rendering: crispEdges; }
  .lane { fill: var(--muted); font: 11px var(--font-mono); dominant-baseline: central; }
  .axis { fill: var(--muted); font: 10px var(--font-mono); text-anchor: middle; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .up { fill: var(--border-strong); }
  .down { fill: var(--critical); }
  .ok { fill: var(--series-1); }
  .timeout { fill: var(--critical); }
  .fast { fill: none; stroke: var(--text-2); stroke-width: 1; }
  .probe { fill: var(--accent); }
  .state { fill: var(--text); }
  .none { fill: var(--muted); font: 10px var(--font-mono); text-anchor: middle; dominant-baseline: central; }
  .readout { margin: 0.9rem 0 0.4rem; min-height: 3em; color: var(--text); }
  .tally { margin: 0; min-height: 3em; font-variant-numeric: tabular-nums; }
  @media (max-width: 34rem) { .readout { min-height: 4.5em; } .tally { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>down at <input type="range" data-key="start" min="0" max="28" step="1"><output data-out="start"></output></label>
    <label>for <input type="range" data-key="length" min="0" max="24" step="1"><output data-out="length"></output></label>
    <label data-breaker>threshold <select data-key="threshold"><option value="0.25">25%</option><option value="0.5">50%</option><option value="0.75">75%</option><option value="1">100%</option></select></label>
    <label data-breaker>window <select data-key="size"><option value="4">4 calls</option><option value="6">6 calls</option><option value="8">8 calls</option><option value="10">10 calls</option></select></label>
    <label data-breaker>open for <select data-key="openFor"><option value="2">2 ticks</option><option value="4">4 ticks</option><option value="6">6 ticks</option><option value="8">8 ticks</option></select></label>
    <label><input type="checkbox" data-key="off"> no breaker</label>
  </div>
  <svg viewBox="0 -4 328 120" role="img"></svg>
  <p class="readout" role="status"></p>
  <p class="tally"></p>`;

function run(
  { start, length, threshold, size, openFor }: Config,
  breaker: boolean,
) {
  const cells: Cell[] = [];
  let state: State = "closed";
  let window = Array<boolean>(size).fill(false);
  let wait = 0;
  for (let t = 0; t < TICKS; t++) {
    const down = t >= start && t < start + length;
    const kind = down ? "timeout" : "ok";
    if (!breaker) {
      cells.push({ down, kind, state: null });
      continue;
    }
    if (state === "open" && wait > 0) {
      wait--;
      cells.push({ down, kind: "fast", state: "open" });
      continue;
    }
    if (state === "open") {
      cells.push({ down, kind, probe: true, state: "half" });
      if (down) wait = openFor;
      else {
        state = "closed";
        window = [];
      }
      continue;
    }
    cells.push({ down, kind, state: "closed" });
    window = [...window, down].slice(-size);
    const failures = window.filter(Boolean).length;
    if (window.length === size && failures / size >= threshold) {
      state = "open";
      wait = openFor;
    }
  }
  const count = (kind: Kind) => cells.filter(cell => cell.kind === kind).length;
  return {
    cells,
    waited: count("timeout"),
    fast: count("fast"),
    probes: cells.filter(cell => cell.probe).length,
    trips: cells.filter(
      (cell, i) => cell.state === "open" && cells[i - 1]?.state !== "open",
    ).length,
  };
}

class BreakerTimeline extends HTMLElement {
  declare root: ShadowRoot;
  declare svg: SVGSVGElement;
  declare readout: HTMLElement;
  declare tally: HTMLElement;
  declare config: Config;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.root = root;
    this.svg = root.querySelector("svg")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.tally = root.querySelector<HTMLElement>(".tally")!;
    this.config = {
      start: 6,
      length: 14,
      threshold: 0.5,
      size: 6,
      openFor: 4,
      off: false,
    };
    for (const input of root.querySelectorAll<HTMLInputElement>("[data-key]")) {
      const value = this.config[input.dataset.key as keyof Config];
      if (input.type === "checkbox") input.checked = value as boolean;
      else input.value = String(value);
    }
    this.message =
      "The dependency is down from tick 6 to tick 19. Change the outage or the breaker's settings and compare the tally.";
    this.render();
    root.addEventListener("input", event =>
      this.change(event.target as HTMLInputElement),
    );
  }

  change(input: HTMLInputElement) {
    const key = input.dataset.key as keyof Config | undefined;
    if (!key) return;
    (this.config as Record<keyof Config, number | boolean>)[key] =
      input.type === "checkbox" ? input.checked : Number(input.value);
    const { start, length, threshold, size, openFor, off } = this.config;
    const result = run(this.config, true);
    const outage =
      length === 0
        ? "no outage"
        : `an outage from tick ${start} to tick ${Math.min(TICKS, start + length) - 1}`;
    const what = {
      start: `Outage moved: ${outage}`,
      length: `Outage resized: ${outage}`,
      threshold: `Threshold set to ${threshold * 100}%`,
      size: `Window set to the last ${size} calls`,
      openFor: `Open duration set to ${openFor} ticks`,
      off: off
        ? "Breaker removed: every request calls the dependency"
        : "Breaker restored",
    }[key];
    this.message = `${what}. With the breaker it opened ${result.trips} time${result.trips === 1 ? "" : "s"} and sent ${result.probes} probe${result.probes === 1 ? "" : "s"}.`;
    this.render();
  }

  render() {
    const { config } = this;
    const on = run(config, true);
    const without = run(config, false);
    const shown = config.off ? without : on;
    const x = (t: number) => LEFT + t * CELL;
    const w = CELL - 2;
    const lanes = [
      ["dependency", 18],
      ["calls", 48],
      ["probe", 69],
      ["closed", LEVELS.closed + 2],
      ["half-open", LEVELS.half + 2],
      ["open", LEVELS.open + 2],
    ]
      .map(([name, y]) => `<text class="lane" x="0" y="${y}">${name}</text>`)
      .join("");
    const axis = [0, 8, 16, 24, 31]
      .map(t => `<text class="axis" x="${x(t) + w / 2}" y="6">${t}</text>`)
      .join("");
    const grid = Object.values(LEVELS)
      .map(
        y =>
          `<line class="grid" x1="${LEFT}" x2="${LEFT + TICKS * CELL}" y1="${y + 2}" y2="${y + 2}"/>`,
      )
      .join("");
    const marks = shown.cells
      .map((cell, t) => {
        const dep = cell.down
          ? `<rect class="down" x="${x(t)}" y="13" width="${w}" height="10"/>`
          : `<rect class="up" x="${x(t)}" y="21" width="${w}" height="2"/>`;
        const call =
          cell.kind === "timeout"
            ? `<rect class="timeout" x="${x(t)}" y="32" width="${w}" height="28"/>`
            : cell.kind === "fast"
              ? `<rect class="fast" x="${x(t) + 0.5}" y="52.5" width="${w - 1}" height="7"/>`
              : `<rect class="ok" x="${x(t)}" y="52" width="${w}" height="8"/>`;
        const probe = cell.probe
          ? `<rect class="probe" x="${x(t) + 1}" y="66" width="${w - 2}" height="6"/>`
          : "";
        const state = cell.state
          ? `<rect class="state" x="${x(t)}" y="${LEVELS[cell.state]}" width="${CELL}" height="4"/>`
          : "";
        return dep + call + probe + state;
      })
      .join("");
    const none = config.off
      ? `<text class="none" x="${LEFT + (TICKS * CELL) / 2}" y="${LEVELS.half + 2}">no breaker</text>`
      : "";
    this.svg.setAttribute(
      "aria-label",
      `Timeline of ${TICKS} requests: ${shown.waited} waited for a timeout, ${shown.fast} failed fast, ${shown.probes} were probes.`,
    );
    this.svg.innerHTML = axis + lanes + grid + marks + none;
    this.readout.textContent = this.message;
    this.tally.textContent = `Waited on timeouts (1 s each): ${on.waited} s with the breaker, ${without.waited} s without. Failed fast: ${on.fast}. Probes: ${on.probes}.`;
    for (const out of this.root.querySelectorAll("output")) {
      out.textContent = String(config[out.dataset.out as keyof Config]);
    }
    for (const label of this.root.querySelectorAll("[data-breaker]")) {
      label.setAttribute("aria-disabled", String(config.off));
      label
        .querySelector("select")!
        .setAttribute("aria-disabled", String(config.off));
    }
  }
}

customElements.define("gr-breaker-timeline", BreakerTimeline);
