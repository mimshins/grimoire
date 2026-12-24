/**
 * <gr-gossip-rounds> — sixty-four nodes, one of which learns a new fact. Each
 * round, every node that knows the fact tells `fanout` peers chosen by a seeded
 * generator, so every run is the same. A filled square knows the fact; a hollow
 * one does not; a thick outline marks a node that learned it in the last round,
 * joined by a curve to the node that told it. The strip counts the nodes that
 * know after each round, and the readout states every count in text.
 *
 * Attributes: `fanout` (1–3) and `rounds` (rounds already run when the figure
 * loads). The run is the one printed by
 * `scripts/experiments/gossip-protocols.ts`. Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; the grid, the twelve-slot strip, and the readout all
 * have a reserved size, so the figure never shifts.
 */
const NODES = 64;
const SIDE = 8;
const SEED = 7;
const SLOTS = 12;
const PITCH = 20;
const BASE = 84;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function peers(self: number, fanout: number, random: () => number) {
  const chosen: number[] = [];
  while (chosen.length < fanout) {
    let peer = Math.floor(random() * (NODES - 1));
    if (peer >= self) peer++;
    if (!chosen.includes(peer)) chosen.push(peer);
  }
  return chosen;
}

const center = (node: number) => [
  12 + (node % SIDE) * PITCH,
  12 + Math.floor(node / SIDE) * PITCH,
];
const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  fieldset { display: flex; flex-wrap: wrap; gap: 0.3rem 0.8rem; margin: 0; padding: 0; border: 0; }
  legend { float: left; padding: 0; margin-right: 0.8rem; color: var(--muted); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 13rem) minmax(0, 1fr); gap: 1.75rem; align-items: center; }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  .told { fill: none; stroke: var(--text-2); stroke-width: 1; shape-rendering: geometricPrecision; }
  .node { fill: var(--surface); stroke: var(--muted); stroke-width: 1.25; shape-rendering: geometricPrecision; }
  .node--knows { fill: var(--series-1); stroke: var(--series-1); }
  .node--new { fill: var(--series-1); stroke: var(--text); stroke-width: 2.5; }
  .cap { margin: 0 0 0.5rem; font: 500 0.6875rem var(--font-mono); letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  text { font: 9px var(--font-mono); fill: var(--muted); text-anchor: middle; }
  .count { fill: var(--text); }
  .now { fill: var(--text); font-weight: 700; }
  .bar { fill: var(--series-1); }
  .slot { stroke: var(--border-strong); stroke-width: 1; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .grid { max-width: 13rem; margin-inline: auto; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="step">step one round</button>
    <button type="button" data-action="run">run to the end</button>
    <fieldset>
      <legend>fanout:</legend>
      ${[1, 2, 3]
        .map(
          value =>
            `<label><input type="radio" name="fanout" value="${value}"> ${value}</label>`,
        )
        .join("")}
    </fieldset>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <svg class="grid" viewBox="0 0 164 164" role="img"></svg>
    <div>
      <p class="cap">nodes that know, after each round</p>
      <svg class="strip" viewBox="0 0 264 98" role="img"></svg>
    </div>
  </div>`;

class GossipRounds extends HTMLElement {
  declare parts: {
    step: HTMLButtonElement;
    run: HTMLButtonElement;
    grid: SVGSVGElement;
    strip: SVGSVGElement;
    readout: HTMLElement;
  };
  declare fanout: number;
  declare random: () => number;
  /** Whether each node knows the fact. */
  declare knows: boolean[];
  /** Nodes that know after each round, from round 0. */
  declare counts: number[];
  /** Nodes that learned in the last round, each mapped to its teller. */
  declare told: Map<number, number>;
  /** Messages sent so far. */
  declare sent: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      step: root.querySelector<HTMLButtonElement>('[data-action="step"]')!,
      run: root.querySelector<HTMLButtonElement>('[data-action="run"]')!,
      grid: root.querySelector<SVGSVGElement>(".grid")!,
      strip: root.querySelector<SVGSVGElement>(".strip")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
    };
    const fanout = Number(this.getAttribute("fanout"));
    this.fanout = [1, 2, 3].includes(fanout) ? fanout : 1;
    root.querySelector<HTMLInputElement>(
      `input[value="${this.fanout}"]`,
    )!.checked = true;
    this.restart(
      `Round 0: one node of ${NODES} knows a new fact. Step a round and it tells ${plural(this.fanout, "peer")}, picked at random.`,
    );
    const rounds = Number(this.getAttribute("rounds")) || 0;
    for (let round = 0; round < rounds && !this.done; round++) this.step();
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "step") this.step();
      else if (button.dataset.action === "run") this.finish();
      else this.restart("Back to round 0: one node knows the fact.");
      this.render();
    });
    root.addEventListener("change", event => {
      this.fanout = Number((event.target as HTMLInputElement).value);
      this.restart(
        `Fanout ${this.fanout}: each node that knows tells ${plural(this.fanout, "peer")} per round. Back to round 0.`,
      );
      this.render();
    });
  }

  get done() {
    return this.counts.at(-1) === NODES;
  }

  restart(message: string) {
    this.random = mulberry32(SEED);
    this.knows = Array.from({ length: NODES }, (_, node) => node === 0);
    this.counts = [1];
    this.told = new Map();
    this.sent = 0;
    this.message = message;
  }

  step() {
    const tellers = this.knows.flatMap((knows, node) => (knows ? [node] : []));
    const told = new Map<number, number>();
    for (const node of tellers) {
      for (const peer of peers(node, this.fanout, this.random)) {
        if (!this.knows[peer] && !told.has(peer)) told.set(peer, node);
      }
    }
    for (const peer of told.keys()) this.knows[peer] = true;
    const messages = tellers.length * this.fanout;
    const known = this.counts.at(-1)! + told.size;
    this.told = told;
    this.sent += messages;
    this.counts.push(known);
    const round = this.counts.length - 1;
    const end = this.done
      ? `All ${NODES} know after ${plural(round, "round")}.`
      : `${known} of ${NODES} know.`;
    this.message = `Round ${round}: ${plural(tellers.length, "node")} sent ${plural(messages, "message")}. ${plural(told.size, "node")} learned the fact; ${messages - told.size} reached a node that already had it. ${end}`;
  }

  finish() {
    while (!this.done) this.step();
    const round = this.counts.length - 1;
    this.message = `All ${NODES} nodes know after ${plural(round, "round")} at fanout ${this.fanout}. It took ${this.sent} messages to teach ${NODES - 1} nodes; the other ${this.sent - NODES + 1} reached a node that already had the fact.`;
  }

  render() {
    const { step, run, grid, strip, readout } = this.parts;
    const lines = [...this.told]
      .map(([peer, teller]) => {
        const [x1, y1] = center(teller);
        const [x2, y2] = center(peer);
        const length = Math.hypot(x2 - x1, y2 - y1);
        const bow = Math.min(20, 0.3 * length) / length;
        const cx = ((x1 + x2) / 2 - (y2 - y1) * bow).toFixed(1);
        const cy = ((y1 + y2) / 2 + (x2 - x1) * bow).toFixed(1);
        return `<path class="told" d="M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}"/>`;
      })
      .join("");
    const nodes = this.knows
      .map((knows, node) => {
        const [x, y] = center(node);
        const state = this.told.has(node)
          ? " node--new"
          : knows
            ? " node--knows"
            : "";
        return `<rect class="node${state}" x="${x - 6}" y="${y - 6}" width="12" height="12"/>`;
      })
      .join("");
    const known = this.counts.at(-1);
    grid.setAttribute(
      "aria-label",
      `Grid of ${NODES} nodes: ${known} know the fact, ${this.told.size} of them since the last round.`,
    );
    grid.innerHTML = lines + nodes;

    const round = this.counts.length - 1;
    const slots = Array.from({ length: SLOTS }, (_, slot) => {
      const x = slot * 22 + 11;
      const count = this.counts[slot];
      const now = slot === round ? ' class="now"' : "";
      const bar =
        count === undefined
          ? `<line class="slot" x1="${x - 7}" y1="${BASE}" x2="${x + 7}" y2="${BASE}"/>`
          : `<rect class="bar" x="${x - 7}" y="${BASE - count}" width="14" height="${count}"/><text class="count" x="${x}" y="${BASE - count - 4}">${count}</text>`;
      return `${bar}<text${now} x="${x}" y="${BASE + 12}">${slot}</text>`;
    });
    strip.setAttribute(
      "aria-label",
      `Nodes that know after each round, from round 0: ${this.counts.join(", ")}.`,
    );
    strip.innerHTML = slots.join("");

    readout.textContent = this.message;
    step.setAttribute("aria-disabled", String(this.done));
    run.setAttribute("aria-disabled", String(this.done));
  }
}

customElements.define("gr-gossip-rounds", GossipRounds);
