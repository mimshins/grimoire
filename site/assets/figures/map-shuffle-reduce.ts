/**
 * <gr-map-shuffle-reduce> — a tiny MapReduce job that counts sales by city:
 * twelve records, four map tasks, three reduce tasks. Step through map,
 * shuffle, and reduce; switch on skew to make one city dominate; fail a task to
 * see that only that task runs again. Cost model: a task takes one tick per
 * record it handles (a reduce tick covers fetching, sorting, and counting the
 * record), and a phase lasts as long as its slowest task. Contract:
 * docs/figures.md; every box reserves its largest state, so nothing shifts.
 */
/** The reduce task that owns each city. */
const OWNER: Record<string, number> = {
  AMS: 0,
  DEL: 0,
  BER: 1,
  EDI: 1,
  CAI: 2,
  FRA: 2,
};
const INPUTS = {
  even: ["AMS BER CAI", "DEL EDI FRA", "AMS EDI CAI", "DEL BER FRA"],
  skew: ["AMS AMS BER", "AMS CAI AMS", "DEL AMS EDI", "AMS FRA AMS"],
};
const STEPS = ["input", "map", "shuffle", "reduce"];
const [SLOTS, TICKS, FAILED] = [8, 14, 1];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]), select:hover { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .step { min-width: 10ch; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0.4rem 1rem; }
  .col-title { margin: 0 0 0.3rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.68rem; }
  .box { border: 1px solid var(--border-strong); background: var(--surface); padding: 0.3rem 0.45rem; margin-bottom: 0.45rem; }
  .box.redo { border-color: var(--critical); }
  .head { color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .line { display: flex; gap: 0.3rem; align-items: center; height: 1.45rem; white-space: nowrap; overflow: hidden; }
  .tag { flex: none; width: 2.6ch; color: var(--muted); }
  .tok { flex: none; display: inline-block; width: 3.6ch; text-align: center; border: 1px solid var(--border-strong); color: var(--text); line-height: 1.25; }
  .tok.empty { border-style: dotted; border-color: var(--border); color: transparent; }
  .tok.hot { border-color: var(--attention); font-weight: 700; }
  .tok.sent { color: var(--muted); border-color: var(--border); }
  .slots { display: grid; grid-template-columns: repeat(4, 3.6ch); gap: 0.25rem 0.3rem; margin: 0.15rem 0; }
  .meter { display: flex; gap: 2px; align-items: center; height: 1.45rem; }
  .cell { flex: none; width: 8px; height: 8px; background: var(--chart-cell); }
  .cell.on, .cell.map { background: var(--series-1); }
  .cell.reduce { background: var(--series-2); }
  .cell.redo { background: none; box-shadow: inset 0 0 0 1px var(--critical); }
  .count { margin-left: 0.4rem; font-variant-numeric: tabular-nums; }
  .ledger { margin-top: 0.6rem; padding-top: 0.6rem; border-top: 1px solid var(--border); }
  .ledger-text { min-height: 3em; color: var(--text); font-variant-numeric: tabular-nums; }
  .readout { margin: 0.6rem 0 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TOK = '<span class="tok"></span>';
const CELL = '<span class="cell"></span>';
const MAP_BOX = `<div class="box map"><div class="head"></div>${`<div class="line"><span class="tag"></span>${TOK.repeat(3)}</div>`.repeat(3)}</div>`;
const REDUCE_BOX = `<div class="box reduce"><div class="head"></div><div class="slots">${TOK.repeat(SLOTS)}</div><div class="line out"></div><div class="meter">${CELL.repeat(SLOTS)}<span class="count"></span></div></div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="back">◀ back</button>
    <button type="button" data-action="next">step ▶</button>
    <span class="step" aria-hidden="true"></span>
    <label><input type="checkbox"> skew: AMS dominates</label>
    <label>fail <select aria-label="Task to fail">
      <option value="none" data-note="No failure.">no task</option>
      <option value="map" data-note="Failing M2.">map task M2</option>
      <option value="reduce" data-note="Failing R2.">reduce task R2</option>
    </select></label>
  </div>
  <div class="stage">
    <div><p class="col-title">Map tasks</p>${MAP_BOX.repeat(4)}</div>
    <div><p class="col-title">Reduce tasks</p>${REDUCE_BOX.repeat(3)}</div>
  </div>
  <div class="ledger">
    <div class="meter" aria-hidden="true">${CELL.repeat(TICKS)}</div>
    <div class="ledger-text"></div>
  </div>
  <p class="readout" role="status"></p>`;

class MapShuffleReduce extends HTMLElement {
  declare parts: {
    back: HTMLButtonElement;
    next: HTMLButtonElement;
    step: HTMLElement;
    maps: HTMLElement[];
    reducers: HTMLElement[];
    ticks: HTMLElement[];
    ledger: HTMLElement;
    readout: HTMLElement;
  };
  /** Index into `STEPS`. */
  declare step: number;
  declare skew: boolean;
  /** Which task fails: `none`, `map`, or `reduce`. */
  declare fail: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const all = (selector: string) => [
      ...root.querySelectorAll<HTMLElement>(selector),
    ];
    this.parts = {
      back: root.querySelector<HTMLButtonElement>('[data-action="back"]')!,
      next: root.querySelector<HTMLButtonElement>('[data-action="next"]')!,
      step: root.querySelector<HTMLElement>(".step")!,
      maps: all(".box.map"),
      reducers: all(".box.reduce"),
      ticks: all(".ledger .cell"),
      ledger: root.querySelector<HTMLElement>(".ledger-text")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
    };
    this.step = 0;
    this.skew = false;
    this.fail = "none";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.step += button.dataset.action === "next" ? 1 : -1;
      this.render();
    });
    root.addEventListener("change", event => {
      if ((event.target as HTMLInputElement).type === "checkbox") {
        this.skew = (event.target as HTMLInputElement).checked;
        this.render(this.skew ? "Skew on." : "Skew off.");
      } else {
        this.fail = (event.target as HTMLSelectElement).value;
        this.render(
          (event.target as HTMLSelectElement).selectedOptions[0].dataset.note,
        );
      }
    });
  }

  model() {
    const splits = INPUTS[this.skew ? "skew" : "even"].map(s => s.split(" "));
    const parts = splits.map(split =>
      [0, 1, 2].map(r => split.filter(city => OWNER[city] === r)),
    );
    const received = [0, 1, 2].map(r => parts.flatMap(part => part[r]));
    const counts = received.map(list =>
      [...new Set(list)]
        .toSorted()
        .map(city => `${city}=${list.filter(c => c === city).length}`),
    );
    const loads = received.map(list => list.length);
    const redoReduce = this.fail === "reduce" ? 2 * loads[FAILED] : 0;
    const mapTicks = this.fail === "map" ? 6 : 3;
    const cleanReduce = Math.max(...loads);
    const reduceTicks = Math.max(cleanReduce, redoReduce);
    return {
      splits,
      parts,
      received,
      counts,
      mapTicks,
      cleanReduce,
      reduceTicks,
      redoReduce,
    };
  }

  message(m: ReturnType<MapShuffleReduce["model"]>) {
    if (this.step === 0) {
      const note = this.skew
        ? "AMS has 7 of the 12 sales."
        : "Each city has 2 of the 12 sales.";
      return `Input: twelve sales in four splits of three, one split per map task. ${note}`;
    }
    if (this.step === 1) {
      return this.fail === "map"
        ? "Map: M2's worker died after M2 finished. Its output was on that disk, so only M2 runs again; M1, M3, M4 keep theirs. Map phase: 6 ticks, not 3."
        : "Map: each task files every sale under the reducer that owns its city (rows R1–R3) and keeps the output on its own disk. Map phase: 3 ticks.";
    }
    if (this.step === 2) {
      const share = this.skew
        ? "R1 receives 8 of the 12."
        : "Each reducer receives 4 of the 12.";
      return `Shuffle: each reducer fetches its row from all four map outputs, so all 12 records cross the network. ${share}`;
    }
    const tail = this.skew
      ? ` R1 holds all 7 AMS sales${this.fail === "none" ? "; R2 and R3 finish after 2 and wait" : ""}.`
      : this.fail === "none"
        ? " All three have 4 records and finish together."
        : "";
    const redo =
      this.fail === "reduce"
        ? ` R2 failed and re-ran from the map outputs on disk (${m.redoReduce} ticks); R1 and R3 did not repeat.`
        : "";
    return `Reduce: counting takes ${m.reduceTicks} ticks, the slowest task's time.${tail}${redo}`;
  }

  render(changed = "") {
    const m = this.model();
    const { back, next, step, maps, reducers, ticks, ledger, readout } =
      this.parts;
    maps.forEach((box, i) => {
      const redo = this.fail === "map" && i === FAILED && this.step >= 1;
      box.classList.toggle("redo", redo);
      const status = redo ? " · twice" : this.step >= 1 ? " · done" : "";
      box.querySelector(".head")!.textContent = `M${i + 1}${status}`;
      box.querySelectorAll(".line").forEach((line, r) => {
        const input = this.step === 0;
        const cities = input ? (r === 0 ? m.splits[i] : []) : m.parts[i][r];
        line.querySelector(".tag")!.textContent = input
          ? r === 0
            ? "in"
            : ""
          : `R${r + 1}`;
        line
          .querySelectorAll(".tok")
          .forEach((tok, k) => this.token(tok, cities[k], this.step >= 2));
      });
    });
    reducers.forEach((box, r) => {
      const list = this.step >= 2 ? m.received[r] : [];
      const redo = this.fail === "reduce" && r === FAILED && this.step >= 3;
      box.classList.toggle("redo", redo);
      const owns = Object.keys(OWNER).filter(city => OWNER[city] === r);
      box.querySelector(".head")!.textContent =
        `R${r + 1} ${owns.join(" ")}${redo ? " · twice" : ""}`;
      box
        .querySelectorAll(".slots .tok")
        .forEach((tok, k) => this.token(tok, list[k], false));
      box.querySelector(".out")!.textContent =
        this.step >= 3 ? m.counts[r].join(" ") : "";
      box
        .querySelectorAll(".meter .cell")
        .forEach((cell, k) => cell.classList.toggle("on", k < list.length));
      box.querySelector(".count")!.textContent =
        this.step >= 2 ? `${list.length} rec` : "";
    });
    const mapShown = this.step >= 1 ? m.mapTicks : 0;
    const reduceShown = this.step >= 3 ? m.reduceTicks : 0;
    ticks.forEach((cell, k) => {
      cell.className = "cell";
      if (k < mapShown) cell.classList.add(k >= 3 ? "redo" : "map");
      else if (k < mapShown + reduceShown) {
        cell.classList.add(k - mapShown >= m.cleanReduce ? "redo" : "reduce");
      }
    });
    const mapText =
      this.step >= 1
        ? `map ${m.mapTicks}${this.fail === "map" ? " (M2 twice)" : ""}`
        : "map —";
    const reduceText = this.step >= 3 ? `reduce ${m.reduceTicks}` : "reduce —";
    ledger.textContent = `Job time: ${mapText} · ${reduceText} · total ${mapShown + reduceShown} of ${TICKS} ticks`;
    step.textContent = `${this.step + 1}/4 ${STEPS[this.step]}`;
    back.setAttribute("aria-disabled", String(this.step === 0));
    next.setAttribute("aria-disabled", String(this.step === STEPS.length - 1));
    readout.textContent = (changed ? `${changed} ` : "") + this.message(m);
  }

  token(tok: Element, city: string | undefined, sent: boolean) {
    tok.textContent = city ?? "·";
    tok.className = "tok";
    if (!city) tok.classList.add("empty");
    if (city && sent) tok.classList.add("sent");
    if (city && this.skew && city === "AMS") tok.classList.add("hot");
  }
}

customElements.define("gr-map-shuffle-reduce", MapShuffleReduce);
