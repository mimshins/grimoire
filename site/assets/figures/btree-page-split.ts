/**
 * <gr-btree-page-split> — a small B+ tree that grows one key at a time. Each
 * insert descends from the root to a leaf; a full page splits and pushes a
 * separator into its parent, and a split of the root adds a level. Position is
 * the primary encoding (levels are rows, leaves sit on one line); line weight
 * and the "new" tags mark what the last insert touched, and the readout states
 * the pages read and written in text.
 *
 * Attribute: `keys` (how many keys are already inserted, 0–12).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and the drawing reserves room for the deepest tree, so
 * the figure never shifts.
 */
const KEYS = [40, 10, 70, 20, 55, 85, 30, 25, 60, 90, 95, 15];
const CAPACITY = 3;
const CELL = 18;
const PAGE = CELL * CAPACITY;
const SLOT = PAGE + 8;
const WIDTH = SLOT * 5;
const ROW = 50;
const LEAF_Y = 116;

type Page = {
  keys: number[];
  kids: Page[] | null;
  /** Center of the page in the drawing, set at render time. */
  x: number;
  /** Top of the page in the drawing, set at render time. */
  y: number;
};
/** What one insert did to the tree. */
type Insertion = {
  key: number;
  path: Page[];
  fresh: Page[];
  splits: number;
  separator: number | null;
  grew: boolean;
};

function insert(
  node: Page,
  key: number,
  event: Insertion,
): { key: number; right: Page } | null {
  event.path.push(node);
  let at = node.keys.findIndex(other => key < other);
  if (at < 0) at = node.keys.length;
  if (node.kids) {
    const up = insert(node.kids[at], key, event);
    if (!up) return null;
    node.keys.splice(at, 0, up.key);
    node.kids.splice(at + 1, 0, up.right);
  } else {
    node.keys.splice(at, 0, key);
  }
  if (node.keys.length <= CAPACITY) return null;
  const half = node.keys.length >> 1;
  const right = node.kids
    ? ({
        keys: node.keys.splice(half + 1),
        kids: node.kids.splice(half + 1),
      } as Page)
    : ({ keys: node.keys.splice(half), kids: null } as Page);
  const separator = node.kids ? node.keys.pop()! : right.keys[0];
  event.fresh.push(right);
  event.splits++;
  event.separator ??= separator;
  return { key: separator, right };
}

function grow(count: number) {
  let root: Page = { keys: [], kids: null, x: 0, y: 0 };
  let last: Insertion | null = null;
  for (const key of KEYS.slice(0, count)) {
    last = {
      key,
      path: [],
      fresh: [],
      splits: 0,
      separator: null,
      grew: false,
    };
    const up = insert(root, key, last);
    if (!up) continue;
    root = { keys: [up.key], kids: [root, up.right] } as Page;
    last.fresh.push(root);
    last.grew = true;
  }
  return { root, last };
}

function levelsOf(node: Page, depth = 0, rows: Page[][] = []) {
  (rows[depth] ??= []).push(node);
  node.kids?.forEach(kid => levelsOf(kid, depth + 1, rows));
  return rows;
}

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

