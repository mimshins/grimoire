/**
 * <gr-rollout-exposure> — one release rolled out to a fleet of ten instances
 * over ten fixed steps (t0 to t9), by rolling update, blue-green, or a canary
 * at 5, 25, 50, then 100 percent. Each column is one step: the instances
 * running and the version each serves, the share of traffic sent to the new
 * version, and the error rate users see. The tally counts the requests that
 * failed because of the bug and the peak number of instances running.
 *
 * The model matches `scripts/experiments/deployment-strategies.ts`: 60,000
 * requests per step, a 0.5% baseline error rate, 4% on a bad release, and an
 * automatic rollback one step after the new version first takes traffic.
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Strategy = "rolling" | "blue-green" | "canary";
type Config = { strategy: Strategy; bug: boolean; rollback: string };
type Instance = "old" | "new" | "idle";
type Step = {
  /** Fraction of traffic on the new version. */
  share: number;
  left: Instance[];
  right: Instance[];
  /** Error rate, as a fraction. */
  rate: number;
  capacity: number;
};

const STEPS = 10;
const REQUESTS = 60_000;
const BASE = 0.005;
const BUG = 0.04;
const WEIGHTS = [0, 0.05, 0.05, 0.25, 0.25, 0.5, 0.5, 1, 1, 1];
const LEFT = 56;
const COL = 28;
const LANE = { fleet: 16, traffic: 124, errors: 172 };
const NAMES: Record<Strategy, string> = {
  rolling: "Rolling update",
  "blue-green": "Blue-green",
  canary: "Canary",
};

