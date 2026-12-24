/**
 * <gr-shard-key-load> — one skewed dataset, four ways to shard it. Twelve
 * tenants of very different sizes own 72,000 orders; the reader switches the
 * shard key and scheme and sees how full each of four shards gets, and how
 * many shards hold the orders of one tenant. Bar length is the primary
 * encoding; the queried tenant's orders are the taller segment at the start of
 * each bar; every number is also stated in text.
 *
 * Attributes: `scheme` (initial scheme: range, hash, directory, or order).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
type SchemeId = "range" | "hash" | "directory" | "order";
type Tenant = { id: string; size: number };
type Scheme = {
  label: string;
  name: string;
  /** Orders on each shard, one row per tenant. */
  rows: number[][];
  why: string;
};

const SHARDS = 4;
const SIZES = [
  24000, 12000, 8000, 6000, 5000, 4000, 3000, 3000, 2000, 2000, 2000, 1000,
];
const TENANTS = SIZES.map((size, i) => ({
  id: `t${String(i + 1).padStart(2, "0")}`,
  size,
}));
const TOTAL = SIZES.reduce((sum, size) => sum + size, 0);
const EVEN = TOTAL / SHARDS;
const SCALE = 48000;
const QUERIES = [0, 4, 11];

function mix(value: number) {
  let h = value | 0;
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

function hashText(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return mix(h);
}

const whole = (place: (tenant: Tenant, i: number) => number) =>
  TENANTS.map((tenant, i) => {
    const row = new Array<number>(SHARDS).fill(0);
    row[place(tenant, i)] = tenant.size;
    return row;
  });

function bySize() {
  const load = new Array<number>(SHARDS).fill(0);
  return TENANTS.map(tenant => {
    const shard = load.indexOf(Math.min(...load));
    load[shard] += tenant.size;
    return shard;
  });
}

function byOrder() {
  let order = 0;
  return TENANTS.map(tenant => {
    const row = new Array<number>(SHARDS).fill(0);
    for (let i = 0; i < tenant.size; i++) row[mix(order++) % SHARDS]++;
    return row;
  });
}

const directory = bySize();
const SCHEMES: Record<SchemeId, Scheme> = {
  range: {
    label: "tenant id · range",
    name: "Ranges of the tenant id",
    rows: whole((_, i) => Math.floor((i * SHARDS) / TENANTS.length)),
    why: "Each shard takes three neighboring ids. The oldest tenants are the biggest, so the first range holds most of the data, and every new tenant lands in the last one.",
  },
  hash: {
    label: "tenant id · hash",
    name: "A hash of the tenant id",
    rows: whole(tenant => hashText(tenant.id) % SHARDS),
    why: "Hashing scatters tenants without looking at their size: here the two biggest land on the same shard. Each tenant still lives on one shard, so a big tenant is a hot shard.",
  },
  directory: {
    label: "tenant id · directory",
    name: "A lookup table of tenants",
    rows: whole((_, i) => directory[i]),
    why: "The table places tenants by size, so t01 gets a shard to itself. That shard is still over an even share: no placement can split one tenant.",
  },
  order: {
    label: "order id · hash",
    name: "A hash of the order id",
    rows: byOrder(),
    why: "Every order is placed on its own, so tenant size stops mattering and the shards come out even. The price is that each tenant is now spread over all of them.",
  },
};

const number = (value: number) => value.toLocaleString("en-US");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr); gap: 0.75rem; }
  .cap { color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
  .options { display: flex; flex-wrap: wrap; gap: 0.35rem 1rem; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; color: var(--text); cursor: pointer; white-space: nowrap; }
  input { margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .rows { display: grid; gap: 0.6rem; }
  .row { display: grid; grid-template-columns: 4rem minmax(0, 1fr) 7.5rem; gap: 0.75rem; align-items: center; }
  .name { color: var(--text); }
  .track { position: relative; height: 14px; }
  .cells { position: absolute; inset: 0; background: var(--chart-cell); mask: repeating-linear-gradient(90deg, #000 0 6px, transparent 6px 8px); }
  .bar, .mine { position: absolute; left: 0; width: var(--p); }
  .bar { inset-block: 0; background: var(--series-1); }
  .mine { inset-block: -4px; min-width: 3px; background: var(--series-2); }
  .mine[hidden] { display: none; }
  .even { position: absolute; inset-block: -6px; left: var(--p); width: 1px; background: var(--text); }
  .value { display: grid; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .total { color: var(--text); }
  .part { color: var(--muted); }
  .legend { display: flex; flex-wrap: wrap; gap: 0.25rem 1.25rem; margin: 1rem 0 0; color: var(--muted); }
  .legend span { display: inline-flex; gap: 0.4rem; align-items: center; }
  .legend i { flex: none; width: 10px; height: 8px; background: var(--c); }
  .legend .tall { height: 14px; width: 6px; }
  .legend .rule { width: 1px; height: 14px; }
  .readout { margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--border); color: var(--text); }
  .stat { display: flex; flex-wrap: wrap; gap: 0 0.75rem; margin: 0 0 0.25rem; font-variant-numeric: tabular-nums; }
  .stat b { flex: none; width: 9.5rem; font-weight: 400; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
  .why { margin: 0.6rem 0 0; min-height: 6em; }
  @media (max-width: 34rem) {
    .row { grid-template-columns: 3.4rem minmax(0, 1fr) 6.4rem; gap: 0.5rem; }
    .why { min-height: 10.5em; }
  }
  @media print { .controls { display: none; } .why { min-height: 0; } }
`);

const radios = (
  name: string,
  options: [value: string | number, label: string][],
) =>
  `<span class="options">${options
    .map(
      ([value, label]) =>
        `<label><input type="radio" name="${name}" value="${value}"> ${label}</label>`,
    )
    .join("")}</span>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <div class="group" role="radiogroup" aria-label="Shard key and scheme">
      <span class="cap">Shard by</span>
      ${radios(
        "scheme",
        Object.entries(SCHEMES).map(([key, scheme]) => [key, scheme.label]),
      )}
    </div>
    <div class="group" role="radiogroup" aria-label="Tenant whose orders are listed">
      <span class="cap">Query</span>
      ${radios("tenant", [
        [0, "t01 · largest"],
        [4, "t05 · mid-size"],
        [11, "t12 · smallest"],
      ])}
    </div>
  </div>
  <div class="rows" role="img">
    ${Array.from(
      { length: SHARDS },
      (_, i) => `
    <div class="row">
      <span class="name">shard ${i}</span>
      <span class="track"><span class="cells"></span><span class="bar"></span><span class="mine"></span><span class="even" style="--p: ${(EVEN / SCALE) * 100}%"></span></span>
      <span class="value"><span class="total"></span><span class="part"></span></span>
    </div>`,
    ).join("")}
  </div>
  <p class="legend" aria-hidden="true">
    <span><i class="tall" style="--c: var(--series-2)"></i>the queried tenant's orders</span>
    <span><i style="--c: var(--series-1)"></i>other tenants' orders</span>
    <span><i class="rule" style="--c: var(--text)"></i>an even share, ${number(EVEN)}</span>
  </p>
  <div class="readout" role="status">
    <p class="stat"><b>Busiest shard</b><span data-stat="load"></span></p>
    <p class="stat"><b>Query touches</b><span data-stat="fanout"></span></p>
    <p class="why"></p>
  </div>`;

class ShardKeyLoad extends HTMLElement {
  declare parts: {
    rows: HTMLElement;
    bars: HTMLElement[];
    mine: HTMLElement[];
    totals: HTMLElement[];
    shares: HTMLElement[];
    load: HTMLElement;
    fanout: HTMLElement;
    why: HTMLElement;
  };
  declare scheme: SchemeId;
  /** Index of the queried tenant. */
  declare tenant: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      rows: root.querySelector<HTMLElement>(".rows")!,
      bars: [...root.querySelectorAll<HTMLElement>(".bar")],
      mine: [...root.querySelectorAll<HTMLElement>(".mine")],
      totals: [...root.querySelectorAll<HTMLElement>(".total")],
      shares: [...root.querySelectorAll<HTMLElement>(".part")],
      load: root.querySelector<HTMLElement>('[data-stat="load"]')!,
      fanout: root.querySelector<HTMLElement>('[data-stat="fanout"]')!,
      why: root.querySelector<HTMLElement>(".why")!,
    };

    const initial = this.getAttribute("scheme");
    this.scheme = Object.hasOwn(SCHEMES, initial!)
      ? (initial as SchemeId)
      : "range";
    this.tenant = QUERIES[0];
    root.querySelector<HTMLInputElement>(
      `[name="scheme"][value="${this.scheme}"]`,
    )!.checked = true;
    root.querySelector<HTMLInputElement>(
      `[name="tenant"][value="${this.tenant}"]`,
    )!.checked = true;
    this.render();

    root.addEventListener("change", event => {
      const { name, value } = event.target as HTMLInputElement;
      if (name === "scheme") this.scheme = value as SchemeId;
      else this.tenant = Number(value);
      this.render();
    });
  }

  render() {
    const scheme = SCHEMES[this.scheme];
    const tenant = TENANTS[this.tenant];
    const mine = scheme.rows[this.tenant];
    const load = Array.from({ length: SHARDS }, (_, shard) =>
      scheme.rows.reduce((sum, row) => sum + row[shard], 0),
    );
    const busiest = Math.max(...load);
    const touched = mine.filter(count => count > 0).length;
    const { rows, bars, totals, shares, why } = this.parts;

    load.forEach((count, shard) => {
      bars[shard].style.setProperty("--p", `${(count / SCALE) * 100}%`);
      this.parts.mine[shard].style.setProperty(
        "--p",
        `${(mine[shard] / SCALE) * 100}%`,
      );
      this.parts.mine[shard].hidden = mine[shard] === 0;
      totals[shard].textContent = `${number(count)} orders`;
      shares[shard].textContent = `${tenant.id}: ${number(mine[shard])}`;
    });
    const ratio = `${(busiest / EVEN).toFixed(2)}× an even share`;
    const fanout = `${touched} of ${SHARDS} shards for ${tenant.id}'s orders`;
    this.parts.load.textContent = `${number(busiest)} orders, ${ratio}`;
    this.parts.fanout.textContent = fanout;
    why.textContent = `${scheme.name}. ${scheme.why}`;
    rows.setAttribute(
      "aria-label",
      `${scheme.name}: ${load.map((count, shard) => `shard ${shard} holds ${number(count)} orders`).join(", ")}. The busiest is ${ratio}. A query touches ${fanout}.`,
    );
  }
}

customElements.define("gr-shard-key-load", ShardKeyLoad);
