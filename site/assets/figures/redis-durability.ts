/**
 * <gr-redis-durability> — twenty writes, one acknowledged per tick, and a crash.
 * Three rows share one axis: what clients were told, what the primary's disk
 * holds, and what an asynchronous replica holds. Position carries the meaning:
 * a filled cell is a write that copy has, a crossed cell is a write that was
 * acknowledged and is gone if you recover from that copy. Every count is also
 * written as text.
 *
 * Model: a snapshot or an fsync covers every write up to its tick; "every
 * second" is four ticks; the replica trails the primary by two writes.
 *
 * Attributes (initial values): `mode` (none, rdb, everysec, always), `every`
 * (ticks between snapshots), `crash` (the last acknowledged write), `replica`.
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in one bar at the top; the drawing keeps one aspect ratio and the readout
 * reserves its tallest text, so nothing shifts.
 */
const WRITES = 20;
const SECOND = 4;
const LAG = 2;
const X0 = 1;
const PITCH = 16;
const CELL = 12;
const ROWS = [16, 58, 106];
const MODES = [
  ["none", "none"],
  ["rdb", "RDB snapshot"],
  ["everysec", "AOF, fsync every second"],
  ["always", "AOF, fsync always"],
];

type Mode = "none" | "rdb" | "everysec" | "always";

