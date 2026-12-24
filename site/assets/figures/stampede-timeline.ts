/**
 * <gr-stampede-timeline> — one hot key whose TTL ends at tick 5, read by eight
 * instances three times per tick. The reader picks a defence and steps across
 * the expiry; each request is a hit, a recompute, a wait, or a stale answer
 * (told apart by shape), with database calls per tick against a capacity line.
 * Deterministic: a fixed arrival schedule and seeded early-refresh draws.
 * Authoring contract: docs/figures.md.
 */
type Kind = "hit" | "recomputed" | "waited" | "stale";
/** One read of the key. */
type Read = {
  tick: number;
  k: number;
  app: number;
  at: number;
  kind: Kind;
  wait: number;
  early?: boolean;
};
type Flight = { app: number; done: number; landed: boolean };
type Run = {
  requests: Read[];
  /** Database calls started in each tick. */
  starts: number[];
  /** The slowest request of each tick, in milliseconds. */
  worst: number[];
};

const [APPS, PER, TICKS, EXPIRY, START] = [8, 3, 8, 5, 4];
const [RECOMPUTE, CAPACITY, TICK_MS, BETA, SEED] = [1, 4, 500, 1, 3];
const STRATEGIES = [
  ["none", "none"],
  ["single", "singleflight per instance"],
  ["lock", "distributed lock"],
  ["swr", "stale-while-revalidate"],
  ["early", "probabilistic early refresh"],
];
const KINDS: Kind[] = ["hit", "recomputed", "waited", "stale"];

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulate(strategy: string): Run {
  const random = seeded(SEED);
  const requests: Read[] = [];
  for (let tick = 0; tick < TICKS; tick++) {
    for (let k = 0; k < PER; k++) {
      for (let app = 0; app < APPS; app++) {
        const at = tick + (k * APPS + app) / (APPS * PER);
        requests.push({ tick, k, app, at } as Read);
      }
    }
  }
  let expiry = EXPIRY;
  const flights: Flight[] = [];
  const starts = Array<number>(TICKS).fill(0);
  const worst = Array<number>(TICKS).fill(0);
  for (const r of requests) {
    for (const f of flights) {
      if (f.landed || f.done > r.at) continue;
      f.landed = true;
      expiry = Math.max(expiry, f.done + 100);
    }
    const open = flights.filter(f => !f.landed);
    const fresh = r.at < expiry;
    const lead = -RECOMPUTE * BETA * Math.log(1 - random());
    const held =
      strategy === "lock"
        ? open[0]
        : strategy === "single" && open.find(f => f.app === r.app);
    let start = false;
    if (strategy === "early" && fresh && r.at + lead >= expiry) {
      Object.assign(r, { kind: "recomputed", wait: RECOMPUTE, early: true });
      start = true;
    } else if (fresh) {
      Object.assign(r, { kind: "hit", wait: 0 });
    } else if (strategy === "swr") {
      Object.assign(r, { kind: "stale", wait: 0 });
      start = open.length === 0;
    } else if (held) {
      Object.assign(r, { kind: "waited", wait: held.done - r.at });
    } else {
      Object.assign(r, { kind: "recomputed", wait: RECOMPUTE });
      start = true;
    }
    if (start) {
      flights.push({ app: r.app, done: r.at + RECOMPUTE, landed: false });
      starts[r.tick] += 1;
    }
    worst[r.tick] = Math.max(worst[r.tick], Math.round(r.wait * TICK_MS) || 1);
  }
  return { requests, starts, worst };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 0.75rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.1rem; flex: 1 1 14rem; }
  select { width: 100%; }
  .buttons { display: flex; gap: 0.5rem; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  svg { display: block; width: 100%; max-width: 36rem; height: auto; margin-inline: auto; shape-rendering: crispEdges; }
  .t { fill: var(--text-2); font: 9px var(--font-mono); }
  .t--strong { fill: var(--text); font-weight: 600; }
  .mid { text-anchor: middle; }
  .empty { fill: var(--chart-cell); }
  .hit { fill: var(--muted); }
  .recomputed { fill: var(--critical); }
  .waited { fill: none; stroke: var(--attention); stroke-width: 1.5; }
  .stale { fill: var(--series-3); }
  .expiry { stroke: var(--attention); stroke-width: 1; }
  .axis { stroke: var(--text); stroke-width: 1; }
  .bar { fill: var(--series-1); }
  .bar--over { fill: var(--critical); }
  .now { fill: none; stroke: var(--border-strong); stroke-width: 1; }
  .legend { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; margin: 0.6rem 0 0; padding: 0; list-style: none; }
  .legend svg { display: inline-block; width: 10px; height: 10px; margin-right: 0.35rem; vertical-align: -1px; }
  @media (max-width: 34rem) { .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const [COL, X0, ROW, Y0, BASE] = [37, 42, 13, 26, 188];
const CAP_Y = BASE - CAPACITY * 2;
const RIGHT = X0 + TICKS * COL - 6;
const rect = (cls: string, x: number, y: number, w: number, h: number) =>
  `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
const text = (cls: string, x: number, y: number, body: string | number) =>
  `<text class="t ${cls}" x="${x}" y="${y}">${body}</text>`;
const mark = (kind: Kind, x: number, y: number) =>
  (
    {
      hit: () => rect("hit", x + 2, y + 2, 4, 4),
      waited: () => rect("waited", x + 0.75, y + 0.75, 6.5, 6.5),
      stale: () => rect("stale", x, y + 4, 8, 4),
    } as Partial<Record<Kind, () => string>>
  )[kind]?.() ?? rect(kind, x, y, 8, 8);
const legend = (kind: Kind, label: string) =>
  `<li><svg viewBox="0 0 8 8" aria-hidden="true">${mark(kind, 0, 0)}</svg>${label}</li>`;
const option = ([id, name]: string[]) =>
  `<option value="${id}">${name}</option>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>defence<select>${STRATEGIES.map(option).join("")}</select></label>
    <div class="buttons">
      <button type="button" data-action="back">◂ back</button>
      <button type="button" data-action="step">step ▸</button>
      <button type="button" data-action="reset">reset</button>
    </div>
  </div>
  <p class="readout" role="status"></p>
  <svg viewBox="0 0 340 208" role="img" aria-label="Requests per instance and database calls, tick by tick"></svg>
  <ul class="legend" aria-label="Legend">
    ${legend("hit", "hit")}${legend("recomputed", "recompute (database call)")}
    ${legend("waited", "waits for another's recompute")}
    ${legend("stale", "served the old value")}
  </ul>`;

class StampedeTimeline extends HTMLElement {
  declare parts: {
    select: HTMLSelectElement;
    back: HTMLButtonElement;
    step: HTMLButtonElement;
    reset: HTMLButtonElement;
    readout: HTMLElement;
    svg: SVGSVGElement;
  };
  declare tick: number;
  declare run: Run;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const $ = <E extends Element = HTMLElement>(selector: string) =>
      root.querySelector<E>(selector)!;
    this.parts = {
      select: $<HTMLSelectElement>("select"),
      back: $<HTMLButtonElement>('[data-action="back"]'),
      step: $<HTMLButtonElement>('[data-action="step"]'),
      reset: $<HTMLButtonElement>('[data-action="reset"]'),
      readout: $(".readout"),
      svg: $<SVGSVGElement>("svg"),
    };
    this.tick = START;
    this.run = simulate("none");
    this.render();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = button.dataset.action;
      const delta = action === "step" ? 1 : -1;
      this.tick = action === "reset" ? START : this.tick + delta;
      this.render();
    });
    this.parts.select.addEventListener("change", () => {
      this.run = simulate(this.parts.select.value);
      this.render();
    });
  }

  describe() {
    const t = this.tick;
    const here = this.run.requests.filter(r => r.tick === t);
    const count = (kind: Kind) => here.filter(r => r.kind === kind).length;
    const seen = KINDS.filter(count)
      .map(k => `${count(k)} ${k === "stale" ? "served stale" : k}`)
      .join(", ");
    const calls = this.run.starts[t];
    const times = calls > CAPACITY ? `${calls / CAPACITY} times` : "within";
    const load = `${times} its capacity of ${CAPACITY}`;
    const total = this.run.starts.slice(0, t + 1).reduce((a, b) => a + b, 0);
    const gap = Math.abs(EXPIRY - t);
    const offset = `${gap} tick${gap === 1 ? "" : "s"}`;
    const when = [
      `${offset} before the TTL ends`,
      "the TTL has just ended",
      `${offset} after the TTL ended`,
    ][Math.sign(t - EXPIRY) + 1];
    const early = here.some(r => r.early)
      ? " A read refreshed the value before it expired."
      : "";
    return `Tick ${t}, ${when}: ${seen}. The database got ${calls} call${calls === 1 ? "" : "s"}, ${load}; the slowest request took ${this.run.worst[t]} ms.${early} Database calls so far: ${total}.`;
  }

  render() {
    const { requests, starts, worst } = this.run;
    const t = this.tick;
    const cells = requests.map(r => {
      const x = X0 + r.tick * COL + 2 + r.k * 11;
      const y = Y0 + r.app * ROW;
      return r.tick > t ? rect("empty", x, y, 8, 8) : mark(r.kind, x, y);
    });
    const labels = Array.from({ length: APPS }, (_, a) =>
      text("", 0, Y0 + a * ROW + 7, `app ${a + 1}`),
    );
    const ticks = Array.from({ length: TICKS }, (_, i) => {
      const cx = X0 + i * COL + 16;
      const label = text(`mid${i === t ? " t--strong" : ""}`, cx, 20, i);
      if (i > t) return label;
      const h = starts[i] * 2;
      const over = starts[i] > CAPACITY ? " bar--over" : "";
      const bar = h ? rect(`bar${over}`, cx - 6, BASE - h, 12, h) : "";
      const top = Math.min(BASE - h, CAP_Y) - 3;
      return `${label}${bar}${text("t--strong mid", cx, top, starts[i])}${text("mid", cx, BASE + 14, worst[i])}`;
    });
    const ex = X0 + EXPIRY * COL - 2;
    const now = rect("now", X0 + t * COL - 1, Y0 - 3, COL - 4, APPS * ROW + 1);
    this.parts.svg.innerHTML = [
      text("", 0, 20, "tick"),
      text("t--strong", ex + 3, 8, "TTL ends"),
      `<line class="expiry" x1="${ex}" y1="2" x2="${ex}" y2="${BASE + 4}"/>`,
      now,
      ...labels,
      ...cells,
      ...ticks,
      text("", 0, BASE - 30, "db"),
      text("", 0, BASE - 21, "calls"),
      `<line class="axis" x1="${X0}" y1="${CAP_Y}" x2="${RIGHT}" y2="${CAP_Y}"/>`,
      text("", 0, CAP_Y + 3, `cap ${CAPACITY}`),
      `<line class="axis" x1="${X0}" y1="${BASE}" x2="${RIGHT}" y2="${BASE}"/>`,
      text("", 0, BASE + 14, "worst ms"),
    ].join("");
    this.parts.readout.textContent = this.describe();
    this.parts.back.setAttribute("aria-disabled", String(t <= 0));
    this.parts.step.setAttribute("aria-disabled", String(t >= TICKS - 1));
    this.parts.reset.setAttribute("aria-disabled", String(t === START));
  }
}

customElements.define("gr-stampede-timeline", StampedeTimeline);
