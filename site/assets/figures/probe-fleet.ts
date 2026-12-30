/**
 * <gr-probe-fleet> — four pods and a shared database over 180 seconds in
 * 5-second ticks. The reader picks a probe design and an event and steps
 * through time. "naive" probes one /health that also checks the database, as
 * liveness and readiness (initial delay 60 s, period 10 s, threshold 3), with
 * no startup probe; "split" probes only the process: startup (10 s × 12),
 * liveness (10 s × 3), readiness (5 s × 2). A pod starts in 50 s, the slow new
 * pod in 90 s; restarts back off 0, 10, 20 s…. Contract: docs/figures.md.
 */
const TICK = 5;
const TICKS = 37;
const LEFT = 56;
const CELL = 7.5;
const ROWS = { db: 14, pods: [30, 46, 62, 78], serving: 118 };
const NAMES = ["A", "B", "C", "D"];
const FRESH = { live: 0, unready: 0, starts: 0, stuck: false };
const START = { phase: "run", ready: true, restarts: 0, startTime: 50 };
const SHAPES = { serve: [0, 12], kill: [0, 12], fail: [6, 6], down: [10, 2] };

type Pod = typeof FRESH & {
  name: string;
  phase: "run" | "wait" | "boot";
  ready: boolean;
  restarts: number;
  /** Seconds the pod needs to start. */
  startTime: number;
  /** When its current container started, or will start. */
  boot: number;
  /** The time its probe periods count from. */
  anchor: number;
};
/** What a pod does during one tick. */
type Cell = keyof typeof SHAPES | "out";
/** Name, startup, liveness, readiness, restarts. */
type Status = [string, string, string, string, number];
type Frame = {
  s: number;
  slowDb: boolean;
  cells: Cell[];
  status: Status[];
  serving: number;
  notes: string[];
};
type Config = { design: string; event: string; tick: number };

