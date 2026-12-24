/**
 * <gr-watermark-windows> — fifteen events with fixed event times arrive out of
 * order. Step through processing time and watch a watermark, trailing the
 * newest event time by a chosen delay, close tumbling, sliding, or session
 * windows. Position on the event-time axis carries the meaning; the table
 * states every window's result in text. Simplified on purpose: one key, an
 * allowed lateness of zero, and a watermark that moves only when an event
 * arrives.
 *
 * Attributes: `delay` (0, 10, 30, or 60 seconds) and `windows` ("tumbling",
 * "sliding", or "session"). Contract: docs/figures.md — one control bar at the
 * top, a fixed drawing, and readouts with reserved sizes, so it never shifts.
 */
type Kind = "tumbling" | "sliding" | "session";
/** What became of an event: counted everywhere, in some windows, or nowhere. */
type Fate = "in" | "partly" | "dropped";
type Pane = {
  start: number;
  end: number;
  /** Indexes of the events counted. */
  got: number[];
  /** Indexes of the events that came too late. */
  lost: number[];
  /** Processing time at which the window fired. */
  fired?: number;
};

const EVENTS =
  "4:7 16:19 11:27 38:42 52:55 63:66 47:74 88:91 101:104 29:112 118:121 109:136 148:151 167:170 204:207"
    .split(" ")
    .map(pair => pair.split(":").map(Number));
const DELAYS = [0, 10, 30, 60];
const KINDS: Record<Kind, string> = {
  tumbling: "tumbling, 60 s",
  sliding: "sliding, 60 s every 30 s",
  session: "session, 20 s gap",
};
const GAP = 20;
const ROWS = 8;
const X = (t: number) => 30 + (Math.max(0, Math.min(240, t)) / 240) * 370;
const span = (w: Pane) => `${w.start < 0 ? `−${-w.start}` : w.start}–${w.end}`;
const secs = (t: number) => (t < 0 ? `−${-t} s` : `${t} s`);
const total = (a: number, b: number) =>
  EVENTS.filter(([e]) => e >= a && e < b).length;
const fixed = (start: number): Pane => ({
  start,
  end: start + 60,
  got: [],
  lost: [],
});

function session(
  windows: Pane[],
  fate: Fate[],
  i: number,
  e: number,
  mark: number,
) {
  const closed = windows.find(w => w.fired && w.start < e + GAP && e < w.end);
  closed?.lost.push(i);
  fate[i] = e + GAP <= mark || closed ? "dropped" : "in";
  if (fate[i] === "dropped") return;
  const next: Pane = { start: e, end: e + GAP, got: [i], lost: [] };
  for (const w of windows.filter(
    old => !old.fired && old.start < next.end && next.start < old.end,
  )) {
    next.start = Math.min(next.start, w.start);
    next.end = Math.max(next.end, w.end);
    next.got = [...w.got, ...next.got];
    windows.splice(windows.indexOf(w), 1);
  }
  windows.push(next);
  windows.sort((a, b) => a.start - b.start);
}

/** The state after replaying the first arrivals. */
type Replay = {
  windows: Pane[];
  /** Newest event time seen, less the delay. */
  mark: number;
  fate: Fate[];
  /** The windows the last arrival fired. */
  fired: Pane[];
};

