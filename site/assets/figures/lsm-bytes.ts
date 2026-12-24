/**
 * <gr-lsm-bytes> — a toy LSM tree beside toy B-tree leaf pages. The reader
 * inserts keys and compares entries written to disk with entries stored.
 *
 * No attributes. Authoring contract: docs/figures.md.
 */

/** Entries in a full memtable, and in a full B-tree leaf page. */
const MEMTABLE = 4;
const PAGE = 8;
/** Runs that start a tiered merge, and the growth of one leveled level. */
const RATIO = 3;
export const MAX_INSERTS = 96;

export type Policy = "leveled" | "tiered";
export type Pattern = "new" | "same";

export type State = {
  inserts: number;
  memtable: number[];
  /** `levels[i]` holds the sorted runs of level i + 1, each a list of keys. */
  levels: number[][][];
  pages: number[][];
  lsmWritten: number;
  treeWritten: number;
  live: number;
  lsmStored: number;
  treeStored: number;
};

const merge = (runs: number[][]) =>
  [...new Set(runs.flat())].toSorted((a, b) => a - b);

/** A pure replay, so the same controls always draw the same picture. */
export function simulate(
  inserts: number,
  policy: Policy,
  pattern: Pattern,
): State {
  let memtable: number[] = [];
  const levels: number[][][] = [[], [], []];
  const pages: number[][] = [[]];
  const seen = new Set<number>();
  let lsmWritten = 0;
  let treeWritten = 0;

  const write = (level: number, runs: number[][]) => {
    const out = merge(runs);
    lsmWritten += out.length;
    levels[level] = policy === "leveled" ? [out] : [...levels[level], out];
  };

  for (let n = 0; n < inserts; n++) {
    // 37 is coprime with 97, so "new" never repeats within MAX_INSERTS.
    const key = pattern === "new" ? (n * 37) % 97 : (n * 5) % 12;
    seen.add(key);

    // Both designs append the change to a log first.
    lsmWritten += 1;
    treeWritten += 1;

    const at = pages.findIndex(
      (_, i) => i === pages.length - 1 || key < pages[i + 1][0],
    );
    const page = merge([pages[at], [key]]);
    if (page.length > PAGE) {
      pages.splice(at, 1, page.slice(0, PAGE / 2), page.slice(PAGE / 2));
      treeWritten += 2 * PAGE;
    } else {
      pages[at] = page;
      treeWritten += PAGE;
    }

    memtable = merge([memtable, [key]]);
    if (memtable.length < MEMTABLE) continue;

    if (policy === "leveled") {
      write(0, [memtable, ...levels[0]]);
      for (let i = 0; i < 2; i++) {
        if (levels[i][0].length <= MEMTABLE * RATIO ** (i + 1)) break;
        write(i + 1, [...levels[i], ...levels[i + 1]]);
        levels[i] = [];
      }
    } else {
      write(0, [memtable]);
      for (let i = 0; i < 2 && levels[i].length === RATIO; i++) {
        write(i + 1, levels[i]);
        levels[i] = [];
      }
    }
    memtable = [];
  }

  return {
    inserts,
    memtable,
    levels,
    pages,
    lsmWritten,
    treeWritten,
    live: seen.size,
    lsmStored: levels.flat(2).length,
    treeStored: inserts ? pages.length * PAGE : 0,
  };
}

const PAGE_CELLS = 24;

const CSS = `
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; align-items: end; gap: 0.5rem 0.75rem; margin-bottom: 0.75rem; padding-bottom: 0.75rem; border-bottom: 1px solid var(--border); }
  button { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); padding: 0.3rem 0.6rem; cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button[aria-disabled="true"] { opacity: 0.5; cursor: default; }
  label { display: grid; gap: 0.2rem; }
  .readout { margin: 0 0 0.75rem; min-height: 9em; color: var(--text); }
  @media (min-width: 40rem) { .readout { min-height: 4.5em; } }
  table { width: 100%; border-collapse: collapse; margin-bottom: 0.9rem; font-variant-numeric: tabular-nums; }
  th, td { border: 1px solid var(--border); padding: 0.2rem 0.4rem; text-align: right; color: var(--text); }
  th:first-child { text-align: left; font-weight: normal; color: var(--text-2); }
  .stage { display: grid; gap: 1rem; }
  @media (min-width: 40rem) { .stage { grid-template-columns: 1fr 1fr; } }
  h4 { margin: 0 0 0.3rem; font: inherit; font-weight: bold; color: var(--text); }
  .row { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: 0.4rem; align-items: center; height: 3.4rem; border-top: 1px solid var(--border); }
  .runs { display: flex; gap: 4px; min-width: 0; }
  .run { flex: 1 1 0; max-width: 9rem; border: 1px solid var(--border-strong); padding: 0.1rem 0.3rem; color: var(--text); white-space: nowrap; overflow: hidden; }
  .empty { color: var(--muted); }
  .pages { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 3px; }
  .page { box-sizing: border-box; height: 1.6rem; border: 1px dashed var(--border); text-align: center; line-height: 1.5rem; white-space: nowrap; overflow: hidden; }
  .page.used { border: 1px solid var(--border-strong); color: var(--text); }
  @media print { .controls { display: none; } }
`;

