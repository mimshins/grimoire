/**
 * <gr-two-phase-commit> — one two-phase commit on a fixed timeline: a
 * coordinator and three participants, six steps. The reader steps through it,
 * may make P2 vote no, and may crash the coordinator before or after it logs
 * its decision. Every cell names its state in text and says whether the row's
 * locks are held; color only reinforces the word. The whole picture is a pure
 * function of (vote, crash, step), so it is deterministic.
 *
 * Attributes: none. Authoring contract for interactive figures:
 * docs/figures.md. The controls sit in one bar at the top, and the grid, the
 * readout, and the list have reserved sizes, so nothing shifts.
 */
type Crash = "none" | "before" | "after";
type Model = {
  /** Cells by row, then step; null for a step not reached yet. */
  grid: (string[] | null)[][];
  allYes: boolean;
  final: string;
  downAt: number;
};

const STEPS = ["work", "vote", "decide", "log", "send", "recover"];
const ROWS = ["Coord", "P1", "P2", "P3"];
const COL_W = 74;
const LEFT = 66;
const TOP = 22;
const ROW_H = 36;
const CAN: Record<string, string> = {
  WORKING: "may still abort on its own",
  PREPARED: "voted yes; waits for the decision and may not decide alone",
  "IN DOUBT": "cannot commit or abort until the coordinator returns",
  COMMITTED: "done; its changes are permanent and its locks are released",
  ABORTED: "done; its changes are undone and its locks are released",
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; }
  button { cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  svg { display: block; width: 100%; max-width: 26rem; height: auto; margin-bottom: 0.9rem; shape-rendering: crispEdges; }
  .head { fill: var(--text); font: 600 10px var(--font-mono); text-anchor: middle; }
  .step { fill: var(--muted); font: 10px var(--font-mono); dominant-baseline: central; }
  .step--now { fill: var(--text); font-weight: 600; }
  .cell { fill: none; stroke: var(--border); stroke-width: 1; }
  .cell--WORKING, .cell--ACTIVE, .cell--UP { fill: var(--surface-2); stroke: var(--border-strong); }
  .cell--PREPARED { fill: var(--well); stroke: var(--series-2); stroke-width: 2; }
  .cell--IN-DOUBT, .cell--DOWN { fill: var(--well); stroke: var(--critical); stroke-width: 2; }
  .cell--COMMITTED { fill: var(--well); stroke: var(--series-1); stroke-width: 2; }
  .cell--ABORTED { fill: var(--well); stroke: var(--text-2); stroke-width: 1; }
  .now { fill: none; stroke: var(--accent); stroke-width: 1; }
  .label { fill: var(--text); font: 600 10px var(--font-mono); text-anchor: middle; }
  .sub { fill: var(--text-2); font: 9px var(--font-mono); text-anchor: middle; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0.8rem 0 0; border-top: 1px solid var(--border); display: grid; gap: 0.3rem; }
  li { min-height: 1.5em; }
  li b { color: var(--text); font-weight: 600; }
  @media (max-width: 34rem) { .readout { min-height: 10.5em; } li { min-height: 3em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="step">step ▸</button>
    <button type="button" data-action="reset">reset</button>
    <label>P2 votes <select data-id="vote"><option value="yes">yes</option><option value="no">no</option></select></label>
    <label>coordinator crashes <select data-id="crash"><option value="none">never</option><option value="before">before logging</option><option value="after">after logging</option></select></label>
  </div>
  <svg viewBox="0 0 ${LEFT + COL_W * ROWS.length} ${TOP + ROW_H * STEPS.length}" role="img"></svg>
  <p class="readout" role="status"></p>
  <ul aria-label="What each process can do">${ROWS.map(() => "<li></li>").join("")}</ul>`;

function model(vote: string, crash: Crash, step: number): Model {
  const allYes = vote === "yes";
  const decision = allYes ? "commit" : "abort";
  const downAt = { none: 99, before: 3, after: 4 }[crash];
  const final = allYes && crash !== "before" ? "COMMITTED" : "ABORTED";
  const coordinator = (s: number) => {
    if (s >= downAt && s < 5)
      return ["DOWN", s === 3 ? "no record" : "crashed", "DOWN"];
    if (s === 5 && crash !== "none")
      return [
        "RESTART",
        `→ ${final === "COMMITTED" ? "commit" : "abort"}`,
        "UP",
      ];
    const plain = [
      ["ACTIVE", "runs txn"],
      ["ASKS", "votes"],
      ["DECIDES", decision],
      allYes ? ["LOGS", "commit"] : ["SKIPS LOG", "abort"],
      ["SENDS", decision],
      ["DONE", "forgets"],
    ][s];
    return [...plain, "ACTIVE"];
  };
  const participant = (row: string, s: number) => {
    const yes = row !== "P2" || allYes;
    if (s === 0) return ["WORKING", "locks", "WORKING"];
    if (!yes) return ["ABORTED", "voted no", "ABORTED"];
    if (s === 5 || (s === 4 && crash === "none"))
      return [final, "released", final];
    if (s >= downAt) return ["IN DOUBT", "locks", "IN-DOUBT"];
    return ["PREPARED", "locks", "PREPARED"];
  };
  const grid = ROWS.map(row =>
    STEPS.map((_, s) =>
      s > step ? null : row === "Coord" ? coordinator(s) : participant(row, s),
    ),
  );
  return { grid, allYes, final, downAt };
}

function sentence(crash: Crash, step: number, m: Model) {
  const yesRows = m.allYes ? "P1, P2 and P3" : "P1 and P3";
  const n = `Step ${step + 1} of 6, ${STEPS[step]}: `;
  if (step === 0)
    return `${n}every participant has done its work and holds its locks. Any of them may still abort on its own.`;
  if (step === 1)
    return m.allYes
      ? `${n}the coordinator asks for votes. Each participant makes its work durable and votes yes, and from now on may not abort on its own.`
      : `${n}P2 votes no and aborts at once, releasing its locks. P1 and P3 voted yes and now wait, still holding theirs.`;
  if (step === 2)
    return m.allYes
      ? `${n}every vote is yes, so the coordinator decides commit. So far the decision exists only in its memory.`
      : `${n}one vote is no, so the decision is abort. Nobody has committed, so abort is always safe here.`;
  if (step === 3) {
    if (crash === "before")
      return `${n}the coordinator crashes before writing its decision. ${yesRows} are in doubt: they hold their locks and can neither commit nor abort.`;
    return m.allYes
      ? `${n}the coordinator writes "commit" to its log. That write is the commit point: from here the answer is commit, whatever fails.`
      : `${n}an abort needs no log record. A coordinator that later finds no record for a transaction presumes it aborted.`;
  }
  if (step === 4) {
    if (crash === "after")
      return m.allYes
        ? `${n}the coordinator crashes before sending the decision. P1, P2 and P3 are in doubt and keep their locks, but the decision is safe in the log.`
        : `${n}the coordinator crashes before sending the decision. P1 and P3 are in doubt and keep their locks; no record was written, so the answer will be abort.`;
    if (crash === "before")
      return m.allYes
        ? `${n}the coordinator is still down. P1, P2 and P3 still hold their locks; asking each other does not help, because none of them knows the decision.`
        : `${n}the coordinator is still down. P1 and P3 could ask P2: it voted no, so it knows the answer can only be abort.`;
    return `${n}the coordinator sends "${m.allYes ? "commit" : "abort"}". Every participant applies it and releases its locks.`;
  }
  if (crash === "none")
    return `${n}the participants acknowledge, and the coordinator forgets the transaction. The locks were held for two round trips and the log writes.`;
  if (m.final === "COMMITTED")
    return `${n}the coordinator restarts, reads "commit" from its log, and sends it again. Everyone commits. The locks were held for the whole outage.`;
  return `${n}the coordinator restarts and finds no decision record, so it decides abort and tells everyone${m.allYes ? " — even though every vote was yes" : ""}. The locks were held for the whole outage.`;
}

class TwoPhaseCommit extends HTMLElement {
  declare parts: {
    step: HTMLButtonElement;
    reset: HTMLButtonElement;
    vote: HTMLSelectElement;
    crash: HTMLSelectElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    items: HTMLLIElement[];
  };
  /** Index into STEPS. */
  declare step: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      step: root.querySelector<HTMLButtonElement>('[data-action="step"]')!,
      reset: root.querySelector<HTMLButtonElement>('[data-action="reset"]')!,
      vote: root.querySelector<HTMLSelectElement>('[data-id="vote"]')!,
      crash: root.querySelector<HTMLSelectElement>('[data-id="crash"]')!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      items: [...root.querySelectorAll("li")],
    };
    this.step = 0;
    this.render();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.step =
        button.dataset.action === "reset" ? 0 : Math.min(5, this.step + 1);
      this.render();
    });
    root.addEventListener("change", () => this.render());
  }

  render() {
    const { step, reset, vote, crash, svg, readout, items } = this.parts;
    const m = model(vote.value, crash.value as Crash, this.step);
    const heads = ROWS.map((row, r) => {
      const x = LEFT + r * COL_W + COL_W / 2;
      return `<text class="head" x="${x}" y="13">${row}</text>`;
    }).join("");
    const cells = STEPS.map((name, s) => {
      const y = TOP + s * ROW_H;
      const now = s === this.step ? " step--now" : "";
      const label = `<text class="step${now}" x="6" y="${y + ROW_H / 2}">${s + 1} ${name}</text>`;
      const row = ROWS.map((_, r) => {
        const x = LEFT + r * COL_W;
        const box = `x="${x + 3}" y="${y + 3}" width="${COL_W - 6}" height="${ROW_H - 6}"`;
        const cell = m.grid[r][s];
        if (!cell) return `<rect class="cell" ${box}/>`;
        const [word, sub, kind] = cell;
        return `<rect class="cell cell--${kind}" ${box}/><text class="label" x="${x + COL_W / 2}" y="${y + 15}">${word}</text><text class="sub" x="${x + COL_W / 2}" y="${y + 27}">${sub}</text>`;
      }).join("");
      return label + row;
    }).join("");
    const nowY = TOP + this.step * ROW_H;
    const now = `<rect class="now" x="0.5" y="${nowY + 0.5}" width="${LEFT + COL_W * ROWS.length - 1}" height="${ROW_H - 1}"/>`;
    svg.innerHTML = heads + cells + now;
    svg.setAttribute(
      "aria-label",
      `Two-phase commit at step ${this.step + 1} of 6, ${STEPS[this.step]}.`,
    );
    readout.textContent = sentence(crash.value as Crash, this.step, m);
    ROWS.forEach((row, r) => {
      const [word, , kind] = m.grid[r][this.step]!;
      const text =
        row !== "Coord"
          ? `${word.toLowerCase()}: ${CAN[word]}`
          : kind === "DOWN"
            ? "down: only what it wrote to its log survives"
            : kind === "UP"
              ? "restarted: its log, or the lack of a record, decides the outcome"
              : "up: running the protocol";
      items[r].innerHTML =
        `<b>${row === "Coord" ? "Coordinator" : row}</b> ${text}.`;
    });
    step.setAttribute("aria-disabled", String(this.step >= 5));
    reset.setAttribute("aria-disabled", String(this.step === 0));
  }
}

customElements.define("gr-two-phase-commit", TwoPhaseCommit);
