/**
 * <gr-isolation-timeline> — two transactions stepped through a fixed
 * interleaving on a small multiversion engine, at a chosen isolation level.
 * Time runs down the table and each transaction has its own column, so order
 * and ownership are positions; every result, wait, and abort is written as
 * text, and the outcome is a sentence.
 *
 * The engine: a write locks its row until the transaction ends; read
 * uncommitted reads other transactions' pending writes; read committed reads
 * the latest commit; snapshot reads as of the first statement and aborts a
 * write to a row committed since; serializable adds an abort at commit when two
 * concurrent transactions each read what the other wrote.
 *
 * Attributes: `scenario`, `level` (initial choices), `step` (initial step).
 * Authoring contract: docs/figures.md. Row counts and readout heights are
 * reserved for the largest state, so operating the figure moves nothing.
 */
const LEVELS = {
  "read-uncommitted": "Read uncommitted",
  "read-committed": "Read committed",
  snapshot: "Snapshot (repeatable read)",
  serializable: "Serializable",
};
const ROWS = ["a", "b", "c"];
const MAX_STEPS = 6;
const KINDS = {
  anomaly: ["Anomaly", "var(--critical)"],
  abort: ["Abort", "var(--attention)"],
  clean: ["Correct", "var(--accent)"],
};

type Level = keyof typeof LEVELS;
/** Value of each row, by row key. */
type Db = Record<string, number>;
type Tx = {
  name: string;
  state:
    | "idle"
    | "active"
    | "waiting"
    | "committed"
    | "aborted"
    | "rolled back";
  /** Pending writes, not yet committed. */
  writes: Db;
  /** Keys of the rows it has locked. */
  locks: Set<string>;
  /** Keys it has read. */
  reads: string[];
  /** Result of each read, in order. */
  got: number[];
  /** The committed rows as of its first statement. */
  snap?: Db;
  /** Length of the commit history at its first statement. */
  mark?: number;
  /** The transaction holding the lock it waits for. */
  waitsFor?: Tx | null;
  /** Index of the step it is waiting to run. */
  pending?: number;
};
type ReadOp = {
  keys: string[];
  count?: boolean;
  plan: string;
  key?: never;
  end?: never;
};
type WriteOp = {
  key: string;
  plan: string;
  /** The value to write, from the transaction and the value it sees. */
  value: (tx: Tx, now: number) => number;
  keys?: never;
  end?: never;
};
type EndOp = {
  end: "committed" | "rolled back";
  plan: string;
  keys?: never;
  key?: never;
};
type Op = ReadOp | WriteOp | EndOp;
type ScenarioId =
  | "dirty-read"
  | "non-repeatable-read"
  | "phantom"
  | "lost-update"
  | "write-skew"
  | "deadlock";
type Scenario = {
  name: string;
  /** Transaction number and the statement it runs. */
  steps: [number, Op][];
  broken: (txs: Tx[], db: Db) => boolean;
  anomaly?: string;
  fine: string;
};
type Cell = {
  text: string;
  state: "todo" | "done" | "abort" | "wait" | "skip";
};

const fmt = (value: number | undefined) =>
  value === undefined ? "—" : String(value).replace("-", "−");
const read = (...keys: string[]) => ({
  keys,
  plan: `read ${keys.join(" + ")}`,
});
const count = { keys: ROWS, count: true, plan: "count rows" };
const write = (key: string, plan: string, value: WriteOp["value"]) => ({
  key,
  plan,
  value,
});
const set = (key: string, value: number) =>
  write(key, `write ${key} = ${fmt(value)}`, () => value);
const commit: EndOp = { end: "committed", plan: "commit" };
const rollback: EndOp = { end: "rolled back", plan: "roll back" };

