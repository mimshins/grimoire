/**
 * <gr-replica-load> — a leader and up to four read replicas behind a router,
 * with a cache in front. The reader sets reads and writes per second, the
 * replica count, the cache hit rate, and the replica lag, and sees each node's
 * load against a fixed capacity, which node saturates first, and the share of
 * reads that may be stale.
 *
 * The model is the one in scripts/experiments/read-scaling.ts: a write costs
 * `write-cost` read-equivalents on the leader and again on every replica; with
 * replicas, `fresh` percent of database reads stay on the leader; writes land
 * uniformly on `items` items, so a replica read is stale with probability
 * 1 - exp(-writes * lag / items).
 *
 * Bar length is the primary encoding, the tick is capacity, and every number
 * is in the row text and the readout; color only reinforces "over capacity".
 * Attributes: `reads`, `writes`, `replicas`, `hit` (percent), `lag` (seconds,
 * one of the steps below), `capacity`, `write-cost`, `fresh`, `items`.
 * Authoring contract: docs/figures.md. Rows and readout have reserved sizes.
 */
const LAGS = [0, 0.1, 0.5, 1, 5, 10, 30, 60, 300];
const NODES = ["leader", "replica 1", "replica 2", "replica 3", "replica 4"];
const SCALE = 2;
const number = (value: number) => Math.round(value).toLocaleString("en-US");
const seconds = (value: number) =>
  value >= 60 ? `${value / 60} min` : `${value} s`;

type Key = "reads" | "writes" | "replicas" | "hit" | "lag";
type Control = {
  key: Key;
  label: string;
  max: number;
  step: number;
  show: (value: number) => string;
};
/** What the controls are set to, with `hit` from 0 to 1 and `lag` in seconds. */
type Settings = {
  reads: number;
  writes: number;
  replicas: number;
  hit: number;
  lag: number;
};
type Row = {
  el: HTMLElement;
  value: HTMLElement;
  apply: HTMLElement;
  read: HTMLElement;
};

