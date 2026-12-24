/**
 * <gr-tombstone-lifecycle> — one partition (rows a and b) on three replicas,
 * each with a memtable and three SSTable slots. A delete adds a tombstone, a
 * read merges several files, compaction drops what is shadowed, and a row comes
 * back when its tombstone is purged before every replica has seen it. Entries
 * are typed text ("a v3", "a DEL", "a DEL exp", "a v1 !"); marks reinforce it.
 * Contract: docs/figures.md. Controls sit in one bar at the top; every store
 * shows a line per row and the readouts reserve their tallest message.
 */
const KEYS = ["a", "b"];
const NAMES = ["A", "B", "C"];
const ROWS = ["memtable", "sstable 1", "sstable 2", "sstable 3", "read sees"];
const SLOTS = 3;
const GRACE = 10;
const INTRO =
  "Three replicas hold rows a and b in one SSTable each. Delete a row, flush, and compact to follow its tombstone. Take replica C down first to let it miss the delete.";
const WHY = {
  erase: "Nothing to delete: replica A sees no live row. Write one first.",
  flush: "Nothing to flush, or no free SSTable slot: compact first.",
  compact: "No SSTables to merge and no expired tombstone to drop.",
  repair: "Repair needs every replica up and a free SSTable slot on each.",
};

/** A cell version; `del` marks a tombstone. */
type Entry = { t: number; day: number; del?: boolean };
/** Rows by key; a key may be absent. */
type Store = Record<string, Entry>;
type Replica = { mem: Store; sst: Store[] };
type Action =
  | "write"
  | "erase"
  | "flush"
  | "compact"
  | "repair"
  | "wait"
  | "reset";