function run(kind: Kind, delay: number, steps: number): Replay {
  const starts = (
    { tumbling: [0, 60, 120, 180], session: [] } as Partial<
      Record<Kind, number[]>
    >
  )[kind];
  const windows = (starts ?? [-30, 0, 30, 60, 90, 120, 150, 180]).map(fixed);
  let mark = -Infinity;
  let fired: Pane[] = [];
  const fate: Fate[] = [];
  for (let i = 0; i < steps; i++) {
    const [e, p] = EVENTS[i];
    if (kind === "session") session(windows, fate, i, e, mark);
    else {
      const mine = windows.filter(w => w.start <= e && e < w.end);
      for (const w of mine) (w.fired ? w.lost : w.got).push(i);
      const lost = mine.filter(w => w.fired).length;
      fate[i] = lost === mine.length ? "dropped" : lost ? "partly" : "in";
    }
    mark = Math.max(mark, e - delay);
    fired = windows.filter(w => !w.fired && mark >= w.end);
    for (const w of fired) w.fired = p;
  }
  return { windows, mark, fate, fired };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  svg { display: block; width: 100%; max-width: 36rem; height: auto; margin-inline: auto; shape-rendering: crispEdges; }
  text { fill: var(--text-2); font: 11px var(--font-mono); }
  .tick { text-anchor: middle; fill: var(--muted); }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .lane { fill: none; stroke: var(--border-strong); stroke-width: 1; stroke-dasharray: 3 3; }
  .lane.fired { stroke: var(--text-2); stroke-dasharray: none; }
  .ev { fill: var(--series-1); }
  .pending { fill: none; stroke: var(--border-strong); stroke-dasharray: 2 2; }
  .lost { fill: none; stroke: var(--critical); stroke-width: 1.5; }
  .newest { fill: none; stroke: var(--text); stroke-width: 1.5; }
  .now { stroke: var(--text-2); stroke-width: 1; stroke-dasharray: 4 3; }
  .wm { stroke: var(--attention); stroke-width: 2; }
  .mid { text-anchor: middle; fill: var(--text); }
  .readout { margin: 0.9rem 0; min-height: 4.5em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 0.1rem 0.6rem 0.1rem 0; white-space: nowrap; }
  th { color: var(--muted); font-weight: 500; border-bottom: 1px solid var(--border); }
  @container (max-width: 34rem) { .readout { min-height: 7.5em; } th, td { padding-right: 0.4rem; } text { font-size: 14px; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>watermark delay <select data-pick="delay">${DELAYS.map(d => `<option value="${d}">${d} s</option>`).join("")}</select></label>
    <label>windows <select data-pick="kind">${Object.entries(KINDS)
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join("")}</select></label>
    <button type="button" data-step="-1">◀ back</button>
    <button type="button" data-step="1">step ▶</button>
    <button type="button" data-step="end">end</button>
    <button type="button" data-step="reset">reset</button>
  </div>
  <svg viewBox="0 0 420 240" role="img"></svg>
  <p class="readout" role="status"></p>
  <table aria-label="Windows and their results">
    <thead><tr><th>#</th><th>window</th><th>result</th><th>counted</th><th>dropped</th></tr></thead>
    <tbody></tbody>
  </table>`;

class WatermarkWindows extends HTMLElement {
  declare parts: {
    delay: HTMLSelectElement;
    kind: HTMLSelectElement;
    buttons: HTMLButtonElement[];
    svg: SVGSVGElement;
    readout: HTMLElement;
    rows: HTMLTableSectionElement;
  };
  declare delay: number;
  declare kind: Kind;
  /** Number of events that have arrived. */
  declare steps: number;
  /** Shown instead of the last arrival's description, until the next step. */
  declare message: string | null;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const find = <E extends Element = HTMLElement>(selector: string) =>
      root.querySelector<E>(selector)!;
    this.parts = {
      delay: find<HTMLSelectElement>('[data-pick="delay"]'),
      kind: find<HTMLSelectElement>('[data-pick="kind"]'),
      buttons: [...root.querySelectorAll("button")],
      svg: find<SVGSVGElement>("svg"),
      readout: find(".readout"),
      rows: find<HTMLTableSectionElement>("tbody"),
    };
    const delay = Number(this.getAttribute("delay") ?? 10);
    this.delay = DELAYS.includes(delay) ? delay : 10;
    const kind = this.getAttribute("windows");
    this.kind = Object.hasOwn(KINDS, kind!) ? (kind as Kind) : "tumbling";
    this.parts.delay.value = String(this.delay);
    this.parts.kind.value = this.kind;
    this.steps = EVENTS.length;
    this.message =
      "All fifteen events have arrived. Press reset, then step to deliver them one at a time in arrival order.";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const how = button.dataset.step;
      const jump = ({ reset: 0, end: EVENTS.length } as Record<string, number>)[
        how!
      ];
      this.steps = jump ?? this.steps + Number(how);
      this.message = null;
      this.render();
    });
    root.addEventListener("change", event => {
      if ((event.target as HTMLElement).dataset.pick === "delay")
        this.delay = Number((event.target as HTMLSelectElement).value);
      else this.kind = (event.target as HTMLSelectElement).value as Kind;
      const { windows, fate } = run(this.kind, this.delay, this.steps);
      const fired = windows.filter(w => w.fired).length;
      const dropped = fate.filter(f => f === "dropped").length;
      this.message = `Replayed the first ${this.steps} arrivals with a ${this.delay} s delay and ${KINDS[this.kind]} windows: ${fired} fired so far; late events dropped: ${dropped}.`;
      this.render();
    });
  }

  describe({ fate, fired, mark }: Replay) {
    if (this.steps === 0)
      return "Nothing has arrived yet. Step to deliver the events in the order they reach the processor.";
    const [e, p] = EVENTS[this.steps - 1];
    const what = {
      in: ".",
      partly: ": counted in one window, too late for the other.",
      dropped: ", after its window had fired, so it was dropped.",
    }[fate[this.steps - 1]];
    const list = fired.map(w => `${span(w)} (${this.counted(w)})`).join(", ");
    const closed = list ? ` Fired: ${list}.` : "";
    return `At ${p} s, an event stamped ${e} s arrived${what} Watermark: ${secs(mark)}.${closed}`;
  }

  counted(w: Pane) {
    const n = w.got.length;
    return this.kind === "session"
      ? `${n}`
      : `${n} of ${total(w.start, w.end)}`;
  }

  render() {
    const state = run(this.kind, this.delay, this.steps);
    const { windows, mark, fate } = state;
    const now = this.steps ? EVENTS[this.steps - 1][1] : 0;
    const box = (t: number, y: number, cls: string) =>
      `<rect class="${cls}" x="${X(t) - 3.5}" y="${y - 3.5}" width="7" height="7"/>`;
    const cross = (t: number, y: number) =>
      `${box(t, y, "lost")}<path class="lost" d="M${X(t) - 3.5} ${y - 3.5}l7 7m0 -7l-7 7"/>`;
    const label = (x: number, y: number, text: string) =>
      `<text class="mid" x="${Math.max(70, Math.min(350, x))}" y="${y}">${text}</text>`;
    const tick = (t: number) =>
      `<text class="tick" x="${X(t)}" y="232">${t}</text>`;
    const rule = (t: number) =>
      `<line class="grid" x1="${X(t)}" x2="${X(t)}" y1="16" y2="200"/>`;
    const grid = [0, 60, 120, 180, 240].map(t => rule(t) + tick(t)).join("");
    const input = EVENTS.map(([e], i) => {
      if (i >= this.steps) return box(e, 26, "pending");
      const glyph = fate[i] === "dropped" ? cross(e, 26) : box(e, 26, "ev");
      const ring = `<rect class="newest" x="${X(e) - 6}" y="20" width="12" height="12"/>`;
      return i === this.steps - 1 ? glyph + ring : glyph;
    }).join("");
    const lanes = windows
      .slice(0, ROWS)
      .map((w, i) => {
        const y = 50 + i * 20;
        const items =
          w.got.map(j => box(EVENTS[j][0], y, "ev")).join("") +
          w.lost.map(j => cross(EVENTS[j][0], y)).join("");
        return `<text x="4" y="${y + 4}">${i + 1}</text><rect class="lane${w.fired ? " fired" : ""}" x="${X(w.start)}" y="${y - 7}" width="${X(w.end) - X(w.start)}" height="14"/>${items}`;
      })
      .join("");
    const wm =
      mark === -Infinity
        ? ""
        : `<line class="wm" x1="${X(mark)}" x2="${X(mark)}" y1="16" y2="202"/>${label(X(mark), 216, `watermark ${secs(mark)}`)}`;
    const clock = this.steps
      ? `<line class="now" x1="${X(now)}" x2="${X(now)}" y1="14" y2="202"/>${label(X(now), 10, `now ${now} s`)}`
      : "";

    const { svg, readout, rows, buttons } = this.parts;
    const arrived = `${this.steps} of 15 events arrived, ${windows.length} windows`;
    svg.setAttribute("aria-label", `Event-time axis, 0 to 240 s: ${arrived}.`);
    svg.innerHTML = `${grid}<text x="4" y="30">in</text>${input}${lanes}${wm}${clock}`;
    readout.textContent = this.message ?? this.describe(state);
    rows.innerHTML = Array.from({ length: ROWS }, (_, i) => {
      const w = windows[i];
      if (!w)
        return "<tr><td>&nbsp;</td><td></td><td></td><td></td><td></td></tr>";
      const result = w.fired
        ? `fired ${w.fired} s, +${w.fired - w.end}`
        : "open";
      return `<tr><td>${i + 1}</td><td>${span(w)}</td><td>${result}</td><td>${this.counted(w)}</td><td>${w.lost.length}</td></tr>`;
    }).join("");
    for (const button of buttons) {
      const atStart = ["-1", "reset"].includes(button.dataset.step!);
      button.setAttribute(
        "aria-disabled",
        String(atStart ? this.steps === 0 : this.steps === EVENTS.length),
      );
    }
  }
}

customElements.define("gr-watermark-windows", WatermarkWindows);
