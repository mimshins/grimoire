/**
 * <gr-logical-shard-map> — a fixed set of logical shards placed on a changing
 * set of nodes. Adding or removing a node moves whole logical shards and never
 * changes which logical shard a key belongs to. Each cell's letter is the
 * primary encoding (the node that holds the shard); color only reinforces it,
 * and the readout states every count in text.
 *
 * Attributes: `nodes` (initial node count, 2–5).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
const LABELS = ["A", "B", "C", "D", "E"];
const LOGICAL = 16;
const SAMPLE = "tenant-42";

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

const SAMPLE_SHARD = hash(SAMPLE) % LOGICAL;
const color = (node: string) => `var(--series-${LABELS.indexOf(node) + 1})`;
const pad = (value: number) => String(value).padStart(2, "0");
const held = (owners: string[], node: string) =>
  owners.filter(owner => owner === node).length;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) 13.5rem; gap: 1.5rem; align-items: start; }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  .map { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 6px; }
  .cell { display: grid; justify-items: center; gap: 2px; padding: 5px 0 6px; border: 1px solid var(--border-strong); }
  .cell--moved { outline: 2px solid var(--text); outline-offset: -1px; }
  .cell--sample .slot { color: var(--text); text-decoration: underline; }
  .slot { color: var(--muted); font-variant-numeric: tabular-nums; }
  .owner { display: inline-flex; gap: 4px; align-items: center; color: var(--text); font-weight: 600; }
  .swatch { flex: none; width: 8px; height: 8px; background: var(--c); }
  .sample { margin: 0.9rem 0 0; min-height: 3em; color: var(--text); }
  .readout { margin: 0 0 0.9rem; min-height: 7.5em; color: var(--text); }
  .loads { display: grid; gap: 0.25rem; font-variant-numeric: tabular-nums; }
  .loads li { display: flex; gap: 0.5rem; align-items: center; white-space: nowrap; }
  .loads li.off { color: var(--muted); }
  .loads li.off .swatch { background: none; box-shadow: inset 0 0 0 1px var(--border-strong); }
  @media (max-width: 40rem) {
    .stage { grid-template-columns: minmax(0, 1fr); }
    .map { gap: 4px; }
    .readout { min-height: 6em; }
  }
  @media print { .controls { display: none; } .readout { min-height: 0; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="add">+ add node</button>
    <button type="button" data-action="remove">− remove node</button>
  </div>
  <div class="stage">
    <div>
      <ol class="map" aria-label="Logical shards and the node that holds each">
        ${Array.from(
          { length: LOGICAL },
          (_, i) =>
            `<li class="cell${i === SAMPLE_SHARD ? " cell--sample" : ""}"><span class="slot">${pad(i)}</span><span class="owner"><span class="swatch"></span><span class="letter"></span></span></li>`,
        ).join("")}
      </ol>
      <p class="sample"></p>
    </div>
    <div>
      <p class="readout" role="status"></p>
      <ul class="loads" aria-label="Logical shards per node">
        ${LABELS.map(() => `<li><span class="swatch"></span><span class="load"></span></li>`).join("")}
      </ul>
    </div>
  </div>`;

class LogicalShardMap extends HTMLElement {
  declare parts: {
    add: HTMLButtonElement;
    remove: HTMLButtonElement;
    cells: HTMLElement[];
    sample: HTMLElement;
    readout: HTMLElement;
    loads: HTMLLIElement[];
  };
  /** Labels of the nodes in the cluster. */
  declare nodes: string[];
  /** The node that owns each logical shard, by the shard's number. */
  declare owners: string[];
  /** Numbers of the shards the last change moved. */
  declare moved: Set<number>;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      add: root.querySelector<HTMLButtonElement>('[data-action="add"]')!,
      remove: root.querySelector<HTMLButtonElement>('[data-action="remove"]')!,
      cells: [...root.querySelectorAll<HTMLElement>(".cell")],
      sample: root.querySelector<HTMLElement>(".sample")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      loads: [...root.querySelectorAll<HTMLLIElement>(".loads li")],
    };

    const initial = Math.round(Number(this.getAttribute("nodes"))) || 3;
    this.nodes = LABELS.slice(0, Math.max(2, Math.min(LABELS.length, initial)));
    this.owners = Array.from(
      { length: LOGICAL },
      (_, i) => this.nodes[i % this.nodes.length],
    );
    this.moved = new Set();
    this.message =
      "Add or remove a node to see which logical shards move, and which stay.";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.change(button.dataset.action === "add" ? 1 : -1);
    });
  }

  change(delta: number) {
    const before = this.owners;
    const owners = [...before];
    const label =
      delta > 0
        ? LABELS.find(name => !this.nodes.includes(name))!
        : this.nodes.at(-1)!;
    if (delta > 0) {
      this.nodes = [...this.nodes, label];
      const share = Math.floor(LOGICAL / this.nodes.length);
      while (held(owners, label) < share) {
        const donor = this.nodes.reduce((most, node) =>
          held(owners, node) > held(owners, most) ? node : most,
        );
        owners[owners.lastIndexOf(donor)] = label;
      }
    } else {
      this.nodes = this.nodes.slice(0, -1);
      owners.forEach((owner, i) => {
        if (owner !== label) return;
        owners[i] = this.nodes.reduce((least, node) =>
          held(owners, node) < held(owners, least) ? node : least,
        );
      });
    }
    this.owners = owners;
    this.moved = new Set(
      owners.flatMap((owner, i) => (owner === before[i] ? [] : [i])),
    );
    const count = this.moved.size;
    const share = Math.round((count / LOGICAL) * 100);
    this.message =
      delta > 0
        ? `Node ${label} joined and took ${count} of ${LOGICAL} logical shards (${share}%) from the fullest nodes. The other ${LOGICAL - count} did not move.`
        : `Node ${label} left and its ${count} logical shards (${share}%) were handed to the nodes that remain. The other ${LOGICAL - count} did not move.`;
    this.render();
  }

  render() {
    const { add, remove, cells, sample, readout, loads } = this.parts;
    cells.forEach((cell, i) => {
      const owner = this.owners[i];
      cell.classList.toggle("cell--moved", this.moved.has(i));
      cell
        .querySelector<HTMLElement>(".swatch")!
        .style.setProperty("--c", color(owner));
      cell.querySelector(".letter")!.textContent = owner;
      cell.setAttribute(
        "aria-label",
        `Logical shard ${i} on node ${owner}${this.moved.has(i) ? ", moved in the last step" : ""}`,
      );
    });
    sample.textContent = `Key "${SAMPLE}": hash mod ${LOGICAL} = logical shard ${pad(SAMPLE_SHARD)}, always. Today that shard is on node ${this.owners[SAMPLE_SHARD]}.`;
    readout.textContent = this.message;
    loads.forEach((item, i) => {
      const node = LABELS[i];
      const active = this.nodes.includes(node);
      item.className = active ? "" : "off";
      item
        .querySelector<HTMLElement>(".swatch")!
        .style.setProperty("--c", color(node));
      item.querySelector(".load")!.textContent = active
        ? `Node ${node}: ${held(this.owners, node)} shards`
        : `Node ${node}: not in the cluster`;
    });
    add.setAttribute(
      "aria-disabled",
      String(this.nodes.length >= LABELS.length),
    );
    remove.setAttribute("aria-disabled", String(this.nodes.length <= 2));
  }
}

customElements.define("gr-logical-shard-map", LogicalShardMap);