const size = (store: Store) => KEYS.filter(key => store[key]).length;
const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;
const newest = (stores: Store[]) => {
  const out: Store = {};
  for (const store of stores) {
    for (const key of KEYS) {
      if (store[key] && !(out[key]?.t > store[key].t)) out[key] = store[key];
    }
  }
  return out;
};
const view = (node: Replica) => newest([node.mem, ...node.sst]);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; accent-color: var(--accent); }
  p { margin: 0 0 0.6rem; color: var(--text); }
  .readout { min-height: 6em; }
  .read { min-height: 3em; margin: 0.8rem 0 0; }
  .grid { display: grid; grid-template-columns: 5.5rem repeat(3, minmax(0, 1fr)); gap: 0.35rem 0.5rem; align-items: center; }
  .head { color: var(--text); font-weight: 600; }
  .store { min-width: 0; padding: 0.15rem 0.4rem; border: 1px solid var(--border-strong); overflow: hidden; }
  .store.free { border-style: dashed; border-color: var(--border); }
  .store.reads { border-color: var(--text); }
  .store.off { border-style: dotted; }
  .e { display: flex; align-items: center; gap: 0.45em; height: 1.5em; white-space: nowrap; color: var(--text); }
  .e i { flex: none; box-sizing: border-box; width: 8px; height: 8px; }
  .val i { background: var(--series-1); }
  .del i { border: 2px solid var(--series-2); }
  .clock, .label, .none, .off, .off .e { color: var(--muted); }
  .e.ghost { color: var(--critical); font-weight: 700; }
  @container (max-width: 32rem) { .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } .corner { display: none; } .label { grid-column: 1 / -1; margin-top: 0.2rem; } .readout { min-height: 12em; } .read { min-height: 6em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="write">write row</button>
    <button type="button" data-action="erase">delete row</button>
    <button type="button" data-action="flush">flush</button>
    <button type="button" data-action="compact">compact</button>
    <label><input type="checkbox"> replica C down</label>
    <button type="button" data-action="repair">repair</button>
    <button type="button" data-action="wait">+10 days</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <p class="clock"></p><div class="grid"></div><p class="read"></p>`;

class TombstoneLifecycle extends HTMLElement {
  declare parts: [
    readout: HTMLElement,
    clock: HTMLElement,
    grid: HTMLElement,
    read: HTMLElement,
    down: HTMLInputElement,
  ];
  declare buttons: HTMLButtonElement[];
  declare nodes: Replica[];
  /** The replicas that take writes. */
  declare up: Replica[];
  /** Timestamp of the newest write. */
  declare clock: number;
  declare writes: number;
  declare day: number;
  declare down: boolean;
  /** Whether the last operation on each key was a delete. */
  declare deleted: Record<string, boolean>;
  declare message: string;
  /** Keys a read on replica A returns. */
  declare rows: string[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const find = (name: string) => root.querySelector<HTMLElement>(name)!;
    this.parts = [".readout", ".clock", ".grid", ".read", "input"].map(
      find,
    ) as TombstoneLifecycle["parts"];
    this.buttons = [...root.querySelectorAll("button")];
    this.reset();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const blocked = button.getAttribute("aria-disabled") === "true";
      if (blocked)
        this.message = WHY[button.dataset.action as keyof typeof WHY];
      else this[button.dataset.action as Action]();
      this.render();
    });
    root.addEventListener("change", event => {
      this.down = (event.target as HTMLInputElement).checked;
      this.up = this.nodes.slice(0, this.down ? 2 : 3);
      this.message = this.down
        ? "Replica C is down. Writes and deletes still succeed on A and B; C will miss every one of them."
        : "Replica C is back, long after the hint window closed, so nothing is replayed to it. It holds what it held when it went down, and only repair can bring it up to date.";
      this.render();
    });
  }

  reset() {
    const seed = { a: { t: 1, day: 0 }, b: { t: 2, day: 0 } };
    this.nodes = this.up = NAMES.map((): Replica => ({
      mem: {},
      sst: [{ ...seed }],
    }));
    this.clock = 2;
    this.writes = this.day = 0;
    this.down = this.parts[4].checked = false;
    this.deleted = {};
    this.message = INTRO;
    this.render();
  }

  put(key: string, del: boolean) {
    const entry = { t: ++this.clock, day: this.day, del };
    for (const node of this.up) node.mem = { ...node.mem, [key]: entry };
    this.deleted[key] = del;
    const where = `the memtable of ${this.down ? "A and B" : "A, B, and C"}`;
    const missed = this.down ? " Replica C is down and missed it." : "";
    this.message = del
      ? `Deleted row ${key}, and nothing was removed: a tombstone (DEL) went into ${where}, and the old value is still on disk beneath it.${missed}`
      : `Wrote row ${key} as v${entry.t} into ${where}. No file was read or changed: any older ${key} on disk stays there, and a read has to pick the newest.${missed}`;
  }

  write() {
    this.put(KEYS[this.writes++ % KEYS.length], false);
  }

  erase() {
    this.put(this.rows[0], true);
  }

  flush() {
    for (const node of this.up) {
      if (size(node.mem)) node.sst.push(node.mem);
      node.mem = {};
    }
    this.message = `Flushed: each memtable became a new immutable SSTable. Nothing was merged, so a read on replica A now consults ${plural(this.nodes[0].sst.length, "SSTable")}.`;
  }

  purgeable(node: Replica) {
    const merged = newest(node.sst);
    const old = (key: string) =>
      merged[key]?.del && this.day - merged[key].day >= GRACE;
    return KEYS.filter(key => old(key) && !node.mem[key]);
  }

  compact() {
    let [dropped, purged] = [0, 0];
    for (const node of this.up) {
      const gone = this.purgeable(node);
      const merged = newest(node.sst);
      for (const key of gone) delete merged[key];
      const before = node.sst.reduce((sum, store) => sum + size(store), 0);
      dropped += before - size(merged) - gone.length;
      purged += gone.length;
      node.sst = size(merged) ? [merged] : [];
    }
    const tail = purged
      ? ` and purged ${plural(purged, "expired tombstone")}. Those replicas no longer know the row was ever deleted.`
      : `. A tombstone inside the ${GRACE}-day grace period is kept, so a replica that missed the delete can still be told.`;
    this.message = `Compaction merged each replica's SSTables into one, keeping the newest entry per row: it dropped ${plural(dropped, "older version")}${tail}`;
  }

  repair() {
    const cluster = newest(this.nodes.flatMap(node => [node.mem, ...node.sst]));
    const back = new Set<string>();
    let copied = 0;
    for (const node of this.nodes) {
      const mine = view(node);
      const patch: Store = {};
      for (const key of KEYS) {
        if (!cluster[key] || mine[key]?.t === cluster[key].t) continue;
        patch[key] = cluster[key];
        copied++;
        if (!cluster[key].del && this.deleted[key]) back.add(key);
      }
      if (size(patch)) node.sst.push(patch);
    }
    const rows = [...back].join(" and ");
    this.message = back.size
      ? `Repair found row ${rows} on a replica that never saw the delete, and no tombstone was left to overrule it, so it copied ${rows} to the others. The delete is undone on every replica.`
      : copied
        ? `Repair compared the replicas and filled ${plural(copied, "gap")} with the newest entry, tombstones included. Every replica now agrees.`
        : "Repair compared the three replicas and found nothing to copy: they already agree.";
  }

  wait() {
    this.day += GRACE;
    this.message = `${GRACE} days pass with no repair. A tombstone written on day ${this.day - GRACE} or earlier is past its grace period (DEL exp): the next compaction may drop it, whether or not every replica has it.`;
  }

  line(key: string, entry: Entry | undefined, reading: boolean) {
    if (!entry || (reading && entry.del))
      return `<span class="e none">${reading ? `${key} —` : "·"}</span>`;
    const old = entry.del && this.day - entry.day >= GRACE;
    const ghost = reading && this.deleted[key];
    const text = entry.del ? `DEL${old ? " exp" : ""}` : `v${entry.t}`;
    const kind = `${entry.del ? "del" : "val"}${ghost ? " ghost" : ""}`;
    return `<span class="e ${kind}"><i></i>${key} ${text}${ghost ? " !" : ""}</span>`;
  }

  render() {
    const [readout, clock, grid, read] = this.parts;
    const off = (i: number) => (this.down && i === 2 ? " off" : "");
    const title = (i: number) => (off(i) ? "C is down" : `replica ${NAMES[i]}`);
    const head = NAMES.map(
      (_, i) => `<span class="head${off(i)}">${title(i)}</span>`,
    );
    const body = ROWS.flatMap((label, row) => {
      const cells = this.nodes.map((node, i) => {
        const slot = row === 0 ? node.mem : node.sst[row - 1];
        const store = row === 4 ? view(node) : (slot ?? {});
        const kind = row === 4 ? " reads" : slot ? "" : " free";
        const lines = KEYS.map(key => this.line(key, store[key], row === 4));
        return `<div class="store${kind}${off(i)}">${lines.join("")}</div>`;
      });
      return [`<span class="label">${label}</span>`, ...cells];
    });
    grid.innerHTML = `<span class="corner"></span>${[...head, ...body].join("")}`;
    const first = this.nodes[0];
    const seen = view(first);
    const rows = (this.rows = KEYS.filter(key => seen[key] && !seen[key].del));
    const back = rows.filter(key => this.deleted[key]);
    const stones = [first.mem, ...first.sst].flatMap(store =>
      KEYS.filter(key => store[key]?.del),
    );
    const found = rows.length ? `row ${rows.join(" and row ")}` : "nothing";
    read.textContent = `A read on replica A merges the memtable and ${plural(first.sst.length, "SSTable")}, steps over ${plural(stones.length, "tombstone")}, and returns ${found}${back.length ? `; ${back.join(" and ")} had been deleted` : ""}.`;
    clock.textContent = `Day ${this.day}. Grace period for tombstones (gc_grace_seconds): ${GRACE} days.`;
    readout.textContent = this.message;
    const dirty = this.up.filter(node => size(node.mem));
    const can: Record<string, boolean> = {
      erase: rows.length > 0,
      flush: dirty.length > 0 && dirty.every(node => node.sst.length < SLOTS),
      compact: this.up.some(n => n.sst.length > 1 || this.purgeable(n).length),
      repair: !this.down && this.nodes.every(node => node.sst.length < SLOTS),
    };
    for (const button of this.buttons) {
      const allowed = can[button.dataset.action!] ?? true;
      button.setAttribute("aria-disabled", String(!allowed));
    }
  }
}

customElements.define("gr-tombstone-lifecycle", TombstoneLifecycle);
