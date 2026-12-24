/**
 * <gr-checkpoint-barrier> — a Flink pipeline (source, keyed count, sink) that
 * moves one hop per click. The reader starts a checkpoint and follows its
 * barrier, crashes the job, and recovers it. Position is the primary encoding:
 * the read frontier on the input log, the item in each channel, the write count
 * under each output cell. Color only tells key a from key b; the readout and
 * the list state every outcome in text. No attributes. Authoring contract:
 * docs/figures.md — controls in a bar at the top, every part a reserved size.
 */
type Key = "a" | "b";
type Counts = Record<Key, number>;
/** What a channel holds: a barrier has an `id`, a record has the rest. */
type Item = { id?: number; off?: number; key?: Key; value?: number };
type Checkpoint = { id: number; offset: number; counts: Counts | null };
type Action = "crash" | "recover" | "reset";

const LOG = [..."abaababbaaba"] as Key[];
const VALUES = LOG.map(
  (key, i) => LOG.slice(0, i + 1).filter(other => other === key).length,
);
const X0 = 54;
const CELL = 24;
const BOXES = [0, 128, 256];
const show = (counts: Counts) => `a=${counts.a} b=${counts.b}`;
const total = (writes: number[]) => writes.reduce((sum, n) => sum + n, 0);
const slot = (x: number, y: number) =>
  `<rect class="slot" x="${x}" y="${y}" width="22" height="22"/>`;