const CONTROLS: Control[] = [
  { key: "reads", label: "reads/s", max: 100000, step: 1000, show: number },
  { key: "writes", label: "writes/s", max: 6000, step: 100, show: number },
  { key: "replicas", label: "replicas", max: 4, step: 1, show: String },
  { key: "hit", label: "cache hit", max: 99, step: 1, show: v => `${v}%` },
  {
    key: "lag",
    label: "replica lag",
    max: LAGS.length - 1,
    step: 1,
    show: v => seconds(LAGS[v]),
  },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr)); gap: 0.5rem 1.25rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  .controls label { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr) 4.5rem; gap: 0.5rem; align-items: center; }
  input { width: 100%; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { font-weight: 600; font-variant-numeric: tabular-nums; text-align: right; }
  .readout { margin: 0 0 1rem; min-height: 7.5em; color: var(--text); }
  .row { margin-bottom: 0.7rem; }
  .head { display: flex; justify-content: space-between; gap: 1rem; margin-bottom: 0.25rem; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .name { color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.6875rem; }
  .value { color: var(--text); font-weight: 600; }
  .track { position: relative; display: flex; height: 1.1rem; background: var(--chart-cell); }
  .apply { background: var(--series-2); }
  .read { background: var(--series-1); }
  .over .track { outline: 2px solid var(--critical); outline-offset: -2px; }
  .off .value { color: var(--muted); font-weight: 400; }
  .off .track { background: none; outline: 1px dashed var(--border-strong); outline-offset: -1px; }
  .limit { position: absolute; left: ${100 / SCALE}%; top: -0.25rem; bottom: -0.25rem; width: 2px; margin-left: -1px; background: var(--text); }
  .legend { display: flex; flex-wrap: wrap; gap: 0.25rem 1.25rem; margin-top: 0.9rem; color: var(--text-2); }
  .legend span { display: inline-flex; gap: 0.4rem; align-items: center; }
  .swatch { width: 8px; height: 8px; background: var(--c); }
  .tick { width: 2px; height: 10px; background: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 13.5em; } .controls label { grid-template-columns: 6.5rem minmax(0, 1fr) 4rem; } }
  @media print { .controls { display: none; } }
`);

const control = ({ key, label, max, step }: Control) =>
  `<label><span>${label}</span><input type="range" data-key="${key}" min="0" max="${max}" step="${step}"><output></output></label>`;
const row = (name: string, i: number) =>
  `<div class="row" data-row="${i}"><div class="head"><span class="name">${name}</span><span class="value"></span></div><div class="track"><div class="apply"></div><div class="read"></div><div class="limit"></div></div></div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">${CONTROLS.map(control).join("")}</div>
  <p class="readout" role="status"></p>
  <div aria-label="Load per node">${NODES.map(row).join("")}</div>
  <div class="legend" aria-hidden="true">
    <span><span class="swatch" style="--c: var(--series-2)"></span>applying writes</span>
    <span><span class="swatch" style="--c: var(--series-1)"></span>serving reads</span>
    <span><span class="tick"></span>capacity</span>
  </div>`;

class ReplicaLoad extends HTMLElement {
  /** Read-equivalents per second one node can serve. */
  declare capacity: number;
  /** Cost of one write, in read-equivalents. */
  declare writeCost: number;
  /** Share of database reads that stay on the leader, from 0 to 1. */
  declare fresh: number;
  declare items: number;
  declare inputs: Record<Key, HTMLInputElement>;
  declare rows: Row[];
  declare readout: HTMLElement;
  /** The readout sentence about the last control moved. */
  declare changed: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const read = (name: string, fallback: number) => {
      const value = Number(this.getAttribute(name));
      return this.hasAttribute(name) && Number.isFinite(value) && value >= 0
        ? value
        : fallback;
    };
    this.capacity = read("capacity", 10000) || 10000;
    this.writeCost = read("write-cost", 2);
    this.fresh = Math.min(1, read("fresh", 10) / 100);
    this.items = read("items", 1000000) || 1000000;
    const lagIndex = LAGS.indexOf(read("lag", 1));
    const initial = {
      reads: read("reads", 60000),
      writes: read("writes", 1500),
      replicas: read("replicas", 2),
      hit: read("hit", 85),
      lag: lagIndex < 0 ? 3 : lagIndex,
    };
    this.inputs = {} as Record<Key, HTMLInputElement>;
    for (const input of root.querySelectorAll("input")) {
      const spec = CONTROLS.find(c => c.key === input.dataset.key)!;
      input.value = String(Math.min(spec.max, initial[spec.key]));
      this.inputs[spec.key] = input;
    }
    this.rows = [...root.querySelectorAll<HTMLElement>(".row")].map(el => ({
      el,
      value: el.querySelector<HTMLElement>(".value")!,
      apply: el.querySelector<HTMLElement>(".apply")!,
      read: el.querySelector<HTMLElement>(".read")!,
    }));
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.changed = "Move a control to change the load.";
    root.addEventListener("input", event => {
      const spec = CONTROLS.find(
        c => c.key === (event.target as HTMLInputElement).dataset.key,
      );
      if (!spec) return;
      this.changed = `${spec.label[0].toUpperCase()}${spec.label.slice(1)} set to ${spec.show(Number((event.target as HTMLInputElement).value))}.`;
      this.render();
    });
    this.render();
  }

  state() {
    const value = (key: Key) => Number(this.inputs[key].value);
    return {
      reads: value("reads"),
      writes: value("writes"),
      replicas: value("replicas"),
      hit: value("hit") / 100,
      lag: LAGS[value("lag")],
    };
  }

  model({ reads, writes, replicas, hit, lag }: Settings) {
    const misses = reads * (1 - hit);
    const apply = writes * this.writeCost;
    const toLeader = replicas === 0 ? misses : misses * this.fresh;
    const perReplica = replicas === 0 ? 0 : (misses - toLeader) / replicas;
    const changed = 1 - Math.exp((-writes * lag) / this.items);
    const stale = (misses - toLeader) * changed;
    return { misses, apply, toLeader, perReplica, stale };
  }

  render() {
    const s = this.state();
    const m = this.model(s);
    const cap = this.capacity;
    const loads = NODES.map((_, i) =>
      i === 0
        ? { apply: m.apply, read: m.toLeader }
        : i <= s.replicas
          ? { apply: m.apply, read: m.perReplica }
          : null,
    );

    for (const spec of CONTROLS) {
      const input = this.inputs[spec.key];
      const text = spec.show(Number(input.value));
      input.nextElementSibling!.textContent = text;
      input.setAttribute("aria-valuetext", `${text} ${spec.label}`);
    }

    let busiest = 0;
    loads.forEach((load, i) => {
      const r = this.rows[i];
      const total = load ? load.apply + load.read : 0;
      const over = total > cap;
      r.el.classList.toggle("off", !load);
      r.el.classList.toggle("over", over);
      if (load && total > loads[busiest]!.apply + loads[busiest]!.read)
        busiest = i;
      const width = (v: number) =>
        `${(Math.min(v, cap * SCALE) / (cap * SCALE)) * 100}%`;
      const applied = load ? Math.min(load.apply, cap * SCALE) : 0;
      r.apply.style.width = width(applied);
      r.read.style.width = width(
        load ? Math.min(load.read, cap * SCALE - applied) : 0,
      );
      r.value.textContent = load
        ? `${number(total)}/s · ${Math.round((total / cap) * 100)}%${over ? " · over" : ""}`
        : "not in rotation";
    });

    const top = loads[busiest]!;
    const topShare = Math.round(((top.apply + top.read) / cap) * 100);
    const verdict =
      topShare > 100
        ? `${NODES[busiest]} saturates first, at ${topShare}% of capacity.`
        : `The busiest node is ${NODES[busiest]}, at ${topShare}% of capacity.`;
    const ceiling =
      m.apply >= cap
        ? `Applying ${number(s.writes)} writes/s alone fills every node, so no number of replicas helps.`
        : `Writes take ${Math.round((m.apply / cap) * 100)}% of every node before it serves a read.`;
    const staleText =
      s.replicas === 0
        ? "Every read goes to the leader, so none is stale."
        : `At ${seconds(s.lag)} of lag, ${number(m.stale)} reads/s (${((m.stale / Math.max(1, s.reads)) * 100).toFixed(2)}% of all reads) may be stale.`;
    this.readout.textContent = `${this.changed} The cache answers ${number(s.reads - m.misses)} reads/s and ${number(m.misses)} reach the database. ${verdict} ${ceiling} ${staleText}`;
  }
}

customElements.define("gr-replica-load", ReplicaLoad);
