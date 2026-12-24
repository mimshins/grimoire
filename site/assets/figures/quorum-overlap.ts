/**
 * <gr-quorum-overlap> — a leaderless quorum in its worst case. The latest write
 * has reached exactly W of N replicas, and a read asks R of the replicas that
 * are up, choosing the stalest it can. Position carries the meaning: a filled
 * square holds the new value, a mark under a square means the read asked it,
 * and a column with both is the overlap. The readout states the rule, what each
 * path tolerates, and what this read returns.
 *
 * Attributes: `n` (3 or 5 replicas), `w` and `r` (initial quorum sizes).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; the drawing always reserves five columns and every
 * readout reserves its tallest text, so the figure never shifts.
 */
const NAMES = ["A", "B", "C", "D", "E"];
const SLOT = 52;
const GUTTER = 40;

const clamp = (value: number, max: number) =>
  Math.max(1, Math.min(max, Math.round(value) || 1));
const count = (size: number) => `${size} replica${size === 1 ? "" : "s"}`;
const list = (indexes: number[]) => {
  const names = indexes.map(index => NAMES[index]);
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    : (names[0] ?? "nothing");
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .set, label { display: inline-flex; gap: 0.4rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); min-width: 2rem; padding: 0.35rem 0.55rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-pressed="true"] { color: var(--surface); background: var(--text); border-color: var(--text); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  input { width: 5rem; margin: 0; accent-color: var(--accent); }
  output { min-width: 1ch; color: var(--text); font-weight: 600; }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; shape-rendering: crispEdges; }
  .name { fill: var(--text); font: 600 11px var(--font-mono); text-anchor: middle; }
  .lane { fill: var(--muted); font: 10px var(--font-mono); }
  .value { fill: var(--text-2); font: 11px var(--font-mono); text-anchor: middle; }
  .box { fill: none; stroke: var(--border-strong); stroke-width: 1; }
  .box--fresh { fill: var(--series-1); stroke: var(--series-1); }
  .box--hit { stroke: var(--text); stroke-width: 3; }
  .box--down { stroke: var(--muted); stroke-dasharray: 3 3; }
  .cross { fill: none; stroke: var(--muted); stroke-width: 1; shape-rendering: geometricPrecision; }
  .ask { fill: var(--series-2); }
  .hit { fill: var(--text); font: 600 10px var(--font-mono); text-anchor: middle; }
  .readout { margin: 1rem 0 0.9rem; min-height: 6em; color: var(--text); }
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.6rem 1.5rem; margin: 0; font-variant-numeric: tabular-nums; }
  dt { display: flex; gap: 0.5rem; align-items: center; color: var(--text); }
  dd { margin: 0 0 0 calc(8px + 0.5rem); }
  .mark { flex: none; box-sizing: border-box; width: 8px; height: 8px; background: var(--accent); }
  .no .mark { background: none; border: 1px solid var(--border-strong); }
  @media (max-width: 30rem) { .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const toggles = NAMES.map(
  (name, index) =>
    `<button type="button" data-down="${index}" aria-pressed="false">${name}</button>`,
).join("");
const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span class="set" role="group" aria-label="Number of replicas">N
      <button type="button" data-n="3">3</button>
      <button type="button" data-n="5">5</button>
    </span>
    <label>W <input type="range" data-quorum="w" min="1" step="1"><output></output></label>
    <label>R <input type="range" data-quorum="r" min="1" step="1"><output></output></label>
    <span class="set" role="group" aria-label="Replicas marked down">down ${toggles}</span>
  </div>
  <svg viewBox="0 0 300 124" role="img"></svg>
  <p class="readout" role="status"></p>
  <dl>${"<div><dt><span class='mark'></span><span></span></dt><dd></dd></div>".repeat(4)}</dl>`;

class QuorumOverlap extends HTMLElement {
  declare parts: {
    sizes: HTMLButtonElement[];
    ranges: HTMLInputElement[];
    outputs: HTMLOutputElement[];
    downs: HTMLButtonElement[];
    svg: SVGSVGElement;
    readout: HTMLElement;
    facts: HTMLElement[];
  };
  declare n: number;
  declare w: number;
  declare r: number;
  /** Indexes of the replicas marked down. */
  declare down: Set<number>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const all = <E extends Element = HTMLElement>(selector: string) => [
      ...root.querySelectorAll<E>(selector),
    ];
    this.parts = {
      sizes: all<HTMLButtonElement>("[data-n]"),
      ranges: all<HTMLInputElement>("input"),
      outputs: all<HTMLOutputElement>("output"),
      downs: all<HTMLButtonElement>("[data-down]"),
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      facts: all("dl div"),
    };

    const initial = (name: string) => Number(this.getAttribute(name) ?? 2);
    this.n = Number(this.getAttribute("n")) === 5 ? 5 : 3;
    this.w = clamp(initial("w"), this.n);
    this.r = clamp(initial("r"), this.n);
    this.down = new Set();
    this.render("Move W or R, or mark a replica down.");

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.n) this.resize(Number(button.dataset.n));
      else this.toggle(Number(button.dataset.down));
    });
    root.addEventListener("input", event => {
      const key = (event.target as HTMLInputElement).dataset.quorum as
        | "w"
        | "r";
      this[key] = clamp(
        Number((event.target as HTMLInputElement).value),
        this.n,
      );
      this.render(`${key.toUpperCase()} is now ${this[key]}.`);
    });
  }

  resize(n: number) {
    this.n = n;
    this.w = Math.min(this.w, n);
    this.r = Math.min(this.r, n);
    this.down = new Set([...this.down].filter(index => index < n));
    this.render(`N is now ${n}.`);
  }

  toggle(index: number) {
    const wasDown = this.down.delete(index);
    if (!wasDown) this.down.add(index);
    this.render(`Replica ${NAMES[index]} is ${wasDown ? "back up" : "down"}.`);
  }

  render(lead: string) {
    const { n, w, r, down } = this;
    const live = NAMES.slice(0, n)
      .map((_, index) => index)
      .filter(index => !down.has(index));
    const canWrite = live.length >= w;
    const canRead = live.length >= r;
    const stalestFirst = [
      ...live.filter(index => index >= w).toReversed(),
      ...live.filter(index => index < w).toReversed(),
    ];
    const asked = canRead ? stalestFirst.slice(0, r).toSorted() : [];
    const hits = asked.filter(index => index < w);
    const sure = w + r > n;

    const verdict = !canRead
      ? `Replicas up: ${live.length} of ${n}. A read needs ${r} answers, so it fails rather than guess.`
      : sure
        ? `With W + R above N, a read of ${count(r)} and a write on ${count(w)} must share at least one. Here they share ${list(hits)}.`
        : hits.length
          ? `This read finds the write on ${list(hits)}, but only because of which replicas are down. Nothing guarantees it.`
          : `The read asks ${list(asked)} and never meets a replica that holds the write, so it returns the old value.`;

    const offset = GUTTER + ((NAMES.length - n) * SLOT) / 2;
    const columns = Array.from({ length: n }, (_, index) => {
      const x = offset + index * SLOT + SLOT / 2;
      const isDown = down.has(index);
      const fresh = index < w;
      const hit = hits.includes(index);
      const box = isDown
        ? "box box--down"
        : `box${fresh ? " box--fresh" : ""}${hit ? " box--hit" : ""}`;
      const cross = isDown
        ? `<path class="cross" d="M${x - 18} 24l36 36m0 -36l-36 36"/>`
        : "";
      const ask = asked.includes(index)
        ? `<rect class="ask" x="${x - 6}" y="88" width="12" height="12"/>`
        : "";
      const label = hit
        ? `<text class="hit" x="${x}" y="116">overlap</text>`
        : "";
      return `<text class="name" x="${x}" y="14">${NAMES[index]}</text><rect class="${box}" x="${x - 18}" y="24" width="36" height="36"/>${cross}<text class="value" x="${x}" y="76">${isDown ? "down" : fresh ? "v2" : "v1"}</text>${ask}${label}`;
    }).join("");

    const { sizes, ranges, outputs, downs, svg, readout, facts } = this.parts;
    svg.setAttribute(
      "aria-label",
      `${count(n)}; ${w} hold the latest write; ${down.size} down; the read asks ${list(asked)}.`,
    );
    svg.innerHTML = `<text class="lane" x="0" y="76">holds</text><text class="lane" x="0" y="98">asked</text>${columns}`;
    readout.textContent = `${lead} ${verdict}`;

    sizes.forEach(button =>
      button.setAttribute(
        "aria-pressed",
        String(Number(button.dataset.n) === n),
      ),
    );
    ranges.forEach((input, i) => {
      input.max = String(n);
      input.value = String(i === 0 ? w : r);
      outputs[i].textContent = input.value;
    });
    downs.forEach((button, index) => {
      button.setAttribute("aria-pressed", String(down.has(index)));
      button.setAttribute("aria-disabled", String(index >= n));
    });

    const state = (ok: boolean | number, yes: string, no: string) =>
      ok ? yes : no;
    const rows: [ok: boolean, title: string, detail: string][] = [
      [
        sure,
        `Overlap: ${state(sure, "guaranteed", "not guaranteed")}`,
        `W + R = ${w + r} ${state(sure, ">", "≤")} N = ${n}`,
      ],
      [
        canWrite,
        `Writes: ${state(canWrite, "available", "blocked")}`,
        `need ${w} of ${n} up, survive ${n - w} down`,
      ],
      [
        canRead,
        `Reads: ${state(canRead, "available", "blocked")}`,
        `need ${r} of ${n} up, survive ${n - r} down`,
      ],
      [
        hits.length > 0,
        `This read: ${state(canRead, state(hits.length, "latest value", "stale value"), "fails")}`,
        state(
          canRead,
          `asked ${list(asked)}`,
          `${live.length} up, ${r} needed`,
        ),
      ],
    ];
    facts.forEach((fact, i) => {
      const [ok, title, detail] = rows[i];
      fact.classList.toggle("no", !ok);
      fact.querySelector("dt")!.lastChild!.textContent = title;
      fact.querySelector("dd")!.textContent = detail;
    });
  }
}

customElements.define("gr-quorum-overlap", QuorumOverlap);