function run(design: string, event: string) {
  const split = design === "split";
  const pods = NAMES.map(name => ({ ...FRESH, ...START, name }) as Pod);
  pods.forEach((pod, i) => (pod.boot = pod.anchor = -600 + 5 * (i % 2)));
  if (event === "slow") {
    Object.assign(pods[3], { boot: 0, anchor: 0, ready: false, startTime: 90 });
    pods[3].phase = split ? "boot" : "run";
  }
  const frames: Frame[] = [];
  for (let t = 0; t < TICKS; t++) {
    const s = t * TICK;
    const slowDb = event === "db" && s >= 10 && s < 40;
    const notes: string[] = [];
    if (event === "db" && s === 10) notes.push("the database turned slow");
    if (event === "db" && s === 40) notes.push("the database recovered");
    if (event === "deadlock" && s === 20) {
      pods[1].stuck = true;
      notes.push("pod B deadlocked");
    }
    const due = (from: number, period: number, first: boolean) =>
      s >= from + (first ? 0 : 1) && (s - from) % period === 0;
    const cells = pods.map((pod): Cell => {
      if (pod.phase === "wait" && s >= pod.boot) {
        pod.phase = split ? "boot" : "run";
        pod.anchor = pod.boot;
      }
      if (pod.phase === "wait") return "down";
      const alive = s - pod.boot >= pod.startTime && !pod.stuck;
      const ok = split ? alive : alive && !slowDb;
      let kill = false;
      if (split && pod.phase === "boot" && due(pod.boot, 10, false)) {
        if (alive) {
          [pod.phase, pod.anchor] = ["run", s];
          notes.push(`pod ${pod.name} passed its startup probe`);
        } else kill = ++pod.starts >= 12;
      }
      const from = split ? pod.anchor : pod.boot + 60;
      if (!kill && pod.phase === "run" && due(from, split ? 5 : 10, true)) {
        const was = pod.ready;
        if (ok) [pod.unready, pod.ready] = [0, true];
        else if (++pod.unready >= (split ? 2 : 3)) pod.ready = false;
        const moved = pod.ready ? "joined" : "left";
        if (was !== pod.ready) notes.push(`pod ${pod.name} ${moved} rotation`);
      }
      if (!kill && pod.phase === "run" && due(from, 10, !split)) {
        pod.live = ok ? 0 : pod.live + 1;
        kill = pod.live >= 3;
      }
      if (kill) {
        pod.restarts++;
        Object.assign(pod, FRESH, { phase: "wait", ready: false });
        pod.boot = s + (pod.restarts === 1 ? 0 : 10 * 2 ** (pod.restarts - 2));
        notes.push(`pod ${pod.name} restarted (restart ${pod.restarts})`);
        return "kill";
      }
      if (!pod.ready) return "out";
      return ok && !slowDb ? "serve" : "fail";
    });
    const status = pods.map((pod): Status => {
      const booting = pod.starts ? `fail ${pod.starts}/12` : "pending";
      const phase = { run: "passed", wait: "—", boot: booting }[pod.phase];
      const waiting = pod.phase !== "run" || (!split && s < pod.boot + 60);
      const live = waiting
        ? "not yet"
        : pod.live
          ? `fail ${pod.live}/3`
          : "pass";
      const ready = pod.ready ? "ready" : "unready";
      return [pod.name, split ? phase : "no probe", live, ready, pod.restarts];
    });
    const serving = cells.filter(cell => cell === "serve").length;
    frames.push({ s, slowDb, cells, status, serving, notes });
  }
  return frames;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  input[type="range"] { width: 7rem; }
  output { display: inline-block; min-width: 5ch; font-weight: 600; font-variant-numeric: tabular-nums; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.3rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 0; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  svg { display: block; width: 100%; max-width: 32rem; height: auto; shape-rendering: crispEdges; }
  .lane { fill: var(--muted); font: 10px var(--font-mono); dominant-baseline: central; }
  .axis { fill: var(--muted); font: 9px var(--font-mono); text-anchor: middle; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .ok { fill: var(--border-strong); }
  .slow, .fail, .kill { fill: var(--critical); }
  .serve, .bar { fill: var(--series-1); }
  .out { fill: none; stroke: var(--text-2); stroke-width: 1; }
  .down { fill: var(--muted); }
  .cursor { stroke: var(--accent); stroke-width: 1; }
  .readout { margin: 0.9rem 0 0.4rem; min-height: 4.5em; color: var(--text); }
  .tally { margin: 0 0 0.6rem; min-height: 3em; font-variant-numeric: tabular-nums; }
  .pods { display: grid; grid-template-columns: 6ch 10ch 10ch 9ch 9ch; gap: 0.1rem 0.6rem; font-variant-numeric: tabular-nums; }
  .pods span:nth-child(-n + 5) { color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; font-size: 0.65rem; }
  @media (max-width: 34rem) { .readout { min-height: 6em; } .tally { min-height: 4.5em; } .pods { grid-template-columns: 4ch 9ch 9ch 8ch minmax(0, 1fr); font-size: 0.68rem; gap: 0.1rem 0.4rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>probes <select data-key="design"><option value="naive">one /health, checks DB</option><option value="split">startup + livez + readyz</option></select></label>
    <label>event <select data-key="event"><option value="db">database slow 30 s</option><option value="deadlock">pod B deadlocks</option><option value="slow">new pod D starts slowly</option></select></label>
    <button type="button" data-step="-1">− 5 s</button>
    <button type="button" data-step="1">+ 5 s</button>
    <label>time <input type="range" data-key="tick" min="0" max="${TICKS - 1}" step="1"><output></output></label>
  </div>
  <svg viewBox="0 -4 346 128" role="img"></svg>
  <p class="readout" role="status"></p>
  <p class="tally"></p>
  <div class="pods" aria-label="Probe state of each pod at this time"></div>`;

const x = (t: number) => LEFT + t * CELL;
const W = CELL - 1.5;
const rect = (cls: string, left: number, y: number, w: number, h: number) =>
  `<rect class="${cls}" x="${left}" y="${y}" width="${w}" height="${h}"/>`;
const LANES = [
  ["database", ROWS.db + 4],
  ["serving", ROWS.serving - 8],
  ...NAMES.map((name, i) => [`pod ${name}`, ROWS.pods[i] + 6]),
];
const FRAME_SVG = LANES.map(
  ([text, y]) => `<text class="lane" x="0" y="${y}">${text}</text>`,
)
  .concat(
    [0, 12, 24, 36].map(
      t => `<text class="axis" x="${x(t) + W / 2}" y="5">${t * TICK} s</text>`,
    ),
    [ROWS.db + 8, ...ROWS.pods.map(y => y + 12), ROWS.serving].map(
      y =>
        `<line class="grid" x1="${LEFT}" x2="${x(TICKS)}" y1="${y}" y2="${y}"/>`,
    ),
  )
  .join("");

class ProbeFleet extends HTMLElement {
  declare root: ShadowRoot;
  declare svg: SVGSVGElement;
  declare readout: HTMLElement;
  declare tally: HTMLElement;
  declare slider: HTMLInputElement;
  declare config: Config;
  /** The cells of the pod table, its header row first. */
  declare cells: NodeListOf<HTMLElement>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.root = root;
    this.svg = root.querySelector("svg")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.tally = root.querySelector<HTMLElement>(".tally")!;
    this.slider = root.querySelector<HTMLInputElement>('input[type="range"]')!;
    this.config = { design: "naive", event: "db", tick: TICKS - 1 };
    for (const input of root.querySelectorAll<
      HTMLInputElement | HTMLSelectElement
    >("[data-key]")) {
      input.value = String(this.config[input.dataset.key as keyof Config]);
    }
    const head = ["pod", "startup", "liveness", "ready", "restarts"];
    root.querySelector(".pods")!.innerHTML = head
      .concat(Array(20).fill(""))
      .map(text => `<span>${text}</span>`)
      .join("");
    this.cells = root.querySelectorAll<HTMLElement>(".pods span");
    this.render();
    root.addEventListener("input", event => {
      const key = (event.target as HTMLInputElement).dataset.key;
      if (!key) return;
      const value = (event.target as HTMLInputElement).value;
      (this.config as Record<string, string | number>)[key] =
        key === "tick" ? Number(value) : value;
      if (key !== "tick") this.config.tick = TICKS - 1;
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const tick = this.config.tick + Number(button.dataset.step);
      this.config.tick = Math.max(0, Math.min(TICKS - 1, tick));
      this.render();
    });
  }

  render() {
    const { design, event, tick } = this.config;
    const frames = run(design, event);
    const now = frames[tick];
    const marks = frames.slice(0, tick + 1).map((frame, t) => {
      const left = x(t);
      const db = frame.slowDb
        ? rect("slow", left, ROWS.db, W, 8)
        : rect("ok", left, ROWS.db + 6, W, 2);
      const pods = frame.cells.map((cell, i) => {
        const y = ROWS.pods[i];
        if (cell === "out") return rect("out", left + 0.5, y + 0.5, W - 1, 11);
        const [dy, h] = SHAPES[cell];
        return rect(cell, left, y + dy, W, h);
      });
      const h = frame.serving * 4;
      return db + pods.join("") + rect("bar", left, ROWS.serving - h, W, h);
    });
    const cx = x(tick) + W / 2;
    const cursor = `<line class="cursor" x1="${cx}" x2="${cx}" y1="9" y2="${ROWS.serving + 3}"/>`;
    this.svg.setAttribute(
      "aria-label",
      `Timeline to ${now.s} seconds: ${now.serving} of 4 pods serving now.`,
    );
    this.svg.innerHTML = FRAME_SVG + marks.join("") + cursor;

    const what = now.notes.join("; ") || "no probe changes anything";
    this.readout.textContent = `At ${now.s} s: ${what}. ${now.serving} of 4 pods serving.`;
    const last = frames.at(-1)!.status;
    const restarts = last.reduce((sum, pod) => sum + pod[4], 0);
    const short = frames.filter(frame => frame.serving < 3).length * TICK;
    const stuck = frames.flatMap(frame =>
      frame.cells.filter(cell => cell === "fail" && !frame.slowDb),
    ).length;
    const plural = restarts === 1 ? "" : "s";
    this.tally.textContent = `Over 180 s: ${restarts} restart${plural} · ${short} s with fewer than 3 pods serving · ${stuck * TICK} pod-seconds of traffic sent to a stuck pod.`;
    now.status.flat().forEach((value, i) => {
      this.cells[5 + i].textContent = String(value);
    });
    this.root.querySelector("output")!.textContent = `${now.s} s`;
    this.slider.value = String(tick);
    const [back, next] = this.root.querySelectorAll("button");
    back.setAttribute("aria-disabled", String(tick === 0));
    next.setAttribute("aria-disabled", String(tick === TICKS - 1));
  }
}

customElements.define("gr-probe-fleet", ProbeFleet);