const SCENARIOS: Record<ScenarioId, Scenario> = {
  "dirty-read": {
    name: "Dirty read",
    steps: [
      [1, set("a", 40)],
      [2, read("a")],
      [1, rollback],
      [2, commit],
    ],
    broken: ([, t2]) => t2.got[0] === 40,
    anomaly:
      "Dirty read: T2 used a = 40, a value that was rolled back and so was never committed.",
    fine: "No dirty read: T2 saw 100, the last committed value of a.",
  },
  "non-repeatable-read": {
    name: "Non-repeatable read",
    steps: [
      [1, read("a")],
      [2, set("a", 60)],
      [2, commit],
      [1, read("a")],
      [1, commit],
    ],
    broken: ([t1]) => t1.got[0] !== t1.got[1],
    anomaly:
      "Non-repeatable read: T1 read a twice in one transaction and got 100, then 60.",
    fine: "Repeatable: T1 read 100 both times, because its snapshot ignores T2's commit.",
  },
  phantom: {
    name: "Phantom",
    steps: [
      [1, count],
      [2, write("c", "insert c = 80", () => 80)],
      [2, commit],
      [1, count],
      [1, commit],
    ],
    broken: ([t1]) => t1.got[0] !== t1.got[1],
    anomaly: "Phantom: T1 ran the same query twice and got 2 rows, then 3.",
    fine: "No phantom: both counts came from one snapshot, so T1 got 2 rows twice.",
  },
  "lost-update": {
    name: "Lost update",
    steps: [
      [1, read("a")],
      [2, read("a")],
      [1, write("a", "write a = read + 10", tx => tx.got[0] + 10)],
      [2, write("a", "write a = read + 20", tx => tx.got[0] + 20)],
      [1, commit],
      [2, commit],
    ],
    broken: (_txs, db) => db.a === 120,
    anomaly:
      "Lost update: a is 120, but adding 10 and 20 to 100 should give 130. T1's write is gone.",
    fine: "No lost update: T2 was aborted and has to run again. This time it reads 110 and writes 130.",
  },
  "write-skew": {
    name: "Write skew",
    steps: [
      [1, read("a", "b")],
      [2, read("a", "b")],
      [1, set("a", -50)],
      [2, set("b", -50)],
      [1, commit],
      [2, commit],
    ],
    broken: (_txs, db) => db.a + db.b < 0,
    anomaly:
      "Write skew: a + b is −100. Each withdrawal of 150 was allowed by the 200 it read; together they break the rule a + b ≥ 0.",
    fine: "No write skew: T2 was aborted and has to run again. This time it reads a + b = 50 and refuses to withdraw.",
  },
  deadlock: {
    name: "Deadlock",
    steps: [
      [1, write("a", "write a = a − 10", (_tx, now) => now - 10)],
      [2, write("b", "write b = b − 20", (_tx, now) => now - 20)],
      [1, write("b", "write b = b + 10", (_tx, now) => now + 10)],
      [2, write("a", "write a = a + 20", (_tx, now) => now + 20)],
      [1, commit],
      [2, commit],
    ],
    broken: () => false,
    fine: "Deadlock: each transaction waited for a row the other had locked, so the engine aborted T2 to let T1 finish. Every level ends this way, because writers lock rows at every level.",
  },
};