const cell = (x: number, y: number, key: Key, label: string, kind = "") =>
  `<rect class="cell ${kind}" x="${x}" y="${y}" width="22" height="22"/><rect class="key ${kind}" x="${x}" y="${y + 18}" width="22" height="4" style="fill: var(--series-${key === "a" ? 1 : 2})"/><text class="mid ${kind}" x="${x + 11}" y="${y + 13}">${label}</text>`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 26rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  text { font: 9px var(--font-mono); fill: var(--text-2); }
  .lane { fill: var(--muted); font-size: 8px; letter-spacing: 0.06em; text-transform: uppercase; }
  .num { fill: var(--muted); font-size: 7px; text-anchor: middle; }
  .mid { text-anchor: middle; fill: var(--text); } .strong { fill: var(--text); font-weight: 600; }
  .cell { fill: var(--surface-2); stroke: var(--border-strong); stroke-width: 1; } .cell.twice { stroke: var(--text); stroke-width: 2; }
  .cell.off { fill: none; stroke: var(--border); } .key.off { opacity: 0.4; } text.off { fill: var(--muted); }
  .slot { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; stroke-dasharray: 2 2; }
  .wire { fill: none; stroke: var(--border-strong); stroke-width: 1; } .bar { fill: var(--attention); }
  .mark { fill: none; stroke: var(--attention); stroke-width: 2; } .mark--open { stroke-dasharray: 3 2; }
  .box { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1.5; } .box--lost { stroke: var(--critical); stroke-dasharray: 3 2; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  li { min-height: 4.5em; } li span { color: var(--text); }
  li b { display: block; font-weight: 500; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 12em; } li { min-height: 3em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="step">step ▸</button>
    <button type="button" data-action="checkpoint">checkpoint</button>
    <button type="button" data-action="crash">crash</button>
    <button type="button" data-action="recover">recover</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <svg viewBox="0 0 348 190" role="img" aria-label="A source, a count, and a sink above a log of twelve records; the text beside it states the current values."></svg>
    <ul aria-label="What a crash would leave">
      <li><b>in memory</b><span></span></li>
      <li><b>last completed checkpoint</b><span></span></li>
      <li><b>sink</b><span></span></li>
    </ul>
  </div>`;

class CheckpointBarrier extends HTMLElement {
  declare parts: {
    buttons: HTMLButtonElement[];
    svg: SVGSVGElement;
    readout: HTMLElement;
    facts: HTMLElement[];
  };
  /** Next log offset the source reads. */
  declare offset: number;
  declare counts: Counts;
  declare slots: [Item | null, Item | null];
  /** The checkpoint whose barrier is still in flight. */
  declare pending: Checkpoint | null;
  /** The last completed checkpoint. */
  declare done: Checkpoint | null;
  declare nextId: number;
  /** Times the sink wrote each log offset. */
  declare writes: number[];
  declare crashed: boolean;
  /** The source's offset when the job last crashed. */
  declare at: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      buttons: [...root.querySelectorAll<HTMLButtonElement>("button")],
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      facts: [...root.querySelectorAll<HTMLElement>("li span")],
    };
    this.reset();
    this.render();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action } = button.dataset;
      if (action === "step" || action === "checkpoint") {
        this.advance(action === "checkpoint");
      } else this[action as Action]();
      this.render();
    });
  }

  reset() {
    this.offset = 0;
    this.counts = { a: 0, b: 0 };
    this.slots = [null, null];
    this.pending = this.done = null;
    this.nextId = 1;
    this.writes = LOG.map(() => 0);
    this.crashed = false;
    for (let i = 0; i < 4; i++) this.advance(false);
    this.message =
      "Records move one hop per step. Start a checkpoint, follow its barrier to the sink, then crash the job and recover it.";
  }

  idle() {
    return this.offset >= LOG.length && !this.slots[0] && !this.slots[1];
  }

  advance(inject: boolean) {
    const [first, second] = this.slots;
    const said: string[] = [];
    let into: Item | null = null;
    let out: Item | null = null;
    if (second?.id) {
      this.done = this.pending;
      this.pending = null;
      said.push(`Barrier ${second.id} reached the sink: checkpoint complete.`);
    } else if (second) {
      const again = this.writes[second.off!]++ > 0 ? " a second time" : "";
      said.push(`The sink wrote ${second.key}=${second.value}${again}.`);
    }
    if (first?.id) {
      this.pending!.counts = { ...this.counts };
      out = first;
      said.unshift(`Count saved ${show(this.counts)} as the barrier passed.`);
    } else if (first) {
      out = { ...first, value: ++this.counts[first.key!] };
      said.unshift(`Count read ${first.key} and holds ${show(this.counts)}.`);
    }
    if (inject) {
      const id = this.nextId++;
      this.pending = { id, offset: this.offset, counts: null };
      into = { id };
      said.unshift(
        `Checkpoint ${id} starts: the source saved offset ${this.offset} and sent barrier ${id} downstream.`,
      );
    } else if (this.offset < LOG.length) {
      into = { off: this.offset, key: LOG[this.offset] };
      said.unshift(`The source read offset ${this.offset++}.`);
    }
    this.slots = [into, out];
    if (this.idle()) {
      said.push(
        `Every record is counted: ${show(this.counts)}, the same as a run with no failure. The sink took ${total(this.writes)} writes for ${LOG.length} records.`,
      );
    }
    this.message = said.join(" ");
  }

  crash() {
    const flying = this.slots.filter(Boolean).length;
    const dropped = this.pending
      ? ` Checkpoint ${this.pending.id} was not complete and is discarded.`
      : "";
    this.at = this.offset;
    this.crashed = true;
    this.slots = [null, null];
    this.pending = null;
    this.message = `Crash. Everything in memory is gone: the counts, the source position, and ${flying} item${flying === 1 ? "" : "s"} in flight.${dropped} Only the completed checkpoint and what the sink already wrote survive.`;
  }

  recover() {
    const from = this.done?.offset ?? 0;
    const twice = this.writes.slice(from).filter(Boolean).length;
    this.counts = { ...(this.done?.counts ?? { a: 0, b: 0 }) };
    this.offset = from;
    this.crashed = false;
    const restored = this.done
      ? `Restored checkpoint ${this.done.id}: count holds ${show(this.counts)} again and the source rewinds from offset ${this.at} to ${from}.`
      : "No checkpoint had completed, so the job restarts empty at offset 0.";
    const replay =
      this.at > from
        ? ` Offsets ${from} to ${this.at - 1} will be read again. The sink already wrote ${twice} of them: a sink that appends shows those twice, one that overwrites by offset does not.`
        : " Nothing has to be read again.";
    this.message = restored + replay;
  }

  render() {
    const { offset, counts, slots, pending, done, writes, crashed } = this;
    const shown = pending ?? done;
    const written = total(writes);
    const log = LOG.map((key, i) => {
      const x = X0 + i * CELL;
      return `${cell(x, 14, key, key, i < offset ? "" : "off")}<text class="num" x="${x + 11}" y="46">${i}</text>`;
    }).join("");
    const marks = [done, pending]
      .filter((point, i) => point && (i || pending?.offset !== point.offset))
      .map(point => {
        const x = X0 + point!.offset * CELL - 1;
        const open = point === pending ? " mark--open" : "";
        return `<path class="mark${open}" d="M${x} 11V40"/><text class="mid strong" x="${x}" y="8">C${point!.id}</text>`;
      })
      .join("");
    const saved = [
      shown && `offset ${shown.offset}`,
      shown && (shown.counts ? show(shown.counts) : "waiting"),
      shown && (shown === done ? "barrier seen" : "waiting"),
    ];
    const boxes = [
      ["source", crashed ? "lost" : `offset ${offset}`],
      ["count", crashed ? "lost" : show(counts)],
      ["sink", `${written} writes`],
    ]
      .map(([name, now], i) => {
        const x = BOXES[i];
        const lost = crashed && i < 2 ? " box--lost" : "";
        const note = shown ? `C${shown.id}: ${saved[i]}` : "nothing saved";
        return `<rect class="box${lost}" x="${x + 1}" y="62" width="90" height="56"/><text class="lane" x="${x + 8}" y="76">${name}</text><text class="strong" x="${x + 8}" y="94">${now}</text><text x="${x + 8}" y="110">${note}</text>`;
      })
      .join("");
    const flight = slots
      .map((item, i) => {
        const x = BOXES[i] + 99;
        if (!item) return slot(x, 79);
        if (item.id) {
          return `<rect class="bar" x="${x + 7}" y="73" width="8" height="34"/><text class="mid strong" x="${x + 11}" y="117">C${item.id}</text>`;
        }
        return `${cell(x, 79, item.key!, item.key!)}<text class="num" x="${x + 11}" y="112">@${item.off}</text>`;
      })
      .join("");
    const output = LOG.map((key, i) => {
      const x = X0 + i * CELL;
      const n = writes[i];
      if (!n) return slot(x, 150);
      return `${cell(x, 150, key, key + VALUES[i], n > 1 ? "twice" : "")}<text class="mid strong" x="${x + 11}" y="184">${n > 1 ? `×${n}` : ""}</text>`;
    }).join("");

    const { buttons, svg, readout, facts } = this.parts;
    svg.innerHTML = `<text class="lane" x="0" y="28">input</text>${log}${marks}<path class="wire" d="M92 90H128M220 90H256"/>${boxes}${flight}<text class="lane" x="0" y="164">output</text>${output}`;
    readout.textContent = this.message;
    facts[0].textContent = crashed
      ? "lost in the crash"
      : `count ${show(counts)}, source at offset ${offset}`;
    facts[1].textContent = done
      ? `checkpoint ${done.id}: offset ${done.offset}, count ${show(done.counts!)}`
      : "none yet: a crash restarts the job empty at offset 0";
    facts[2].textContent = `${written} writes; ${writes.filter(n => n > 1).length} of ${LOG.length} records written more than once`;
    const [step, checkpoint, crash, recover] = buttons;
    step.setAttribute("aria-disabled", String(crashed || this.idle()));
    checkpoint.setAttribute(
      "aria-disabled",
      String(crashed || Boolean(pending)),
    );
    crash.setAttribute("aria-disabled", String(crashed));
    recover.setAttribute("aria-disabled", String(!crashed));
  }
}

customElements.define("gr-checkpoint-barrier", CheckpointBarrier);