const row = (name: string) =>
  `<div class="row"><span>${name}</span><div class="runs"></div></div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-add="1">insert 1</button>
    <button type="button" data-add="12">insert 12</button>
    <button type="button" data-reset>reset</button>
    <label>compaction <select name="policy"><option value="leveled">leveled</option><option value="tiered">tiered</option></select></label>
    <label>keys <select name="pattern"><option value="new">all new</option><option value="same">12 keys again and again</option></select></label>
  </div>
  <p class="readout" role="status"></p>
  <table>
    <thead><tr><th scope="col">counted in entries</th><th scope="col">LSM tree</th><th scope="col">B-tree</th></tr></thead>
    <tbody></tbody>
  </table>
  <div class="stage">
    <section aria-label="LSM tree">
      <h4>LSM tree</h4>
      ${row("memtable")}${row("level 1")}${row("level 2")}${row("level 3")}
    </section>
    <section aria-label="B-tree leaf pages">
      <h4>B-tree leaf pages (keys held / 8)</h4>
      <div class="pages">${'<div class="page"></div>'.repeat(PAGE_CELLS)}</div>
    </section>
  </div>`;

class LsmBytes extends HTMLElement {
  inserts = 0;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    const styles = new CSSStyleSheet();
    styles.replaceSync(CSS);
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.inserts = button.dataset.add
        ? Math.min(MAX_INSERTS, this.inserts + Number(button.dataset.add))
        : 0;
      this.render();
    });
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const value = (name: string) =>
      root.querySelector<HTMLSelectElement>(`[name="${name}"]`)!.value;
    const policy = value("policy") as Policy;
    const pattern = value("pattern") as Pattern;
    const s = simulate(this.inserts, policy, pattern);

    for (const button of root.querySelectorAll("button")) {
      const off = button.dataset.add
        ? this.inserts === MAX_INSERTS
        : this.inserts === 0;
      button.setAttribute("aria-disabled", String(off));
    }

    const per = (a: number, b: number) => (b ? (a / b).toFixed(1) : "–");
    const line = (name: string, a: string | number, b: string | number) =>
      `<tr><th scope="row">${name}</th><td>${a}</td><td>${b}</td></tr>`;
    root.querySelector("tbody")!.innerHTML =
      line("written to disk", s.lsmWritten, s.treeWritten) +
      line(
        "written per insert",
        per(s.lsmWritten, s.inserts),
        per(s.treeWritten, s.inserts),
      ) +
      line("held in data files", s.lsmStored, s.treeStored) +
      line(
        "held per distinct key",
        per(s.lsmStored, s.live),
        per(s.treeStored, s.live),
      );

    const run = (keys: number[]) =>
      `<span class="run">${keys.length} keys<br>${keys[0]} to ${keys.at(-1)}</span>`;
    const rows = root.querySelectorAll(".runs");
    rows[0].innerHTML = s.memtable.length
      ? `<span class="run">${s.memtable.join(" ")}<br>in memory</span>`
      : `<span class="empty">empty</span>`;
    s.levels.forEach((runs, i) => {
      rows[i + 1].innerHTML = runs.length
        ? runs.map(run).join("")
        : `<span class="empty">empty</span>`;
    });

    root.querySelectorAll(".page").forEach((cell, i) => {
      const page = s.inserts ? s.pages[i] : undefined;
      cell.classList.toggle("used", Boolean(page));
      cell.textContent = page ? `${page.length}/${PAGE}` : "";
    });

    const count = (n: number, noun: string) =>
      `${n} ${noun}${n === 1 ? "" : "s"}`;
    root.querySelector(".readout")!.textContent = s.inserts
      ? `After ${count(s.inserts, "insert")} of ${count(s.live, "distinct key")}, the LSM tree wrote ${s.lsmWritten} entries and the B-tree wrote ${s.treeWritten}.${s.inserts === MAX_INSERTS ? " The figure is full. Reset to start again." : ""}`
      : "Nothing is written yet. Insert a key and watch both sides.";
  }
}

customElements.define("gr-lsm-bytes", LsmBytes);