function plan({ strategy, bug, rollback }: Config) {
  const steps: Step[] = [];
  let back: number | null = null;
  for (let t = 0; t < STEPS; t++) {
    let share: number;
    let left: Instance[];
    let right: Instance[];
    if (strategy === "rolling") {
      const fresh = Math.min(10, 2 * t);
      share = fresh / 10;
      left = [...Array(fresh).fill("new"), ...Array(10 - fresh).fill("old")];
      right = t >= 1 && t <= 5 ? ["idle", "idle"] : [];
    } else if (strategy === "blue-green") {
      share = back === null && t >= 2 ? 1 : 0;
      const green = back === null ? t >= 1 : t <= back;
      const blue = back !== null || t <= 4;
      left = blue ? Array(10).fill(share ? "idle" : "old") : [];
      right = green ? Array(10).fill(share ? "new" : "idle") : [];
    } else {
      share = back === null ? WEIGHTS[t] : 0;
      left = share < 1 ? Array(10).fill("old") : [];
      right = Array(share ? Math.ceil(share * 10) : 0).fill("new");
    }
    const rate = bug ? BASE + share * (BUG - BASE) : BASE;
    steps.push({
      share,
      left,
      right,
      rate,
      capacity: left.length + right.length,
    });
    const armed = strategy !== "rolling" && rollback === "auto" && bug;
    if (armed && share > 0 && back === null) back = t + 1;
  }
  const exposed = steps.reduce((sum, step) => sum + step.share, 0);
  return {
    steps,
    back,
    failed: bug ? Math.round(exposed * REQUESTS * (BUG - BASE)) : 0,
    peak: Math.max(...steps.map(step => step.capacity)),
  };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label[aria-disabled="true"] { opacity: 0.45; }
  select[data-key="strategy"] { width: 12.5rem; }
  select[data-key="rollback"] { width: 8rem; }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; shape-rendering: crispEdges; }
  .lane { fill: var(--muted); font: 10px var(--font-mono); dominant-baseline: central; }
  .axis { fill: var(--muted); font: 9.5px var(--font-mono); text-anchor: middle; }
  .value { fill: var(--text-2); font: 9px var(--font-mono); text-anchor: middle; }
  .old { fill: var(--series-1); }
  .new { fill: none; stroke: var(--series-2); stroke-width: 2.5; }
  .idle { fill: none; stroke: var(--border-strong); stroke-width: 1; }
  .cell { fill: var(--chart-cell); }
  .share { fill: var(--series-2); }
  .err { fill: var(--border-strong); }
  .err--high { fill: var(--critical); }
  .back { stroke: var(--text); stroke-width: 1; stroke-dasharray: 3 2; }
  .readout { margin: 0.9rem 0 0.4rem; min-height: 3em; color: var(--text); }
  .tally { margin: 0; min-height: 3em; font-variant-numeric: tabular-nums; }
  @media (max-width: 34rem) { .readout { min-height: 6em; } .tally { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>strategy <select data-key="strategy"><option value="rolling">rolling update</option><option value="blue-green">blue-green</option><option value="canary">canary 5→25→50→100</option></select></label>
    <label><input type="checkbox" data-key="bug"> new version has a bug</label>
    <label data-rollback>rollback <select data-key="rollback"><option value="none">none</option><option value="auto">automatic</option></select></label>
  </div>
  <svg viewBox="0 0 336 216" role="img"></svg>
  <p class="readout" role="status"></p>
  <p class="tally"></p>`;

function marks(kinds: Instance[], x: number, y0: number) {
  return kinds
    .map((kind, i) => {
      const y = y0 + i * 10;
      return kind === "old"
        ? `<rect class="old" x="${x}" y="${y}" width="9" height="8"/>`
        : kind === "new"
          ? `<rect class="new" x="${x + 1.25}" y="${y + 1.25}" width="6.5" height="5.5"/>`
          : `<rect class="idle" x="${x + 0.5}" y="${y + 0.5}" width="8" height="7"/>`;
    })
    .join("");
}

class RolloutExposure extends HTMLElement {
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
    this.config = { strategy: "canary", bug: true, rollback: "auto" };
    for (const input of root.querySelectorAll<HTMLInputElement>("[data-key]")) {
      const value = this.config[input.dataset.key as keyof Config];
      if (input.type === "checkbox") input.checked = value as boolean;
      else input.value = value as string;
    }
    this.message =
      "A canary with a bug: the analysis sees the canary's errors after its first step and sends all traffic back to the old version.";
    this.render();
    root.addEventListener("input", event =>
      this.change(event.target as HTMLInputElement),
    );
  }

  change(input: HTMLInputElement) {
    const key = input.dataset.key;
    if (!key) return;
    (this.config as Record<string, string | boolean>)[key] =
      input.type === "checkbox" ? input.checked : input.value;
    const { strategy, bug } = this.config;
    const result = plan(this.config);
    const ignored = strategy === "rolling";
    if (key === "rollback" && ignored) {
      this.message =
        "A rolling update has no analysis step. Kubernetes only reports a stalled rollout, and 4% errors do not stall it.";
    } else if (!bug) {
      this.message = `${NAMES[strategy]} without a bug: errors stay at 0.5% at every step.`;
    } else if (result.back !== null) {
      this.message = `${NAMES[strategy]} with a bug: the comparison fails after its first step with traffic, so t${result.back} sends all traffic back.`;
    } else {
      this.message = `${NAMES[strategy]} with a bug and ${ignored ? "no analysis" : "no rollback"}: the bad version keeps taking traffic until it serves everyone.`;
    }
    this.render();
  }

  render() {
    const { config } = this;
    const result = plan(config);
    const x = (t: number) => LEFT + t * COL;
    const lanes = [
      ["instances", LANE.fleet + 49],
      ["% to new", LANE.traffic + 15],
      ["errors %", LANE.errors + 15],
    ]
      .map(([name, y]) => `<text class="lane" x="0" y="${y}">${name}</text>`)
      .join("");
    const columns = result.steps
      .map((step, t) => {
        const fill = Math.round(step.share * 30);
        const high = step.rate > BASE + 1e-9;
        const err = Math.max(1, Math.round((step.rate / BUG) * 30));
        return [
          `<text class="axis" x="${x(t) + 12}" y="8">t${t}</text>`,
          marks(step.left, x(t) + 1, LANE.fleet),
          marks(step.right, x(t) + 13, LANE.fleet),
          `<rect class="cell" x="${x(t) + 1}" y="${LANE.traffic}" width="22" height="30"/>`,
          `<rect class="share" x="${x(t) + 1}" y="${LANE.traffic + 30 - fill}" width="22" height="${fill}"/>`,
          `<text class="value" x="${x(t) + 12}" y="${LANE.traffic + 40}">${Math.round(step.share * 100)}</text>`,
          `<rect class="cell" x="${x(t) + 1}" y="${LANE.errors}" width="22" height="30"/>`,
          `<rect class="err${high ? " err--high" : ""}" x="${x(t) + 1}" y="${LANE.errors + 30 - err}" width="22" height="${err}"/>`,
          `<text class="value" x="${x(t) + 12}" y="${LANE.errors + 40}">${(step.rate * 100).toFixed(1)}</text>`,
        ].join("");
      })
      .join("");
    const back =
      result.back === null
        ? ""
        : `<line class="back" x1="${x(result.back) - 2}" x2="${x(result.back) - 2}" y1="12" y2="${LANE.errors + 42}"/>`;
    this.svg.setAttribute(
      "aria-label",
      `${NAMES[config.strategy]} over ten steps: ${result.failed} requests failed because of the bug; at most ${result.peak} instances ran at once.`,
    );
    this.svg.innerHTML = lanes + columns + back;
    this.readout.textContent = this.message;
    const rolled =
      result.back === null ? "" : ` Rolled back at t${result.back}.`;
    this.tally.textContent = `Failed because of the bug: ${result.failed.toLocaleString("en-US")} of ${(REQUESTS * STEPS).toLocaleString("en-US")} requests. Peak: ${result.peak} instances (${(result.peak / 10).toFixed(1)}× the fleet).${rolled}`;
    const off = String(config.strategy === "rolling");
    const label = this.root.querySelector("[data-rollback]")!;
    label.setAttribute("aria-disabled", off);
    label.querySelector("select")!.setAttribute("aria-disabled", off);
  }
}

customElements.define("gr-rollout-exposure", RolloutExposure);