function describe(last: Insertion | null, depth: number) {
  if (!last) {
    return "An empty index is one empty page: it is the root and the only leaf.";
  }
  const start = `Inserted ${last.key}: read ${plural(last.path.length, "page")}, root to leaf.`;
  if (last.splits === 0) return `${start} The leaf had room: 1 page written.`;
  const grew = last.grew
    ? ` The tree is now ${depth} levels deep, and every leaf is still equally far from the root.`
    : "";
  const end = `${grew} ${1 + 2 * last.splits} pages written.`;
  if (last.splits === 1) {
    return `${start} The leaf was full, so it split in two and the separator ${last.separator} went up into ${last.grew ? "a new root" : "its parent"}.${end}`;
  }
  return `${start} The leaf was full and split; its parent was full too and split${last.grew ? ", putting a new root on top" : ""}.${end}`;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .next { min-width: 11.5em; text-align: left; }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; margin-inline: auto; overflow: visible; shape-rendering: crispEdges; }
  .cell { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; }
  .cell--in { stroke: var(--accent); stroke-width: 2.5; }
  .page { fill: none; stroke: var(--text-2); stroke-width: 1; }
  .page--read { stroke: var(--accent); stroke-width: 2.5; }
  .page--new { stroke-dasharray: 5 3; stroke-width: 2; }
  .key { fill: var(--text); font: 600 10px var(--font-mono); text-anchor: middle; dominant-baseline: central; }
  .edge, .link { shape-rendering: geometricPrecision; }
  .edge { stroke: var(--muted); stroke-width: 1; }
  .edge--read { stroke: var(--accent); stroke-width: 2; }
  .link { stroke: var(--text-2); stroke-width: 2; }
  .tag { fill: var(--text-2); font: 500 8px var(--font-mono); dominant-baseline: central; }
  .tag--under { text-anchor: middle; }
  .notes { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 1.5rem; margin-top: 1rem; }
  .readout { margin: 0; min-height: 9em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; align-content: start; width: 31ch; font-variant-numeric: tabular-nums; }
  @container (max-width: 36rem) { .notes { grid-template-columns: minmax(0, 1fr); gap: 0.75rem; } .readout { min-height: 12em; } ul { order: -1; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" class="next" data-action="insert"></button>
    <button type="button" data-action="undo">− undo last insert</button>
  </div>
  <svg viewBox="0 0 ${WIDTH} ${LEAF_Y + CELL + 16}" role="img"></svg>
  <div class="notes">
    <p class="readout" role="status"></p>
    <ul aria-label="Size of the tree"><li></li><li></li><li></li><li></li></ul>
  </div>`;

class BtreePageSplit extends HTMLElement {
  declare parts: {
    insert: HTMLButtonElement;
    undo: HTMLButtonElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    stats: HTMLLIElement[];
  };
  /** How many keys are inserted. */
  declare count: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      insert: root.querySelector<HTMLButtonElement>('[data-action="insert"]')!,
      undo: root.querySelector<HTMLButtonElement>('[data-action="undo"]')!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      stats: [...root.querySelectorAll("li")],
    };
    const initial = Math.round(Number(this.getAttribute("keys") ?? 3));
    this.count = Math.max(0, Math.min(KEYS.length, initial || 0));
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.count += button.dataset.action === "insert" ? 1 : -1;
      this.render();
    });
  }

  render() {
    const { root, last } = grow(this.count);
    const rows = levelsOf(root);
    const leaves = rows.at(-1)!;
    leaves.forEach((leaf, i) => {
      leaf.x = WIDTH / 2 + (i - (leaves.length - 1) / 2) * SLOT;
    });
    for (let depth = rows.length - 2; depth >= 0; depth--) {
      for (const node of rows[depth]) {
        node.x = (node.kids![0].x + node.kids!.at(-1)!.x) / 2;
      }
    }
    rows.forEach((row, depth) => {
      for (const node of row) node.y = LEAF_Y - (rows.length - 1 - depth) * ROW;
    });

    const read = new Set(last?.path);
    const fresh = new Set(last?.fresh);
    const edges: string[] = [];
    const pages: string[] = [];
    for (const node of rows.flat()) {
      const left = node.x - PAGE / 2;
      node.kids?.forEach((kid, i) => {
        const on = read.has(node) && read.has(kid) ? " edge--read" : "";
        edges.push(
          `<line class="edge${on}" x1="${left + i * CELL}" y1="${node.y + CELL}" x2="${kid.x}" y2="${kid.y}"/>`,
        );
      });
      const cells = Array.from({ length: CAPACITY }, (_, i) => {
        const key = node.keys[i];
        const text =
          key === undefined
            ? ""
            : `<text class="key" x="${left + i * CELL + CELL / 2}" y="${node.y + CELL / 2}">${key}</text>`;
        return `<rect class="cell" x="${left + i * CELL}" y="${node.y}" width="${CELL}" height="${CELL}"/>${text}`;
      }).join("");
      const kind = `${read.has(node) ? " page--read" : ""}${fresh.has(node) ? " page--new" : ""}`;
      const outline = `<rect class="page${kind}" x="${left}" y="${node.y}" width="${PAGE}" height="${CELL}"/>`;
      const at = node.kids || !last ? -1 : node.keys.indexOf(last.key);
      const added =
        at < 0
          ? ""
          : `<rect class="cell cell--in" x="${left + at * CELL + 2}" y="${node.y + 2}" width="${CELL - 4}" height="${CELL - 4}"/><text class="key" x="${left + at * CELL + CELL / 2}" y="${node.y + CELL / 2}">${last!.key}</text>`;
      const isRoot = node === root;
      const name =
        `${fresh.has(node) ? "new" : ""}${isRoot ? " root" : ""}`.trim();
      const tag = !name
        ? ""
        : node.kids || isRoot
          ? `<text class="tag" x="${node.x + PAGE / 2 + 6}" y="${node.y + CELL / 2}">${name}</text>`
          : `<text class="tag tag--under" x="${node.x}" y="${node.y + CELL + 9}">${name}</text>`;
      pages.push(cells + outline + added + tag);
    }
    const links = leaves
      .slice(1)
      .map(
        (leaf, i) =>
          `<line class="link" x1="${leaves[i].x + PAGE / 2}" y1="${leaf.y + CELL / 2}" x2="${leaf.x - PAGE / 2}" y2="${leaf.y + CELL / 2}"/>`,
      )
      .join("");

    const { insert: button, undo, svg, readout, stats } = this.parts;
    const total = rows.flat().length;
    svg.setAttribute(
      "aria-label",
      `B-tree with ${plural(this.count, "key")} on ${plural(total, "page")}, ${plural(rows.length, "level")} deep.`,
    );
    svg.innerHTML = edges.join("") + links + pages.join("");
    readout.textContent = describe(last, rows.length);
    stats[0].textContent = `keys stored: ${this.count} of ${KEYS.length}`;
    stats[1].textContent = `pages: ${total} (${leaves.length} leaf, ${total - leaves.length} internal)`;
    stats[2].textContent = `levels: ${rows.length}`;
    stats[3].textContent = last
      ? `last insert: ${last.path.length} read, ${1 + 2 * last.splits} written`
      : "last insert: none yet";
    const done = this.count >= KEYS.length;
    button.textContent = done
      ? "+ no keys left"
      : `+ insert key ${KEYS[this.count]}`;
    button.setAttribute("aria-disabled", String(done));
    undo.setAttribute("aria-disabled", String(this.count <= 0));
  }
}

customElements.define("gr-btree-page-split", BtreePageSplit);