const writes = (count: number) => `${count} write${count === 1 ? "" : "s"}`;
const clamp = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.round(value)))
    : fallback;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0.6rem 1.25rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.1rem 0.5rem; }
  label span, label output { white-space: nowrap; overflow: hidden; }
  label output { color: var(--text); font-variant-numeric: tabular-nums; }
  label.off { opacity: 0.45; }
  input[type="range"], select { grid-column: 1 / -1; width: 100%; margin: 0; }
  input { accent-color: var(--accent); }
  .check { display: inline-flex; gap: 0.4rem; align-items: center; justify-self: start; cursor: pointer; }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button { justify-self: start; }
  button:hover, select:hover { border-color: var(--accent); }
  button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; shape-rendering: crispEdges; }
  .name { fill: var(--text); font: 600 11px var(--font-mono); }
  .tick { fill: var(--muted); font: 10px var(--font-mono); text-anchor: middle; }
  .cell { fill: none; stroke: var(--border-strong); stroke-width: 1; }
  .cell--held { fill: var(--series-1); stroke: var(--series-1); }
  .cell--lost { stroke: var(--critical); stroke-width: 2; }
  .cross { fill: none; stroke: var(--critical); stroke-width: 1.5; shape-rendering: geometricPrecision; }
  .sync { fill: var(--text); }
  .crash { stroke: var(--critical); stroke-width: 2; }
  .crash-label { fill: var(--critical); font: 600 11px var(--font-mono); text-anchor: middle; }
  @media (max-width: 34rem) { .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label><span>Persistence</span>
      <select>${MODES.map(([id, name]) => `<option value="${id}">${name}</option>`).join("")}</select></label>
    <label><span>Snapshot every</span><output></output>
      <input type="range" data-id="every" min="5" max="15" step="1"></label>
    <label><span>Crash after write</span><output></output>
      <input type="range" data-id="crash" min="1" max="${WRITES}" step="1"></label>
    <label class="check"><input type="checkbox"> asynchronous replica</label>
    <button type="button">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <svg viewBox="0 0 322 156" role="img"></svg>`;

class RedisDurability extends HTMLElement {
  declare parts: {
    mode: HTMLSelectElement;
    every: HTMLInputElement;
    crash: HTMLInputElement;
    replica: HTMLInputElement;
    readout: HTMLElement;
    svg: SVGSVGElement;
  };
  declare mode: Mode;
  /** Ticks between snapshots. */
  declare every: number;
  /** The last acknowledged write. */
  declare crash: number;
  declare replica: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const [every, crash] = root.querySelectorAll<HTMLInputElement>(
      'input[type="range"]',
    );
    this.parts = {
      mode: root.querySelector("select")!,
      every,
      crash,
      replica: root.querySelector<HTMLInputElement>('input[type="checkbox"]')!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      svg: root.querySelector("svg")!,
    };
    this.reset();

    const onChange = (event: Event) =>
      this.change(event.target as HTMLInputElement);
    root.addEventListener("input", onChange);
    root.addEventListener("change", onChange);
    root.querySelector("button")!.addEventListener("click", () => this.reset());
  }

  reset() {
    const mode = this.getAttribute("mode");
    const number = (name: string) => Number(this.getAttribute(name) ?? NaN);
    this.mode = MODES.some(([id]) => id === mode) ? (mode as Mode) : "rdb";
    this.every = clamp(number("every"), 5, 15, 10);
    this.crash = clamp(number("crash"), 1, WRITES, 14);
    this.replica = this.getAttribute("replica") === "true";
    this.parts.mode.value = this.mode;
    this.parts.replica.checked = this.replica;
    this.render();
  }

  change(control: HTMLInputElement) {
    if (control.localName === "select") this.mode = control.value as Mode;
    else if (control.type === "checkbox") this.replica = control.checked;
    else if (control.getAttribute("aria-disabled") !== "true") {
      this[control.dataset.id as "every" | "crash"] = Number(control.value);
    }
    this.render();
  }

  describe(disk: number, copy: number) {
    const { mode, every, crash, replica } = this;
    const how = {
      none: "With no persistence, nothing is ever written to disk.",
      rdb: `A snapshot every ${every} ticks saves the whole data set; writes after the last snapshot exist only in memory.`,
      everysec: `The log reaches the disk once a second, here every ${SECOND} ticks; writes since the last fsync exist only in memory.`,
      always:
        "Every write is on disk before the client gets its reply, so each reply waits for an fsync.",
    }[mode];
    const restart =
      disk === crash
        ? "a restart loses nothing"
        : `a restart loses ${writes(crash - disk)} that ${crash - disk === 1 ? "was" : "were"} acknowledged`;
    const failover = replica
      ? `a failover loses the ${writes(crash - copy)} the replica had not received`
      : "there is no replica to fail over to";
    return `${how} Crash after write ${crash}: ${restart}; ${failover}.`;
  }

  render() {
    const { mode, every, crash, replica, parts } = this;
    const step = { none: 0, rdb: every, everysec: SECOND, always: 1 }[mode];
    const disk = step ? Math.floor(crash / step) * step : 0;
    const copy = replica ? Math.max(0, crash - LAG) : 0;

    const row = (y: number, held: number, present: boolean) =>
      Array.from({ length: WRITES }, (_, i) => {
        const x = X0 + i * PITCH;
        const box = `x="${x}" y="${y}" width="${CELL}" height="${CELL}"`;
        if (!present || i >= crash) return `<rect class="cell" ${box}/>`;
        if (i < held) return `<rect class="cell cell--held" ${box}/>`;
        return `<rect class="cell cell--lost" ${box}/><path class="cross" d="M${x + 3} ${y + 3}l6 6m0 -6l-6 6"/>`;
      }).join("");
    const syncs = Array.from(
      { length: step ? Math.floor(crash / step) : 0 },
      (_, i) =>
        `<rect class="sync" x="${X0 + (i + 1) * step * PITCH - 7}" y="73" width="3" height="7"/>`,
    ).join("");
    const edge = X0 + crash * PITCH - 2;
    const crashMarks = ROWS.map(
      y =>
        `<line class="crash" x1="${edge}" y1="${y - 4}" x2="${edge}" y2="${y + CELL + 4}"/>`,
    ).join("");
    const axis = [1, 5, 10, 15, 20]
      .map(
        n =>
          `<text class="tick" x="${X0 + (n - 1) * PITCH + CELL / 2}" y="136">${n}</text>`,
      )
      .join("");
    const names = [
      `Acknowledged to clients: ${crash}`,
      `On the primary's disk: ${disk} · a restart loses ${crash - disk}`,
      replica
        ? `On the replica: ${copy} · a failover loses ${crash - copy}`
        : "No replica: nothing to fail over to",
    ]
      .map(
        (name, i) =>
          `<text class="name" x="${X0}" y="${ROWS[i] - 6}">${name}</text>`,
      )
      .join("");

    parts.svg.innerHTML = `${names}${row(ROWS[0], crash, true)}${row(ROWS[1], disk, true)}${syncs}${row(ROWS[2], copy, replica)}${crashMarks}${axis}<text class="crash-label" x="${Math.max(18, Math.min(304, edge))}" y="152">crash</text>`;
    parts.svg.setAttribute(
      "aria-label",
      `${crash} acknowledged writes, then a crash: ${disk} on disk, ${replica ? `${copy} on the replica` : "no replica"}.`,
    );
    parts.readout.textContent = this.describe(disk, copy);
    parts.every.value = String(every);
    parts.crash.value = String(crash);
    parts.every.previousElementSibling!.textContent = `${every} ticks`;
    parts.crash.previousElementSibling!.textContent = String(crash);
    parts.every.setAttribute("aria-disabled", String(mode !== "rdb"));
    parts.every.parentElement!.classList.toggle("off", mode !== "rdb");
  }
}

customElements.define("gr-redis-durability", RedisDurability);
