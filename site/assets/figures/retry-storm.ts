/**
 * <gr-retry-storm> — twenty clients retrying against a server that comes back
 * after an outage. The reader picks a backoff strategy, the retry limit, and
 * the outage length, and sees the requests that reach the server each second
 * against what it can serve.
 *
 * Bar height is the primary encoding; a solid block is a request served and an
 * outlined block one rejected, and the readout states every number in a
 * sentence. The model and its seed match
 * scripts/experiments/timeouts-and-retries.ts.
 * Authoring contract for interactive figures: docs/figures.md. The chart keeps
 * one aspect ratio and the readout a reserved height, so nothing shifts.
 */
type Strategy = "none" | "fixed" | "exponential" | "jitter";

const CLIENTS = 20;
const CAPACITY = 5;
const SLOTS = 40;
const BASE = 2;
const CAP = 8;
const FIXED = 4;
const STRATEGIES: [id: Strategy, name: string][] = [
  ["none", "no backoff"],
  ["fixed", "fixed, 4 s"],
  ["exponential", "exponential"],
  ["jitter", "exponential + full jitter"],
];

function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function wait(strategy: Strategy, retry: number, random: () => number) {
  const expo = Math.min(CAP, BASE * 2 ** (retry - 1));
  if (strategy === "none") return 1;
  if (strategy === "fixed") return FIXED;
  if (strategy === "exponential") return expo;
  return 1 + Math.floor(random() * expo);
}

function simulate(strategy: Strategy, retries: number, outage: number) {
  const random = generator(7);
  const next = Array<number>(CLIENTS).fill(0);
  const tries = Array<number>(CLIENTS).fill(0);
  const done = Array<number>(CLIENTS).fill(-1);
  const load = [];
  const served = [];
  let attempts = 0;
  for (let slot = 0; next.some(at => at >= 0); slot++) {
    const arriving = next.flatMap((at, client) =>
      at === slot ? [client] : [],
    );
    for (let i = arriving.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [arriving[i], arriving[j]] = [arriving[j], arriving[i]];
    }
    const room = slot < outage ? 0 : CAPACITY;
    load.push(arriving.length);
    served.push(Math.min(room, arriving.length));
    attempts += arriving.length;
    arriving.forEach((client, rank) => {
      if (rank < room) {
        done[client] = slot;
        next[client] = -1;
      } else if (tries[client] < retries) {
        tries[client] += 1;
        next[client] = slot + wait(strategy, tries[client], random);
      } else next[client] = -1;
    });
  }
  const succeeded = done.filter(at => at >= 0);
  return {
    load,
    served,
    attempts,
    peak: Math.max(0, ...load.slice(outage)),
    succeeded: succeeded.length,
    last: succeeded.length ? Math.max(...succeeded) : -1,
  };
}