function simulate(scenario: Scenario, level: Level, upto: number) {
  const db: Db = { a: 100, b: 100 };
  const history: { keys: string[]; reads: string[] }[] = [];
  const snapshots = level === "snapshot" || level === "serializable";
  const txs = [1, 2].map((id): Tx => ({
    name: `T${id}`,
    state: "idle",
    writes: {},
    locks: new Set(),
    reads: [],
    got: [],
  }));
  const cells = scenario.steps.map(([, op]): Cell => ({
    text: op.plan,
    state: "todo",
  }));
  const live = (tx: Tx) => tx.state === "active" || tx.state === "waiting";
  const dirtyWriter = (tx: Tx, key: string) =>
    txs.find(other => other !== tx && live(other) && key in other.writes);
  const visible = (tx: Tx, key: string) => {
    if (key in tx.writes) return tx.writes[key];
    if (level === "read-uncommitted" && dirtyWriter(tx, key))
      return dirtyWriter(tx, key)!.writes[key];
    return (tx.snap ?? db)[key];
  };
  const measure = (op: ReadOp, lookup: (key: string) => number | undefined) =>
    op.count
      ? op.keys.filter(key => lookup(key) !== undefined).length
      : op.keys.reduce((total, key) => total + lookup(key)!, 0);

  function end(tx: Tx, state: Tx["state"]): string {
    tx.state = state;
    tx.locks.clear();
    const waiter = txs.find(other => other.waitsFor === tx);
    if (!waiter) return "";
    Object.assign(waiter, { waitsFor: null, state: "active" });
    return ` ${run(waiter, waiter.pending!, true)}`;
  }
  function run(tx: Tx, i: number, resumed: boolean): string {
    const op = scenario.steps[i][1];
    const me = tx.name;
    if (tx.state === "idle") tx.state = "active";
    if (snapshots) tx.snap ??= { ...db };
    tx.mark ??= history.length;
    const since = history.slice(tx.mark);
    const done = (text: string) => (cells[i] = { text, state: "done" });
    const abort = (why: string, sentence: string) => {
      cells[i] = { text: `aborted ${why}`, state: "abort" };
      return sentence + end(tx, "aborted");
    };

    if (op.keys) {
      const value = measure(op, key => visible(tx, key));
      const dirty =
        level === "read-uncommitted" &&
        op.keys.some(key => !(key in tx.writes) && dirtyWriter(tx, key));
      const what = op.count
        ? "counts the rows"
        : `reads ${op.keys.join(" + ")}`;
      tx.reads.push(...op.keys);
      tx.got.push(value);
      done(`${op.plan} → ${fmt(value)}`);
      if (dirty)
        return `${me} ${what} and gets ${fmt(value)}, a value that is not committed and may still be rolled back.`;
      if (value === measure(op, key => db[key]))
        return `${me} ${what} and gets ${fmt(value)}.`;
      return `${me} ${what} and gets ${fmt(value)} from the snapshot it took at its first statement. It does not see the commit made since.`;
    }
    if (op.key) {
      const holder = txs.find(
        other => other !== tx && live(other) && other.locks.has(op.key),
      );
      const verb = op.plan.split(" ")[0];
      if (holder?.waitsFor === tx)
        return abort(
          "by deadlock",
          `${me} needs row ${op.key}, which ${holder.name} has locked, and ${holder.name} is already waiting for ${me}. That is a deadlock, so the engine aborts ${me}.`,
        );
      if (holder) {
        Object.assign(tx, { state: "waiting", waitsFor: holder, pending: i });
        cells[i] = { text: `${op.plan} … waits`, state: "wait" };
        return `${me} wants to ${verb} ${op.key}, but ${holder.name} holds the lock on that row. ${me} waits.`;
      }
      if (snapshots && since.some(other => other.keys.includes(op.key)))
        return abort(
          "on write conflict",
          `${me} is aborted: row ${op.key} was changed by a transaction that committed after ${me} took its snapshot.`,
        );
      const value = op.value(tx, visible(tx, op.key));
      tx.locks.add(op.key);
      tx.writes[op.key] = value;
      done(
        `${verb} ${op.key} = ${fmt(value)}${resumed ? ", after waiting" : ""}`,
      );
      if (resumed)
        return `${me} stops waiting and ${verb}s ${op.key} = ${fmt(value)}.`;
      return `${me} ${verb}s ${op.key} = ${fmt(value)} and locks that row until it ends. The value is not committed yet.`;
    }
    const keys = Object.keys(tx.writes);
    const wrote =
      keys.length > 1
        ? `writes to ${keys.join(" and ")} are`
        : `write to ${keys[0]} is`;
    if (op.end === "rolled back") {
      done(op.plan);
      return `${me} rolls back: its ${wrote} discarded.${end(tx, op.end!)}`;
    }
    const cycle = since.some(
      other =>
        other.keys.some(key => tx.reads.includes(key)) &&
        keys.some(key => other.reads.includes(key)),
    );
    if (level === "serializable" && cycle)
      return abort(
        "at commit",
        `${me} is aborted at commit: it and a transaction that committed first each read a row the other wrote, so no one-at-a-time order gives this result.`,
      );
    Object.assign(db, tx.writes);
    history.push({ keys, reads: tx.reads });
    done(op.plan);
    return `${me} commits.${keys.length ? ` Its ${wrote} now committed.` : ""}${end(tx, op.end!)}`;
  }

  let message =
    "Press step to run the first statement. Gray steps have not run yet.";
  for (let i = 0; i < upto; i++) {
    const tx = txs[scenario.steps[i][0] - 1];
    if (tx.state === "aborted") {
      cells[i] = { text: "not run", state: "skip" };
      message = `${tx.name} was aborted, so this step does not run.`;
    } else message = run(tx, i, false);
  }
  const view = (tx: Tx, key: string) =>
    live(tx) || tx.state === "idle"
      ? fmt(visible(tx, key)) + (key in tx.writes ? "*" : "")
      : "";
  return { db, txs, cells, message, view };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  select { padding-inline: 0.4rem; max-width: 100%; }
  button:hover:not([aria-disabled="true"]), select:hover { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .stage { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr); gap: 1rem 1.25rem; align-items: start; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { height: 3em; padding: 0.3rem 0.35rem; border: 1px solid var(--border); text-align: left; vertical-align: top; font-weight: 400; overflow-wrap: anywhere; }
  thead th { height: auto; color: var(--muted); font-size: 0.6875rem; letter-spacing: 0.04em; text-transform: uppercase; }
  .timeline th:first-child { width: 1.9rem; white-space: pre; }
  .state th:first-child { width: 2.3rem; }
  .state tbody tr:not(:last-child) :is(th, td) { height: auto; }
  tbody tr { color: var(--text); }
  tr.todo, tr.skip { color: var(--muted); }
  tr.next { font-weight: 600; }
  .text { grid-column: 1 / -1; }
  .text p { margin: 0; min-height: 4.5em; color: var(--text); }
  .text p + p { margin-top: 0.6rem; padding-top: 0.6rem; border-top: 1px solid var(--border); }
  .mark { display: inline-block; width: 8px; height: 8px; margin-right: 0.5rem; background: var(--c, transparent); box-shadow: inset 0 0 0 1px var(--border-strong); }
  .kind { font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; }
  @container (max-width: 37rem) { .stage { grid-template-columns: minmax(0, 1fr); } .text p { min-height: 9em; } }
  @container (max-width: 18.5rem) { .timeline td { height: 4.5em; } .text p { min-height: 13.5em; } }
  @media print { .controls { display: none; } }
`);

const options = (entries: string[][]) =>
  entries
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("");
const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label><select data-pick="scenario" aria-label="Scenario">${options(Object.entries(SCENARIOS).map(([id, { name }]) => [id, name]))}</select></label>
    <label>at <select data-pick="level" aria-label="Isolation level">${options(Object.entries(LEVELS))}</select></label>
    <button type="button" data-action="step">step ▸</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <div class="stage">
    <table class="timeline" aria-label="The statements of two transactions, in the order they run">
      <thead><tr><th scope="col">step</th><th scope="col">T1</th><th scope="col">T2</th></tr></thead>
      <tbody>${'<tr><th scope="row"></th><td></td><td></td></tr>'.repeat(MAX_STEPS)}</tbody>
    </table>
    <table class="state" aria-label="The committed rows and what each transaction sees">
      <thead><tr><th scope="col">row</th><th scope="col">committed</th><th scope="col">T1 sees</th><th scope="col">T2 sees</th></tr></thead>
      <tbody>${[...ROWS, "state"].map(key => `<tr><th scope="row">${key}</th><td></td><td></td><td></td></tr>`).join("")}</tbody>
    </table>
    <div class="text">
      <p class="readout" role="status"></p>
      <p class="outcome"><span class="mark"></span><span class="kind"></span> <span class="verdict"></span></p>
    </div>
  </div>`;

class IsolationTimeline extends HTMLElement {
  declare scenario: ScenarioId;
  declare level: Level;
  /** How many statements have run. */
  declare step: number;
  declare parts: {
    scenario: HTMLSelectElement;
    level: HTMLSelectElement;
    step: HTMLButtonElement;
    reset: HTMLButtonElement;
    steps: HTMLTableRowElement[];
    rows: HTMLTableRowElement[];
    readout: HTMLElement;
    mark: HTMLElement;
    kind: HTMLElement;
    verdict: HTMLElement;
  };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const pick = <K extends string>(name: string, valid: Record<K, unknown>) =>
      Object.hasOwn(valid, this.getAttribute(name)!)
        ? (this.getAttribute(name) as K)
        : (Object.keys(valid)[0] as K);
    this.scenario = pick("scenario", SCENARIOS);
    this.level = pick("level", LEVELS);
    this.step = Math.max(
      0,
      Math.min(
        SCENARIOS[this.scenario].steps.length,
        Math.trunc(Number(this.getAttribute("step"))) || 0,
      ),
    );
    const find = <T extends Element = HTMLElement>(selector: string) =>
      root.querySelector<T>(selector)!;
    this.parts = {
      scenario: find<HTMLSelectElement>('[data-pick="scenario"]'),
      level: find<HTMLSelectElement>('[data-pick="level"]'),
      step: find<HTMLButtonElement>('[data-action="step"]'),
      reset: find<HTMLButtonElement>('[data-action="reset"]'),
      steps: [...find<HTMLTableElement>(".timeline").tBodies[0].rows],
      rows: [...find<HTMLTableElement>(".state").tBodies[0].rows],
      readout: find(".readout"),
      mark: find(".mark"),
      kind: find(".kind"),
      verdict: find(".verdict"),
    };
    this.parts.scenario.value = this.scenario;
    this.parts.level.value = this.level;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.step = button.dataset.action === "step" ? this.step + 1 : 0;
      this.render();
    });
    root.addEventListener("change", event => {
      (this as { scenario: string; level: string })[
        (event.target as HTMLSelectElement).dataset.pick as "scenario" | "level"
      ] = (event.target as HTMLSelectElement).value;
      this.step = 0;
      this.render();
    });
  }

  render() {
    const scenario = SCENARIOS[this.scenario];
    const { steps } = scenario;
    const sim = simulate(scenario, this.level, this.step);
    const finished = this.step === steps.length;
    const parts = this.parts;

    parts.steps.forEach((row, i) => {
      const cell = sim.cells[i];
      const mine = (column: number) =>
        cell && steps[i][0] === column ? cell.text : "";
      row.className = !cell ? "todo" : i === this.step ? "next" : cell.state;
      row.cells[0].textContent = cell
        ? `${i === this.step ? "▸" : " "} ${i + 1}`
        : "";
      row.cells[1].textContent = mine(1);
      row.cells[2].textContent = mine(2);
    });
    parts.rows.forEach((row, i) => {
      const key = ROWS[i];
      row.cells[1].textContent = key ? fmt(sim.db[key]) : "";
      sim.txs.forEach((tx, t) => {
        row.cells[t + 2].textContent = key ? sim.view(tx, key) : tx.state;
      });
    });

    const broken = finished && scenario.broken(sim.txs, sim.db);
    const aborted = sim.txs.some(tx => tx.state === "aborted");
    const kind =
      KINDS[
        (!finished
          ? ""
          : broken
            ? "anomaly"
            : aborted
              ? "abort"
              : "clean") as keyof typeof KINDS
      ];
    parts.readout.textContent = sim.message;
    parts.mark.style.setProperty("--c", kind?.[1] ?? "transparent");
    parts.kind.textContent = kind ? `${kind[0]}.` : "";
    parts.verdict.textContent = !finished
      ? "The outcome appears after the last step."
      : broken
        ? scenario.anomaly!
        : scenario.fine;
    parts.step.setAttribute("aria-disabled", String(finished));
    parts.reset.setAttribute("aria-disabled", String(this.step === 0));
  }
}

customElements.define("gr-isolation-timeline", IsolationTimeline);
