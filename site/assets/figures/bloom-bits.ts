/**
 * <gr-bloom-bits> — a 32-bit Bloom filter. Add items from a fixed list, change
 * the number of hash functions, and query any item: the figure marks the bits
 * the query reads, gives the filter's verdict, and, because it knows which
 * items were added, names a false positive as one. It also measures the
 * false-positive rate on 400 never-added probes against the formula.
 *
 * Attributes: `k` (initial hash count, 1–5).
 * Authoring contract for interactive figures: docs/figures.md. Bits are shown
 * by shape (filled or hollow) and every count is stated in text.
 */
const M = 32;
const ITEMS =
  "ant bee cat dog elk fox gnu hen ibis jay koi lark mole newt owl pig".split(
    " ",
  );
const NEVER = "quail rat seal toad urchin vole wasp yak".split(" ");
const PROBES = Array.from({ length: 400 }, (_, i) => `probe-${i}`);
const CELL = 20;
const COLS = 16;
const PAD = 10;

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}
const mix = (h: number) => {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};
const positions = (item: string, k: number) =>
  Array.from({ length: k }, (_, i) =>
    Math.floor((mix(hash(item) ^ Math.imul(i + 1, 0x9e3779b9)) / 2 ** 32) * M),
  );
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const list = (bits: number[]) => [...bits].toSorted((a, b) => a - b).join(", ");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; shape-rendering: crispEdges; }
  .cell { fill: var(--well); stroke: var(--border-strong); stroke-width: 1; }
  .cell--on { fill: var(--accent); stroke: var(--accent); }
  .cell--read { stroke: var(--text); stroke-width: 3; }
  .added { fill: var(--series-2); }
  .probe { fill: var(--text); }
  .probe--zero { fill: none; stroke: var(--critical); stroke-width: 2; }
  .tag { fill: var(--muted); font: 500 11px var(--font-mono); }
  .index { fill: var(--muted); font: 500 11px var(--font-mono); text-anchor: middle; }
  dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 0.35rem 0.9rem; margin: 0.9rem 0; font-variant-numeric: tabular-nums; }
  dt { color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
  dd { margin: 0; color: var(--text); min-height: 3em; }
  dd.short { min-height: 1.5em; }
  .meter { display: grid; grid-template-columns: 9ch minmax(0, 1fr) 6ch; gap: 0.6rem; align-items: center; margin-bottom: 0.3rem; }
  .track { height: 8px; background: var(--chart-cell); }
  .fill { height: 100%; width: 0; }
  .fill--measured { background: var(--series-1); }
  .fill--formula { background: var(--series-3); }
  .value { text-align: right; color: var(--text); }
  .readout { margin: 0.8rem 0 0; padding-top: 0.6rem; border-top: 1px solid var(--border); min-height: 3em; color: var(--text); }
  @media (max-width: 34rem) { dl { grid-template-columns: minmax(0, 1fr); gap: 0.1rem; } dd { min-height: 6em; margin-bottom: 0.4rem; } dd.short { min-height: 3em; } .readout { min-height: 6em; } }
  @media print { .controls { display: none; } }
`);

const options = (names: string[], label: string) =>
  `<optgroup label="${label}">${names.map(name => `<option value="${name}">${name}</option>`).join("")}</optgroup>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="add">+ add next item</button>
    <button type="button" data-action="reset">reset</button>
    <label>k <select data-id="k">${[1, 2, 3, 4, 5].map(k => `<option value="${k}">${k}</option>`).join("")}</select></label>
    <label>query <select data-id="query">${options(ITEMS, "the list, in adding order")}${options(NEVER, "never added")}</select></label>
  </div>
  <svg viewBox="0 0 ${COLS * CELL + 2 * PAD} 154" role="img"></svg>
  <dl>
    <dt>Filter</dt><dd class="short" data-id="filter"></dd>
    <dt>Query</dt><dd data-id="verdict"></dd>
  </dl>
  <div class="meter"><span>measured</span><div class="track"><div class="fill fill--measured"></div></div><span class="value"></span></div>
  <div class="meter"><span>formula</span><div class="track"><div class="fill fill--formula"></div></div><span class="value"></span></div>
  <p class="readout" role="status"></p>`;

class BloomBits extends HTMLElement {
  declare parts: {
    add: HTMLButtonElement;
    reset: HTMLButtonElement;
    k: HTMLSelectElement;
    query: HTMLSelectElement;
    svg: SVGSVGElement;
    filter: HTMLElement;
    verdict: HTMLElement;
    fills: HTMLElement[];
    values: HTMLElement[];
    readout: HTMLElement;
  };
  declare k: number;
  /** How many of ITEMS have been added. */
  declare count: number;
  declare last: string | null;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const $ = <T extends Element = HTMLElement>(selector: string) =>
      root.querySelector<T>(selector)!;
    this.parts = {
      add: $<HTMLButtonElement>('[data-action="add"]'),
      reset: $<HTMLButtonElement>('[data-action="reset"]'),
      k: $<HTMLSelectElement>('[data-id="k"]'),
      query: $<HTMLSelectElement>('[data-id="query"]'),
      svg: $<SVGSVGElement>("svg"),
      filter: $('[data-id="filter"]'),
      verdict: $('[data-id="verdict"]'),
      fills: [...root.querySelectorAll<HTMLElement>(".fill")],
      values: [...root.querySelectorAll<HTMLElement>(".value")],
      readout: $(".readout"),
    };
    const initial = Math.round(Number(this.getAttribute("k"))) || 3;
    this.k = Math.max(1, Math.min(5, initial));
    this.parts.k.value = String(this.k);
    this.count = 0;
    this.last = null;
    this.message =
      "The filter is empty. Add items one at a time and watch the bits fill; pick a query to test it.";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "add") this.addNext();
      else this.clear();
    });
    root.addEventListener("change", event => {
      if (event.target === this.parts.k)
        this.setK(Number((event.target as HTMLSelectElement).value));
      else this.ask();
    });
  }

  bits() {
    const bits = new Uint8Array(M);
    for (const item of ITEMS.slice(0, this.count)) {
      for (const i of positions(item, this.k)) bits[i] = 1;
    }
    return bits;
  }

  addNext() {
    const before = this.bits();
    const item = ITEMS[this.count];
    this.count += 1;
    this.last = item;
    const spots = positions(item, this.k);
    const fresh = new Set(spots.filter(i => !before[i])).size;
    this.message = `Added "${item}": it sets bits ${list(spots)}; ${fresh} of them were 0 before. ${this.count} of ${ITEMS.length} items are in the filter.`;
    this.render();
  }

  clear() {
    this.count = 0;
    this.last = null;
    this.message =
      "Reset: every bit is 0 again, so every query answers definitely not.";
    this.render();
  }

  setK(k: number) {
    this.k = k;
    const set = this.bits().reduce((sum, bit) => sum + bit, 0);
    this.message = `k is now ${k}: the ${this.count} items were inserted again with ${k} bit${k > 1 ? "s" : ""} each, and ${set} of ${M} bits are set.`;
    this.render();
  }

  ask() {
    const item = this.parts.query.value;
    this.message = `Querying "${item}": the filter reads its ${this.k} bit${this.k > 1 ? "s" : ""} and answers from them alone.`;
    this.render();
  }

  render() {
    const bits = this.bits();
    const item = this.parts.query.value;
    const reads = positions(item, this.k);
    const zeros = reads.filter(i => !bits[i]);
    const member = ITEMS.indexOf(item) > -1 && ITEMS.indexOf(item) < this.count;
    const lastBits = this.last ? positions(this.last, this.k) : [];
    const x = (i: number) => PAD + (i % COLS) * CELL;
    const y = (i: number) => 24 + Math.floor(i / COLS) * 64;

    const cells = Array.from(bits, (bit, i) => {
      const cls = `cell${bit ? " cell--on" : ""}${reads.includes(i) ? " cell--read" : ""}`;
      return `<rect class="${cls}" x="${x(i) + 2}" y="${y(i) + 12}" width="${CELL - 4}" height="${CELL - 4}"/>`;
    }).join("");
    const added = [...new Set(lastBits)]
      .map(
        i =>
          `<rect class="added" x="${x(i) + 6}" y="${y(i)}" width="8" height="8"/>`,
      )
      .join("");
    const probes = [...new Set(reads)]
      .map(i => {
        const cls = bits[i] ? "probe" : "probe probe--zero";
        return `<rect class="${cls}" x="${x(i) + 5}" y="${y(i) + 34}" width="10" height="10"/>`;
      })
      .join("");
    const indexes = [0, 8, 15, 16, 24, 31]
      .map(
        i =>
          `<text class="index" x="${x(i) + CELL / 2}" y="${y(i) + 60}">${i}</text>`,
      )
      .join("");
    const tag = this.last ? `last added: ${this.last}` : "nothing added yet";

    const set = bits.reduce((sum, bit) => sum + bit, 0);
    const fp = PROBES.filter(probe =>
      positions(probe, this.k).every(i => bits[i]),
    ).length;
    const measured = fp / PROBES.length;
    const formula = (1 - Math.exp((-this.k * this.count) / M)) ** this.k;

    let verdict;
    if (zeros.length) {
      verdict = `bits ${list(reads)}: bit ${zeros[0]} is 0, so "${item}" is definitely not in the set.`;
    } else if (member) {
      verdict = `bits ${list(reads)} are all 1: possibly in the set, and "${item}" really was added.`;
    } else {
      verdict = `bits ${list(reads)} are all 1: possibly in the set, but "${item}" has not been added. A false positive.`;
    }

    const { add, reset, svg, filter, fills, values, readout } = this.parts;
    svg.setAttribute(
      "aria-label",
      `${M} bits in two rows of ${COLS}, ${set} set. The query reads bits ${list(reads)}.`,
    );
    svg.innerHTML = `<text class="tag" x="${PAD}" y="14">${tag}</text>${added}${cells}${probes}${indexes}`;
    filter.textContent = `${this.count} of ${ITEMS.length} items, k = ${this.k}, ${set} of ${M} bits set`;
    this.parts.verdict.textContent = verdict;
    [measured, formula].forEach((value, i) => {
      fills[i].style.width = `${Math.min(100, value * 100)}%`;
      values[i].textContent = pct(value);
    });
    readout.textContent = `${this.message} ${fp} of ${PROBES.length} never-added probes now pass the filter.`;
    add.setAttribute("aria-disabled", String(this.count >= ITEMS.length));
    reset.setAttribute("aria-disabled", String(this.count === 0));
  }
}

customElements.define("gr-bloom-bits", BloomBits);