const W = 480;
const H = 250;
const LEFT = 30;
const RIGHT = 8;
const TOP = 12;
const BOTTOM = 44;
const PLOT_W = W - LEFT - RIGHT;
const PLOT_H = H - TOP - BOTTOM;
const STEP = PLOT_W / SLOTS;
const UNIT = PLOT_H / CLIENTS;
const y = (value: number) => TOP + PLOT_H - value * UNIT;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1.25rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  input { width: 7rem; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { display: inline-block; min-width: 3.5em; font-weight: 600; font-variant-numeric: tabular-nums; }
  .readout { margin: 0 0 0.75rem; min-height: 6em; color: var(--text); }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .down { fill: var(--chart-cell); }
  .served { fill: var(--series-1); }
  .rejected { fill: none; stroke: var(--critical); stroke-width: 1.5; }
  .capacity { stroke: var(--text); stroke-width: 2; }
  .tick { fill: var(--text-2); font: 12px var(--font-mono); }
  .end { text-anchor: end; }
  .mid { text-anchor: middle; }
  .legend { display: flex; flex-wrap: wrap; gap: 0.3rem 1.25rem; margin-top: 0.5rem; }
  .legend span { display: inline-flex; gap: 0.4rem; align-items: center; }
  .swatch { width: 9px; height: 9px; background: var(--series-1); }
  .swatch--rejected { background: none; box-shadow: inset 0 0 0 1.5px var(--critical); }
  .swatch--capacity { height: 2px; background: var(--text); }
  .swatch--down { background: var(--chart-cell); box-shadow: inset 0 0 0 1px var(--border-strong); }
  @media (max-width: 34rem) { .readout { min-height: 12em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>backoff
      <select data-id="strategy">${STRATEGIES.map(([id, name]) => `<option value="${id}">${name}</option>`).join("")}</select></label>
    <label>retries <input data-id="retries" type="range" min="1" max="6" step="1"><output data-for="retries"></output></label>
    <label>outage <input data-id="outage" type="range" min="2" max="12" step="1"><output data-for="outage"></output></label>
  </div>
  <p class="readout" role="status"></p>
  <svg viewBox="0 0 ${W} ${H}" role="img"></svg>
  <div class="legend" aria-hidden="true">
    <span><i class="swatch"></i>served</span>
    <span><i class="swatch swatch--rejected"></i>failed or rejected</span>
    <span><i class="swatch swatch--capacity"></i>capacity, ${CAPACITY} a second</span>
    <span><i class="swatch swatch--down"></i>server down</span>
  </div>`;

class RetryStorm extends HTMLElement {
  declare parts: {
    strategy: HTMLSelectElement;
    retries: HTMLInputElement;
    outage: HTMLInputElement;
    retriesOut: HTMLOutputElement;
    outageOut: HTMLOutputElement;
    readout: HTMLElement;
    svg: SVGSVGElement;
  };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const find = <E extends Element = HTMLInputElement>(id: string) =>
      root.querySelector<E>(`[data-id="${id}"]`)!;
    this.parts = {
      strategy: find<HTMLSelectElement>("strategy"),
      retries: find("retries"),
      outage: find("outage"),
      retriesOut: root.querySelector<HTMLOutputElement>(
        '[data-for="retries"]',
      )!,
      outageOut: root.querySelector<HTMLOutputElement>('[data-for="outage"]')!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      svg: root.querySelector("svg")!,
    };
    const pick = (name: string, fallback: number, min: number, max: number) => {
      const value = Number(this.getAttribute(name));
      return Number.isInteger(value) && value >= min && value <= max
        ? value
        : fallback;
    };
    const initial = this.getAttribute("strategy");
    this.parts.strategy.value = STRATEGIES.some(([id]) => id === initial)
      ? initial!
      : "exponential";
    this.parts.retries.value = String(pick("retries", 4, 1, 6));
    this.parts.outage.value = String(pick("outage", 8, 2, 12));
    root.addEventListener("input", () => this.render());
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const { strategy, retries, outage, retriesOut, outageOut, readout, svg } =
      this.parts;
    const kind = strategy.value as Strategy;
    const tries = Number(retries.value);
    const down = Number(outage.value);
    const run = simulate(kind, tries, down);
    const name = STRATEGIES.find(([id]) => id === kind)![1];

    retriesOut.textContent = String(tries);
    outageOut.textContent = `${down} s`;
    retries.setAttribute(
      "aria-valuetext",
      `${tries} ${tries === 1 ? "retry" : "retries"}`,
    );
    outage.setAttribute("aria-valuetext", `${down} second outage`);

    const gave = CLIENTS - run.succeeded;
    const outcome = run.succeeded
      ? `${run.succeeded} of ${CLIENTS} clients succeeded, the last at ${run.last} s; ${gave} gave up.`
      : `No client succeeded: all ${CLIENTS} spent their retries while the server was down.`;
    const peak = run.peak
      ? `After recovery the busiest second brought ${run.peak} requests, ${(run.peak / CAPACITY).toFixed(1)} times capacity.`
      : "No retry was left by the time the server recovered.";
    readout.textContent = `${name[0].toUpperCase()}${name.slice(1)}, up to ${tries} ${tries === 1 ? "retry" : "retries"}, outage of ${down} s. ${peak} ${outcome} The server received ${run.attempts} requests for ${CLIENTS} pieces of work.`;
    svg.setAttribute(
      "aria-label",
      `Requests reaching the server each second for ${SLOTS} seconds; the server is down for the first ${down}.`,
    );

    const parts = [
      `<rect class="down" x="${LEFT}" y="${TOP}" width="${down * STEP}" height="${PLOT_H}"/>`,
    ];
    for (let value = 0; value <= CLIENTS; value += 5) {
      parts.push(
        `<line class="grid" x1="${LEFT}" x2="${W - RIGHT}" y1="${y(value)}" y2="${y(value)}"/>`,
        `<text class="tick end" x="${LEFT - 6}" y="${y(value) + 4}">${value}</text>`,
      );
    }
    run.load.forEach((count, slot) => {
      if (!count || slot >= SLOTS) return;
      const x = LEFT + slot * STEP + 1.5;
      const width = STEP - 3;
      const ok = run.served[slot];
      if (ok)
        parts.push(
          `<rect class="served" x="${x}" y="${y(ok)}" width="${width}" height="${ok * UNIT}"/>`,
        );
      if (count > ok)
        parts.push(
          `<rect class="rejected" x="${x + 0.75}" y="${y(count) + 0.75}" width="${width - 1.5}" height="${(count - ok) * UNIT - 1.5}"/>`,
        );
    });
    parts.push(
      `<line class="capacity" x1="${LEFT}" x2="${W - RIGHT}" y1="${y(CAPACITY)}" y2="${y(CAPACITY)}"/>`,
    );
    for (let slot = 0; slot <= SLOTS; slot += 5) {
      parts.push(
        `<text class="tick mid" x="${LEFT + slot * STEP}" y="${TOP + PLOT_H + 15}">${slot}</text>`,
      );
    }
    parts.push(
      `<text class="tick" x="${LEFT}" y="${H - 8}">seconds since the outage began</text>`,
    );
    svg.innerHTML = parts.join("");
  }
}

customElements.define("gr-retry-storm", RetryStorm);
