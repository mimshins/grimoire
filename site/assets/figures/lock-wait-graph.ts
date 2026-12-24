/**
 * <gr-lock-wait-graph> — three transactions ask for shared (S) and exclusive
 * (X) locks on four rows, one scripted request at a time. The lock table says
 * who holds each row and who waits; the wait-for graph draws an arrow from each
 * waiter to the transaction it waits for, and names the cycle and the victim
 * when a deadlock forms. Text and position carry the meaning; color only
 * reinforces it. The victim rule is the model's own: whoever closed the cycle.
 *
 * Attributes: `scenario` (a key of SCENARIOS), `step` (requests already run).
 * Contract: docs/figures.md. Every part has a fixed size, so nothing shifts.
 */
const ABORT = "engine aborts the victim";
const SCENARIOS = {
  "no-conflict": "T1 S r1,T2 S r1,T3 X r4,T1 X r2,T2 S r3,T1 commits",
  wait: "T1 X r1,T2 S r1,T3 X r1,T1 commits,T2 commits,T3 commits",
  "two-way": `T1 X r1,T2 X r2,T1 X r2,T2 X r1,${ABORT},T1 commits`,
  upgrade: `T1 S r1,T2 S r1,T1 X r1,T2 X r1,${ABORT},T1 commits`,
  "three-way": `T1 X r1,T2 X r2,T3 X r3,T1 S r2,T2 S r3,T3 S r1,${ABORT},T2 commits`,
};
const TXNS = [1, 2, 3];
const ROWS = [1, 2, 3, 4];
const MODE = { S: "a shared", X: "an exclusive" };
const AT: Record<string, [x: number, y: number]> = {
  1: [42, 34],
  2: [178, 34],
  3: [110, 112],
};
const names = (txns: number[], glue = " and ") =>
  txns.map(t => `T${t}`).join(glue);

type Scenario = keyof typeof SCENARIOS;
type Mode = keyof typeof MODE;
type Lock = [txn: number, mode: Mode];

function findCycle(
  start: number,
  edges: number[][],
  node = start,
  path = [start],
): number[] | null {
  for (const [from, to] of edges) {
    if (from !== node) continue;
    if (to === start) return [...path, start];
    if (path.includes(to)) continue;
    const found = findCycle(start, edges, to, [...path, to]);
    if (found) return found;
  }
  return null;
}

function simulate(steps: string[]) {
  const held = [0, ...ROWS].map(() => new Map<number, Mode>());
  const queue = [0, ...ROWS].map((): Lock[] => []);
  const state = [0, ...TXNS].map(() => "idle");
  const outcomes = [];
  let cycle: number[] | null = null;
  let message = "Nothing is locked yet. Press next to run the first request.";
  const blockers = (row: number, txn: number, mode: Mode) =>
    [...held[row]]
      .filter(([who, theirs]) => who !== txn && mode + theirs !== "SS")
      .map(([who]) => who);
  const edges = () =>
    ROWS.flatMap(row =>
      queue[row].flatMap(([txn, mode]) =>
        blockers(row, txn, mode).map(to => [txn, to]),
      ),
    );
  const release = (txn: number) => {
    const got: string[] = [];
    for (const row of ROWS) {
      held[row].delete(txn);
      queue[row] = queue[row].filter(([who, mode]) => {
        if (who === txn) return false;
        if (blockers(row, who, mode).length) return true;
        held[row].set(who, mode);
        state[who] = "running";
        got.push(`T${who} gets its lock on r${row}`);
        return false;
      });
    }
    const still = TXNS.filter(who => state[who] === "waiting");
    const first = got.length ? `${got.join("; ")}.` : "Nobody was waiting.";
    return still.length ? `${first} ${names(still)} still waits.` : first;
  };
  for (const step of steps) {
    const [who, mode, where] = step.split(" ");
    const [txn, row] = [Number(who[1]), Number(where?.[1])];
    cycle = null;
    if (step === ABORT) {
      const victim = state.indexOf("victim");
      state[victim] = "aborted";
      message = `The engine aborts T${victim} and rolls it back, which releases its locks. ${release(victim)} The application must run T${victim} again.`;
      outcomes.push("rolled back");
    } else if (mode === "commits") {
      state[txn] = "committed";
      message = `T${txn} commits and releases its locks. ${release(txn)}`;
      outcomes.push("released");
    } else {
      const ask = `T${txn} asks for ${MODE[mode as Mode]} lock on r${row}.`;
      const others = names([...held[row].keys()].filter(t => t !== txn));
      if (blockers(row, txn, mode as Mode).length) {
        queue[row].push([txn, mode as Mode]);
        cycle = findCycle(txn, edges());
        state[txn] = cycle ? "victim" : "waiting";
        message = cycle
          ? `${ask} ${others} holds it and is itself waiting, which closes a cycle: ${names(cycle, " → ")}. Deadlock: no commit can ever free it. This model picks T${txn} as the victim.`
          : `${ask} That conflicts with the lock ${others} holds, so T${txn} waits: the graph gains T${txn} → ${others}.`;
        outcomes.push(cycle ? "deadlock" : "waits");
      } else {
        held[row].set(txn, mode as Mode);
        state[txn] = "running";
        message = others
          ? `${ask} ${others} holds a shared lock on it, and shared locks are compatible: granted.`
          : `${ask} No other transaction holds r${row}: granted.`;
        outcomes.push("granted");
      }
    }
  }
  return { held, queue, state, outcomes, cycle, message, edges: edges() };
}

function arrow(pair: string) {
  const [[x1, y1], [x2, y2]] = [AT[pair[0]], AT[pair[1]]];
  const length = Math.hypot(x2 - x1, y2 - y1);
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
  const at = (along: number, side: number) =>
    `${(x1 + ux * along - uy * side).toFixed(1)} ${(y1 + uy * along + ux * side).toFixed(1)}`;
  const tip = length - 27;
  return `<path class="edge" data-edge="${pair}" d="M${at(27, 5)}L${at(tip, 5)}L${at(tip - 9, 9)}L${at(tip - 9, 1)}L${at(tip, 5)}"/>`;
}
const node = (txn: number) => {
  const [x, y] = AT[txn];
  return `<g class="node"><rect class="box" x="${x - 19}" y="${y - 12}" width="38" height="24"/><text class="name" x="${x}" y="${y}">T${txn}</text><text class="state" x="${x}" y="${txn === 3 ? y + 25 : y - 18}"></text></g>`;
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-pressed="true"] { color: var(--surface); background: var(--text); border-color: var(--text); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  [data-move] { margin-left: 0.75rem; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.25rem 1.75rem; align-items: start; }
  .cap, thead th { margin: 0 0 0.4rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; text-align: left; }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: flex; justify-content: space-between; gap: 0.5rem; min-height: 1.5em; padding: 0.15rem 0.4rem; color: var(--text); border: 1px solid transparent; }
  li.now { border-color: var(--border-strong); font-weight: 600; }
  li.later { color: var(--muted); }
  table { width: 100%; margin: 0 0 1.25rem; border-collapse: collapse; table-layout: fixed; }
  th, td { height: 1.9em; padding: 0 0.4rem; text-align: left; font-weight: 400; white-space: nowrap; color: var(--text); border-bottom: 1px solid var(--border); }
  th:first-child { width: 2.6rem; }
  svg { display: block; width: 100%; max-width: 19rem; height: auto; }
  .box { fill: none; stroke: var(--border-strong); stroke-width: 1.5; }
  .name { fill: var(--text); font: 600 12px var(--font-mono); text-anchor: middle; dominant-baseline: central; }
  .state, .loop-name { fill: var(--text-2); font: 10px var(--font-mono); text-anchor: middle; }
  .waiting .box { stroke: var(--attention); stroke-width: 2; }
  .victim .box, .aborted .box { stroke: var(--critical); stroke-width: 2; stroke-dasharray: 4 3; }
  .edge { visibility: hidden; fill: var(--text-2); stroke: var(--text-2); stroke-width: 1.5; }
  .edge.on { visibility: visible; }
  .edge.loop { fill: var(--critical); stroke: var(--critical); stroke-width: 3; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-scenario="no-conflict">no conflict</button>
    <button type="button" data-scenario="wait">a wait</button>
    <button type="button" data-scenario="two-way">two-way deadlock</button>
    <button type="button" data-scenario="upgrade">upgrade deadlock</button>
    <button type="button" data-scenario="three-way">three-way cycle</button>
    <button type="button" data-move="1">next ▸</button>
    <button type="button" data-reset>reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <div>
      <p class="cap">Requests, in order</p>
      <ol>${"<li><span></span><span></span></li>".repeat(8)}</ol>
    </div>
    <div>
      <table>
        <caption class="cap">Lock table</caption>
        <thead><tr><th scope="col">row</th><th scope="col">held by</th><th scope="col">waiting</th></tr></thead>
        <tbody>${'<tr><th scope="row"></th><td></td><td></td></tr>'.repeat(4)}</tbody>
      </table>
      <p class="cap">Wait-for graph</p>
      <svg viewBox="0 0 220 160" role="img">
        ${["12", "21", "13", "31", "23", "32"].map(arrow).join("")}
        ${TXNS.map(node).join("")}
        <text class="loop-name" x="110" y="156"></text>
      </svg>
    </div>
  </div>`;

class LockWaitGraph extends HTMLElement {
  declare scenario: Scenario;
  /** Requests already run. */
  declare step: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const wanted = this.getAttribute("scenario") ?? "";
    this.scenario = Object.hasOwn(SCENARIOS, wanted)
      ? (wanted as Scenario)
      : "two-way";
    this.step = Math.max(0, Math.trunc(Number(this.getAttribute("step"))) || 0);
    this.render();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.scenario =
        (button.dataset.scenario as Scenario | undefined) ?? this.scenario;
      this.step = button.dataset.move ? this.step + 1 : 0;
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const all = (selector: string) => [
      ...root.querySelectorAll<HTMLElement>(selector),
    ];
    const steps = SCENARIOS[this.scenario].split(",");
    this.step = Math.min(this.step, steps.length);
    const now = simulate(steps.slice(0, this.step));
    const waits = now.edges.map(edge => edge.join(""));
    const cycle = now.cycle ?? [];
    const loop = cycle.slice(1).map((to, i) => `${cycle[i]}${to}`);
    const cell = (locks: Lock[]) =>
      locks.map(l => `T${l.join("·")}`).join(" ") || "—";
    const name = cycle.length ? `cycle: ${names(cycle, " → ")}` : "no cycle";
    const list = now.edges.map(([from, to]) => `T${from} waits for T${to}`);
    const alt = `Wait-for graph. ${list.join("; ") || "Nobody waits"}. ${name}.`;
    for (const button of all("[data-scenario]")) {
      const on = button.dataset.scenario === this.scenario;
      button.setAttribute("aria-pressed", String(on));
    }
    const [next, reset] = all("[data-move], [data-reset]");
    next.setAttribute("aria-disabled", String(this.step >= steps.length));
    reset.setAttribute("aria-disabled", String(this.step === 0));
    root.querySelector(".readout")!.textContent = now.message;
    all("li").forEach((item, i) => {
      item.classList.toggle("now", i === this.step - 1);
      item.classList.toggle("later", i >= this.step);
      item.children[0].textContent = steps[i] ?? "";
      item.children[1].textContent = now.outcomes[i] ?? "";
    });
    all("tbody tr").forEach((row, i) => {
      row.children[0].textContent = `r${i + 1}`;
      row.children[1].textContent = cell([...now.held[i + 1]]);
      row.children[2].textContent = cell(now.queue[i + 1]);
    });
    for (const edge of all(".edge")) {
      edge.classList.toggle("on", waits.includes(edge.dataset.edge!));
      edge.classList.toggle("loop", loop.includes(edge.dataset.edge!));
    }
    all(".node").forEach((group, i) => {
      group.setAttribute("class", `node ${now.state[i + 1]}`);
      group.lastElementChild!.textContent = now.state[i + 1];
    });
    root.querySelector(".loop-name")!.textContent = name;
    root.querySelector("svg")!.setAttribute("aria-label", alt);
  }
}

customElements.define("gr-lock-wait-graph", LockWaitGraph);
